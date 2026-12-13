/** What a vendor's deliveries add up to over a period, worked out from counts the receiving screens already keep. */
export interface VendorCounts {
  /** Posted notes in the period. */
  notes: number;
  /** Lines on those notes. */
  lines: number;
  /** Lines on which something was refused. */
  refusedLines: number;
  /** Notes whose order had a date it was wanted by, and how many of them arrived after it. */
  datedNotes: number;
  lateNotes: number;
  /** The most days any note was late. */
  mostDaysLate: number;
  /** Order lines on those notes' orders that were closed with less received than ordered, and the lines of orders that were closed. */
  shortLines: number;
  closedLines: number;
}

export interface VendorFigures extends VendorCounts {
  refusedPercent: number | null;
  latePercent: number | null;
  shortPercent: number | null;
}

/** A share as a percentage with one decimal; none when there is nothing to divide by, so nothing is shown rather than a stand-in. */
export function percentOf(part: number, whole: number): number | null {
  if (!(whole > 0) || part < 0) return null;
  return Math.round((part / whole) * 1000) / 10;
}

export function figuresOf(c: VendorCounts): VendorFigures {
  return { ...c, refusedPercent: percentOf(c.refusedLines, c.lines), latePercent: percentOf(c.lateNotes, c.datedNotes), shortPercent: percentOf(c.shortLines, c.closedLines) };
}

/** The words for one share on the screen: "3.5% (2 of 57 lines)". Empty when there is nothing to count. */
export function shareWords(percent: number | null, part: number, whole: number, noun: string): string {
  if (percent === null) return '';
  return `${String(percent)}% (${String(part)} of ${String(whole)} ${noun})`;
}

/** The first and last day of a period as typed, checked: both real dates, in order, no longer than three years. */
export function periodProblem(from: string, to: string): string | null {
  const day = /^\d{4}-\d{2}-\d{2}$/;
  if (!day.test(from) || !day.test(to) || Number.isNaN(Date.parse(from)) || Number.isNaN(Date.parse(to))) return 'Choose the first and the last day.';
  if (from > to) return 'The first day comes after the last day.';
  if (Date.parse(to) - Date.parse(from) > 3 * 366 * 86400000) return 'Choose a period of up to three years.';
  return null;
}
