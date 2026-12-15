'use server';

import { canPermission, requirePermission } from '@/server/domains/access-control/guard';
import { drizzleDb } from '@/server/db/drizzle/client';
import { businessTimeZone } from '@/server/kernel/numbering/business-date';
import { forKind, readSellingFilter } from '@/lib/selling-register';
import type { PermissionKey } from '@/server/domains/access-control/permissions';
import { listInvoices, listOrders, invoiceTotals, orderTotals, type OrderKind, type OrderRegisterRow, type RegisterTotals } from './selling-register';
import type { SalesInvoiceRow } from './sales-invoice-service';

const READ: Record<OrderKind | 'sales_invoice', PermissionKey> = { sales_order: 'sales_orders:read', credit_sale: 'credit_sales:read', sales_invoice: 'sales_invoices:read' };
const CREATE: Record<OrderKind | 'sales_invoice', PermissionKey> = { sales_order: 'sales_orders:create', credit_sale: 'credit_sales:create', sales_invoice: 'sales_invoices:create' };

const asRecord = (raw: unknown): Record<string, unknown> => (typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {});
const cursorOf = (raw: Record<string, unknown>): string | null => (typeof raw.cursor === 'string' && raw.cursor.length <= 400 ? raw.cursor : null);
const orderKind = (kind: unknown): OrderKind | null => (kind === 'sales_order' || kind === 'credit_sale' ? kind : null);

export interface RegisterCan {
  create: boolean;
  export: boolean;
  send: boolean;
}

/** Staff: one page of the sales orders or credit sales, narrowed and sorted by a request that is never trusted (newest first unless a sort is asked for). */
export async function orderRegisterAction(kind: unknown, raw: unknown): Promise<{ ok: true; data: { rows: OrderRegisterRow[]; nextCursor: string | null; can: RegisterCan } } | { ok: false; error: string }> {
  const k = orderKind(kind);
  if (k === null) return { ok: false, error: 'That list is not known.' };
  await requirePermission(READ[k]);
  const input = asRecord(raw);
  try {
    const page = await listOrders(drizzleDb, k, forKind(readSellingFilter(input), k), businessTimeZone(), cursorOf(input));
    return { ok: true, data: { rows: page.rows, nextCursor: page.next, can: { create: await canPermission(CREATE[k]), export: await canPermission('reports:export'), send: false } } };
  } catch (error) {
    console.error('[selling register] orders', k, error);
    return { ok: false, error: 'The list could not be loaded. Please try again.' };
  }
}

/** Staff: the figures over everything the request matches, not only the page on screen. */
export async function orderRegisterTotalsAction(kind: unknown, raw: unknown): Promise<{ ok: true; data: RegisterTotals } | { ok: false; error: string }> {
  const k = orderKind(kind);
  if (k === null) return { ok: false, error: 'That list is not known.' };
  await requirePermission(READ[k]);
  try {
    return { ok: true, data: await orderTotals(drizzleDb, k, forKind(readSellingFilter(asRecord(raw)), k), businessTimeZone()) };
  } catch (error) {
    console.error('[selling register] order figures', k, error);
    return { ok: false, error: 'The figures could not be worked out.' };
  }
}

/** Staff: one page of the sales invoices, narrowed and sorted by a request that is never trusted. */
export async function invoiceRegisterAction(raw: unknown): Promise<{ ok: true; data: { rows: SalesInvoiceRow[]; nextCursor: string | null; can: RegisterCan } } | { ok: false; error: string }> {
  await requirePermission(READ.sales_invoice);
  const input = asRecord(raw);
  try {
    const page = await listInvoices(drizzleDb, forKind(readSellingFilter(input), 'sales_invoice'), businessTimeZone(), cursorOf(input));
    return { ok: true, data: { rows: page.rows, nextCursor: page.next, can: { create: await canPermission(CREATE.sales_invoice), export: await canPermission('reports:export'), send: await canPermission('sales_invoices:send') } } };
  } catch (error) {
    console.error('[selling register] invoices', error);
    return { ok: false, error: 'The invoices could not be loaded. Please try again.' };
  }
}

export async function invoiceRegisterTotalsAction(raw: unknown): Promise<{ ok: true; data: RegisterTotals } | { ok: false; error: string }> {
  await requirePermission(READ.sales_invoice);
  try {
    return { ok: true, data: await invoiceTotals(drizzleDb, forKind(readSellingFilter(asRecord(raw)), 'sales_invoice'), businessTimeZone()) };
  } catch (error) {
    console.error('[selling register] invoice figures', error);
    return { ok: false, error: 'The figures could not be worked out.' };
  }
}
