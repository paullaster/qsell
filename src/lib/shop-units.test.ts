import { describe, expect, it } from 'vitest';
import { lineKey, orderLineQuantity, piecesIn, readUnitId, unitLabel } from './shop-units';

const UNIT = '0b0e7a52-4d86-4a49-9a37-8b3d3d1b7c11';

describe('the key of a cart line', () => {
  it('is the product for pieces, and the product with its unit for a carton', () => {
    expect(lineKey('p1')).toBe('p1');
    expect(lineKey('p1', undefined)).toBe('p1');
    expect(lineKey('p1', null)).toBe('p1');
    expect(lineKey('p1', '')).toBe('p1');
    expect(lineKey('p1', UNIT)).toBe(`p1|${UNIT}`);
  });
  it('reads a unit id only when it is one', () => {
    expect(readUnitId(UNIT)).toBe(UNIT);
    expect(readUnitId(UNIT.toUpperCase())).toBe(UNIT.toUpperCase());
    for (const bad of ['', 'carton', "x'; DROP TABLE products;--", 12, null, undefined, {}]) expect(readUnitId(bad)).toBeUndefined();
  });
});

describe('words and sizes', () => {
  it('names a unit by its size and counts the pieces a line holds', () => {
    expect(unitLabel({ name: 'Carton', qtyPerBase: 12 })).toBe('Carton of 12');
    expect(piecesIn({ quantity: 3, unit: { qtyPerBase: 12 } })).toBe(36);
    expect(piecesIn({ quantity: 3 })).toBe(3);
  });
  it('writes the quantity of an order line as it was bought', () => {
    expect(orderLineQuantity({ quantity: 12 })).toBe('12');
    expect(orderLineQuantity({ quantity: 36, enteredQuantity: 3, unitCode: 'BOX', qtyPerUnit: '12.0000000000' })).toBe('3 × BOX of 12');
    expect(orderLineQuantity({ quantity: 36, enteredQuantity: 3, unitCode: 'BOX', qtyPerUnit: null })).toBe('36');
    expect(orderLineQuantity({ quantity: 36, enteredQuantity: 3, unitCode: 'BOX', qtyPerUnit: 'abc' })).toBe('36');
  });
});
