/** Cycle count schedules: checking what a person typed, and working out the next day a count is due. Pure. Dates are days in the business time zone. */

import { parseDay } from '@/lib/lots';

export interface CheckedSchedule {
  name: string;
  everyDays: number;
  nextDueOn: string;
  velocityClass: 'A' | 'B' | 'C' | null;
  blind: boolean;
  twoPerson: boolean;
}

export function checkSchedule(input: { name?: unknown; everyDays?: unknown; nextDueOn?: unknown; velocityClass?: unknown; blind?: unknown; twoPerson?: unknown }, today: string): { ok: true; value: CheckedSchedule } | { ok: false; error: string } {
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  if (name === '' || name.length > 80) return { ok: false, error: 'Give the schedule a name of up to 80 characters.' };
  const every = Number(input.everyDays);
  if (!Number.isInteger(every) || every < 1 || every > 366) return { ok: false, error: 'Counts repeat every 1 to 366 days.' };
  const first = typeof input.nextDueOn === 'string' && input.nextDueOn !== '' ? input.nextDueOn : today;
  if (parseDay(first) === null) return { ok: false, error: 'Choose a real day for the first count.' };
  const speed = input.velocityClass === undefined || input.velocityClass === null || input.velocityClass === '' ? null : input.velocityClass;
  if (speed !== null && speed !== 'A' && speed !== 'B' && speed !== 'C') return { ok: false, error: 'Sales speed is A, B or C.' };
  if (input.blind !== undefined && typeof input.blind !== 'boolean') return { ok: false, error: 'Say whether the count is blind.' };
  if (input.twoPerson !== undefined && typeof input.twoPerson !== 'boolean') return { ok: false, error: 'Say whether two people count.' };
  return { ok: true, value: { name, everyDays: every, nextDueOn: first, velocityClass: speed, blind: input.blind !== false, twoPerson: input.twoPerson === true } };
}

/** The next day a schedule is due: counted from today, not from the day it was missed, so a late count does not make a pile of catch-up counts. */
export function nextDue(today: string, everyDays: number): string {
  const t = parseDay(today);
  if (t === null) return today;
  return new Date(t + everyDays * 86_400_000).toISOString().slice(0, 10);
}
