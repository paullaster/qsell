import { describe, expect, it } from 'vitest';
import { unitListPrice, unitWords } from './units';

describe('unitListPrice', () => {
  it('uses the price of the unit itself when it has one', () => {
    expect(unitListPrice(100, { size: 12, price: 1100 })).toBe(1100);
  });
  it('otherwise counts the base price for each piece it holds, to the cent', () => {
    expect(unitListPrice(99.99, { size: 12, price: null })).toBe(1199.88);
  });
  it('is unknown when there is no price at all', () => {
    expect(unitListPrice(null, { size: 12, price: null })).toBeNull();
    expect(unitListPrice(null, { size: 12, price: 50 })).toBe(50);
  });
});

describe('unitWords', () => {
  it('says what the unit holds', () => {
    expect(unitWords({ name: 'Carton', size: 12 })).toBe('Carton of 12');
  });
});
