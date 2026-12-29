import { moneyWords } from '@/lib/money-words';
import { describe, expect, it } from 'vitest';
import { addToCart, changeUnit, discountWords, guideTotal, readDiscount, removeLine, setDiscount, setLot, setPrice, setQuantity, stepLine, unitCount, type Cart } from './cart';

const item = (id: string, price: number | null = 100) => ({ productId: id, name: id, listPrice: price, imageUrl: '' });

const money = (n: number): string => moneyWords(n, 'KES');

describe('the till cart', () => {
  it('adds one more when the same product is tapped again, and a new line for a new product', () => {
    let cart: Cart = [];
    cart = addToCart(cart, item('a'), 'k1');
    cart = addToCart(cart, item('a'), 'k2');
    cart = addToCart(cart, item('b'), 'k3');
    expect(cart.map((l) => [l.productId, l.quantity])).toEqual([['a', 2], ['b', 1]]);
  });

  it('keeps a package as a line of its own however many times it is added', () => {
    let cart: Cart = addToCart([], item('p'), 'k1');
    cart = addToCart(cart, { ...item('p'), package: { picks: [], note: '' } }, 'k2');
    cart = addToCart(cart, { ...item('p'), package: { picks: [], note: 'x' } }, 'k3');
    expect(cart).toHaveLength(3);
  });

  it('steps a line down and takes it off at zero, and sets a typed quantity', () => {
    let cart: Cart = addToCart([], item('a'), 'k1');
    cart = stepLine(cart, 'k1', 1);
    expect(cart[0]?.quantity).toBe(2);
    cart = stepLine(cart, 'k1', -1);
    cart = stepLine(cart, 'k1', -1);
    expect(cart).toHaveLength(0);
    cart = addToCart([], item('a'), 'k1');
    expect(setQuantity(cart, 'k1', 3.5)[0]?.quantity).toBe(3.5);
    expect(setQuantity(cart, 'k1', 0)).toHaveLength(0);
    expect(setQuantity(cart, 'k1', Number.NaN)).toHaveLength(0);
    expect(removeLine(cart, 'nope')).toHaveLength(1);
  });

  it('counts units and gives a guide total only when every price is known', () => {
    let cart: Cart = addToCart([], item('a', 50), 'k1');
    cart = addToCart(cart, item('b', 20.5), 'k2');
    cart = setQuantity(cart, 'k2', 2);
    expect(unitCount(cart)).toBe(3);
    expect(guideTotal(cart)).toBe(91);
    expect(guideTotal(addToCart(cart, item('c', null), 'k3'))).toBeNull();
  });

  it('keeps a typed price on its line, rounds it to the cent, and clears it for anything that is not a price', () => {
    const cart: Cart = addToCart([], { productId: 'p1', name: 'Tea', listPrice: 100, imageUrl: '' }, 'k1');
    expect(setPrice(cart, 'k1', 95.456)[0]?.price).toBe(95.46);
    expect(setPrice(setPrice(cart, 'k1', 90), 'k1', null)[0]).not.toHaveProperty('price');
    expect(setPrice(cart, 'k1', 0)[0]).not.toHaveProperty('price');
    expect(setPrice(cart, 'k1', Number.NaN)[0]).not.toHaveProperty('price');
    expect(setPrice(cart, 'other', 50)).toEqual(cart);
  });
});

describe('a discount typed on a line', () => {
  const cart: Cart = addToCart([], item('a'), 'k1');
  it('reads a percentage above 0 and under 100, or an amount above 0, to the cent, and nothing else', () => {
    expect(readDiscount('percent', 12.345)).toEqual({ kind: 'percent', value: 12.35 });
    expect(readDiscount('amount', 50)).toEqual({ kind: 'amount', value: 50 });
    for (const bad of [0, -5, 100, 150, Number.NaN, Number.POSITIVE_INFINITY, 0.001]) expect(readDiscount('percent', bad)).toBeNull();
    for (const bad of [0, -1, Number.NaN, 0.004]) expect(readDiscount('amount', bad)).toBeNull();
  });
  it('sets and clears the discount on its own line only', () => {
    const two = addToCart(cart, item('b'), 'k2');
    const set = setDiscount(two, 'k1', { kind: 'percent', value: 10 });
    expect(set[0]?.discount).toEqual({ kind: 'percent', value: 10 });
    expect(set[1]).not.toHaveProperty('discount');
    expect(setDiscount(set, 'k1', null)[0]).not.toHaveProperty('discount');
    expect(setDiscount(two, 'nope', { kind: 'amount', value: 5 })).toEqual(two);
  });
  it('says it in words', () => {
    expect(discountWords({ kind: 'percent', value: 10 }, money)).toBe('10% off');
    expect(discountWords({ kind: 'amount', value: 50 }, money)).toMatch(/50\.00 off each/);
  });
});

