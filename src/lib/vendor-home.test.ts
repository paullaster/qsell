import { describe, expect, it } from 'vitest';
import { deadlineWords, isUrgent, somethingWaiting, type HomeSummary } from './vendor-home';

const NOW = '2026-12-14T10:00:00Z';

describe('the vendor home words', () => {
  it('says how far a deadline is, in the largest whole unit', () => {
    expect(deadlineWords('2026-12-14T10:30:00Z', NOW)).toBe('closes within the hour');
    expect(deadlineWords('2026-12-14T15:00:00Z', NOW)).toBe('closes in 5 hours');
    expect(deadlineWords('2026-12-15T11:00:00Z', NOW)).toBe('closes in 1 day');
    expect(deadlineWords('2026-12-20T10:00:00Z', NOW)).toBe('closes in 6 days');
    expect(deadlineWords('2026-12-14T09:00:00Z', NOW)).toBe('closed today');
    expect(deadlineWords('2026-12-11T09:00:00Z', NOW)).toBe('closed 3 days ago');
    expect(deadlineWords('2026-12-20T10:00:00Z', NOW, 'due')).toBe('due in 6 days');
    expect(deadlineWords('not a date', NOW)).toBe('');
  });
  it('treats a deadline within two days as urgent', () => {
    expect(isUrgent('2026-12-15T10:00:00Z', NOW)).toBe(true);
    expect(isUrgent('2026-12-17T10:00:00Z', NOW)).toBe(false);
  });
  it('knows when nothing is waiting', () => {
    const none: HomeSummary = { requests: { toAnswer: 0, items: [] }, orders: { toConfirm: 0, items: [] }, invoices: { needAction: 0, inDraft: 2 }, documents: { expiring: 0, notAccepted: 0, next: null }, prequal: { toFinish: 0, open: 3 }, owed: [], lastPayment: null };
    expect(somethingWaiting(none)).toBe(false);
    expect(somethingWaiting({ ...none, orders: { toConfirm: 1, items: [] } })).toBe(true);
  });
});
