/**
 * The customer list: what a person can ask of it (find, narrow, sort), read from a request that is never trusted. Pure: the screen, the page
 * of rows, the figures and the downloaded files all read the request the same way.
 */

export const CUSTOMER_SORTS = {
  newest: 'Newest first',
  oldest: 'Oldest first',
  name: 'Name A to Z',
  name_desc: 'Name Z to A',
  owing: 'Owing most first',
  limit: 'Highest credit limit first',
  number: 'Customer number',
} as const;
export type CustomerSort = keyof typeof CUSTOMER_SORTS;
export const isCustomerSort = (v: unknown): v is CustomerSort => typeof v === 'string' && Object.hasOwn(CUSTOMER_SORTS, v);

export const ACCOUNT_KINDS = ['credit', 'cash'] as const;
/** What a block stops, as the customer card stores it; `any` is every block, `none` is not blocked at all. */
export const BLOCK_FILTERS = ['none', 'any', 'ship', 'invoice', 'all'] as const;
export const STATUS_FILTERS = ['active', 'inactive'] as const;

export interface CustomerFilter {
  query: string;
  accountType: string;
  blocked: string;
  status: string;
  profileId: string;
  groupId: string;
  /** Opened on or after / on or before this day, `YYYY-MM-DD`. */
  createdFrom: string;
  createdTo: string;
  /** Owes money now. */
  owing: boolean;
  /** Owes more than the credit limit allows. */
  overLimit: boolean;
  sort: CustomerSort;
}

export const EMPTY_CUSTOMER_FILTER: CustomerFilter = {
  query: '',
  accountType: '',
  blocked: '',
  status: '',
  profileId: '',
  groupId: '',
  createdFrom: '',
  createdTo: '',
  owing: false,
  overLimit: false,
  sort: 'newest',
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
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
const idOf = (v: unknown): string => {
  const t = text(v, 40);
  return UUID.test(t) ? t : '';
};
const oneOf = (v: unknown, allowed: readonly string[]): string => {
  const t = text(v, 20);
  return allowed.includes(t) ? t : '';
};
const flag = (v: unknown): boolean => v === true || v === 'true';

/** What a request asks for. A value that is not what it should be is dropped, never guessed at; a range the wrong way round is put right. */
export function readCustomerFilter(raw: unknown): CustomerFilter {
  const i = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
  let createdFrom = dayOf(i.createdFrom);
  let createdTo = dayOf(i.createdTo);
  if (createdFrom !== '' && createdTo !== '' && createdFrom > createdTo) [createdFrom, createdTo] = [createdTo, createdFrom];
  return {
    query: text(i.query, 100),
    accountType: oneOf(i.accountType, ACCOUNT_KINDS),
    blocked: oneOf(i.blocked, BLOCK_FILTERS),
    status: oneOf(i.status, STATUS_FILTERS),
    profileId: idOf(i.profileId),
    groupId: idOf(i.groupId),
    createdFrom,
    createdTo,
    owing: flag(i.owing),
    overLimit: flag(i.overLimit),
    sort: isCustomerSort(i.sort) ? i.sort : 'newest',
  };
}

/** How many narrowing choices are in use (the sort and the search box are not counted), for the badge and "Clear all". */
export function narrowedBy(f: CustomerFilter): number {
  const { query: _q, sort: _s, ...rest } = f;
  return Object.values(rest).filter((v) => v !== '' && v !== false).length;
}

/** The filter as a query string, for the download links, leaving out what is empty. */
export function customerFilterQuery(f: CustomerFilter): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(f)) {
    if (v === '' || v === false) continue;
    if (k === 'sort' && v === 'newest') continue;
    p.set(k, String(v));
  }
  return p.toString();
}

export const ACCOUNT_WORDS: Record<string, string> = { credit: 'Credit', cash: 'Cash' };
export const BLOCK_WORDS: Record<string, string> = {
  none: 'Not blocked',
  any: 'Blocked',
  ship: 'Cannot be delivered to',
  invoice: 'Cannot be invoiced',
  all: 'Blocked from everything',
};

/** What the customer card's own block stores, in the words of what it stops. Empty when nothing is blocked. */
export const blockedWords = (blocked: string): string => (blocked === 'none' ? '' : (BLOCK_WORDS[blocked] ?? blocked));

/** Whether a credit customer owes more than their limit. A cash customer has no limit, so is never over it. */
export const isOverLimit = (accountType: string, balance: number, creditLimit: number): boolean => accountType === 'credit' && balance > creditLimit + 0.005;

/** The steps that can be taken on several customers at once, and the permission each needs. */
export const BULK_STEPS = {
  block: { words: 'blocked', needs: 'customers:update' },
  unblock: { words: 'unblocked', needs: 'customers:update' },
  deactivate: { words: 'made inactive', needs: 'customers:update' },
  activate: { words: 'made active', needs: 'customers:update' },
  add_to_group: { words: 'added to the group', needs: 'pricing:manage' },
} as const;
export type CustomerBulkStep = keyof typeof BULK_STEPS;
export const isBulkStep = (v: unknown): v is CustomerBulkStep => typeof v === 'string' && Object.hasOwn(BULK_STEPS, v);

/** What a block can be set to by the bulk step. */
export const BLOCK_CHOICES = [
  { id: 'ship', label: 'No deliveries' },
  { id: 'invoice', label: 'No invoices' },
  { id: 'all', label: 'Everything' },
] as const;

/** The most customers one step takes, so a request stays short; the person ticks fewer, or does it again. */
export const BULK_MAX = 200;
/** The most customers one downloaded file holds; a longer list is narrowed first, never cut quietly. */
export const CUSTOMER_EXPORT_MAX = 50_000;