describe('ringing a line up in another unit', () => {
  const box = { id: 'u-box', code: 'BOX', name: 'Box', size: 12, price: 1100 };
  const pack = { id: 'u-pack', code: 'PK', name: 'Pack', size: 6, price: null };
  const choices = { basePrice: 100, baseCode: 'PCS', units: [pack, box] };
  const start = (): Cart => addToCart([], { ...item('a'), choices }, 'k1');

  it('lists the line at the box price, keeps the count, and goes back to the pieces', () => {
    let cart = changeUnit(start(), 'k1', 'u-box');
    expect(cart[0]).toMatchObject({ quantity: 1, listPrice: 1100, unit: { id: 'u-box', code: 'BOX', size: 12 } });
    cart = changeUnit(cart, 'k1', null);
    expect(cart[0]?.unit).toBeUndefined();
    expect(cart[0]?.listPrice).toBe(100);
  });

  it('counts a unit with no price of its own as the pieces it holds', () => {
    expect(changeUnit(start(), 'k1', 'u-pack')[0]?.listPrice).toBe(600);
  });

  it('drops a price or a discount typed for the old unit', () => {
    let cart = setPrice(start(), 'k1', 90);
    cart = setDiscount(cart, 'k1', { kind: 'amount', value: 5 });
    const changed = changeUnit(cart, 'k1', 'u-box')[0];
    expect(changed?.price).toBeUndefined();
    expect(changed?.discount).toBeUndefined();
  });

  it('joins the line to one already in that unit', () => {
    let cart = start();
    cart = addToCart(cart, { ...item('a'), choices, unit: { id: 'u-box', code: 'BOX', size: 12 }, listPrice: 1100 }, 'k2');
    cart = changeUnit(cart, 'k1', 'u-box');
    expect(cart).toHaveLength(1);
    expect(cart[0]).toMatchObject({ key: 'k2', quantity: 2 });
  });

  it('does nothing for an unknown unit, an item with no other units, or the unit it is already in', () => {
    const cart = start();
    expect(changeUnit(cart, 'k1', 'u-nope')).toBe(cart);
    expect(changeUnit(cart, 'k1', null)).toBe(cart);
    const plain = addToCart([], item('b'), 'k9');
    expect(changeUnit(plain, 'k9', 'u-box')).toBe(plain);
  });
});

describe('a batch asked for on a till line', () => {
  it('keeps a line that asks for a batch apart from a plain tap, and lets the box be cleared again', () => {
    let cart: Cart = addToCart([], { ...item('juice'), tracksBatches: true }, 'k1');
    cart = setLot(cart, 'k1', { id: 'lot-late', code: 'LATE' });
    expect(cart[0]?.lot).toEqual({ id: 'lot-late', code: 'LATE' });
    // Tapping the item again rings a separate plain line: the one that asked for a batch is not topped up with whatever comes first.
    cart = addToCart(cart, { ...item('juice'), tracksBatches: true }, 'k2');
    expect(cart.map((l) => [l.key, l.quantity, l.lot?.code ?? null])).toEqual([['k1', 1, 'LATE'], ['k2', 1, null]]);
    cart = addToCart(cart, { ...item('juice'), tracksBatches: true }, 'k3');
    expect(cart.map((l) => [l.key, l.quantity])).toEqual([['k1', 1], ['k2', 2]]);
    cart = setLot(cart, 'k1', null);
    expect(cart[0]?.lot).toBeUndefined();
    expect(setLot(cart, 'nope', { id: 'x', code: 'X' })).toEqual(cart);
  });
});
