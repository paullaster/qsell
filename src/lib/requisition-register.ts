/** What a person can ask of the list of purchase requisitions, read from a request that is never trusted. Pure: the screen, the page and the files read it the same way. */

export const REQ_SORTS = {
  newest: 'Newest first',
  oldest: 'Oldest first',
  largest: 'Largest value first',
  smallest: 'Smallest value first',
  needed: 'Needed soonest',
} as const;
export type ReqSort = keyof typeof REQ_SORTS;
export const isReqSort = (v: unknown): v is ReqSort =>
  typeof v === 'string' && Object.hasOwn(REQ_SORTS, v);

/** Requisitions still on their way: written, waiting for a decision, or approved and not yet turned into a document. */
export const REQ_OPEN = ['draft', 'submitted', 'approved'] as const;

export interface ReqFilter {
  query: string;
  status: string;
  categoryId: string;
  branchId: string;
  currency: string;
  neededFrom: string;
  neededTo: string;
  minTotal: string;
  maxTotal: string;
  openOnly: boolean;
  /** The day it is needed by has passed and it has not become a document. */
  overdueOnly: boolean;
  mine: boolean;
  sort: ReqSort;
}

export const EMPTY_REQ_FILTER: ReqFilter = {
  query: '',
  status: '',
  categoryId: '',
  branchId: '',
  currency: '',
  neededFrom: '',
  neededTo: '',
  minTotal: '',
  maxTotal: '',
  openOnly: false,
  overdueOnly: false,
  mine: false,
  sort: 'newest',
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STATUSES = ['draft', 'submitted', 'approved', 'rejected', 'converted', 'cancelled'];
const text = (v: unknown, max: number): string =>
  typeof v === 'string' ? v.trim().slice(0, max) : '';
const dayOf = (v: unknown): string => {
  const t = text(v, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(t)) return '';
  const d = new Date(`${t}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(t) ? t : '';
};
const amountOf = (v: unknown): string => {
  const t = text(v, 16).replace(/,/g, '');
  return /^\d{1,12}(\.\d{1,2})?$/.test(t) ? t : '';
};
const idOf = (v: unknown): string => {
  const t = text(v, 40);
  return UUID.test(t) ? t : '';
};

export function readReqFilter(raw: unknown): ReqFilter {
  const i = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
  const status = text(i.status, 20);
  const currency = text(i.currency, 3).toUpperCase();
  let [neededFrom, neededTo] = [dayOf(i.neededFrom), dayOf(i.neededTo)];
  if (neededFrom !== '' && neededTo !== '' && neededFrom > neededTo)
    [neededFrom, neededTo] = [neededTo, neededFrom];
  let [minTotal, maxTotal] = [amountOf(i.minTotal), amountOf(i.maxTotal)];
  if (minTotal !== '' && maxTotal !== '' && Number(minTotal) > Number(maxTotal))
    [minTotal, maxTotal] = [maxTotal, minTotal];
  const flag = (v: unknown) => v === true || v === 'true';
  return {
    query: text(i.query, 100),
    status: STATUSES.includes(status) ? status : '',
    categoryId: idOf(i.categoryId),
    branchId: idOf(i.branchId),
    currency: /^[A-Z]{3}$/.test(currency) ? currency : '',
    neededFrom,
    neededTo,
    minTotal,
    maxTotal,
    openOnly: flag(i.openOnly),
    overdueOnly: flag(i.overdueOnly),
    mine: flag(i.mine),
    sort: isReqSort(i.sort) ? i.sort : 'newest',
  };
}

export function reqNarrowedBy(f: ReqFilter): number {
  const { query: _q, sort: _s, ...rest } = f;
  return Object.values(rest).filter((v) => v !== '' && v !== false).length;
}

export function reqFilterQuery(f: ReqFilter): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(f)) {
    if (v === '' || v === false || (k === 'sort' && v === 'newest')) continue;
    p.set(k, String(v));
  }
  return p.toString();
}

/** Whether a requisition is overdue: it is still on its way and the day it was needed by has passed. */
export const isOverdue = (status: string, neededBy: string | null, today: string): boolean =>
  neededBy !== null && neededBy < today && (REQ_OPEN as readonly string[]).includes(status);
