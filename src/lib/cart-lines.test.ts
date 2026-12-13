import { describe, expect, it } from 'vitest';
import type { PublicProduct, ShopUnit } from '@/types/index';
import { addToCart, keepAddedDuringLoad, keyOfLine, priceOfLine, reconcileCart, roomOfLine, savedLines, setCartQuantity } from './cart-lines';
import { lineKey } from './shop-units';

const product = (over: Partial<PublicProduct> = {}): PublicProduct =>
  ({ id: 'p1', name: 'Rice', price: 100, stockQuantity: 5, reservedQuantity: 0, baseUnitDecimals: 0, baseUnitCode: 'pc', ...over }) as PublicProduct;
const money = (n: number) => `KES ${String(n)}`;

describe('addToCart', () => {
  it('adds a new line and more of an existing one', () => {
    const first = addToCart([], product(), 2);
    expect(first).toMatchObject({ outcome: 'added', quantity: 2 });
    expect(addToCart(first.lines, product(), 1).lines).toEqual([{ product: product(), quantity: 3 }]);
  });

  it('never goes past what is in stock, and says so', () => {
    const lines = addToCart([], product(), 4).lines;
    expect(addToCart(lines, product(), 4)).toMatchObject({ outcome: 'capped', quantity: 5 });
  });

  it('refuses a sold-out product and leaves the cart alone', () => {
    const out = product({ stockQuantity: 2, reservedQuantity: 2 });
    expect(addToCart([], out, 1)).toEqual({ lines: [], outcome: 'sold_out', quantity: 0 });
  });

  it('respects a unit that is sold by weight', () => {
    const fish = product({ baseUnitDecimals: 3, baseUnitCode: 'kg', stockQuantity: 2 });
    expect(addToCart([], fish, 0.25).lines[0]?.quantity).toBe(0.25);
  });
});

describe('setCartQuantity', () => {
  it('clamps to the stock and removes a line set to nothing', () => {
    const lines = addToCart([], product(), 1).lines;
    expect(setCartQuantity(lines, 'p1', 99)[0]?.quantity).toBe(5);
    expect(setCartQuantity(lines, 'p1', 0)).toEqual([]);
    expect(setCartQuantity(lines, 'other', 3)).toEqual(lines);
  });
});

describe('reconcileCart', () => {
  it('takes current price and stock and keeps a line that did not change', () => {
    const saved = savedLines([{ product: product(), quantity: 2 }]);
    const result = reconcileCart(saved, [product()], money);
    expect(result.notices).toEqual([]);
    expect(result.lines).toEqual([{ product: product(), quantity: 2 }]);
  });

  it('tells the shopper when a price moved, and uses the new one', () => {
    const saved = [{ productId: 'p1', quantity: 1, price: 100 }];
    const result = reconcileCart(saved, [product({ price: 120 })], money);
    expect(result.lines[0]?.product.price).toBe(120);
    expect(result.notices).toEqual([{ productId: 'p1', kind: 'price', message: 'The price of Rice changed from KES 100 to KES 120.' }]);
  });

  it('cuts the quantity to what is left', () => {
    const result = reconcileCart([{ productId: 'p1', quantity: 4, price: 100 }], [product({ stockQuantity: 2 })], money);
    expect(result.lines[0]?.quantity).toBe(2);
    expect(result.notices[0]).toMatchObject({ kind: 'reduced', message: 'Only 2 of Rice are left, so the quantity was reduced.' });
  });

  it('removes sold-out and withdrawn products with a reason', () => {
    const result = reconcileCart(
      [{ productId: 'p1', quantity: 1, price: 100 }, { productId: 'gone', quantity: 1, price: 5 }],
      [product({ stockQuantity: 1, reservedQuantity: 1 })],
      money,
    );
    expect(result.lines).toEqual([]);
    expect(result.notices.map((n) => n.kind)).toEqual(['removed', 'removed']);
  });

  it('does not report a price change for a legacy line with no recorded price', () => {
    expect(reconcileCart([{ productId: 'p1', quantity: 1, price: null }], [product()], money).notices).toEqual([]);
  });
});

