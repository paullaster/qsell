'use server';

import { PrintRefused } from '@/server/domains/printing/print-log';
import { invoicePrinting } from '@/server/domains/printing/invoice-printing';
import { revalidatePath } from 'next/cache';
import { canPermission, requirePermission } from '@/server/domains/access-control/guard';
import { getContainer } from '@/server/di/container';
import { isInvoiceKind, isListKind, type INVOICE_KINDS } from './domain/invoice-status';
import type { SalesInvoiceDetail, SalesInvoiceRow } from './sales-invoice-service';
import type { OrderInvoiceState } from './domain/order-invoice-state';
import type { OrderBillingView } from './partial-billing-service';
import { BULK_SEND_MAX } from '@/lib/selling-register';

const ORDER_ID = /^[A-Za-z0-9_-]{1,100}$/;
const NUMBER = /^[A-Za-z0-9._/-]{1,80}$/;
const PATH = '/admin/sales-invoices';

/** Staff: one page of invoices (newest first), narrowed by words or kind; the request is untrusted. */
export async function salesInvoicesPageAction(raw: unknown): Promise<{ ok: true; data: { rows: SalesInvoiceRow[]; nextCursor: string | null; canCreate: boolean; canSend: boolean } } | { ok: false; error: string }> {
  await requirePermission('sales_invoices:read');
  const input = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
  try {
    const page = await getContainer().salesInvoices.page({
      ...(typeof input.query === 'string' ? { query: input.query } : {}),
      ...(isListKind(input.kind) ? { kind: input.kind } : {}),
      cursor: typeof input.cursor === 'string' ? input.cursor : null,
    });
    return { ok: true, data: { ...page, canCreate: await canPermission('sales_invoices:create'), canSend: await canPermission('sales_invoices:send') } };
  } catch (error) {
    console.error('[sales invoices] list', error);
    return { ok: false, error: 'The invoices could not be loaded. Please try again.' };
  }
}

/** Staff: one invoice with its order, credit notes, signing log and lines. */
export async function salesInvoiceDetailAction(invoiceNumber: unknown): Promise<{ ok: true; data: SalesInvoiceDetail | null } | { ok: false; error: string }> {
  await requirePermission('sales_invoices:read');
  if (typeof invoiceNumber !== 'string' || !NUMBER.test(invoiceNumber)) return { ok: true, data: null };
  try {
    return { ok: true, data: await getContainer().salesInvoices.detail(invoiceNumber) };
  } catch (error) {
    console.error('[sales invoices] detail', error);
    return { ok: false, error: 'The invoice could not be loaded. Please try again.' };
  }
}

/**
 * Staff: where an order stands for its tax invoice, shown on the order itself: made, ready to make (and whether this person may make it),
 * made in parts, or why it cannot be made yet. Every order screen asks, so a person without invoice rights is told so as data.
 */
export async function orderInvoiceStateAction(orderId: unknown): Promise<{ ok: true; data: { state: OrderInvoiceState; orderNumber: string; canRaise: boolean; billing: OrderBillingView | null } } | { ok: false; error: string }> {
  if (!(await canPermission('sales_invoices:read'))) return { ok: false, error: 'You may not see the invoices of orders.' };
  if (typeof orderId !== 'string' || !ORDER_ID.test(orderId)) return { ok: false, error: 'That order could not be found.' };
  try {
    const found = await getContainer().salesInvoices.stateOf(orderId);
    if (found === null) return { ok: false, error: 'That order could not be found.' };
    // Where invoicing in parts is switched on and the order can still be invoiced (or already is, in parts), what the part-invoice table needs
    // comes in the same answer: the screen asks the server once, not once more for the table. Where it is off, nothing is worked out for it.
    const c = getContainer();
    const companyId = (await c.companySettings.ensureSeeded()).id;
    const wantsTable = found.state.state === 'in_parts' || (found.state.state === 'ready' && (await c.partialBilling.settings(companyId)).enabled);
    const billing = wantsTable ? await c.partialBilling.view(companyId, orderId) : null;
    return { ok: true, data: { ...found, canRaise: await canPermission('sales_invoices:create'), billing } };
  } catch (error) {
    console.error('[sales invoices] state of an order', error);
    return { ok: false, error: 'The invoice of this order could not be read just now.' };
  }
}

/** Staff: raises the tax invoice of an order that has none. The rules of invoicing hold (not before approval, a gap-free number). */
export async function raiseSalesInvoiceAction(orderId: unknown): Promise<{ ok: true; data: { invoiceNumber: string; orderNumber: string } } | { ok: false; error: string }> {
  await requirePermission('sales_invoices:create');
  if (typeof orderId !== 'string' || !ORDER_ID.test(orderId)) return { ok: false, error: 'Choose the order.' };
  const made = await getContainer().salesInvoices.raise(orderId);
  if (!made.ok) return { ok: false, error: made.error };
  revalidatePath(PATH);
  return { ok: true, data: { invoiceNumber: made.invoiceNumber, orderNumber: made.orderNumber } };
}

