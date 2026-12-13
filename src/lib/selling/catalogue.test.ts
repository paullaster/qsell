import { describe, expect, it } from 'vitest';
import type { CatalogueProduct } from '@/lib/catalogue-entry';
import { addEntry, kitParts, sellingCatalogueFor } from './catalogue';

const product = (id: string, price: number | null = 100): CatalogueProduct => ({
  id,
  sku: id,
  stockCode: id,
  name: `Item ${id}`,
  category: 'x',

  isSellable: true,
  ...(price === null ? {} : { price }),
  costPrice: 60,
  taxRate: 16,
  isTaxInclusive: true,
  stockQuantity: 10,
  reservedQuantity: 0,
  imageUrl: '',
  baseUnitId: 'u-pc',
  baseUnitCode: 'pc',
  baseUnitName: 'Piece',
});
const both = { canPrice: true, canDiscount: true };
const neither = { canPrice: false, canDiscount: false };
const entry = (productId: string, quantity: number, extra: Record<string, unknown> = {}) => ({
  productId,
  quantity,
  unitPrice: null,
  discountPercent: 0,
  ...extra,
});

describe('addEntry', () => {
  it('puts a new item on a line with its list price and base unit', () => {
    const lines = addEntry([], entry('a', 2), product('a'), null, 'k1', both);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({
      productId: 'a',
      quantity: '2',
      listPrice: 100,
      baseUnit: 'pc',
    });
  });
  it('adds more of the same item in the same unit to its line', () => {
    const once = addEntry([], entry('a', 2), product('a'), null, 'k1', both);
    const twice = addEntry(once, entry('a', 1.5), product('a'), null, 'k2', both);
    expect(twice).toHaveLength(1);
    expect(twice[0]?.quantity).toBe('3.5');
  });
  it('keeps a carton and a piece of one item on separate lines, pricing the carton by what it holds', () => {
    const carton = { id: 'u-ctn', code: 'ctn', perUnit: 12 };
    const lines = addEntry(
      addEntry([], entry('a', 1), product('a'), null, 'k1', both),
      entry('a', 1, { unit: carton }),
      product('a'),
      null,
      'k2',
      both,
    );
    expect(lines).toHaveLength(2);
    expect(lines[1]).toMatchObject({
      unit: { id: 'u-ctn', code: 'ctn', size: 12 },
      listPrice: 1200,
    });
  });
  it('keeps a typed price or discount on a line of its own', () => {
    const base = addEntry([], entry('a', 1), product('a'), null, 'k1', both);
    const priced = addEntry(base, entry('a', 1, { unitPrice: 90 }), product('a'), null, 'k2', both);
    expect(priced).toHaveLength(2);
    expect(priced[1]?.price).toBe(90);
    const off = addEntry(
      priced,
      entry('a', 1, { discountPercent: 10 }),
      product('a'),
      null,
      'k3',
      both,
    );
    expect(off[2]?.discount).toEqual({ kind: 'percent', value: 10 });
  });
  it('ignores a price or discount from a person who may not give one', () => {
    const lines = addEntry(
      [],
      entry('a', 1, { unitPrice: 1, discountPercent: 50 }),
      product('a'),
      null,
      'k1',
      neither,
    );
    expect(lines[0]?.price).toBeUndefined();
    expect(lines[0]?.discount).toBeUndefined();
  });
});

describe('kits', () => {
  const kit = {
    productId: 'h',
    name: 'Hamper',
    sku: 'H',
    price: 900,
    parts: [
      { name: 'Bread', quantity: 2, unit: 'pc' },
      { name: 'Milk', quantity: 1, unit: 'l' },
    ],
  };
  it('says what a kit holds', () => expect(kitParts(kit)).toBe('2 × Bread, Milk'));
  it('shows a kit on its line', () => {
    expect(addEntry([], entry('h', 1), product('h', 900), kit, 'k1', both)[0]?.kit).toBe(
      '2 × Bread, Milk',
    );
  });
  it('offers only kits that are on, whole and among the products on offer', () => {
    const source = (productId: string, over: Record<string, unknown> = {}) => ({
      productId,
      productName: productId,
      sku: productId,
      price: 1,
      isActive: true,
      components: [{ name: 'p', quantity: 1, unit: 'pc', unavailable: false }],
      ...over,
    });
    const found = sellingCatalogueFor(
      [product('on'), product('broken'), product('off')],
      [
        source('on'),
        source('broken', {
          components: [{ name: 'p', quantity: 1, unit: 'pc', unavailable: true }],
        }),
        source('off', { isActive: false }),
        source('hidden'),
        source('empty', { components: [] }),
      ],
    );
    expect(found.kits.map((k) => k.productId)).toEqual(['on']);
  });
});
