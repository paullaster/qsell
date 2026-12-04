/**
 * Batches (lots) and expiry dates: the rules that need no database. Dates are days in the business time zone, written `YYYY-MM-DD`,
 * never instants. Design: docs/architecture/bins-and-putaway.md §8.
 */

export const TRACKING_KINDS = ['none', 'lot', 'lot_expiry'] as const;
export type TrackingKind = (typeof TRACKING_KINDS)[number];
export const isTrackingKind = (v: unknown): v is TrackingKind =>
  typeof v === 'string' && (TRACKING_KINDS as readonly string[]).includes(v);

export const TRACKING_WORDS: Record<TrackingKind, string> = {
  none: 'Not followed by batch',
  lot: 'By batch',
  lot_expiry: 'By batch and expiry date',
};

export const LOT_STATES = ['ok', 'hold', 'recalled', 'expired'] as const;
export type LotState = (typeof LOT_STATES)[number];
export const isLotState = (v: unknown): v is LotState =>
  typeof v === 'string' && (LOT_STATES as readonly string[]).includes(v);

export const LOT_STATE_WORDS: Record<LotState, string> = {
  ok: 'Good',
  hold: 'On hold',
  recalled: 'Recalled',
  expired: 'Expired',
};

/** Stock in a batch in any state but this one cannot be sold. */
export const SELLABLE_LOT_STATE: LotState = 'ok';

export const DEFAULT_NEAR_EXPIRY_DAYS = 30;

const DAY = 86_400_000;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** A real calendar day written `YYYY-MM-DD`, or null. */
export function parseDay(value: unknown): number | null {
  if (typeof value !== 'string') return null;
  const m = DATE.exec(value);
  if (m === null) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const at = Date.UTC(y, mo - 1, d);
  const back = new Date(at);
  return back.getUTCFullYear() === y && back.getUTCMonth() === mo - 1 && back.getUTCDate() === d
    ? at
    : null;
}

const format = (at: number): string => new Date(at).toISOString().slice(0, 10);

/** Whole days from `today` to the expiry day: negative once it has passed, zero on the day itself. */
export function daysToExpiry(expiresOn: string, today: string): number | null {
  const e = parseDay(expiresOn);
  const t = parseDay(today);
  return e === null || t === null ? null : Math.round((e - t) / DAY);
}

/** Stock is expired the day after its expiry date, so it can still be sold on the day itself. */
export const isExpired = (expiresOn: string | null, today: string): boolean =>
  expiresOn !== null && (daysToExpiry(expiresOn, today) ?? 0) < 0;

export type ExpiryBand = 'none' | 'ok' | 'near' | 'expired';

export function expiryBand(
  expiresOn: string | null,
  today: string,
  nearDays: number | null = null,
): ExpiryBand {
  if (expiresOn === null) return 'none';
  const left = daysToExpiry(expiresOn, today);
  if (left === null) return 'none';
  if (left < 0) return 'expired';
  return left <= (nearDays ?? DEFAULT_NEAR_EXPIRY_DAYS) ? 'near' : 'ok';
}

/** The expiry day for something made on this day that keeps this many days. */
export function suggestExpiry(manufacturedOn: string, shelfLifeDays: number | null): string | null {
  const made = parseDay(manufacturedOn);
  if (made === null || shelfLifeDays === null || shelfLifeDays <= 0) return null;
  return format(made + shelfLifeDays * DAY);
}

export interface LotInput {
  code: unknown;
  manufacturedOn?: unknown;
  expiresOn?: unknown;
  supplierLot?: unknown;
}

export interface CheckedLot {
  code: string;
  manufacturedOn: string | null;
  expiresOn: string | null;
  supplierLot: string | null;
}

const LOT_CODE = /^[A-Za-z0-9][A-Za-z0-9 ._/-]{0,39}$/;

const day = (
  value: unknown,
  what: string,
): { ok: true; day: string | null } | { ok: false; error: string } => {
  if (value === undefined || value === null || value === '') return { ok: true, day: null };
  return parseDay(value) === null
    ? {
        ok: false,
        error: `${what} is not a date. Write it as year-month-day, for example 2027-03-12.`,
      }
    : { ok: true, day: value as string };
};

/**
 * Checks a batch as typed at receiving. A product followed by expiry date needs one, and if only the day it was made is given and the
 * product has a shelf life, the expiry day is filled in from it.
 */
export function checkLot(
  input: LotInput,
  product: { tracking: TrackingKind; shelfLifeDays: number | null },
): { ok: true; lot: CheckedLot } | { ok: false; error: string } {
  const code = typeof input.code === 'string' ? input.code.trim().replace(/\s+/g, ' ') : '';
  if (!LOT_CODE.test(code))
    return {
      ok: false,
      error:
        'The batch number is 1 to 40 letters, digits, spaces, dots, dashes or slashes, starting with a letter or digit.',
    };
  const made = day(input.manufacturedOn, 'The day it was made');
  if (!made.ok) return made;
  const given = day(input.expiresOn, 'The expiry date');
  if (!given.ok) return given;
  const expiresOn =
    given.day ?? (made.day === null ? null : suggestExpiry(made.day, product.shelfLifeDays));
  if (product.tracking === 'lot_expiry' && expiresOn === null)
    return {
      ok: false,
      error: 'This product is followed by expiry date. Enter the expiry date of the batch.',
    };
  if (
    made.day !== null &&
    expiresOn !== null &&
    (parseDay(expiresOn) ?? 0) < (parseDay(made.day) ?? 0)
  )
    return { ok: false, error: 'The expiry date is before the day it was made.' };
  const supplierLot =
    typeof input.supplierLot === 'string' && input.supplierLot.trim() !== ''
      ? input.supplierLot.trim().slice(0, 60)
      : null;
  return { ok: true, lot: { code, manufacturedOn: made.day, expiresOn, supplierLot } };
}

/** Which states a batch may move to from where it is. Expired is set by the system only, and an expired batch stays expired. */
export function canChangeState(
  from: LotState,
  to: LotState,
): { ok: true } | { ok: false; error: string } {
  if (from === to)
    return { ok: false, error: `The batch is already ${LOT_STATE_WORDS[from].toLowerCase()}.` };
  if (to === 'expired')
    return { ok: false, error: 'A batch becomes expired by itself when its date passes.' };
  if (from === 'expired')
    return { ok: false, error: 'An expired batch stays expired. Write the stock off instead.' };
  if (from === 'recalled' && to === 'ok')
    return {
      ok: false,
      error:
        'A recalled batch cannot go back on sale. Put it on hold first if it has been cleared.',
    };
  return { ok: true };
}
