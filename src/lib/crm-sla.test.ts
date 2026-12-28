import { describe, expect, it } from 'vitest';
import { addBusinessSeconds, businessSecondsBetween, matchPolicy, readClock, readEscalation, readHours, readPolicy, readTarget, type CalendarShape } from './crm-sla';

const TZ = 'Africa/Nairobi'; // UTC+3, no daylight saving
const weekdays = [1, 2, 3, 4, 5].map((weekday) => ({ weekday, from: 8 * 60, to: 17 * 60 }));
const office: CalendarShape = { alwaysOpen: false, hours: weekdays, holidays: [] };
/** A Nairobi wall-clock time as an instant. 2027-03-01 is a Monday. */
const at = (day: string, time: string): number => Date.parse(`${day}T${time}:00+03:00`);

describe('working time', () => {
  it('counts only the hours inside the working windows', () => {
    expect(businessSecondsBetween(office, at('2027-03-01', '07:00'), at('2027-03-01', '09:00'), TZ)).toBe(3600);
    expect(businessSecondsBetween(office, at('2027-03-01', '16:00'), at('2027-03-01', '18:00'), TZ)).toBe(3600);
    expect(businessSecondsBetween(office, at('2027-03-01', '08:00'), at('2027-03-01', '17:00'), TZ)).toBe(9 * 3600);
  });
  it('skips nights, weekends and holidays', () => {
    expect(businessSecondsBetween(office, at('2027-03-01', '16:00'), at('2027-03-02', '09:00'), TZ)).toBe(2 * 3600);
    expect(businessSecondsBetween(office, at('2027-03-05', '16:00'), at('2027-03-08', '09:00'), TZ)).toBe(2 * 3600);
    const withHoliday = { ...office, holidays: ['2027-03-02'] };
    expect(businessSecondsBetween(withHoliday, at('2027-03-01', '16:00'), at('2027-03-03', '09:00'), TZ)).toBe(2 * 3600);
  });
  it('counts every second for a calendar that is always open, and a window split in two days', () => {
    expect(businessSecondsBetween({ alwaysOpen: true, hours: [], holidays: [] }, at('2027-03-06', '22:00'), at('2027-03-07', '02:00'), TZ)).toBe(4 * 3600);
    const split: CalendarShape = { alwaysOpen: false, holidays: [], hours: [{ weekday: 1, from: 8 * 60, to: 12 * 60 }, { weekday: 1, from: 13 * 60, to: 17 * 60 }] };
    expect(businessSecondsBetween(split, at('2027-03-01', '07:00'), at('2027-03-01', '18:00'), TZ)).toBe(8 * 3600);
  });
  it('finds the instant a number of working seconds from now, across a night and a weekend', () => {
    expect(addBusinessSeconds(office, at('2027-03-01', '16:00'), 2 * 3600, TZ)).toBe(at('2027-03-02', '09:00'));
    expect(addBusinessSeconds(office, at('2027-03-05', '16:30'), 3600, TZ)).toBe(at('2027-03-08', '08:30'));
    expect(addBusinessSeconds(office, at('2027-03-06', '10:00'), 600, TZ)).toBe(at('2027-03-08', '08:10'));
    expect(addBusinessSeconds({ alwaysOpen: false, hours: [], holidays: [] }, at('2027-03-01', '10:00'), 60, TZ)).toBeNull();
  });
  it('agrees with itself: adding the time between two instants lands on the later one', () => {
    const from = at('2027-03-01', '10:15');
    const to = at('2027-03-04', '15:40');
    const seconds = businessSecondsBetween(office, from, to, TZ);
    expect(addBusinessSeconds(office, from, seconds, TZ)).toBe(to);
  });
  it('works in a zone with daylight saving, counting the real wall-clock hours', () => {
    const london: CalendarShape = { alwaysOpen: false, holidays: [], hours: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ weekday, from: 0, to: 24 * 60 })) };
    // Clocks go forward on 2027-03-28 at 01:00: that Sunday has 23 hours.
    const from = Date.parse('2027-03-28T00:00:00+00:00');
    const to = Date.parse('2027-03-29T00:00:00+01:00');
    expect(businessSecondsBetween(london, from, to, 'Europe/London')).toBe(23 * 3600);
  });
});

