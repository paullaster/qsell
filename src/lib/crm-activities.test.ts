import { describe, expect, it } from 'vitest';
import { addDays, readActivity, readActivityFilter, readRule, whenOf } from './crm-activities';

const ID = '0b6d6a0e-3a4f-4c75-8f0e-2f6a1c1d9a11';

describe('readActivity', () => {
  it('takes a kind and a subject, with everything else optional', () => {
    expect(readActivity({ kind: 'call', subject: 'Call about the order' })).toMatchObject({ ok: true, value: { kind: 'call', dueOn: null, dueMinute: null, ownerId: null } });
    expect(readActivity({ kind: 'meeting', subject: 'Visit the shop', dueOn: '2027-03-01', dueTime: '14:30', durationMinutes: '45', customerId: ID, caseId: ID })).toMatchObject({ ok: true, value: { dueMinute: 870, durationMinutes: 45 } });
  });
  it('refuses a missing subject, a day that is not real, a time with no day, and two things it is about', () => {
    expect(readActivity({ kind: 'task', subject: ' ' }).ok).toBe(false);
    expect(readActivity({ kind: 'weird', subject: 'x' }).ok).toBe(false);
    expect(readActivity({ kind: 'task', subject: 'x', dueOn: '2027-02-30' }).ok).toBe(false);
    expect(readActivity({ kind: 'task', subject: 'x', dueTime: '09:00' }).ok).toBe(false);
    expect(readActivity({ kind: 'task', subject: 'x', dueOn: '2027-03-01', dueTime: '9am' }).ok).toBe(false);
    expect(readActivity({ kind: 'task', subject: 'x', leadId: ID, caseId: ID }).ok).toBe(false);
    expect(readActivity({ kind: 'task', subject: 'x', caseId: 'nope' }).ok).toBe(false);
  });
  it('repeats only from a day, by a sensible number of days', () => {
    expect(readActivity({ kind: 'call', subject: 'Call monthly', dueOn: '2027-03-01', repeatEveryDays: 30 })).toMatchObject({ ok: true, value: { repeatEveryDays: 30 } });
    expect(readActivity({ kind: 'call', subject: 'x', repeatEveryDays: 30 }).ok).toBe(false);
    expect(readActivity({ kind: 'call', subject: 'x', dueOn: '2027-03-01', repeatEveryDays: 0 }).ok).toBe(false);
    expect(readActivity({ kind: 'call', subject: 'x', dueOn: '2027-03-01', repeatEveryDays: 1000 }).ok).toBe(false);
  });
});

describe('whenOf', () => {
  const today = '2027-03-10';
  const a = (dueOn: string | null, dueMinute: number | null = null, status = 'open') => ({ status, dueOn, dueMinute });
  it('tells what is overdue, today, soon, later and without a day', () => {
    expect(whenOf(a('2027-03-09'), today, 600)).toBe('overdue');
    expect(whenOf(a('2027-03-10'), today, 600)).toBe('today');
    expect(whenOf(a('2027-03-10', 540), today, 600)).toBe('overdue');
    expect(whenOf(a('2027-03-10', 900), today, 600)).toBe('today');
    expect(whenOf(a('2027-03-17'), today, 600)).toBe('soon');
    expect(whenOf(a('2027-03-18'), today, 600)).toBe('later');
    expect(whenOf(a(null), today, 600)).toBe('undated');
    expect(whenOf(a('2027-03-01', null, 'done'), today, 600)).toBe('closed');
  });
  it('adds days across months and leap days', () => {
    expect(addDays('2027-02-27', 3)).toBe('2027-03-02');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(addDays('2027-12-31', 1)).toBe('2028-01-01');
  });
});

describe('readActivityFilter and readRule', () => {
  it('starts on my open activities and ignores what it cannot read', () => {
    expect(readActivityFilter({ view: 'x', kind: 'y', customerId: 'z', sort: 'q' })).toEqual({ query: '', view: 'open', kind: '', who: 'me', customerId: '', sort: 'due' });
  });
  it('reads a follow-up rule and refuses days outside a year', () => {
    expect(readRule({ trigger: 'quote_raised', kind: 'follow_up', subject: 'Ask about the quote', daysAfter: 3 })).toMatchObject({ ok: true, value: { daysAfter: 3 } });
    expect(readRule({ trigger: 'quote_raised', kind: 'follow_up', subject: 'x', daysAfter: 400 }).ok).toBe(false);
    expect(readRule({ trigger: 'quote_raised', kind: 'follow_up', subject: 'x' }).ok).toBe(false);
    expect(readRule({ trigger: 'sunrise', kind: 'call', subject: 'x', daysAfter: 1 }).ok).toBe(false);
  });
});
