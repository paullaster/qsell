import { describe, expect, it } from 'vitest';
import { moveWords, roundQty } from './stock-moves';

describe('moveWords', () => {
  it('names known movements and reads an unknown one as words', () => {
    expect(moveWords('order_fulfillment')).toBe('Sale');
    expect(moveWords('van_load_out')).toBe('Van load out');
    expect(moveWords('')).toBe('');
  });
});

describe('roundQty', () => {
  it('drops float noise', () => expect(roundQty(0.1 + 0.2)).toBe(0.3));
});