describe('an item that has a least and most to buy', () => {
  const lot = product({ minOrderQty: 3, maxOrderQty: 8, stockQuantity: 20 });

  it('starts a cart at the minimum even when one is asked for', () => {
    expect(addToCart([], lot, 1)).toMatchObject({ outcome: 'added', quantity: 3 });
    expect(addToCart([], lot, 5).lines[0]?.quantity).toBe(5);
  });

  it('never goes past the maximum, and says it is the maximum and not the stock', () => {
    const lines = addToCart([], lot, 6).lines;
    expect(addToCart(lines, lot, 6)).toMatchObject({ outcome: 'at_maximum', quantity: 8 });
  });

  it('says when the stock is below the least that may be bought', () => {
    const short = product({ minOrderQty: 3, stockQuantity: 2 });
    expect(addToCart([], short, 1)).toEqual({ lines: [], outcome: 'short_of_minimum', quantity: 0 });
  });

  it('sets a typed quantity within the limits', () => {
    const lines = addToCart([], lot, 4).lines;
    expect(setCartQuantity(lines, 'p1', 1)[0]?.quantity).toBe(3);
    expect(setCartQuantity(lines, 'p1', 50)[0]?.quantity).toBe(8);
    expect(setCartQuantity(lines, 'p1', 0)).toEqual([]);
  });

  it('raises or cuts a saved cart to the limits and tells the shopper', () => {
    const raised = reconcileCart([{ productId: 'p1', quantity: 1, price: 100 }], [lot], money);
    expect(raised.lines[0]?.quantity).toBe(3);
    expect(raised.notices).toEqual([expect.objectContaining({ kind: 'raised', message: 'The least you can buy of Rice is 3, so the quantity was raised.' })]);
    const cut = reconcileCart([{ productId: 'p1', quantity: 12, price: 100 }], [lot], money);
    expect(cut.lines[0]?.quantity).toBe(8);
    expect(cut.notices).toEqual([expect.objectContaining({ kind: 'limited' })]);
  });

  it('removes a line when there is less in stock than the minimum, with the reason', () => {
    const short = product({ minOrderQty: 3, stockQuantity: 2 });
    const out = reconcileCart([{ productId: 'p1', quantity: 3, price: 100 }], [short], money);
    expect(out.lines).toEqual([]);
    expect(out.notices[0]?.message).toContain('less in stock than the least that can be bought');
  });

  it('leaves an item with no limits exactly as before', () => {
    const plain = product({ minOrderQty: null, maxOrderQty: null });
    expect(addToCart([], plain, 1).lines[0]?.quantity).toBe(1);
    expect(reconcileCart([{ productId: 'p1', quantity: 2, price: 100 }], [plain], money).notices).toEqual([]);
  });
});

describe('what was added while the saved cart was being checked', () => {
  const line = (id: string, quantity = 1) => ({ product: product({ id, name: id }), quantity });
  const saved = (id: string, quantity = 1) => ({ productId: id, quantity, price: 40 });

  it('is kept after what the shop says about the saved cart', () => {
    const merged = keepAddedDuringLoad([line('goods')], [line('service')], [saved('goods')]);
    expect(merged.map((l) => l.product.id)).toEqual(['goods', 'service']);
  });

  it('is nothing to add when nothing was added', () => {
    expect(keepAddedDuringLoad([line('goods')], [], [saved('goods')]).map((l) => l.product.id)).toEqual(['goods']);
  });

  it('does not bring back a saved item the shop says is gone, nor repeat one that is already there', () => {
    // 'gone' was saved but is no longer sold, so it is in neither the checked cart nor what the shopper added.
    expect(keepAddedDuringLoad([line('goods')], [line('gone'), line('goods')], [saved('goods'), saved('gone')]).map((l) => l.product.id)).toEqual(['goods']);
  });

  it('keeps an addition when the saved cart was empty', () => {
    expect(keepAddedDuringLoad([], [line('service')], []).map((l) => l.product.id)).toEqual(['service']);
  });
});

const UNIT = '0b0e7a52-4d86-4a49-9a37-8b3d3d1b7c11';
const carton = (over: Partial<ShopUnit> = {}): ShopUnit => ({ id: UNIT, code: 'BOX', name: 'Carton', qtyPerBase: 12, price: 1100, looseTotal: 1200, weightKg: null, ...over });

