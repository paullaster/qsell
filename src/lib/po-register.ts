/**
 * The purchase order register: what a person can ask of the list of orders (find, narrow, sort), read from a request that is never trusted.
 * Pure: the screen, the page of rows and the downloaded files all read the request the same way.
 */

export const PO_SORTS = {
  newest: 'Newest first',
  oldest: 'Oldest first',
  largest: 'Largest value first',
  smallest: 'Smallest value first',
  expected: 'Due soonest',
  vendor: 'Vendor A to Z',
} as const;
export type PoSort = keyof typeof PO_SORTS;
export const isPoSort = (v: unknown): v is PoSort =>
  typeof v === 'string' && Object.hasOwn(PO_SORTS, v);

/** Orders still waiting on someone or something: not received in full, closed or cancelled. */
export const PO_OPEN_STATUSES = [
  'draft',
  'pending_approval',
  'approved',
  'sent',
  'confirmed',
  'amendment_pending',
  'partially_received',
  'partially_invoiced',
] as const;
/** Orders that were sent to the vendor and goods are still due: the ones that can be late. */
export const PO_DUE_STATUSES = [
  'sent',
  'confirmed',
  'approved',
  'partially_received',
  'amendment_pending',
] as const;

export interface PoFilter {
  query: string;
  status: string;
  vendorId: string;
  categoryId: string;
  branchId: string;
  currency: string;
  orderFrom: string;
  orderTo: string;
  expectedFrom: string;
  expectedTo: string;
  /** Smallest and largest order total, as typed digits (no signs or separators). */
  minTotal: string;
  maxTotal: string;
  /** Still open (not received in full, closed or cancelled). */
  openOnly: boolean;
  /** Expected date has passed and goods are still due. */
  lateOnly: boolean;
  /** Only the orders the person wrote. */
  mine: boolean;
  sort: PoSort;
}

export const EMPTY_PO_FILTER: PoFilter = {
  query: '',
  status: '',
  vendorId: '',
  categoryId: '',
  branchId: '',
  currency: '',
  orderFrom: '',
  orderTo: '',
  expectedFrom: '',
  expectedTo: '',
  minTotal: '',
  maxTotal: '',
  openOnly: false,
  lateOnly: false,
  mine: false,
  sort: 'newest',
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const STATUS = /^[a-z_]{1,30}$/;
const CURRENCY = /^[A-Za-z]{3}$/;
const AMOUNT = /^\d{1,12}(\.\d{1,2})?$/;

const text = (v: unknown, max: number): string =>
  typeof v === 'string' ? v.trim().slice(0, max) : '';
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

/** What a request asks for. A value that is not what it should be is dropped, never guessed at; a range the wrong way round is put right. */
export function readPoFilter(raw: unknown): PoFilter {
  const i = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
  const status = text(i.status, 30);
  const currency = text(i.currency, 3).toUpperCase();
  const range = (a: string, b: string): [string, string] =>
    a !== '' && b !== '' && a > b ? [b, a] : [a, b];
  const [orderFrom, orderTo] = range(dayOf(i.orderFrom), dayOf(i.orderTo));
  const [expectedFrom, expectedTo] = range(dayOf(i.expectedFrom), dayOf(i.expectedTo));
  let minTotal = amountOf(i.minTotal);
  let maxTotal = amountOf(i.maxTotal);
  if (minTotal !== '' && maxTotal !== '' && Number(minTotal) > Number(maxTotal))
    [minTotal, maxTotal] = [maxTotal, minTotal];
  return {
    query: text(i.query, 100),
    status: STATUS.test(status) ? status : '',
    vendorId: idOf(i.vendorId),
    categoryId: idOf(i.categoryId),
    branchId: idOf(i.branchId),
    currency: CURRENCY.test(currency) ? currency : '',
    orderFrom,
    orderTo,
    expectedFrom,
    expectedTo,
    minTotal,
    maxTotal,
    openOnly: i.openOnly === true || i.openOnly === 'true',
    lateOnly: i.lateOnly === true || i.lateOnly === 'true',
    mine: i.mine === true || i.mine === 'true',
    sort: isPoSort(i.sort) ? i.sort : 'newest',
  };
}

/** How many of the narrowing choices are in use (the sort and the search box are not counted), for the "Clear" button and the badge. */
export function narrowedBy(f: PoFilter): number {
  const { query: _q, sort: _s, ...rest } = f;
  return Object.values(rest).filter((v) => v !== '' && v !== false).length;
}

export const isUnfiltered = (f: PoFilter): boolean => f.query === '' && narrowedBy(f) === 0;

/** The filter as a query string (for the download links), leaving out what is empty. */
export function poFilterQuery(f: PoFilter): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(f)) {
    if (v === '' || v === false) continue;
    if (k === 'sort' && v === 'newest') continue;
    p.set(k, String(v));
  }
  return p.toString();
}

/** What share of the ordered quantity has come in, from 0 to 100 (cancelled quantity is not owed). Null when nothing is ordered. */
export function receivedShare(ordered: number, cancelled: number, received: number): number | null {
  const owed = ordered - cancelled;
  if (!(owed > 0)) return null;
  return Math.min(100, Math.max(0, Math.round((received / owed) * 100)));
}

/** Whether an order is late: goods are still due and the expected day has passed (days are `YYYY-MM-DD`). */
export const isLate = (status: string, expected: string | null, today: string): boolean =>
  expected !== null && expected < today && (PO_DUE_STATUSES as readonly string[]).includes(status);

const stepState = (i: number, reached: number, finished: boolean): PoStepState => {
  if (i < reached || (i === reached && finished)) return 'done';
  return i === reached ? 'current' : 'next';
};

/** The path an order follows, for the strip on its screen: what is done, where it stands now and what is still to come. */
export const PO_STEPS = [
  'Written',
  'Approved',
  'Sent',
  'Confirmed',
  'Received',
  'Invoiced',
  'Closed',
] as const;
export type PoStepState = 'done' | 'current' | 'next';

/** How far along each step is for a status. A cancelled order has no path to show. */
export function poSteps(
  status: string,
): { label: (typeof PO_STEPS)[number]; state: PoStepState }[] | null {
  if (status === 'cancelled') return null;
  // The step the order has reached (index into PO_STEPS) and whether that step is finished or still going on.
  const at: Record<string, [number, boolean]> = {
    draft: [0, false],
    pending_approval: [0, true],
    approved: [1, true],
    sent: [2, true],
    confirmed: [3, true],
    amendment_pending: [3, true],
    partially_received: [4, false],
    received: [4, true],
    partially_invoiced: [5, false],
    invoiced: [5, true],
    closed: [6, true],
  };
  const [reached, finished] = at[status] ?? [0, false];
  return PO_STEPS.map((label, i) => ({
    label,
    state: stepState(i, reached, finished),
  }));
}

/** What share of the ordered quantity has been invoiced, from 0 to 100, leaving out what was cancelled. */
export const invoicedShare = receivedShare;
