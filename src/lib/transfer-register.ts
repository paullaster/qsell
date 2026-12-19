/** What a person can ask of the list of stock transfers, read from a request that is never trusted. Pure: the screen, the page and the files read it the same way. */

export const TRANSFER_SORTS = {
  newest: 'Newest raised first',
  oldest: 'Oldest raised first',
  sent: 'Most recently sent first',
  longest: 'Longest on its way first',
  products: 'Most products first',
} as const;
export type TransferSort = keyof typeof TRANSFER_SORTS;
export const isTransferSort = (v: unknown): v is TransferSort => typeof v === 'string' && Object.hasOwn(TRANSFER_SORTS, v);

/** A transfer still on its way for more than this many days is late. */
export const LATE_DAYS = 7;

export interface TransferFilter {
  query: string;
  state: string;
  fromId: string;
  toId: string;
  productId: string;
  raisedFrom: string;
  raisedTo: string;
  sentFrom: string;
  sentTo: string;
  receivedFrom: string;
  receivedTo: string;
  /** Asked for and waiting to be sent. */
  waitingOnly: boolean;
  /** Sent and not yet fully received. */
  onItsWayOnly: boolean;
  /** On its way for longer than {@link LATE_DAYS} days. */
  lateOnly: boolean;
  mine: boolean;
  sort: TransferSort;
}

export const EMPTY_TRANSFER_FILTER: TransferFilter = {
  query: '',
  state: '',
  fromId: '',
  toId: '',
  productId: '',
  raisedFrom: '',
  raisedTo: '',
  sentFrom: '',
  sentTo: '',
  receivedFrom: '',
  receivedTo: '',
  waitingOnly: false,
  onItsWayOnly: false,
  lateOnly: false,
  mine: false,
  sort: 'newest',
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STATES = ['draft', 'requested', 'approved', 'shipped', 'partly_received', 'received', 'closed', 'cancelled'];
const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const dayOf = (v: unknown): string => {
  const t = text(v, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(t)) return '';
  const d = new Date(`${t}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(t) ? t : '';
};
const idOf = (v: unknown): string => {
  const t = text(v, 40);
  return UUID.test(t) ? t : '';
};
/** A product id is text, not a uuid: only its shape is checked here, the company is checked by the query. */
const productOf = (v: unknown): string => {
  const t = text(v, 100);
  return /^[\w.-]+$/.test(t) ? t : '';
};
const range = (a: unknown, b: unknown): [string, string] => {
  const [from, to] = [dayOf(a), dayOf(b)];
  return from !== '' && to !== '' && from > to ? [to, from] : [from, to];
};

export function readTransferFilter(raw: unknown): TransferFilter {
  const i = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
  const state = text(i.state, 20);
  const [raisedFrom, raisedTo] = range(i.raisedFrom, i.raisedTo);
  const [sentFrom, sentTo] = range(i.sentFrom, i.sentTo);
  const [receivedFrom, receivedTo] = range(i.receivedFrom, i.receivedTo);
  const flag = (v: unknown) => v === true || v === 'true';
  return {
    query: text(i.query, 100),
    state: STATES.includes(state) ? state : '',
    fromId: idOf(i.fromId),
    toId: idOf(i.toId),
    productId: productOf(i.productId),
    raisedFrom,
    raisedTo,
    sentFrom,
    sentTo,
    receivedFrom,
    receivedTo,
    waitingOnly: flag(i.waitingOnly),
    onItsWayOnly: flag(i.onItsWayOnly),
    lateOnly: flag(i.lateOnly),
    mine: flag(i.mine),
    sort: isTransferSort(i.sort) ? i.sort : 'newest',
  };
}

/** How many narrowing choices are in use (not the search box, not the order). */
export function transferNarrowedBy(f: TransferFilter): number {
  const { query: _q, sort: _s, ...rest } = f;
  return Object.values(rest).filter((v) => v !== '' && v !== false).length;
}

/** The filter as an address query, so a file download gives exactly what the list shows. */
export function transferFilterQuery(f: TransferFilter): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(f)) {
    if (v === '' || v === false || (k === 'sort' && v === 'newest')) continue;
    p.set(k, String(v));
  }
  return p.toString();
}
