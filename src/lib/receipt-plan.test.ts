import { describe, expect, it } from 'vitest';
import { planWithRest } from './receipt-detail';

const open = [
  { entryId: 'a', remaining: '100.00' },
  { entryId: 'b', remaining: '200.00' },
  { entryId: 'c', remaining: '300.00' },
];

describe('a receipt that names some invoices', () => {
  it('gives the named invoice what was typed and the rest to the oldest others', () => {
    const plan = planWithRest(open, { b: '150' }, '400', true);
    expect(plan.merged).toEqual({ b: '150', a: '100.00', c: '150.00' });
    expect(plan.auto).toEqual({ a: '100.00', c: '150.00' });
    expect(plan.left).toBe(0);
  });

  it('keeps the rest unapplied when spreading is off', () => {
    const plan = planWithRest(open, { b: '150' }, '400', false);
    expect(plan.merged).toEqual({ b: '150' });
    expect(plan.left).toBe(25000);
  });

  it('leaves what no invoice can take unapplied', () => {
    const plan = planWithRest(open, { a: '100' }, '1000', true);
    expect(plan.merged).toEqual({ a: '100', b: '200.00', c: '300.00' });
    expect(plan.left).toBe(40000);
  });

  it('ignores amounts for invoices that are not open and amounts that are not numbers', () => {
    const plan = planWithRest(open, { zzz: '50', a: 'x' }, '100', true);
    expect(plan.merged).toEqual({ a: '100.00' });
  });

  it('spreads nothing when the typed amounts already use the whole receipt', () => {
    const plan = planWithRest(open, { c: '300' }, '300', true);
    expect(plan.auto).toEqual({});
    expect(plan.left).toBe(0);
  });
});
