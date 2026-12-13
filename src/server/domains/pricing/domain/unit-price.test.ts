import { describe, expect, it } from 'vitest';
import { perPieceLine, resolveUnitLine } from './unit-price';
import { DEFAULT_WEIGHTS, type PriceContext, type PriceItemInput, type PriceListHeader, type PriceListLine, type UnitFacts } from './types';

const ctx: PriceContext = { at: new Date('2026-10-07T10:00:00Z'), currency: 'KES', baseCurrency: 'KES', rateFromBase: 1, decimals: 2 };
const carton = (price: number | null, qtyPerBase = 12): UnitFacts => ({ id: 'u-ct', code: 'CT', qtyPerBase, price });
/** A line in cartons: the quantity is pieces (3 cartons of 12 is 36), the piece price 120 untaxed. */
const item = (pieces: number, unit: UnitFacts | undefined, over: Partial<PriceItemInput> = {}): PriceItemInput => ({
  productId: 'p1',
  quantity: pieces,
  standardPrice: 120,
  taxRate: 0,
  lineTaxInclusive: true,
  standardTaxInclusive: true,
  ...(unit === undefined ? {} : { unit }),
  ...over,
});
const header: PriceListHeader = { id: 'l1', code: 'WHOLESALE', name: 'Wholesale', kind: 'list', currency: 'KES', taxInclusive: true, quantityMode: 'all_units', priority: 0, validFrom: new Date('2026-01-01T00:00:00Z'), validTo: null, scopes: {}, version: 3 };
const wholesale = (price: number, tiers: { fromQty: number; price: number }[] = []): { header: PriceListHeader; line: PriceListLine } => ({
  header,
  line: { id: 'ln1', priceListId: 'l1', productId: 'p1', price, tiers, floorPrice: null, lockedUntil: null, validFrom: new Date('2026-01-01T00:00:00Z'), validTo: null },
});

describe('a line in a unit with no price of its own', () => {
  it('is priced as the pieces are: the piece price times the count', () => {
    const r = resolveUnitLine(item(36, carton(null)), ctx, [], DEFAULT_WEIGHTS, 'none');
    expect(r.lineTotal).toBe(4320);
    expect(r.trace.unit).toMatchObject({ how: 'derived', code: 'CT', qtyPerBase: 12 });
    expect(r.trace.steps[0]).toMatch(/No price is set for the CT/);
  });
  it('uses the lists\' piece price and breaks, as a line of pieces does', () => {
    const r = resolveUnitLine(item(60, carton(null)), ctx, [wholesale(110, [{ fromQty: 50, price: 100 }])], DEFAULT_WEIGHTS, 'none');
    expect(r.lineTotal).toBe(6000);
    expect(r.trace.source).toBe('price_list');
  });
  it('is left alone for the base unit itself', () => {
    const r = resolveUnitLine(item(5, carton(1300, 1)), ctx, [], DEFAULT_WEIGHTS, 'none');
    expect(r.lineTotal).toBe(600);
    expect(r.trace.unit).toBeUndefined();
  });
});

describe('a price set on the item for the unit (a carton price is the carton\'s price)', () => {
  it('prices a carton at the price set, below twelve pieces', () => {
    const r = resolveUnitLine(item(12, carton(1300)), ctx, [], DEFAULT_WEIGHTS, 'none');
    expect(r.lineTotal).toBe(1300);
    expect(r.trace.unit).toMatchObject({ how: 'set', price: 1300 });
    expect(r.trace.steps[0]).toMatch(/set on the item: 1,300.00/);
  });
  it('totals exactly the price times the number of cartons, whatever the price does to the cent per piece', () => {
    // 1,300 / 12 is 108.3333...: rounded per piece, 36 pieces would be 3,899.88.
    for (const [cartons, price] of [[3, 1300], [7, 999.99], [11, 1234.57], [100, 0.01]] as const) {
      const r = resolveUnitLine(item(cartons * 12, carton(price)), ctx, [], DEFAULT_WEIGHTS, 'none');
      expect(r.lineTotal, `${String(cartons)} at ${String(price)}`).toBe(Math.round(cartons * price * 100) / 100);
    }
  });
  it('is not changed by a list\'s piece price or breaks', () => {
    const r = resolveUnitLine(item(60, carton(1300)), ctx, [wholesale(80, [{ fromQty: 24, price: 70 }])], DEFAULT_WEIGHTS, 'none');
    expect(r.lineTotal).toBe(6500);
    expect(r.trace.source).toBe('standard');
  });
  it('is held in the tax basis of the line: a tax-inclusive price on a tax-exclusive line has the tax added', () => {
    const r = resolveUnitLine(item(12, carton(1160), { taxRate: 16, lineTaxInclusive: false }), ctx, [], DEFAULT_WEIGHTS, 'none');
    expect(r.lineTotal).toBe(1000);
  });
});

