'use server';

import { canPermission, requirePermission } from '@/server/domains/access-control/guard';
import { drizzleDb } from '@/server/db/drizzle/client';
import { businessTimeZone } from '@/server/kernel/numbering/business-date';
import { forKind, readSellingFilter, type SellingFilter } from '@/lib/selling-register';
import type { PermissionKey } from '@/server/domains/access-control/permissions';
import { listInvoices, listOrders, invoiceTotals, orderTotals, type OrderKind, type OrderRegisterRow, type RegisterTotals } from './selling-register';
import type { SalesInvoiceRow } from './sales-invoice-service';

const READ: Record<OrderKind | 'sales_invoice', PermissionKey> = { sales_order: 'sales_orders:read', credit_sale: 'credit_sales:read', sales_invoice: 'sales_invoices:read' };
const READ_ALL: Record<OrderKind | 'sales_invoice', PermissionKey> = { sales_order: 'sales_orders:read_all', credit_sale: 'credit_sales:read_all', sales_invoice: 'sales_invoices:read_all' };
const CREATE: Record<OrderKind | 'sales_invoice', PermissionKey> = { sales_order: 'sales_orders:create', credit_sale: 'credit_sales:create', sales_invoice: 'sales_invoices:create' };

const asRecord = (raw: unknown): Record<string, unknown> => (typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {});
const cursorOf = (raw: Record<string, unknown>): string | null => (typeof raw.cursor === 'string' && raw.cursor.length <= 400 ? raw.cursor : null);
const orderKind = (kind: unknown): OrderKind | null => (kind === 'sales_order' || kind === 'credit_sale' ? kind : null);

export interface RegisterCan {
  create: boolean;
  /** The person may see what everyone made, not only their own. */
  everyone: boolean;
  send: boolean;
}

/**
 * What the request asks for, read again here and held to the person's rights: whose documents are shown is the person's own unless they
 * hold the right to see everyone's, whatever the request says.
 */
async function requestFor(kind: OrderKind | 'sales_invoice', raw: Record<string, unknown>): Promise<{ filter: SellingFilter; everyone: boolean }> {
  const everyone = await canPermission(READ_ALL[kind]);
  const filter = forKind(readSellingFilter(raw), kind);
  return { filter: everyone ? filter : { ...filter, who: 'mine' }, everyone };
}

/** Staff: one page of the sales orders or credit sales the request asks for (newest first unless asked for oldest first). */
export async function orderRegisterAction(kind: unknown, raw: unknown): Promise<{ ok: true; data: { rows: OrderRegisterRow[]; nextCursor: string | null; can: RegisterCan } } | { ok: false; error: string }> {
  const k = orderKind(kind);
  if (k === null) return { ok: false, error: 'That list is not known.' };
  const me = await requirePermission(READ[k]);
  const input = asRecord(raw);
  try {
    const { filter, everyone } = await requestFor(k, input);
    const page = await listOrders(drizzleDb, k, filter, businessTimeZone(), me, cursorOf(input));
    return { ok: true, data: { rows: page.rows, nextCursor: page.next, can: { create: await canPermission(CREATE[k]), everyone, send: false } } };
  } catch (error) {
    console.error('[selling list] orders', k, error);
    return { ok: false, error: 'The list could not be loaded. Please try again.' };
  }
}

/** Staff: how many the request matches and what they come to, for the one line over the list. */
export async function orderRegisterTotalsAction(kind: unknown, raw: unknown): Promise<{ ok: true; data: RegisterTotals } | { ok: false; error: string }> {
  const k = orderKind(kind);
  if (k === null) return { ok: false, error: 'That list is not known.' };
  const me = await requirePermission(READ[k]);
  try {
    const { filter } = await requestFor(k, asRecord(raw));
    return { ok: true, data: await orderTotals(drizzleDb, k, filter, businessTimeZone(), me) };
  } catch (error) {
    console.error('[selling list] order totals', k, error);
    return { ok: false, error: 'The total could not be worked out.' };
  }
}

/** Staff: one page of the sales invoices the request asks for. */
export async function invoiceRegisterAction(raw: unknown): Promise<{ ok: true; data: { rows: SalesInvoiceRow[]; nextCursor: string | null; can: RegisterCan } } | { ok: false; error: string }> {
  const me = await requirePermission(READ.sales_invoice);
  const input = asRecord(raw);
  try {
    const { filter, everyone } = await requestFor('sales_invoice', input);
    const page = await listInvoices(drizzleDb, filter, businessTimeZone(), me, cursorOf(input));
    return { ok: true, data: { rows: page.rows, nextCursor: page.next, can: { create: await canPermission(CREATE.sales_invoice), everyone, send: await canPermission('sales_invoices:send') } } };
  } catch (error) {
    console.error('[selling list] invoices', error);
    return { ok: false, error: 'The invoices could not be loaded. Please try again.' };
  }
}

export async function invoiceRegisterTotalsAction(raw: unknown): Promise<{ ok: true; data: RegisterTotals } | { ok: false; error: string }> {
  const me = await requirePermission(READ.sales_invoice);
  try {
    const { filter } = await requestFor('sales_invoice', asRecord(raw));
    return { ok: true, data: await invoiceTotals(drizzleDb, filter, businessTimeZone(), me) };
  } catch (error) {
    console.error('[selling list] invoice totals', error);
    return { ok: false, error: 'The total could not be worked out.' };
  }
}
