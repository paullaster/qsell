import { describe, expect, it } from 'vitest';
import { checkDisposition, creditNoteLines, planCredit, splitCredit, suggestedDisposition } from './credit-note-accounting';

describe('credit note accounting', () => {
  it('splits a credit like the sale, and the parts add up to the cent', () => {
    // sale: net 10,000, tax 1,600 (16%)
    const s = splitCredit(5800, 1_000_000, 160_000);
    expect(s).toEqual({ netCents: 5000, taxCents: 800 });
    for (const g of [1, 33, 777, 11599, 116000]) {
      const x = splitCredit(g, 1_000_000, 160_000);
      expect(x.netCents + x.taxCents).toBe(g);
    }
    expect(splitCredit(1000, 5000, 0)).toEqual({ netCents: 1000, taxCents: 0 });
    expect(() => splitCredit(0, 1, 1)).toThrow();
  });
  it('the invoice absorbs what it owes and the rest is excess', () => {
    expect(planCredit(10000, 4000)).toEqual({ appliedCents: 4000, excessCents: 0 });
    expect(planCredit(1500, 4000)).toEqual({ appliedCents: 1500, excessCents: 2500 });
    expect(planCredit(0, 4000)).toEqual({ appliedCents: 0, excessCents: 4000 });
  });
  it('debits returns and tax, credits trade debtors, and balances', () => {
    const lines = creditNoteLines({ netCents: 5000, taxCents: 800 }, { salesReturns: 'R', outputTax: 'T', receivables: 'A' }, 'CN-1');
    expect(lines.map((l) => [l.accountId, l.debitCents, l.creditCents])).toEqual([['R', 5000, 0], ['T', 800, 0], ['A', 0, 5800]]);
    expect(() => creditNoteLines({ netCents: 5000, taxCents: 800 }, { salesReturns: 'R', outputTax: null, receivables: 'A' }, 'x')).toThrow(/tax owed/);
  });
  it('only good goods go back on the shelf', () => {
    expect(checkDisposition('good', 'return_to_stock')).toBeNull();
    expect(checkDisposition('damaged', 'return_to_stock')).toMatch(/good condition/);
    expect(checkDisposition('damaged', 'scrap')).toBeNull();
    expect(suggestedDisposition('damaged_goods')).toBe('scrap');
    expect(suggestedDisposition('returned_goods')).toBe('return_to_stock');
  });
});

describe('credit note returns shared over posting groups', () => {
  const accounts = { salesReturns: 'ret-default', outputTax: 'tax', receivables: 'debtors' };
  it('shares the returns over the groups of the items, to the cent, and still balances against the debtor', () => {
    const lines = creditNoteLines({ netCents: 1000, taxCents: 160 }, { ...accounts, salesReturnsParts: [{ accountId: 'ret-a', weight: 2 }, { accountId: 'ret-b', weight: 1 }] }, 'CN-1');
    expect(lines.filter((l) => l.debitCents > 0 && l.accountId.startsWith('ret-')).map((l) => [l.accountId, l.debitCents])).toEqual([['ret-a', 667], ['ret-b', 333]]);
    const debit = lines.reduce((n, l) => n + l.debitCents, 0);
    const credit = lines.reduce((n, l) => n + l.creditCents, 0);
    expect(debit).toBe(credit);
    expect(credit).toBe(1160);
  });
  it('is the one returns line it always was with no parts, and the group\'s own account with a single part', () => {
    const none = creditNoteLines({ netCents: 1000, taxCents: 0 }, accounts, 'CN-2');
    expect(none.filter((l) => l.debitCents > 0).map((l) => [l.accountId, l.debitCents])).toEqual([['ret-default', 1000]]);
    const one = creditNoteLines({ netCents: 1000, taxCents: 0 }, { ...accounts, salesReturnsParts: [{ accountId: 'ret-a', weight: 5 }] }, 'CN-3');
    expect(one.filter((l) => l.debitCents > 0).map((l) => [l.accountId, l.debitCents])).toEqual([['ret-a', 1000]]);
  });
});
