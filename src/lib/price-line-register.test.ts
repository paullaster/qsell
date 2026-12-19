import { describe, expect, it } from 'vitest';
import { EMPTY_PRICE_LINE_FILTER, priceLineFilterQuery, priceLineNarrowedBy, readPriceLineFilter } from './price-line-register';

describe('the price line filter', () => {
  it('reads nothing as the empty filter and drops what it does not know', () => {
    expect(readPriceLineFilter(undefined)).toEqual(EMPTY_PRICE_LINE_FILTER);
    expect(readPriceLineFilter({ unit: 'drop', sort: 'whatever', query: 'x'.repeat(300) })).toMatchObject({ unit: '', sort: 'name' });
    expect(readPriceLineFilter({ query: 'x'.repeat(300) }).query).toHaveLength(100);
  });
  it('counts what narrows and carries only that in a download address', () => {
    const f = readPriceLineFilter({ unit: 'other', belowOnly: 'true', query: 'tea', sort: 'cheapest' });
    expect(priceLineNarrowedBy(f)).toBe(2);
    expect(priceLineFilterQuery(f)).toBe('query=tea&unit=other&belowOnly=true&sort=cheapest');
    expect(priceLineFilterQuery(EMPTY_PRICE_LINE_FILTER)).toBe('');
  });
});
