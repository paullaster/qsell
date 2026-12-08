import { describe, expect, it } from 'vitest';
import { readPriceLinesCsv } from './price-lines-csv';

describe('readPriceLinesCsv', () => {
  it('reads a base price with a floor and breaks, with or without a header', () => {
    const plain = readPriceLinesCsv('SKU-1,1200,1000,50:1100;100:1050\nSKU-2,350');
    expect(plain.issues).toEqual([]);
    expect(plain.rows[0]).toEqual({ sku: 'SKU-1', price: 1200, floor: 1000, tiers: [{ fromQty: 50, price: 1100 }, { fromQty: 100, price: 1050 }], unit: '', row: 1 });
    expect(plain.rows[1]).toMatchObject({ sku: 'SKU-2', price: 350, floor: null, tiers: [], unit: '' });
    const withHeader = readPriceLinesCsv('sku,price,floor,breaks,unit\nSKU-1,10');
    expect(withHeader.rows[0]?.row).toBe(2);
  });
  it('reads the unit column: a carton price with breaks counted in cartons', () => {
    const r = readPriceLinesCsv('SKU-2,3900,,5:3800,CT');
    expect(r.issues).toEqual([]);
    expect(r.rows[0]).toMatchObject({ sku: 'SKU-2', price: 3900, floor: null, tiers: [{ fromQty: 5, price: 3800 }], unit: 'CT' });
  });
  it('names each bad row in words and keeps reading', () => {
    const r = readPriceLinesCsv(',10\nSKU-1,abc\nSKU-2,10,-1\nSKU-3,10,,5-9\nSKU-4,20');
    expect(r.issues.map((i) => i.message)).toEqual([
      'Row 1: the SKU is missing.',
      'Row 2: "abc" is not a price.',
      'Row 3: "-1" is not a floor price.',
      'Row 4: a quantity break reads "50:90" (from 50 units, price 90).',
    ]);
    expect(r.rows.map((x) => x.sku)).toEqual(['SKU-4']);
  });
  it('has no rows for an empty file', () => {
    expect(readPriceLinesCsv('  \n\n')).toEqual({ rows: [], issues: [] });
  });
});
