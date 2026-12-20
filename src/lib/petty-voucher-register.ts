/**
 * The petty cash cash-out register: what a person can ask of the list of cash-outs (find, narrow, sort), read from a request that is never
 * trusted. Pure: the screen, the page of rows and the downloaded files all read the request the same way.
 */
import { PETTY_STATUS } from './petty-cash';

export const VOUCHER_SORTS = {
  newest: 'Newest first',
  oldest: 'Oldest first',
  largest: 'Largest first',
  smallest: 'Smallest first',
  payee: 'Paid to A to Z',
} as const;
export type VoucherSort = keyof typeof VOUCHER_SORTS;
export const isVoucherSort = (v: unknown): v is VoucherSort => typeof v === 'string' && Object.hasOwn(VOUCHER_SORTS, v);

export const VOUCHER_KINDS = {
  expense: 'An expense',
  vendor_invoice: 'A small vendor invoice',
} as const;
export type VoucherKind = keyof typeof VOUCHER_KINDS;
const isKind = (v: unknown): v is VoucherKind => typeof v === 'string' && Object.hasOwn(VOUCHER_KINDS, v);
const isStatus = (v: unknown): v is keyof typeof PETTY_STATUS => typeof v === 'string' && Object.hasOwn(PETTY_STATUS, v);

export interface VoucherFilter {
  query: string;
  status: '' | keyof typeof PETTY_STATUS;
  kind: '' | VoucherKind;
  floatId: string;
  /** The days the cash-out was written between, as `YYYY-MM-DD`. */
  writtenFrom: string;
  writtenTo: string;
  /** The least and the most a cash-out is for, as typed digits (no signs or separators). */
  minAmount: string;
  maxAmount: string;
  /** Only the cash-outs the person wrote. */
  mine: boolean;
  sort: VoucherSort;
}

export const EMPTY_VOUCHER_FILTER: VoucherFilter = {
  query: '',
  status: '',
  kind: '',
  floatId: '',
  writtenFrom: '',
  writtenTo: '',
  minAmount: '',
  maxAmount: '',
  mine: false,
  sort: 'newest',
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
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

/** What a request asks for. A value that is not what it should be is dropped, never guessed at; a range the wrong way round is put right. */
export function readVoucherFilter(raw: unknown): VoucherFilter {
  const i = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
  let writtenFrom = dayOf(i.writtenFrom);
  let writtenTo = dayOf(i.writtenTo);
  if (writtenFrom !== '' && writtenTo !== '' && writtenFrom > writtenTo) [writtenFrom, writtenTo] = [writtenTo, writtenFrom];
  let minAmount = amountOf(i.minAmount);
  let maxAmount = amountOf(i.maxAmount);
  if (minAmount !== '' && maxAmount !== '' && Number(minAmount) > Number(maxAmount)) [minAmount, maxAmount] = [maxAmount, minAmount];
  return {
    query: text(i.query, 100),
    status: isStatus(i.status) ? i.status : '',
    kind: isKind(i.kind) ? i.kind : '',
    floatId: idOf(i.floatId),
    writtenFrom,
    writtenTo,
    minAmount,
    maxAmount,
    mine: i.mine === true || i.mine === 'true',
    sort: isVoucherSort(i.sort) ? i.sort : 'newest',
  };
}

/** How many of the narrowing choices are in use (the sort and the search box are not counted), for the "Clear" button and the badge. */
export function vouchersNarrowedBy(f: VoucherFilter): number {
  const { query: _q, sort: _s, ...rest } = f;
  return Object.values(rest).filter((v) => v !== '' && v !== false).length;
}

export const vouchersUnfiltered = (f: VoucherFilter): boolean => f.query === '' && vouchersNarrowedBy(f) === 0;

/** The filter as a query string (for the download links), leaving out what is empty. */
export function voucherFilterQuery(f: VoucherFilter): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(f)) {
    if (v === '' || v === false) continue;
    if (k === 'sort' && v === 'newest') continue;
    p.set(k, String(v));
  }
  return p.toString();
}
