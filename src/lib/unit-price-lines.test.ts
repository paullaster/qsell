import { describe, expect, it } from 'vitest';
import { breaksText, parseBreaks } from './unit-price-lines';

describe('parseBreaks', () => {
  it('reads blank as no breaks', () => {
    expect(parseBreaks('')).toEqual({ breaks: [] });
    expect(parseBreaks('  ')).toEqual({ breaks: [] });
  });
  it('reads cartons and a price, in order whatever order they were typed', () => {
    expect(parseBreaks('10: 1150, 5: 1200')).toEqual({ breaks: [{ fromQty: 5, price: 1200 }, { fromQty: 10, price: 1150 }] });
    expect(parseBreaks('2.5=900;\n6 : 850.5')).toEqual({ breaks: [{ fromQty: 2.5, price: 900 }, { fromQty: 6, price: 850.5 }] });
  });
  it('says what is wrong in words, for a part that is not a break or two that start together', () => {
    expect(parseBreaks('five: 100')).toMatchObject({ error: expect.stringContaining('is not a break') as unknown });
    expect(parseBreaks('5: 100, 5: 90')).toMatchObject({ error: expect.stringContaining('same number') as unknown });
    expect(parseBreaks('0: 100')).toMatchObject({ error: expect.stringContaining('above zero') as unknown });
  });
  it('writes breaks back as they would be typed', () => {
    expect(breaksText([{ fromQty: 5, price: 1200 }, { fromQty: 10, price: 1150.5 }])).toBe('5: 1200, 10: 1150.5');
    expect(parseBreaks(breaksText([{ fromQty: 5, price: 1200 }]))).toEqual({ breaks: [{ fromQty: 5, price: 1200 }] });
  });
});