describe('a carton in the cart', () => {
  const tea = (over: Partial<PublicProduct> = {}): PublicProduct => product({ id: 'tea', price: 100, stockQuantity: 100, shopUnits: [carton()], ...over });

  it('is a line apart from the same product in pieces, and is priced by the carton', () => {
    const pieces = addToCart([], tea(), 5).lines;
    const both = addToCart(pieces, tea(), 2, carton());
    expect(both.lines.map(keyOfLine)).toEqual(['tea', lineKey('tea', UNIT)]);
    expect(both.lines.map(priceOfLine)).toEqual([100, 1100]);
    expect(addToCart(both.lines, tea(), 1, carton()).lines[1]?.quantity).toBe(3);
  });

  it('shares the stock with the product\'s pieces: 3 cartons and 5 pieces use 41', () => {
    const lines = addToCart(addToCart([], tea({ stockQuantity: 41 }), 5).lines, tea({ stockQuantity: 41 }), 9, carton());
    expect(lines.outcome).toBe('capped');
    expect(lines.lines[1]?.quantity).toBe(3);
    // And a piece line is cut to what the cartons leave.
    const other = setCartQuantity(lines.lines, 'tea', 50);
    expect(other[0]?.quantity).toBe(5);
  });

  it('counts whole cartons only, and none when stock cannot fill one', () => {
    expect(addToCart([], tea({ stockQuantity: 11 }), 1, carton())).toMatchObject({ outcome: 'sold_out', lines: [] });
    expect(addToCart([], tea({ stockQuantity: 25 }), 5, carton())).toMatchObject({ outcome: 'capped', quantity: 2 });
  });

  it('turns the item\'s own least and most (in pieces) into cartons', () => {
    const limited = tea({ minOrderQty: 20, maxOrderQty: 40 });
    const room = roomOfLine([], { product: limited, unit: carton(), quantity: 1 });
    expect(room.limits).toEqual({ minQty: 2, maxQty: 3 });
    expect(addToCart([], limited, 1, carton()).quantity).toBe(2);
    expect(addToCart([], limited, 9, carton())).toMatchObject({ outcome: 'at_maximum', quantity: 3 });
  });

  it('is removed by its own key and changed by it', () => {
    const lines = addToCart(addToCart([], tea(), 5).lines, tea(), 2, carton()).lines;
    expect(setCartQuantity(lines, lineKey('tea', UNIT), 4).map((l) => l.quantity)).toEqual([5, 4]);
    expect(setCartQuantity(lines, lineKey('tea', UNIT), 0).map(keyOfLine)).toEqual(['tea']);
  });

  it('is saved with its unit and the carton\'s price', () => {
    const lines = addToCart(addToCart([], tea(), 5).lines, tea(), 2, carton()).lines;
    expect(savedLines(lines)).toEqual([{ productId: 'tea', quantity: 5, price: 100 }, { productId: 'tea', unitId: UNIT, quantity: 2, price: 1100 }]);
  });

  it('is kept by a load that did not know of it', () => {
    const saved = [{ productId: 'tea', quantity: 5, price: 100 }];
    const checked = [{ product: tea(), quantity: 5 }];
    const added = [...checked, { product: tea(), unit: carton(), quantity: 1 }];
    expect(keepAddedDuringLoad(checked, added, saved)).toHaveLength(2);
  });
});

describe('reconciling a cart with a carton', () => {
  const tea = (over: Partial<PublicProduct> = {}): PublicProduct => product({ id: 'tea', name: 'Tea', price: 100, stockQuantity: 100, shopUnits: [carton()], ...over });

  it('brings back the unit as the shop has it now, and says when its price moved', () => {
    const saved = [{ productId: 'tea', unitId: UNIT, quantity: 2, price: 1000 }];
    const out = reconcileCart(saved, [tea()], money);
    expect(out.lines[0]).toMatchObject({ quantity: 2, unit: { id: UNIT, price: 1100 } });
    expect(out.notices[0]).toMatchObject({ kind: 'price' });
    expect(out.notices[0]?.message).toContain('Carton of 12');
  });

  it('removes a carton that is no longer offered, with a plain notice, and keeps the pieces', () => {
    const saved = [{ productId: 'tea', quantity: 3, price: 100 }, { productId: 'tea', unitId: UNIT, quantity: 2, price: 1100 }];
    const out = reconcileCart(saved, [tea({ shopUnits: [] })], money);
    expect(out.lines.map(keyOfLine)).toEqual(['tea']);
    expect(out.notices).toEqual([{ productId: 'tea', kind: 'removed', message: 'Tea is no longer sold by the carton. It was taken out of your cart.' }]);
  });

  it('shares the stock between the lines in the order they are in the cart', () => {
    const saved = [{ productId: 'tea', quantity: 30, price: 100 }, { productId: 'tea', unitId: UNIT, quantity: 9, price: 1100 }];
    const out = reconcileCart(saved, [tea({ stockQuantity: 60 })], money);
    expect(out.lines.map((l) => l.quantity)).toEqual([30, 2]);
    expect(out.notices.map((n) => n.kind)).toEqual(['reduced']);
  });
});

