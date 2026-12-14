import { describe, expect, it } from 'vitest';
import { dayWords, daysSince, daysUntil, readSort, readView } from './prequal-register';

describe('the prequalification applications list', () => {
  it('reads a view and a sort, and falls back to the default for anything else', () => {
    expect(readView('approved')).toBe('approved');
    expect(readView('nonsense')).toBe('waiting');
    expect(readView(undefined)).toBe('waiting');
    expect(readSort('longest')).toBe('longest');
    expect(readSort("newest'; drop table")).toBe('newest');
  });
  it('counts whole days waited, never below zero', () => {
    expect(daysSince('2026-12-10T08:00:00Z', '2026-12-14T07:00:00Z')).toBe(3);
    expect(daysSince('2026-12-15T08:00:00Z', '2026-12-14T07:00:00Z')).toBe(0);
    expect(daysSince(null, '2026-12-14T07:00:00Z')).toBeNull();
    expect(daysSince('x', '2026-12-14T07:00:00Z')).toBeNull();
  });
  it('counts the days until a date, negative once it has passed', () => {
    expect(daysUntil('2026-12-24', '2026-12-14T10:00:00Z')).toBe(10);
    expect(daysUntil('2026-12-10', '2026-12-14')).toBe(-4);
    expect(daysUntil(null, '2026-12-14')).toBeNull();
  });
  it('says days in words', () => {
    expect([0, 1, 5].map(dayWords)).toEqual(['today', '1 day', '5 days']);
  });
});
