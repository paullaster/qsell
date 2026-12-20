/**
 * The petty cash float register: what a person can ask of the list of floats (find, narrow, sort), read from a request that is never
 * trusted. Pure: the screen, the page of rows and the downloaded files all read the request the same way.
 */

export const FLOAT_SORTS = {
  newest: 'Newest first',
  oldest: 'Oldest first',
  name: 'Name A to Z',
  lowest: 'Least cash first',
  highest: 'Most cash first',
} as const;
export type FloatSort = keyof typeof FLOAT_SORTS;
export const isFloatSort = (v: unknown): v is FloatSort => typeof v === 'string' && Object.hasOwn(FLOAT_SORTS, v);

export const FLOAT_STATES = {
  on: 'In use',
  off: 'Switched off',
} as const;
export type FloatState = keyof typeof FLOAT_STATES;
const isFloatState = (v: unknown): v is FloatState => typeof v === 'string' && Object.hasOwn(FLOAT_STATES, v);

export interface FloatFilter {
  query: string;
  /** In use or switched off; empty for both. */
  state: '' | FloatState;
  custodianId: string;
  currency: string;
  /** The least and the most cash a float holds, as typed digits (no signs or separators). */
  minCash: string;
  maxCash: string;
  /** Floats whose cash has fallen below their minimum. */
  lowOnly: boolean;
  /** Floats with cash-outs paid that no top-up has covered yet. */
  needsTopUp: boolean;
  /** Only the floats the person looks after. */
  mine: boolean;
  sort: FloatSort;
}

export const EMPTY_FLOAT_FILTER: FloatFilter = {
  query: '',
  state: '',
  custodianId: '',
  currency: '',
  minCash: '',
  maxCash: '',
  lowOnly: false,
  needsTopUp: false,
  mine: false,
  sort: 'newest',
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CURRENCY = /^[A-Za-z]{3}$/;
const AMOUNT = /^\d{1,12}(\.\d{1,2})?$/;

const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const idOf = (v: unknown): string => {
  const t = text(v, 40);
  return UUID.test(t) ? t : '';
};
const amountOf = (v: unknown): string => {
  const t = text(v, 16).replace(/,/g, '');
  return AMOUNT.test(t) ? t : '';
};

/** What a request asks for. A value that is not what it should be is dropped, never guessed at; a range the wrong way round is put right. */
export function readFloatFilter(raw: unknown): FloatFilter {
  const i = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
  const currency = text(i.currency, 3).toUpperCase();
  let minCash = amountOf(i.minCash);
  let maxCash = amountOf(i.maxCash);
  if (minCash !== '' && maxCash !== '' && Number(minCash) > Number(maxCash)) [minCash, maxCash] = [maxCash, minCash];
  return {
    query: text(i.query, 100),
    state: isFloatState(i.state) ? i.state : '',
    custodianId: idOf(i.custodianId),
    currency: CURRENCY.test(currency) ? currency : '',
    minCash,
    maxCash,
    lowOnly: i.lowOnly === true || i.lowOnly === 'true',
    needsTopUp: i.needsTopUp === true || i.needsTopUp === 'true',
    mine: i.mine === true || i.mine === 'true',
    sort: isFloatSort(i.sort) ? i.sort : 'newest',
  };
}

/** How many of the narrowing choices are in use (the sort and the search box are not counted), for the "Clear" button and the badge. */
export function floatsNarrowedBy(f: FloatFilter): number {
  const { query: _q, sort: _s, ...rest } = f;
  return Object.values(rest).filter((v) => v !== '' && v !== false).length;
}

export const floatsUnfiltered = (f: FloatFilter): boolean => f.query === '' && floatsNarrowedBy(f) === 0;

/** The filter as a query string (for the download links), leaving out what is empty. */
export function floatFilterQuery(f: FloatFilter): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(f)) {
    if (v === '' || v === false) continue;
    if (k === 'sort' && v === 'newest') continue;
    p.set(k, String(v));
  }
  return p.toString();
}
