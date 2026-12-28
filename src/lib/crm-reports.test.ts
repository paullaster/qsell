import { describe, expect, it } from 'vitest';
import { addDays, percentOf, readPeriod } from './crm-reports';

describe('readPeriod', () => {
  it('defaults to the 30 days up to today', () => expect(readPeriod({}, '2027-03-31')).toEqual({ ok: true, value: { from: '2027-03-02', to: '2027-03-31' } }));
  it('reads two real days in order and refuses the rest', () => {
    expect(readPeriod({ from: '2027-01-01', to: '2027-01-31' }, '2027-03-31').ok).toBe(true);
    expect(readPeriod({ from: '2027-02-30', to: '2027-03-01' }, '2027-03-31').ok).toBe(false);
    expect(readPeriod({ from: '2027-03-05', to: '2027-03-01' }, '2027-03-31').ok).toBe(false);
    expect(readPeriod({ from: '2027-03-05' }, '2027-03-31').ok).toBe(false);
    expect(readPeriod({ from: '2025-01-01', to: '2027-03-01' }, '2027-03-31').ok).toBe(false);
  });
  it('moves a day across a month and a year', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2027-03-01', -1)).toBe('2027-02-28');
  });
  it('gives a share only when there is something to divide', () => {
    expect(percentOf(1, 3)).toBe(33);
    expect(percentOf(0, 0)).toBeNull();
  });
});
