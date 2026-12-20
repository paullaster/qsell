import { describe, expect, it } from 'vitest';
import { depositOf, depositWords, advanceCeiling, amendmentNeedsApproval, checkAdvance, checkPoHeader, checkPoLine, describeChanges, discountCents, emptyPoHeader, emptyPoLine, grossCents, lineAmounts, orderTotals, percentFromAmount, type Snapshot, type SnapshotLine } from './purchase-order';

describe('a discount in money or in percent', () => {
  const base = { quantity: '10', unitPrice: '1000', discountPercent: '0', taxRate: '16' };
  it('works the same line out either way', () => {
    expect(lineAmounts({ ...base, discountPercent: '5' })).toEqual({ net: 950000, tax: 152000, total: 1102000 });
    expect(lineAmounts({ ...base, discountAmount: '500' })).toEqual({ net: 950000, tax: 152000, total: 1102000 });
  });
  it('uses the amount when there is one, and never takes off more than the line', () => {
    expect(discountCents({ ...base, discountPercent: '50', discountAmount: '100' })).toBe(10000);
    expect(discountCents({ ...base, discountAmount: '999999' })).toBe(grossCents(base));
  });
  it('turns an amount into its percentage to four decimals, and nothing for no discount', () => {
    expect(percentFromAmount(1000000, 50000)).toBe(5);
    expect(percentFromAmount(2100, 100)).toBe(4.7619);
    expect(percentFromAmount(0, 100)).toBe(0);
    expect(percentFromAmount(1000, 0)).toBe(0);
  });
  it('refuses an amount that is more than the line, or not an amount', () => {
    const line = { ...emptyPoLine(), description: 'Cable', quantity: '2', unitPrice: '50', unit: 'PCS' };
    expect(checkPoLine({ ...line, discountAmount: '40' })).toEqual({});
    expect(checkPoLine({ ...line, discountAmount: '101' }).discountAmount).toBeDefined();
    expect(checkPoLine({ ...line, discountAmount: 'ten' }).discountAmount).toBeDefined();
  });
});

describe('amounts', () => {
  it('applies the discount and then the tax, in cents', () => {
    expect(lineAmounts({ quantity: '4', unitPrice: '1250.50', discountPercent: '10', taxRate: '16' })).toEqual({ net: 450180, tax: 72029, total: 522209 });
  });
  it('adds the lines up', () => {
    const t = orderTotals([{ quantity: '2', unitPrice: '100', discountPercent: '0', taxRate: '16' }, { quantity: '1', unitPrice: '50.50', discountPercent: '', taxRate: '' }]);
    expect(t).toEqual({ subtotal: 25050, tax: 3200, total: 28250 });
  });
});

describe('forms', () => {
  it('names what is missing', () => {
    expect(Object.keys(checkPoHeader(emptyPoHeader('2026-10-24'))).sort()).toEqual(['categoryId', 'currency', 'vendorId']);
    expect(Object.keys(checkPoLine({ ...emptyPoLine(), description: 'x' })).sort()).toEqual(['description', 'unitPrice']);
    expect(checkPoLine({ ...emptyPoLine(), description: 'Cable 6mm', unitPrice: '2.25' })).toEqual({});
  });
});

