import { describe, expect, it } from 'vitest';
import { availableAt, discountReach, documentCursor, documentHref, expiryWords, figure, openQuantity, parseDocumentCursor, statusWords } from './item-card';

const item = { id: 'p1', brand: 'Kimbo', categoryChain: ['cat-oil', 'cat-food'], groupIds: ['g1'] };

describe('what is still to come on an order line', () => {
  it('is ordered less received less cancelled', () => {
    expect(openQuantity(20, 5, 3)).toBe(12);
    expect(openQuantity(10, 0, 0)).toBe(10);
  });
  it('is never below nothing, even when more came than was ordered', () => {
    expect(openQuantity(10, 12, 0)).toBe(0);
    expect(openQuantity(10, 6, 6)).toBe(0);
  });
  it('keeps three decimals and drops floating noise', () => {
    expect(openQuantity(0.3, 0.1, 0)).toBe(0.2);
    expect(openQuantity(1.0005, 0, 0)).toBe(1.001);
  });
});

describe('what is available at one place', () => {
  it('is on hand less promised less what cannot be sold', () => {
    expect(availableAt(10, 3, 2)).toBe(5);
  });
  it('is never shown below nothing', () => {
    expect(availableAt(2, 5, 0)).toBe(0);
  });
});

describe('how a discount rule reaches an item', () => {
  it('reaches every product when it names none', () => {
    expect(discountReach({}, null, item)).toBe('everything');
    expect(discountReach({ all: true }, null, item)).toBe('everything');
  });
  it('says when the item is named on the rule', () => {
    expect(discountReach({ productIds: ['p1', 'p9'] }, null, item)).toBe('product');
  });
  it('says when it is the category, an enclosing category, the brand or a group', () => {
    expect(discountReach({ categoryIds: ['cat-food'] }, null, item)).toBe('category');
    expect(discountReach({ brands: [' kimbo '] }, null, item)).toBe('brand');
    expect(discountReach({ productGroupIds: ['g1'] }, null, item)).toBe('group');
  });
  it('does not reach an item the rule does not name', () => {
    expect(discountReach({ productIds: ['p2'] }, null, item)).toBeNull();
    expect(discountReach({ categoryIds: ['cat-other'] }, null, item)).toBeNull();
    expect(discountReach({ brands: ['Other'] }, null, { ...item, brand: null })).toBeNull();
  });
  it('reaches an item through any slot of a deal, and through a gift', () => {
    const none = { productIds: ['p2'] };
    expect(discountReach(none, { type: 'bundle_deal', slots: [{ target: { productIds: ['p1'] }, quantity: 1 }], price: 10 }, item)).toBe('mix');
    expect(discountReach(none, { type: 'gift', trigger: {}, gifts: [{ productId: 'p1', quantity: 1 }] }, item)).toBe('mix');
    expect(discountReach(none, { type: 'mix_match', set: { productIds: ['p3'] }, quantity: 2, reward: { kind: 'percent', value: 10 } }, item)).toBeNull();
  });
});

describe('how soon a batch runs out', () => {
  it('says so in days from the date given, never from the clock', () => {
    expect(expiryWords('2026-12-10', '2026-12-05')).toBe('Expires in 5 days');
    expect(expiryWords('2026-12-06', '2026-12-05')).toBe('Expires tomorrow');
    expect(expiryWords('2026-12-05', '2026-12-05')).toBe('Expires today');
    expect(expiryWords('2026-12-04', '2026-12-05')).toBe('Expired 1 day ago');
    expect(expiryWords('2026-11-25', '2026-12-05')).toBe('Expired 10 days ago');
    expect(expiryWords(null, '2026-12-05')).toBe('No date');
  });
});

describe('a figure of stock', () => {
  it('drops trailing zeros and keeps three decimals', () => {
    expect(figure(4)).toBe('4');
    expect(figure(2.5)).toBe('2.5');
    expect(figure(0.1 + 0.2)).toBe('0.3');
    expect(figure(1.23456)).toBe('1.235');
  });
});

describe('the documents list', () => {
  it('links the documents that have a page and leaves a quote as plain text', () => {
    expect(documentHref('sales_order', 'ord_1')).toBe('/admin/orders/view/ord_1');
    expect(documentHref('purchase_order', 'abc')).toBe('/admin/vendors/orders/abc');
    expect(documentHref('transfer', 'abc')).toBe('/admin/inventory/transfers/abc');
    expect(documentHref('count', 'abc')).toBe('/admin/inventory/counts/abc');
    expect(documentHref('adjustment', 'abc')).toBe('/admin/inventory/adjustments/abc');
    expect(documentHref('delivery', 'abc')).toBe('/admin/delivery/deliveries/abc');
    expect(documentHref('vendor_return', 'abc')).toBe('/admin/vendors/returns/store/abc');
    expect(documentHref('quote', 'abc')).toBeNull();
    expect(documentHref('credit_note', 'abc')).toBeNull();
  });
  it('writes a cursor and reads it back, and refuses anything else', () => {
    const cursor = documentCursor({ occurredAt: '2026-12-05T10:11:12.123456Z', kind: 'quote', id: 'abc-1' });
    expect(parseDocumentCursor(cursor)).toEqual({ at: '2026-12-05T10:11:12.123456Z', key: 'quote:abc-1' });
    expect(parseDocumentCursor(null)).toBeNull();
    for (const bad of ['', 'x', '2026-12-05|quote:1', '2026-12-05T10:11:12.123456Z|', "2026-12-05T10:11:12.123456Z|a'; DROP TABLE x;--", '2026-12-05T10:11:12.123456Z|nocolon']) {
      expect(parseDocumentCursor(bad), bad).toBeNull();
    }
  });
  it('says a stored status in words', () => {
    expect(statusWords('partially_received')).toBe('Partially received');
    expect(statusWords('')).toBe('');
  });
});
