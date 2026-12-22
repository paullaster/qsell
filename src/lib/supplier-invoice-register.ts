import { INVOICE_STATE, IN_QUEUE } from '@/lib/supplier-invoice';

/**
 * The supplier invoice register: what a person can ask of the list of invoices (find, narrow, sort), read from a request that is never
 * trusted. Pure: the screen, the page of rows and the downloaded files all read the request the same way.
 */

export const INVOICE_SORTS = {
  newest: 'Newest first',
  oldest: 'Oldest first',
  largest: 'Largest value first',
  smallest: 'Smallest value first',
  due: 'Due soonest',
  vendor: 'Vendor A to Z',
} as const;
export type InvoiceSort = keyof typeof INVOICE_SORTS;
export const isInvoiceSort = (v: unknown): v is InvoiceSort => typeof v === 'string' && Object.hasOwn(INVOICE_SORTS, v);

export interface InvoiceFilter {
  query: string;
  /** One stage. Empty means every invoice still being worked on (picked up or not, before it is booked). */
  state: string;
  vendorId: string;
  currency: string;
  /** The invoice date written on the vendor's paper, from and to. */
  dateFrom: string;
  dateTo: string;
  minTotal: string;
  maxTotal: string;
  /** Only the invoices the person picked up. */
  mine: boolean;
  /** Only the invoices a staff member recorded for the vendor. */
  recorded: boolean;
  sort: InvoiceSort;
}

export const EMPTY_INVOICE_FILTER: InvoiceFilter = {
  query: '', state: '', vendorId: '', currency: '', dateFrom: '', dateTo: '', minTotal: '', maxTotal: '', mine: false, recorded: false, sort: 'newest',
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
const amountOf = (v: unknown): string => {
  const t = text(v, 16).replace(/,/g, '');
  return AMOUNT.test(t) ? t : '';
};

/** What a request asks for. A value that is not what it should be is dropped, never guessed at; a range the wrong way round is put right. */
export function readInvoiceFilter(raw: unknown): InvoiceFilter {
  const i = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
  const state = text(i.state, 20);
  const currency = text(i.currency, 3).toUpperCase();
  const vendor = text(i.vendorId, 40);
  let from = dayOf(i.dateFrom);
  let to = dayOf(i.dateTo);
  if (from !== '' && to !== '' && from > to) [from, to] = [to, from];
  let minTotal = amountOf(i.minTotal);
  let maxTotal = amountOf(i.maxTotal);
  if (minTotal !== '' && maxTotal !== '' && Number(minTotal) > Number(maxTotal)) [minTotal, maxTotal] = [maxTotal, minTotal];
  return {
    query: text(i.query, 100),
    state: Object.hasOwn(INVOICE_STATE, state) ? state : '',
    vendorId: UUID.test(vendor) ? vendor : '',
    currency: CURRENCY.test(currency) ? currency : '',
    dateFrom: from,
    dateTo: to,
    minTotal,
    maxTotal,
    mine: i.mine === true || i.mine === 'true',
    recorded: i.recorded === true || i.recorded === 'true',
    sort: isInvoiceSort(i.sort) ? i.sort : 'newest',
  };
}

/** How many of the narrowing choices are in use (the sort and the search box are not counted), for the "Clear" button and the badge. */
export function narrowedBy(f: InvoiceFilter): number {
  const { query: _q, sort: _s, ...rest } = f;
  return Object.values(rest).filter((v) => v !== '' && v !== false).length;
}

export const isUnfiltered = (f: InvoiceFilter): boolean => f.query === '' && narrowedBy(f) === 0;

/** The filter as a query string (for the download links), leaving out what is empty. */
export function invoiceFilterQuery(f: InvoiceFilter): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(f)) {
    if (v === '' || v === false) continue;
    if (k === 'sort' && v === 'newest') continue;
    p.set(k, String(v));
  }
  return p.toString();
}

/** The stages that mean the invoice is still being worked on by us. */
export const OPEN_INVOICE_STATES: readonly string[] = IN_QUEUE;