type SendOutcome = { ok: true; data: { invoiceNumber: string; emailed: boolean } } | { ok: false; error: string };

/** Sends one invoice again by email, as the person who asked; shared by the single and the several-at-once actions. */
async function sendOne(userId: string, orderId: string, kind: (typeof INVOICE_KINDS)[number]): Promise<SendOutcome> {
  try {
    const sent = await getContainer().salesInvoices.send(orderId, kind, await invoicePrinting({ orderId, type: kind, channel: 'email', userId, customer: false }));
    return { ok: true, data: { invoiceNumber: sent.invoiceNumber, emailed: sent.emailed === true } };
  } catch (error) {
    if (error instanceof PrintRefused) return { ok: false, error: error.message };
    const text = error instanceof Error ? error.message : '';
    console.error('[sales invoices] send', orderId, error);
    return { ok: false, error: /email/i.test(text) && text.length < 160 ? text : 'The invoice could not be sent just now. Please try again.' };
  }
}

/** Staff: sends an invoice to the customer again by email. */
export async function sendSalesInvoiceAction(orderId: unknown, kind: unknown): Promise<SendOutcome> {
  const userId = await requirePermission('sales_invoices:send');
  if (typeof orderId !== 'string' || !ORDER_ID.test(orderId) || !isInvoiceKind(kind)) return { ok: false, error: 'That invoice could not be found.' };
  const done = await sendOne(userId, orderId, kind);
  if (done.ok) revalidatePath(PATH);
  return done;
}

export interface BulkSendResult {
  orderId: string;
  kind: string;
  ok: boolean;
  invoiceNumber: string | null;
  emailed: boolean;
  error: string | null;
}

/**
 * Staff: sends several invoices again by email, each on its own (one that fails does not stop the others, and each says what happened).
 * The list is untrusted: every entry is checked, a repeated one is sent once, and a part invoice (which is sent from its own order) is
 * refused in words rather than guessed at.
 */
export async function sendSalesInvoicesBulkAction(raw: unknown): Promise<{ ok: true; data: { results: BulkSendResult[] } } | { ok: false; error: string }> {
  const userId = await requirePermission('sales_invoices:send');
  const items = typeof raw === 'object' && raw !== null && Array.isArray((raw as { items?: unknown }).items) ? ((raw as { items: unknown[] }).items) : null;
  if (items === null || items.length === 0) return { ok: false, error: 'Choose the invoices to send.' };
  if (items.length > BULK_SEND_MAX) return { ok: false, error: `Choose at most ${String(BULK_SEND_MAX)} invoices at a time.` };
  // Every entry is checked before anything is sent: one that is not an invoice refuses the whole request, so nothing goes out by halves.
  const wanted: { orderId: string; kind: string }[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    const entry = typeof item === 'object' && item !== null ? (item as Record<string, unknown>) : {};
    const { orderId, kind } = entry;
    if (typeof orderId !== 'string' || !ORDER_ID.test(orderId) || typeof kind !== 'string') return { ok: false, error: 'One of the invoices could not be found.' };
    if (seen.has(`${orderId}:${kind}`)) continue;
    seen.add(`${orderId}:${kind}`);
    wanted.push({ orderId, kind });
  }
  const results: BulkSendResult[] = [];
  for (const { orderId, kind } of wanted) {
    if (!isInvoiceKind(kind)) {
      results.push({ orderId, kind, ok: false, invoiceNumber: null, emailed: false, error: 'A part invoice is sent from its order.' });
      continue;
    }
    const done = await sendOne(userId, orderId, kind);
    results.push(done.ok ? { orderId, kind, ok: true, invoiceNumber: done.data.invoiceNumber, emailed: done.data.emailed, error: null } : { orderId, kind, ok: false, invoiceNumber: null, emailed: false, error: done.error });
  }
  revalidatePath(PATH);
  return { ok: true, data: { results } };
}

/** Staff: the invoice's PDF to print or download. */
export async function salesInvoicePdfAction(orderId: unknown, kind: unknown): Promise<{ ok: true; data: { filename: string; pdfBase64: string } } | { ok: false; error: string }> {
  const userId = await requirePermission('sales_invoices:send');
  if (typeof orderId !== 'string' || !ORDER_ID.test(orderId) || !isInvoiceKind(kind)) return { ok: false, error: 'That invoice could not be found.' };
  try {
    const made = await getContainer().salesInvoices.pdf(orderId, kind, await invoicePrinting({ orderId, type: kind, channel: 'download', userId, customer: false }));
    return { ok: true, data: { filename: made.filename, pdfBase64: made.pdfBase64 } };
  } catch (error) {
    if (error instanceof PrintRefused) return { ok: false, error: error.message };
    console.error('[sales invoices] pdf', orderId, error);
    return { ok: false, error: 'The invoice could not be opened just now. Please try again.' };
  }
}