describe('amendments', () => {
  const line0: SnapshotLine = { description: 'Inverter', quantity: '4', unit: 'each', unitPrice: '250.00', discountPercent: '0', taxRate: '0', expectedDate: null };
  const base: Snapshot = { total: '1000.00', expectedDate: '2026-12-01', paymentTerms: '30 days', deliveryTerms: null, requiresAdvancePayment: false, lines: [line0] };
  it('describes a change in words', () => {
    const next: Snapshot = { ...base, total: '750.00', expectedDate: '2026-12-15', lines: [{ ...line0, quantity: '3' }, { description: 'Cable', quantity: '10', unit: 'm', unitPrice: '1.00', discountPercent: '0', taxRate: '0', expectedDate: null }] };
    const out = describeChanges(base, next);
    expect(out).toEqual(expect.arrayContaining(['The order total changed from 1000.00 to 750.00.', 'Expected delivery changed from 2026-12-01 to 2026-12-15.', 'Inverter: quantity 4 to 3.', 'Added: Cable, 10 m at 1.00.']));
    expect(describeChanges(base, base)).toEqual([]);
  });
  it('needs approval for any price change or a rise beyond the tolerance, not for a smaller or later order', () => {
    expect(amendmentNeedsApproval(base, { ...base, lines: [{ ...line0, unitPrice: '240.00' }] }, 0)).toBe(true);
    expect(amendmentNeedsApproval(base, { ...base, total: '1100.00', lines: [{ ...line0, quantity: '4.4' }] }, 5)).toBe(true);
    expect(amendmentNeedsApproval(base, { ...base, total: '1040.00', lines: [{ ...line0, quantity: '4.16' }] }, 5)).toBe(false);
    expect(amendmentNeedsApproval(base, { ...base, total: '750.00', lines: [{ ...line0, quantity: '3' }] }, 0)).toBe(false);
    expect(amendmentNeedsApproval(base, { ...base, expectedDate: '2027-01-01' }, 0)).toBe(false);
    expect(amendmentNeedsApproval(base, { ...base, requiresAdvancePayment: true }, 0)).toBe(true);
  });
});

describe('advance', () => {
  it('cannot exceed the order total less other live advances', () => {
    expect(advanceCeiling(100000, 30000)).toBe(70000);
    expect(advanceCeiling(100000, 200000)).toBe(0);
    expect(checkAdvance('800', 70000, '', 'Deposit to start').amount).toBeDefined();
    expect(checkAdvance('500', 70000, '', 'x').reason).toBeDefined();
    expect(checkAdvance('500', 70000, '2026-12-01', 'Deposit to start')).toEqual({});
  });
});

describe('the deposit an order asks for', () => {
  it('works out a share of the total, or a fixed amount that never exceeds it', () => {
    expect(depositOf('percent', '30', 1_595_000_00)).toBe(478_500_00);
    expect(depositOf('fixed', '100000', 1_595_000_00)).toBe(100_000_00);
    expect(depositOf('fixed', '9999999', 500_00)).toBe(500_00);
    expect(depositOf('percent', '150', 1000_00)).toBe(1000_00);
  });
  it('asks for nothing when no rule is set or the value is missing', () => {
    expect(depositOf('', '30', 1000_00)).toBeNull();
    expect(depositOf('percent', '', 1000_00)).toBeNull();
    expect(depositOf('fixed', '0', 1000_00)).toBeNull();
  });
  it('says the rule in words', () => {
    expect(depositWords('percent', '30', 'KES', 478_500_00)).toBe('The order asks for 30% of its total, KES 478500.00.');
    expect(depositWords('fixed', '100000', 'KES', 100_000_00)).toBe('The order asks for a fixed deposit of KES 100000.00.');
    expect(depositWords('', '', 'KES', 0)).toBeNull();
  });
  it('is checked on the order form only when an advance is required and a rule is chosen', () => {
    const base = { ...emptyPoHeader('2026-12-20'), vendorId: 'v', categoryId: 'c', currency: 'KES' };
    expect(checkPoHeader({ ...base, advanceBasis: 'percent', advanceValue: '30' }).advanceValue).toBeUndefined();
    expect(checkPoHeader({ ...base, requiresAdvancePayment: true, advanceBasis: 'percent', advanceValue: '30' }).advanceValue).toBeUndefined();
    expect(checkPoHeader({ ...base, requiresAdvancePayment: true, advanceBasis: 'percent', advanceValue: '120' }).advanceValue).toBeDefined();
    expect(checkPoHeader({ ...base, requiresAdvancePayment: true, advanceBasis: 'fixed', advanceValue: '' }).advanceValue).toBeDefined();
    expect(checkPoHeader({ ...base, requiresAdvancePayment: true, advanceBasis: '', advanceValue: '' }).advanceValue).toBeUndefined();
  });
});
