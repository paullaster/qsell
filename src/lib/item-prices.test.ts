import { describe, expect, it } from 'vitest';
import { marginOn, priceNet } from './item-prices';

describe('a price without its tax', () => {
  it('takes the tax out of a price that includes it', () => {
    expect(priceNet(116, 16, true)).toBe(100);
  });
  it('leaves a price that has no tax in it, or no tax rate, as it is', () => {
    expect(priceNet(100, 16, false)).toBe(100);
    expect(priceNet(100, 0, true)).toBe(100);
  });
});

describe('margin on an item', () => {
  it('is worked out on the price without tax', () => {
    expect(marginOn(116, 50, 16, true)).toBe(50);
    expect(marginOn(100, 50, 16, false)).toBe(50);
  });
  it('is negative when the price is under the cost', () => {
    expect(marginOn(58, 100, 16, true)).toBe(-100);
  });
  it('is nothing when there is no cost, no price or a price of zero', () => {
    expect(marginOn(100, null, 0, true)).toBeNull();
    expect(marginOn(null, 50, 0, true)).toBeNull();
    expect(marginOn(0, 50, 0, true)).toBeNull();
  });
});
