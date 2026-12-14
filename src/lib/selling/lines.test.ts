import { describe, expect, it } from 'vitest';
import { changeLineUnit, heldLinesOf, lineShown, listEstimate, payloadLine, pricedFor, quantityOf, readTypedPrice, readyToPlace, type DocLine } from './lines';

const line = (over: Partial<DocLine> = {}): DocLine => ({ key: 'a', productId: 'p1', name: 'Solar panel', quantity: '2', listPrice: 1000, ...over });

describe('quantityOf', () => {
  it('reads a number above nothing and nothing else', () => {
    expect(quantityOf(line({ quantity: '2.5' }))).toBe(2.5);
    for (const q of ['', ' ', '0', '-1', 'abc']) expect(quantityOf(line({ quantity: q }))).toBe(0);
  });
});

describe('payloadLine', () => {
  it('sends ids, the count and only what was typed', () => {
    expect(payloadLine(line())).toEqual({ productId: 'p1', quantity: 2 });
    expect(payloadLine(line({ price: 900 }))).toEqual({ productId: 'p1', quantity: 2, unitPrice: 900 });
    expect(payloadLine(line({ discount: { kind: 'percent', value: 10 } }))).toEqual({ productId: 'p1', quantity: 2, discount: { kind: 'percent', value: 10 } });
  });
  it('never sends a price or discount for a package', () => {
    const pkg = line({ price: 5, discount: { kind: 'amount', value: 1 }, package: { picks: [], note: '', summary: 'Box' } });
    expect(payloadLine(pkg)).toEqual({ productId: 'p1', quantity: 2, package: { picks: [], note: '' } });
  });
});

describe('pricedFor', () => {
  const priced = { subtotal: 0, tax: 0, total: 0, lines: [{ productId: 'p1', quantity: 2, unitPrice: 900, lineTotal: 1800 }, { productId: 'p2', quantity: 1, unitPrice: 50, lineTotal: 50 }] };
  it('matches by place, then by product and quantity', () => {
    expect(pricedFor(priced, [line(), line({ key: 'b', productId: 'p2', quantity: '1' })])).toEqual(priced.lines);
    expect(pricedFor(priced, [line({ key: 'b', productId: 'p2', quantity: '1' }), line()])).toEqual([priced.lines[1], priced.lines[0]]);
  });
  it('gives nothing for a line the server did not price, or before it priced anything', () => {
    expect(pricedFor(priced, [line({ quantity: '7' })])).toEqual([null]);
    expect(pricedFor(null, [line()])).toEqual([null]);
  });
});

describe('lineShown', () => {
  it('shows the list price and its total before the server answers', () => {
    expect(lineShown(line(), null)).toMatchObject({ unit: 1000, total: 2000, was: null, changed: null });
  });
  it('shows the server price, and what it was, when a price or discount changed it', () => {
    expect(lineShown(line({ price: 900 }), { productId: 'p1', quantity: 2, unitPrice: 900, lineTotal: 1800 })).toMatchObject({ unit: 900, total: 1800, was: 1000, changed: 'price' });
    expect(lineShown(line({ discount: { kind: 'percent', value: 10 } }), { productId: 'p1', quantity: 2, unitPrice: 900, lineTotal: 1800 })).toMatchObject({ unit: 900, was: 1000, changed: 'discount' });
  });
  it('has no total for a quantity that is not a number', () => {
    expect(lineShown(line({ quantity: '' }), null).total).toBeNull();
  });
});

describe('listEstimate and readyToPlace', () => {
  it('adds list prices times quantities, leaving out packages', () => {
    expect(listEstimate([line(), line({ key: 'b', quantity: '1', listPrice: 50 }), line({ key: 'c', package: { picks: [], note: '', summary: '' } })])).toBe(2050);
    expect(listEstimate([line({ listPrice: null })])).toBeNull();
  });
  it('needs a customer and every quantity above nothing', () => {
    expect(readyToPlace(true, [line()])).toBe(true);
    expect(readyToPlace(false, [line()])).toBe(false);
    expect(readyToPlace(true, [])).toBe(false);
    expect(readyToPlace(true, [line({ quantity: '0' })])).toBe(false);
  });
});

describe('readTypedPrice', () => {
  it('reads a price to the cent and refuses anything else', () => {
    expect(readTypedPrice('1,200')).toBeNull();
    expect(readTypedPrice('1200.456')).toBe(1200.46);
    for (const t of ['', '0', '-5', 'x']) expect(readTypedPrice(t)).toBeNull();
  });
});

describe('a line in a unit of the item', () => {
  const base = { key: 'k1', productId: 'p1', name: 'Tea', quantity: '2', listPrice: 100, basePrice: 100, baseUnit: 'PC' };
  const carton = { id: 'u-ct', code: 'CT', size: 12, price: null };

  it('moves to the unit with the pieces\' price times its size as the guide, and sends the unit', () => {
    const moved = changeLineUnit(base, carton);
    expect(moved.unit).toEqual({ id: 'u-ct', code: 'CT', size: 12 });
    expect(moved.listPrice).toBe(1200);
    expect(payloadLine(moved)).toMatchObject({ productId: 'p1', quantity: 2, unitId: 'u-ct' });
  });
  it('uses the price set for the unit as the guide when there is one', () => {
    expect(changeLineUnit(base, { ...carton, price: 1100 }).listPrice).toBe(1100);
  });
  it('drops a price or discount typed for the old unit, because it was for one of that unit', () => {
    const moved = changeLineUnit({ ...base, price: 90, discount: { kind: 'percent', value: 5 } }, carton);
    expect(moved.price).toBeUndefined();
    expect(moved.discount).toBeUndefined();
  });
  it('goes back to the base unit, with no unit sent and the base price as the guide', () => {
    const back = changeLineUnit(changeLineUnit(base, carton), null);
    expect(back.unit).toBeUndefined();
    expect(back.listPrice).toBe(100);
    expect(payloadLine(back)).not.toHaveProperty('unitId');
  });
  it('finds its priced answer by the quantity in base units, and shows what one unit came to', () => {
    const line = changeLineUnit({ ...base, quantity: '3' }, { ...carton, price: 1300 });
    const priced = { subtotal: 3900, tax: 0, total: 3900, lines: [{ productId: 'p1', quantity: 36, unitPrice: 108.3333, lineTotal: 3900, unit: { code: 'CT', count: 3, unitPrice: 1300 } }] };
    const [answer] = pricedFor(priced, [line]);
    expect(answer?.lineTotal).toBe(3900);
    expect(lineShown(line, answer ?? null)).toMatchObject({ unit: 1300, total: 3900 });
  });
});

describe('heldLinesOf', () => {
  it('lists the lines of one item with the unit each is in, leaving out packages, other items and empty quantities', () => {
    const carton = { id: 'u-ctn', code: 'CTN', size: 12 };
    const lines = [
      line({ key: 'a', quantity: '2', unit: carton }),
      line({ key: 'b', quantity: '5' }),
      line({ key: 'c', quantity: '', unit: carton }),
      line({ key: 'd', productId: 'p2', quantity: '9' }),
      line({ key: 'e', quantity: '1', package: { picks: [], note: '', summary: 'A package' } }),
    ];
    expect(heldLinesOf(lines, 'p1')).toEqual([
      { quantity: 2, unit: { id: 'u-ctn', code: 'CTN', perUnit: 12 } },
      { quantity: 5, unit: null },
    ]);
    expect(heldLinesOf(lines, 'p3')).toEqual([]);
  });
});
