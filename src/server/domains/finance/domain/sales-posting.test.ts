import { describe, expect, it } from 'vitest';
import { cashSaleLines, creditInvoiceLines, rebateLines, saleCredits, splitSale } from './sales-posting';

const accts = { sales: 'S', outputTax: 'T', serviceCharge: 'C', receivables: 'R' };
const sum = (l: { debitCents: number; creditCents: number }[]) => [l.reduce((n, x) => n + x.debitCents, 0), l.reduce((n, x) => n + x.creditCents, 0)];

describe('sales posting lines', () => {
  it('a credit invoice debits receivables with the total and credits sales, tax and shipping', () => {
    const lines = creditInvoiceLines({ totalCents: 11600, taxCents: 1600, shippingCents: 500 }, accts, 'INV-1');
    expect(lines.map((l) => [l.accountId, l.debitCents, l.creditCents])).toEqual([
      ['R', 11600, 0], ['S', 0, 9500], ['T', 0, 1600], ['C', 0, 500],
    ]);
    const [d, c] = sum(lines);
    expect(d).toBe(c);
  });
  it('leaves out zero lines and needs no tax account when no tax was charged', () => {
    const lines = saleCredits({ totalCents: 5000, taxCents: 0, shippingCents: 0 }, { sales: 'S', outputTax: null, serviceCharge: null }, 'x');
    expect(lines).toHaveLength(1);
  });
  it('refuses when tax or shipping was charged but has no account, or the shape is impossible', () => {
    expect(() => saleCredits({ totalCents: 1160, taxCents: 160, shippingCents: 0 }, { sales: 'S', outputTax: null, serviceCharge: null }, 'x')).toThrow(/tax owed/);
    expect(() => saleCredits({ totalCents: 1000, taxCents: 0, shippingCents: 100 }, { sales: 'S', outputTax: null, serviceCharge: null }, 'x')).toThrow(/service-charge/);
    expect(() => splitSale({ totalCents: 100, taxCents: 80, shippingCents: 40 })).toThrow();
    expect(() => splitSale({ totalCents: 0, taxCents: 0, shippingCents: 0 })).toThrow();
  });
  it('a cash sale debits however it was paid, and the parts must add up to the total', () => {
    const f = { totalCents: 10000, taxCents: 1379, shippingCents: 0 };
    const lines = cashSaleLines(f, accts, [{ accountId: 'B', cents: 7000, description: 'M-Pesa' }, { accountId: 'G', cents: 3000, description: 'Gift card' }], 'O-1');
    const [d, c] = sum(lines);
    expect(d).toBe(10000);
    expect(c).toBe(10000);
    expect(() => cashSaleLines(f, accts, [{ accountId: 'B', cents: 9000, description: 'x' }], 'O-1')).toThrow(/adds up/);
  });
  it('a rebate costs the business and reduces what the customer owes', () => {
    const [d, c] = sum(rebateLines(60000, 'E', 'R', 'Q1'));
    expect(d).toBe(60000);
    expect(c).toBe(60000);
  });
});

describe('a sale\'s income shared over posting groups', () => {
  const figures = { totalCents: 11600, taxCents: 1600, shippingCents: 0 };
  const accounts = { sales: 'sales-default', outputTax: 'tax', serviceCharge: null, receivables: 'debtors' };
  it('credits each group\'s income account its share to the cent, and the invoice still balances', () => {
    const lines = creditInvoiceLines(figures, { ...accounts, salesParts: [{ accountId: 'sales-a', weight: 3 }, { accountId: 'sales-b', weight: 1 }, { accountId: 'sales-c', weight: 1 }] }, 'SO-1');
    expect(lines.filter((l) => l.accountId.startsWith('sales-')).map((l) => [l.accountId, l.creditCents])).toEqual([['sales-a', 6000], ['sales-b', 2000], ['sales-c', 2000]]);
    expect(lines.reduce((n, l) => n + l.debitCents, 0)).toBe(lines.reduce((n, l) => n + l.creditCents, 0));
  });
  it('credits a single non-default group its own account, and the default account when no parts are given', () => {
    const one = creditInvoiceLines(figures, { ...accounts, salesParts: [{ accountId: 'sales-a', weight: 1 }] }, 'SO-2');
    expect(one.filter((l) => l.creditCents > 0 && l.accountId.startsWith('sales-')).map((l) => [l.accountId, l.creditCents])).toEqual([['sales-a', 10000]]);
    const none = creditInvoiceLines(figures, accounts, 'SO-3');
    expect(none.filter((l) => l.accountId.startsWith('sales-')).map((l) => [l.accountId, l.creditCents])).toEqual([['sales-default', 10000]]);
  });
});
