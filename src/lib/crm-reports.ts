import type { Checked } from '@/lib/crm';

export interface PeriodDays {
  from: string;
  to: string;
}

const real = (day: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(day) && new Date(`${day}T00:00:00Z`).toISOString().slice(0, 10) === day;
const MS_DAY = 86_400_000;
/** The longest stretch one report reads, so one request cannot sweep years of records. */
export const MAX_REPORT_DAYS = 400;

export const addDays = (day: string, days: number): string => new Date(new Date(`${day}T00:00:00Z`).getTime() + days * MS_DAY).toISOString().slice(0, 10);

/** The days asked for, or the 30 days up to today when none were given. */
export function readPeriod(raw: unknown, today: string): Checked<PeriodDays> {
  const i = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
  const from = typeof i.from === 'string' ? i.from.trim() : '';
  const to = typeof i.to === 'string' ? i.to.trim() : '';
  if (from === '' && to === '') return { ok: true, value: { from: addDays(today, -29), to: today } };
  if (!real(from) || !real(to)) return { ok: false, error: 'Choose both days of the period.' };
  if (from > to) return { ok: false, error: 'The first day is after the last day.' };
  if ((new Date(`${to}T00:00:00Z`).getTime() - new Date(`${from}T00:00:00Z`).getTime()) / MS_DAY >= MAX_REPORT_DAYS) return { ok: false, error: `A report covers at most ${String(MAX_REPORT_DAYS)} days. Choose a shorter period.` };
  return { ok: true, value: { from, to } };
}

/** What a share is, as a whole percent, or nothing when there is nothing to divide. */
export const percentOf = (part: number, whole: number): number | null => (whole === 0 ? null : Math.round((part / whole) * 100));
