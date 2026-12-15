/**
 * The registers of the three things staff sell on paper: sales orders, credit sales and sales invoices. What a person can ask of the
 * list (find, narrow, sort) is read here from a request that is never trusted. Pure: the screen, the page of rows, the figures and the
 * downloaded files all read the request the same way.
 */

export type SellingRegisterKind = 'sales_order' | 'credit_sale' | 'sales_invoice';
export const isSellingKind = (v: unknown): v is SellingRegisterKind => v === 'sales_order' || v === 'credit_sale' || v === 'sales_invoice';

export const SELLING_SORTS = {
  newest: 'Newest first',
  oldest: 'Oldest first',
  largest: 'Largest value first',
  smallest: 'Smallest value first',
  customer: 'Customer A to Z',
} as const;
export type SellingSort = keyof typeof SELLING_SORTS;
export const isSellingSort = (v: unknown): v is SellingSort => typeof v === 'string' && Object.hasOwn(SELLING_SORTS, v);

/** How an order stands in being taken to the customer. */
export const ORDER_STATUSES = ['pending', 'processing', 'shipped', 'delivered', 'cancelled'] as const;
/** What has been paid. */
export const PAYMENT_STATES = ['unpaid', 'partly_paid', 'paid'] as const;
/** The state of an invoice's money (credited is an invoice cancelled by credit notes). */
export const INVOICE_PAYMENT_STATES = ['unpaid', 'partly_paid', 'paid', 'credited'] as const;
export const INVOICE_KINDS_LISTED = ['tax_invoice', 'tax_invoice_part', 'delivery_invoice'] as const;
export const SIGNING_FILTERS = ['signed', 'waiting', 'failed', 'not_signed'] as const;

export interface SellingFilter {
  query: string;
  /** Orders: how the order stands (pending, shipped, ...). */
  status: string;
  /** Payment state, for orders and invoices. */
  payment: string;
  /** Orders: waiting for approval, or not. */
  approval: string;
  /** Orders: with or without a tax invoice. */
  invoiced: string;
  /** Invoices: whole, part or delivery invoice. */
  kind: string;
  /** Invoices: how KRA signing stands. */
  signing: string;
  customerId: string;
  branchId: string;
  currency: string;
  /** The day the document was made, from and to (business days, `YYYY-MM-DD`). */
  from: string;
  to: string;
  /** Smallest and largest total, as typed digits (no signs or separators). */
  minTotal: string;
  maxTotal: string;
  sort: SellingSort;
}

export const EMPTY_SELLING_FILTER: SellingFilter = {
  query: '',
  status: '',
  payment: '',
  approval: '',
  invoiced: '',
  kind: '',
  signing: '',
  customerId: '',
  branchId: '',
  currency: '',
  from: '',
  to: '',
  minTotal: '',
  maxTotal: '',
  sort: 'newest',
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const CURRENCY = /^[A-Za-z]{3}$/;
const AMOUNT = /^\d{1,12}(\.\d{1,2})?$/;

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
const idOf = (v: unknown): string => {
  const t = text(v, 40);
  return UUID.test(t) ? t : '';
};
const amountOf = (v: unknown): string => {
  const t = text(v, 16).replace(/,/g, '');
  return AMOUNT.test(t) ? t : '';
};
const oneOf = (v: unknown, allowed: readonly string[]): string => {
  const t = text(v, 30);
  return allowed.includes(t) ? t : '';
};

/** What a request asks for. A value that is not what it should be is dropped, never guessed at; a range the wrong way round is put right. */
export function readSellingFilter(raw: unknown): SellingFilter {
  const i = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
  const currency = text(i.currency, 3).toUpperCase();
  let from = dayOf(i.from);
  let to = dayOf(i.to);
  if (from !== '' && to !== '' && from > to) [from, to] = [to, from];
  let minTotal = amountOf(i.minTotal);
  let maxTotal = amountOf(i.maxTotal);
  if (minTotal !== '' && maxTotal !== '' && Number(minTotal) > Number(maxTotal)) [minTotal, maxTotal] = [maxTotal, minTotal];
  return {
    query: text(i.query, 100),
    status: oneOf(i.status, ORDER_STATUSES),
    payment: oneOf(i.payment, INVOICE_PAYMENT_STATES),
    approval: oneOf(i.approval, ['pending', 'none']),
    invoiced: oneOf(i.invoiced, ['with', 'without']),
    kind: oneOf(i.kind, INVOICE_KINDS_LISTED),
    signing: oneOf(i.signing, SIGNING_FILTERS),
    customerId: idOf(i.customerId),
    branchId: idOf(i.branchId),
    currency: CURRENCY.test(currency) ? currency : '',
    from,
    to,
    minTotal,
    maxTotal,
    sort: isSellingSort(i.sort) ? i.sort : 'newest',
  };
}

/** How many of the narrowing choices are in use (the sort and the search box are not counted), for the "Clear" button and the badge. */
export function narrowedBy(f: SellingFilter): number {
  const { query: _q, sort: _s, ...rest } = f;
  return Object.values(rest).filter((v) => v !== '').length;
}

export const isUnfiltered = (f: SellingFilter): boolean => f.query === '' && narrowedBy(f) === 0;

/** The filter as a query string (for the download links), leaving out what is empty. */
export function sellingFilterQuery(f: SellingFilter): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(f) as [string, string][]) {
    if (v === '') continue;
    if (k === 'sort' && v === 'newest') continue;
    p.set(k, v);
  }
  return p.toString();
}

/** Which narrowing choices make sense for a register: an order has no signing state, an invoice has no approval. The others are dropped so a stale choice never hides rows. */
export function forKind(f: SellingFilter, kind: SellingRegisterKind): SellingFilter {
  if (kind === 'sales_invoice') return { ...f, status: '', approval: '', invoiced: '' };
  return { ...f, kind: '', signing: '', payment: ['credited'].includes(f.payment) ? '' : f.payment };
}

/** The words each register uses for what it lists. */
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