describe('a price set on the item, when the lists\' piece breaks reach it', () => {
  it('moves the carton by the share the lists gave the pieces', () => {
    // Pieces: standard 120, the list gives 100 from 50 pieces: a share of 5/6. 5 cartons (60 pieces) at 1,300 become 1,083.33 each.
    const r = resolveUnitLine(item(60, carton(1300)), ctx, [wholesale(110, [{ fromQty: 50, price: 100 }])], DEFAULT_WEIGHTS, 'piece_breaks');
    expect(r.lineTotal).toBe(5416.67);
    expect(r.trace.unit).toMatchObject({ how: 'scaled', share: 0.8333 });
    expect(r.trace.steps[0]).toMatch(/83\.33% of the standard price/);
  });
  it('leaves the price alone when the pieces get the standard price', () => {
    const r = resolveUnitLine(item(12, carton(1300)), ctx, [], DEFAULT_WEIGHTS, 'piece_breaks');
    expect(r.lineTotal).toBe(1300);
    expect(r.trace.unit?.share).toBe(1);
  });
  it('is the same as the default for a unit with no price set: the pieces\' price times the count', () => {
    const a = resolveUnitLine(item(60, carton(null)), ctx, [wholesale(100)], DEFAULT_WEIGHTS, 'piece_breaks');
    const b = resolveUnitLine(item(60, carton(null)), ctx, [wholesale(100)], DEFAULT_WEIGHTS, 'none');
    expect(a.lineTotal).toBe(b.lineTotal);
  });
  it('carries the floor of the list that priced the pieces', () => {
    const w = wholesale(100);
    w.line.floorPrice = 90;
    const r = resolveUnitLine(item(12, carton(1300)), ctx, [w], DEFAULT_WEIGHTS, 'piece_breaks');
    expect(r.trace.floorPrice).toBe(90);
    expect(r.trace.belowFloor).toBe(false);
  });
});

describe('a quantity that is not a price', () => {
  it('says so, as the engine does, for a quantity of nothing', () => {
    const r = resolveUnitLine(item(0, carton(1300)), ctx, [], DEFAULT_WEIGHTS, 'none');
    expect(r.unitPrice).toBeNull();
  });
});

describe('a price list that names the carton', () => {
  const cartonLine = (price: number, tiers: { fromQty: number; price: number }[] = []) => wholesale(price, tiers);
  it('is the price of one carton, whatever the item\'s own price and the lists\' piece prices say', () => {
    const r = resolveUnitLine(item(36, carton(1300)), ctx, [wholesale(80)], DEFAULT_WEIGHTS, 'none', [cartonLine(1100)]);
    expect(r.lineTotal).toBe(3300);
    expect(r.trace.unit).toMatchObject({ how: 'list', code: 'CT' });
    expect(r.trace.source).toBe('price_list');
    expect(r.trace.steps[0]).toMatch(/A price list names the CT/);
  });
  it('counts its quantity breaks in cartons, not in pieces', () => {
    const named = cartonLine(1100, [{ fromQty: 5, price: 1000 }]);
    // 4 cartons (48 pieces) are below the break; 5 cartons (60 pieces) reach it. Breaks in pieces would have been reached by 48.
    expect(resolveUnitLine(item(48, carton(null)), ctx, [], DEFAULT_WEIGHTS, 'none', [named]).lineTotal).toBe(4400);
    expect(resolveUnitLine(item(60, carton(null)), ctx, [], DEFAULT_WEIGHTS, 'none', [named]).lineTotal).toBe(5000);
  });
  it('totals exactly the carton price times the count even when a piece would be a fraction of a cent', () => {
    for (const cartons of [3, 7, 11, 100]) {
      expect(resolveUnitLine(item(cartons * 12, carton(null)), ctx, [], DEFAULT_WEIGHTS, 'none', [cartonLine(1300)]).lineTotal).toBe(cartons * 1300);
    }
  });
  it('is not used when the list is not in force for this sale, and the item\'s own price stands', () => {
    const late = cartonLine(1000);
    late.header = { ...late.header, validFrom: new Date('2027-01-01T00:00:00Z') };
    const r = resolveUnitLine(item(12, carton(1300)), ctx, [], DEFAULT_WEIGHTS, 'none', [late]);
    expect(r.lineTotal).toBe(1300);
    expect(r.trace.unit?.how).toBe('set');
  });
  it('turns a line into one of a piece, with breaks counted in pieces', () => {
    const turned = perPieceLine(cartonLine(1200, [{ fromQty: 5, price: 1080 }]), 12);
    expect(turned.line.price).toBe(100);
    expect(turned.line.tiers).toEqual([{ fromQty: 60, price: 90 }]);
  });
});
