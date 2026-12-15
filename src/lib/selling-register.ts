/**
 * The lists of what staff sell: sales orders, credit sales and sales invoices. They are worklists for selling, not reports: they open on
 * today's documents, the ones the person logged in made, and a person who may see everyone's widens it. What a person can ask of a list is
 * read here from a request that is never trusted. Pure: the screen, the page of rows and the figures all read the request the same way.
 */

export type SellingRegisterKind = 'sales_order' | 'credit_sale' | 'sales_invoice';
export const isSellingKind = (v: unknown): v is SellingRegisterKind => v === 'sales_order' || v === 'credit_sale' || v === 'sales_invoice';

export type SellingSort = 'newest' | 'oldest';
export const isSellingSort = (v: unknown): v is SellingSort => v === 'newest' || v === 'oldest';

/** What has been paid, in the words the choices use (credited is an invoice cancelled by credit notes). */
export const PAYMENT_STATES = ['unpaid', 'partly_paid', 'paid', 'credited'] as const;
export const SIGNING_FILTERS = ['signed', 'waiting', 'failed', 'not_signed'] as const;

export interface SellingFilter {
  query: string;
  /** The day the documents were made, `YYYY-MM-DD` in the company's day; both empty means every day. */
  from: string;
  to: string;
  /** Whose: the person's own, or everyone's (only for a person who may see everyone's; the server decides). */
  who: 'mine' | 'all';
  payment: string;
  /** Orders: waiting for approval, or not. */
  approval: string;
  /** Orders: with or without a tax invoice. */
  invoiced: string;
  /** Invoices: how KRA signing stands. */
  signing: string;
  sort: SellingSort;
}

export const EMPTY_SELLING_FILTER: SellingFilter = {
  query: '',
  from: '',
  to: '',
  who: 'mine',
  payment: '',
  approval: '',
  invoiced: '',
  signing: '',
  sort: 'newest',
};

const DAY = /^\d{4}-\d{2}-\d{2}$/;

const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const real = (v: string): boolean => {
  if (!DAY.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(v);
};
const dayOf = (v: unknown): string => {
  const t = text(v, 10);
  return real(t) ? t : '';
};
const oneOf = (v: unknown, allowed: readonly string[]): string => {
  const t = text(v, 30);
  return allowed.includes(t) ? t : '';
};

/** What a request asks for. A value that is not what it should be is dropped, never guessed at; a range the wrong way round is put right. */
export function readSellingFilter(raw: unknown): SellingFilter {
  const i = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
  let from = dayOf(i.from);
  let to = dayOf(i.to);
  if (from !== '' && to !== '' && from > to) [from, to] = [to, from];
  return {
    query: text(i.query, 100),
    from,
    to,
    who: i.who === 'all' ? 'all' : 'mine',
    payment: oneOf(i.payment, PAYMENT_STATES),
    approval: oneOf(i.approval, ['pending', 'none']),
    invoiced: oneOf(i.invoiced, ['with', 'without']),
    signing: oneOf(i.signing, SIGNING_FILTERS),
    sort: isSellingSort(i.sort) ? i.sort : 'newest',
  };
}

/** Which choices make sense for a list: an order has no signing state, an invoice has no approval. The others are dropped so a stale choice never hides rows. */
export function forKind(f: SellingFilter, kind: SellingRegisterKind): SellingFilter {
  if (kind === 'sales_invoice') return { ...f, approval: '', invoiced: '' };
  return { ...f, signing: '', payment: f.payment === 'credited' ? '' : f.payment };
}

/** The words each list uses for what it lists. */
export const REGISTER_WORDS: Record<SellingRegisterKind, { title: string; one: string; many: string; empty: string; newLabel: string; listPath: string; newPath: string; search: string }> = {
  sales_order: {
    title: 'Sales orders',
    one: 'sales order',
    many: 'sales orders',
    empty: 'No sales orders yet.',
    newLabel: 'New sales order',
    listPath: '/admin/sales-orders',
    newPath: '/admin/sales-orders/new',
    search: 'Order number, customer or phone',
  },
  credit_sale: {
    title: 'Credit sales',
    one: 'credit sale',
    many: 'credit sales',
    empty: 'No credit sales yet.',
    newLabel: 'New credit sale',
    listPath: '/admin/credit-sales',
    newPath: '/admin/credit-sales/new',
    search: 'Order number, customer or phone',
  },
  sales_invoice: {
    title: 'Sales invoices',
    one: 'invoice',
    many: 'invoices',
    empty: 'No invoices yet.',
    newLabel: 'New sales invoice',
    listPath: '/admin/sales-invoices',
    newPath: '/admin/sales-invoices/new',
    search: 'Invoice number, order number or customer',
  },
};

/** The most invoices one press of "Send again" sends, so a request stays short; the person ticks fewer, or presses again. */
export const BULK_SEND_MAX = 50;

/** Which listed invoices a bulk send can take: a whole-order tax invoice and a delivery invoice are sent again by email; a part invoice is sent from its own order. */
export const isSendableKind = (kind: string): boolean => kind === 'tax_invoice' || kind === 'delivery_invoice';

/** The day shown moved by a number of days (`YYYY-MM-DD`), for the arrows beside the day. */
export function dayAfter(day: string, days: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
