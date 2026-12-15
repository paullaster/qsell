import { describe, expect, it } from 'vitest';
import { readOrderView, readRfqSort, readRfqView } from './vendor-lists';

describe('the vendor portal lists', () => {
  it('reads a view and an order, and falls back to the default for anything else', () => {
    expect(readRfqView('submitted')).toBe('submitted');
    expect(readRfqView("all'; --")).toBe('answer');
    expect(readRfqView(undefined)).toBe('answer');
    expect(readRfqSort('closing')).toBe('closing');
    expect(readRfqSort('oldest')).toBe('newest');
    expect(readOrderView('open')).toBe('open');
    expect(readOrderView(42)).toBe('confirm');
  });
});