describe('a clock', () => {
  const base = { state: 'running' as const, elapsedSeconds: 0, runStartedAt: new Date(at('2027-03-01', '09:00')), targetSeconds: 4 * 3600, warnPercent: 75, metElapsedSeconds: null };
  it('is fine, then warned, then breached, as working time passes', () => {
    expect(readClock(base, new Date(at('2027-03-01', '10:00')), office, TZ)).toMatchObject({ look: 'ok', percent: 25 });
    expect(readClock(base, new Date(at('2027-03-01', '12:30')), office, TZ)).toMatchObject({ look: 'warned', percent: 87 });
    expect(readClock(base, new Date(at('2027-03-01', '13:00')), office, TZ)).toMatchObject({ look: 'breached', percent: 100 });
  });
  it('says when it falls due, in working time, and stops counting while paused', () => {
    expect(readClock(base, new Date(at('2027-03-01', '15:00')), office, TZ).dueAt).toBeNull();
    const early = readClock(base, new Date(at('2027-03-01', '10:00')), office, TZ);
    expect(early.dueAt?.getTime()).toBe(at('2027-03-01', '13:00'));
    const paused = readClock({ ...base, state: 'paused', elapsedSeconds: 3600, runStartedAt: null }, new Date(at('2027-03-05', '12:00')), office, TZ);
    expect(paused).toMatchObject({ look: 'paused', elapsedSeconds: 3600, dueAt: null });
  });
  it('keeps what it took once met, and tells on time from late', () => {
    expect(readClock({ ...base, state: 'met', runStartedAt: null, metElapsedSeconds: 3600 }, new Date(), office, TZ).look).toBe('met');
    expect(readClock({ ...base, state: 'met', runStartedAt: null, metElapsedSeconds: 5 * 3600 }, new Date(), office, TZ).look).toBe('met_late');
  });
});

describe('matchPolicy', () => {
  const p = (id: string, priorityId: string | null, typeId: string | null, rank = 100, isActive = true) => ({ id, priorityId, typeId, rank, isActive });
  it('prefers the policy that names more of the case, then the lower rank, and skips ones not in use', () => {
    const list = [p('any', null, null), p('high', 'H', null), p('high-damaged', 'H', 'D'), p('stopped', 'H', 'D', 1, false)];
    expect(matchPolicy(list, { priorityId: 'H', typeId: 'D' })?.id).toBe('high-damaged');
    expect(matchPolicy(list, { priorityId: 'H', typeId: 'Q' })?.id).toBe('high');
    expect(matchPolicy(list, { priorityId: 'L', typeId: 'Q' })?.id).toBe('any');
    expect(matchPolicy([p('a', null, null, 5), p('b', null, null, 2)], { priorityId: 'x', typeId: 'y' })?.id).toBe('b');
    expect(matchPolicy([p('only-high', 'H', null)], { priorityId: 'L', typeId: 'Q' })).toBeNull();
  });
});

describe('reading requests', () => {
  it('reads hours and refuses overlapping or backwards windows', () => {
    expect(readHours([{ weekday: 1, from: '08:00', to: '17:00' }])).toEqual({ ok: true, value: [{ weekday: 1, from: 480, to: 1020 }] });
    expect(readHours([{ weekday: 1, from: '08:00', to: '12:00' }, { weekday: 1, from: '11:00', to: '17:00' }]).ok).toBe(false);
    expect(readHours([{ weekday: 1, from: '17:00', to: '08:00' }]).ok).toBe(false);
    expect(readHours([{ weekday: 9, from: '08:00', to: '17:00' }]).ok).toBe(false);
    expect(readHours([{ weekday: 1, from: '8am', to: '17:00' }]).ok).toBe(false);
  });
  it('reads a policy, a target and an escalation', () => {
    const id = '0b6d6a0e-3a4f-4c75-8f0e-2f6a1c1d9a11';
    expect(readPolicy({ name: 'High', calendarId: id, priorityId: id }).ok).toBe(true);
    expect(readPolicy({ name: 'x', calendarId: 'no' }).ok).toBe(false);
    expect(readTarget({ kind: 'resolution', minutes: '480', warnPercent: '75' })).toMatchObject({ ok: true, value: { minutes: 480, warnPercent: 75 } });
    expect(readTarget({ kind: 'resolution', minutes: 0 }).ok).toBe(false);
    expect(readTarget({ kind: 'resolution', minutes: 60, warnPercent: 100 }).ok).toBe(false);
    expect(readEscalation({ kind: 'resolution', atPercent: 150, action: 'raise_priority', priorityId: id }).ok).toBe(true);
    expect(readEscalation({ kind: 'resolution', atPercent: 80, action: 'flag' }).ok).toBe(false);
    expect(readEscalation({ kind: 'resolution', atPercent: 100, action: 'move_queue' }).ok).toBe(false);
  });
});