describe('a best-before date on a cart line', () => {
  const LOT = '11111111-1111-4111-8111-111111111111';
  const LOT2 = '22222222-2222-4222-8222-222222222222';
  const batch = { id: LOT, expiresOn: '2027-03-12' };

  it('keeps the same item with a date and without one as two lines, and adds to the right one', async () => {
    const { addToCart: add, keyOfLine: key } = await import('./cart-lines');
    const juice = { id: 'juice', name: 'Juice', price: 100, stockQuantity: 50, reservedQuantity: 0, baseUnitCode: 'PCS', baseUnitName: 'Piece', baseUnitDecimals: 0 } as never;
    let lines = add([], juice, 2).lines;
    lines = add(lines, juice, 1, undefined, batch).lines;
    lines = add(lines, juice, 3, undefined, batch).lines;
    lines = add(lines, juice, 1, undefined, { id: LOT2, expiresOn: '2027-06-01' }).lines;
    expect(lines.map((l) => [l.batch?.expiresOn ?? null, l.quantity])).toEqual([[null, 2], ['2027-03-12', 4], ['2027-06-01', 1]]);
    expect(new Set(lines.map(key)).size).toBe(3);
  });

  it('keeps the date through the saved cart, and drops one that has no date to show', async () => {
    const { savedLines, reconcileCart } = await import('./cart-lines');
    const { parseSavedCart, serializeCart } = await import('./cart-storage');
    const juice = { id: 'juice', name: 'Juice', price: 100, stockQuantity: 50, reservedQuantity: 0, baseUnitCode: 'PCS', baseUnitName: 'Piece', baseUnitDecimals: 0 } as never;
    const { lines } = await import('./cart-lines').then((m) => m.addToCart([], juice, 2, undefined, batch));
    const saved = parseSavedCart(serializeCart(savedLines(lines)));
    expect(saved).toEqual([{ productId: 'juice', lotId: LOT, expiresOn: '2027-03-12', quantity: 2, price: 100 }]);
    const back = reconcileCart(saved, [juice], (n) => String(n));
    expect(back.lines[0]?.batch).toEqual(batch);
    // A saved line whose batch is not a batch id is not a line anyone meant; a batch with no date to show is kept as the plain item.
    expect(parseSavedCart(JSON.stringify([{ productId: 'juice', lotId: 'oops', quantity: 1, price: 1 }]))[0]?.lotId).toBeUndefined();
    const noDate = reconcileCart([{ productId: 'juice', lotId: LOT, quantity: 1, price: 100 }], [juice], (n) => String(n));
    expect(noDate.lines[0]?.batch).toBeUndefined();
  });

  it('is kept by the account cart, merged by date, and read from the basket the browser sends', async () => {
    const { cleanCartLines, mergeCartLines, sameCartLines } = await import('./shop-cart');
    const { readBasketItem } = await import('./basket-items');
    const a = cleanCartLines([{ productId: 'p', lotId: LOT, expiresOn: '2027-03-12', quantity: 2 }, { productId: 'p', quantity: 1 }]);
    expect(a).toEqual([{ productId: 'p', lotId: LOT, expiresOn: '2027-03-12', quantity: 2 }, { productId: 'p', quantity: 1 }]);
    expect(cleanCartLines([{ productId: 'p', lotId: 'x', quantity: 1 }])).toEqual([]);
    expect(mergeCartLines(a, [{ productId: 'p', lotId: LOT, expiresOn: '2027-03-12', quantity: 5 }])[0]?.quantity).toBe(5);
    expect(sameCartLines(a, [{ productId: 'p', quantity: 1 }, { productId: 'p', lotId: LOT, expiresOn: '2027-03-12', quantity: 2 }])).toBe(true);
    expect(sameCartLines(a, [{ productId: 'p', quantity: 1 }, { productId: 'p', quantity: 2 }])).toBe(false);
    expect(readBasketItem({ productId: 'p', quantity: 2, lotId: LOT })).toEqual({ productId: 'p', quantity: 2, lotId: LOT });
    expect(readBasketItem({ productId: 'p', quantity: 2, lotId: 'x' })).toBeNull();
    expect(readBasketItem({ productId: 'p', quantity: 2, package: { picks: [] }, lotId: LOT })?.package).toBeDefined();
  });
});
