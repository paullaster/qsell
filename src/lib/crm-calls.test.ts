import { describe, expect, it } from 'vitest';
import { lengthWords, readCall, readCallFilter } from './crm-calls';

const ID = '0b6d6a0e-3a4f-4c75-8f0e-2f6a1c1d9a11';
const NOW = new Date('2027-03-10T10:00:00Z');
const base = { customerId: ID, direction: 'out', result: 'reached', startedAt: '2027-03-10T09:30:00Z', durationMinutes: 12, summary: ' Asked for a quote. ' };

describe('readCall', () => {
  it('reads a call with a customer, keeps minutes as seconds and trims the words', () => {
    expect(readCall(base, NOW)).toMatchObject({ ok: true, value: { customerId: ID, leadId: null, durationSeconds: 720, summary: 'Asked for a quote.' } });
  });
  it('needs a customer or a lead, not both and not neither', () => {
    expect(readCall({ ...base, customerId: '' }, NOW).ok).toBe(false);
    expect(readCall({ ...base, leadId: ID }, NOW).ok).toBe(false);
    expect(readCall({ ...base, customerId: '', leadId: ID, contactId: ID }, NOW)).toMatchObject({ ok: true, value: { contactId: null } });
  });
  it('refuses a call in the future, a year ago, with no direction or result, or a silly length', () => {
    expect(readCall({ ...base, startedAt: '2027-03-11T09:30:00Z' }, NOW).ok).toBe(false);
    expect(readCall({ ...base, startedAt: '2025-01-01T09:30:00Z' }, NOW).ok).toBe(false);
    expect(readCall({ ...base, startedAt: 'soon' }, NOW).ok).toBe(false);
    expect(readCall({ ...base, direction: 'sideways' }, NOW).ok).toBe(false);
    expect(readCall({ ...base, result: 'lovely' }, NOW).ok).toBe(false);
    expect(readCall({ ...base, durationMinutes: -1 }, NOW).ok).toBe(false);
    expect(readCall({ ...base, durationMinutes: 1.5 }, NOW).ok).toBe(false);
    expect(readCall({ ...base, durationMinutes: 2000 }, NOW).ok).toBe(false);
    expect(readCall({ ...base, durationMinutes: '' }, NOW)).toMatchObject({ ok: true, value: { durationSeconds: 0 } });
  });
});

describe('words and filters', () => {
  it('writes a length and leaves it out for none', () => {
    expect(lengthWords(0)).toBe('');
    expect(lengthWords(45)).toBe('45 s');
    expect(lengthWords(720)).toBe('12 min');
    expect(lengthWords(3900)).toBe('1 h 05 min');
  });
  it('starts on everything', () => expect(readCallFilter({ result: 'x', customerId: 'y' })).toEqual({ query: '', direction: '', result: '', customerId: '' }));
});
