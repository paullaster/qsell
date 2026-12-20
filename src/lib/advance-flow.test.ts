import { describe, expect, it } from 'vitest';
import { amountChoices, isOverdue, leftToUse, shareOfOrder, stepsOf, usedPercent, type AdvanceFacts } from './advance-flow';

const base: AdvanceFacts = { status: 'draft', amount: '500000.00', used: '0.00', dueDate: '2026-12-19', createdAt: '2026-12-15T07:00:00Z', approvedAt: null, paidAt: null };
const states = (a: Partial<AdvanceFacts>) => stepsOf({ ...base, ...a }).map((s) => `${s.id}:${s.state}`);

describe('steps', () => {
  it('a draft is at its first step', () => {
    expect(states({})).toEqual(['written:current', 'approved:waiting', 'paid:waiting', 'used:waiting']);
  });
  it('one waiting for approval says so and is the current step', () => {
    const s = stepsOf({ ...base, status: 'pending_approval' });
    expect(s[0]).toMatchObject({ label: 'Waiting for approval', state: 'current' });
  });
  it('an approved one is waiting to be paid', () => {
    expect(states({ status: 'approved', approvedAt: '2026-12-16T08:00:00Z' })).toEqual(['written:done', 'approved:done', 'paid:current', 'used:waiting']);
  });
  it('a paid one is waiting to be used', () => {
    expect(states({ status: 'paid' })).toEqual(['written:done', 'approved:done', 'paid:done', 'used:current']);
  });
  it('a used one has every step done', () => {
    expect(states({ status: 'applied' })).toEqual(['written:done', 'approved:done', 'paid:done', 'used:done']);
  });
  it('one that ended has no step still to come', () => {
    expect(states({ status: 'cancelled' }).some((s) => s.endsWith(':current'))).toBe(false);
  });
});

describe('amounts', () => {
  it('works out what is used and what is left', () => {
    const a = { amount: '500000.00', used: '125000.00' };
    expect(usedPercent(a)).toBe(25);
    expect(leftToUse(a)).toBe('375000.00');
  });
  it('never goes past the whole or below nothing', () => {
    expect(usedPercent({ amount: '100.00', used: '150.00' })).toBe(100);
    expect(leftToUse({ amount: '100.00', used: '150.00' })).toBe('0.00');
    expect(usedPercent({ amount: '0', used: '0' })).toBe(0);
  });
  it('gives the share of the order', () => {
    expect(shareOfOrder('500000.00', '1595000.00')).toBe(31);
    expect(shareOfOrder('10', '0')).toBe(0);
  });
  it('offers a quarter, a half and all of the ceiling', () => {
    expect(amountChoices('1000.00')).toEqual([
      { label: '25%', amount: '250.00' },
      { label: '50%', amount: '500.00' },
      { label: '100%', amount: '1000.00' },
    ]);
    expect(amountChoices('0')).toEqual([]);
  });
});

describe('overdue', () => {
  it('is late only while unpaid and past its day', () => {
    expect(isOverdue({ status: 'approved', dueDate: '2026-12-19' }, '2026-12-20')).toBe(true);
    expect(isOverdue({ status: 'approved', dueDate: '2026-12-19' }, '2026-12-19')).toBe(false);
    expect(isOverdue({ status: 'paid', dueDate: '2026-12-01' }, '2026-12-20')).toBe(false);
    expect(isOverdue({ status: 'draft', dueDate: null }, '2026-12-20')).toBe(false);
  });
});
