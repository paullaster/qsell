import { describe, expect, it } from 'vitest';
import { checkSchedule, nextDue } from './count-schedule';

describe('a count schedule as typed', () => {
  const today = '2026-12-13';
  it('takes a name, a repeat and a first day, and defaults to a blind count by one person', () => {
    expect(checkSchedule({ name: 'Fast sellers', everyDays: 7 }, today)).toEqual({ ok: true, value: { name: 'Fast sellers', everyDays: 7, nextDueOn: today, velocityClass: null, blind: true, twoPerson: false } });
  });
  it('refuses what cannot be used, in words', () => {
    expect(checkSchedule({ name: '', everyDays: 7 }, today)).toMatchObject({ ok: false });
    expect(checkSchedule({ name: 'x', everyDays: 0 }, today)).toMatchObject({ ok: false, error: 'Counts repeat every 1 to 366 days.' });
    expect(checkSchedule({ name: 'x', everyDays: 7, nextDueOn: '2026-02-30' }, today)).toMatchObject({ ok: false });
    expect(checkSchedule({ name: 'x', everyDays: 7, velocityClass: 'Z' }, today)).toMatchObject({ ok: false });
  });
  it('counts the next day from today', () => {
    expect(nextDue('2026-12-13', 7)).toBe('2026-12-20');
    expect(nextDue('2026-12-28', 7)).toBe('2027-01-04');
  });
});
