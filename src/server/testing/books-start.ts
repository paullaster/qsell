/**
 * The day a test company's books start: the first of the month three months before today (business day, Nairobi), so today is
 * always inside the first year of periods and a test never depends on the calendar year it happens to run in.
 */
export function booksStart(now: Date = new Date(), monthsBack = 3): string {
  const [year, month] = now.toLocaleDateString('en-CA', { timeZone: 'Africa/Nairobi' }).split('-').map(Number);
  const first = new Date(Date.UTC(year, month - 1 - monthsBack, 1));
  return first.toISOString().slice(0, 10);
}

/** The day `days` after a `YYYY-MM-DD` day. */
export function daysAfter(day: string, days: number): Date {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000);
}
