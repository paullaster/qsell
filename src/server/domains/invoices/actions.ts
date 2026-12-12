'use server';

import { revalidatePath } from 'next/cache';
import { getContainer } from '@/server/di/container';
import { requirePermission } from '@/server/domains/access-control/guard';
import { auth } from '@/auth';
import { invoicePrinting } from '@/server/domains/printing/invoice-printing';
import { PrintRefused } from '@/server/domains/printing/print-log';
import { taxInvoiceRefusal } from '@/lib/invoice-gate';
import type {
  GeneratedInvoice,
  InvoiceDocumentType,
} from '@/server/domains/invoices/service';

/** A proforma invoice is made from a quote, never from an order; asking for one here is refused rather than answered with a tax invoice. */
function parseDocumentType(documentType?: InvoiceDocumentType): InvoiceDocumentType {
  if (documentType === 'proforma') throw new Error('A proforma invoice is made from a quote, never from an order. Use the tax invoice.');
  if (documentType === 'delivery_invoice') return documentType;
  return 'tax_invoice';
}

/**
 * Staff may issue a tax invoice whenever their rules allow. Anyone else (the shopper, who holds only the order's id) may only for an
 * order that was paid, or one whose payment is not due now (on account, pay on delivery), and never for one cancelled or failed.
 */
async function assertMayIssue(orderId: string): Promise<void> {
  if ((await auth())?.user.isStaff === true) return;
  const order = await getContainer().orders.getById(orderId);
  if (order === null) throw new Error('Order not found');
  const refusal = taxInvoiceRefusal(order);
  if (refusal !== null) throw new Error(refusal);
}

/** The paper and marks for a document a person is about to take. A shopper is recorded and marked like anyone, but is never refused. */
async function printingFor(orderId: string, type: InvoiceDocumentType, channel: 'download' | 'email') {
  const session = await auth();
  return await invoicePrinting({ orderId, type, channel, userId: session?.user.id ?? null, customer: session?.user.isStaff !== true });
}

export async function generateInvoicePdfAction(
  orderId: string,
  documentType?: InvoiceDocumentType,
): Promise<GeneratedInvoice> {
  if (orderId === '') throw new Error('orderId is required');
  const { invoices } = getContainer();
  await assertMayIssue(orderId);
  const type = parseDocumentType(documentType);
  const result = await invoices.generatePdf(orderId, type, await printingFor(orderId, type, 'download'));
  revalidatePath('/admin/orders');
  return result;
}

export async function emailInvoiceAction(
  orderId: string,
  documentType?: InvoiceDocumentType,
): Promise<GeneratedInvoice> {
  if (orderId === '') throw new Error('orderId is required');
  const { invoices } = getContainer();
  await assertMayIssue(orderId);
  const type = parseDocumentType(documentType);
  const result = await invoices.generateAndEmail(orderId, type, await printingFor(orderId, type, 'email'));
  revalidatePath('/admin/orders');
  return result;
}

/** Whether this order's delivery has an invoice of its own (the company bills delivery apart from the goods), so the screen can offer it. */
export async function deliveryInvoiceAvailableAction(orderId: string): Promise<{ ok: true; data: { available: boolean } } | { ok: false; error: string }> {
  try {
    await requirePermission('orders:read');
  } catch {
    return { ok: false, error: 'You do not have permission to see orders.' };
  }
  try {
    return { ok: true, data: { available: await getContainer().invoices.hasDeliveryInvoice(orderId) } };
  } catch (error: unknown) {
    console.error('[invoices] delivery invoice available', error);
    return { ok: false, error: 'Could not check the delivery invoice.' };
  }
}

export type InvoiceTaken = { ok: true; data: GeneratedInvoice } | { ok: false; error: string };

/**
 * Staff: prints, downloads or emails an invoice, with the answer as data so a refusal reaches the screen in words. The first
 * printout is the original; later ones are copies, and the document's printing rule decides who may take them.
 */
export async function takeInvoiceAction(orderId: string, documentType: InvoiceDocumentType, action: 'download' | 'email'): Promise<InvoiceTaken> {
  try {
    await requirePermission('orders:read');
    return { ok: true, data: await (action === 'email' ? emailInvoiceAction(orderId, documentType) : generateInvoicePdfAction(orderId, documentType)) };
  } catch (error: unknown) {
    if (error instanceof PrintRefused) return { ok: false, error: error.message };
    if (error instanceof Error && /approval|cancel|failed|not found|paid|payment|invoiced in parts|no email|Proforma/i.test(error.message) && error.message.length < 220) return { ok: false, error: error.message };
    console.error('[invoices] take', orderId, error);
    return { ok: false, error: action === 'email' ? 'The invoice could not be emailed just now. Please try again.' : 'The invoice could not be prepared just now. Please try again.' };
  }
}
