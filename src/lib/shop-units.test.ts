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

describe('a line that asks for a best-before date', () => {
  it('is a line apart from the same item as it comes, and from another date', async () => {
    const { lineKey, readDay, readLotId } = await import('./shop-units');
    const lot = '11111111-1111-4111-8111-111111111111';
    const other = '22222222-2222-4222-8222-222222222222';
    expect(lineKey('p')).toBe('p');
    expect(lineKey('p', undefined, undefined)).toBe('p');
    expect(lineKey('p', undefined, lot)).not.toBe(lineKey('p'));
    expect(lineKey('p', undefined, lot)).not.toBe(lineKey('p', undefined, other));
    expect(lineKey('p', 'u', lot)).not.toBe(lineKey('p', undefined, lot));
    expect(readLotId(lot)).toBe(lot);
    expect(readLotId('batch-7')).toBeUndefined();
    expect(readLotId(7)).toBeUndefined();
    expect(readDay('2027-03-12')).toBe('2027-03-12');
    expect(readDay('12/03/2027')).toBeUndefined();
  });
});
