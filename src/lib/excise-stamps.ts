/** Excise or duty stamps come in ranges of serial numbers. Pure rules for a range written on a delivery and for counting stamps off it. */

export interface StampRangeForm {
  prefix: string;
  from: string;
  to: string;
}

export interface CheckedRange {
  prefix: string;
  from: number;
  to: number;
}

const PREFIX = /^[A-Za-z0-9]{0,10}$/;
const SERIAL = /^\d{1,15}$/;

export const rangeSize = (r: { from: number; to: number }): number => r.to - r.from + 1;

export function checkRange(r: StampRangeForm): { ok: true; range: CheckedRange } | { ok: false; error: string } {
  const prefix = r.prefix.trim().toUpperCase();
  if (!PREFIX.test(prefix)) return { ok: false, error: 'A stamp series is up to 10 letters or digits, like KRA or A12.' };
  if (!SERIAL.test(r.from.trim()) || !SERIAL.test(r.to.trim())) return { ok: false, error: 'Write the first and last serial number of the stamps, digits only.' };
  const from = Number(r.from);
  const to = Number(r.to);
  if (to < from) return { ok: false, error: 'The last serial number is before the first.' };
  return { ok: true, range: { prefix, from, to } };
}

export const overlaps = (a: CheckedRange, b: CheckedRange): boolean => a.prefix === b.prefix && a.from <= b.to && b.from <= a.to;

/** The words for a range: "KRA 1000 to 1099 (100 stamps)". */
export function rangeWords(r: CheckedRange): string {
  const n = rangeSize(r);
  return `${r.prefix === '' ? '' : `${r.prefix} `}${String(r.from)} to ${String(r.to)} (${String(n)} ${n === 1 ? 'stamp' : 'stamps'})`;
}

/** Whether a count of stamps used or destroyed fits what is left on the range. */
export function countProblem(size: number, used: number, destroyed: number, addUsed: number, addDestroyed: number): string | null {
  if (!Number.isInteger(addUsed) || !Number.isInteger(addDestroyed) || addUsed < 0 || addDestroyed < 0) return 'Counts are whole numbers, 0 or more.';
  if (addUsed + addDestroyed === 0) return 'Say how many stamps were used or destroyed.';
  const left = size - used - destroyed;
  if (addUsed + addDestroyed > left) return left === 0 ? 'Every stamp of this range is already accounted for.' : `Only ${String(left)} ${left === 1 ? 'stamp is' : 'stamps are'} left on this range.`;
  return null;
}
