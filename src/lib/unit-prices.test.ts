import { describe, expect, it } from 'vitest';
import { BREAKS_CHOICES, CARTON_WEIGHT_CHOICES, cartonLineWeightKg, costWords, derivedUnitPrice, parseUnitPrice, priceOfOneTyped } from './unit-prices';

describe('parseUnitPrice', () => {
  it('reads blank as clearing the price, and numbers with up to two decimals', () => {
    expect(parseUnitPrice('')).toEqual({ price: null });
    expect(parseUnitPrice(null)).toEqual({ price: null });
    expect(parseUnitPrice('1,300')).toEqual({ price: 1300 });
    expect(parseUnitPrice(1299.5)).toEqual({ price: 1299.5 });
    expect(parseUnitPrice('0')).toEqual({ price: 0 });
  });
  it('refuses a negative, a word, three decimals and a number too large, in words', () => {
    for (const bad of ['-1', 'abc', '10.123', '12345678901', {}, true]) expect(parseUnitPrice(bad), JSON.stringify(bad)).toHaveProperty('error');
  });
});

describe('derivedUnitPrice and costWords', () => {
  it('prices a unit as the base price times how many it holds, to the cent', () => {
    expect(derivedUnitPrice(120, 12)).toBe(1440);
    expect(derivedUnitPrice(33.33, 3)).toBe(99.99);
    expect(derivedUnitPrice(null, 12)).toBeNull();
  });
  it('says so only when a unit price is below what its pieces cost', () => {
    expect(costWords(400, 12, 40)).toMatch(/Below what the pieces in it cost \(480\.00\)/);
    expect(costWords(480, 12, 40)).toBeNull();
    expect(costWords(400, 12, 0)).toBeNull();
    expect(costWords(null, 12, 40)).toBeNull();
  });
});

describe('the two ways a company can let price lists meet a unit price', () => {
  it('has a plain explanation of each: what it does, an example, when to use it and what to expect', () => {
    expect(BREAKS_CHOICES.map((c) => c.value)).toEqual(['none', 'piece_breaks']);
    for (const c of BREAKS_CHOICES) {
      for (const text of [c.title, c.does, c.example, c.use, c.expect]) expect(text.length).toBeGreaterThan(20);
    }
    expect(BREAKS_CHOICES.filter((c) => c.recommended).map((c) => c.value)).toEqual(['none']);
  });
});

describe('priceOfOneTyped', () => {
  it('reads a carton at its exact price, not twelve rounded pieces', () => {
    expect(priceOfOneTyped({ unitPrice: 108.3333, lineTotal: 3900, discounted: false }, 3, 12)).toBe(1300);
  });
  it('multiplies the piece price when a discount has moved the line, or the line is in the base unit', () => {
    expect(priceOfOneTyped({ unitPrice: 100, lineTotal: 3600, discounted: true }, 3, 12)).toBe(1200);
    expect(priceOfOneTyped({ unitPrice: 120, lineTotal: 600, discounted: false }, 5, 1)).toBe(120);
  });
  it('is zero for a line with no price, and never divides by nothing', () => {
    expect(priceOfOneTyped({ unitPrice: null, lineTotal: null, discounted: false }, 3, 12)).toBe(0);
    expect(priceOfOneTyped({ unitPrice: 10, lineTotal: 120, discounted: false }, 0, 12)).toBe(120);
  });
});

describe('the weight of a carton on a delivery', () => {
  it('is the unit\'s own weight when the company works that way and one is written, else the pieces inside', () => {
    expect(cartonLineWeightKg('own', 3, 12, 5.2, 0.4)).toBeCloseTo(15.6);
    expect(cartonLineWeightKg('own', 3, 12, null, 0.4)).toBeCloseTo(14.4);
    expect(cartonLineWeightKg('own', 3, 12, 0, 0.4)).toBeCloseTo(14.4);
    expect(cartonLineWeightKg('pieces', 3, 12, 5.2, 0.4)).toBeCloseTo(14.4);
  });
  it('has both ways explained, the usual one first', () => {
    expect(CARTON_WEIGHT_CHOICES.map((c) => c.value)).toEqual(['own', 'pieces']);
    expect(CARTON_WEIGHT_CHOICES.filter((c) => c.recommended)).toHaveLength(1);
  });
});
