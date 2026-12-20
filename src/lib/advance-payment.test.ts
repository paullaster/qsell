import { describe, expect, it } from 'vitest';
import { actionsFor, advanceSteps, amountChoices, checkStaffAdvance, checkSupplierAdvance, limitOf, startingKind, instalmentOf, isLate, leftOf, readAdvanceFilter, recoveredPercent, retireBy, statusWords, statusesOfAdvanceView, type Can } from './advance-payment';

const all: Can = { create: true, approve: true, pay: true, recover: true, writeOff: true };
const none: Can = { create: false, approve: false, pay: false, recover: false, writeOff: false };
const row = (status: Parameters<typeof actionsFor>[0]['status'], over: Partial<Parameters<typeof actionsFor>[0]> = {}) => ({ status, kind: 'expense' as const, createdBy: 'writer', amount: '1000.00', recovered: '0.00', ...over });

describe('what a person may do to an advance', () => {
  it('lets the writer send a draft, and no one else without permission', () => {
    expect(actionsFor(row('draft'), all, 'writer')).toEqual(['submit', 'cancel']);
    expect(actionsFor(row('draft'), none, 'writer')).toEqual([]);
  });
  it('never lets anyone approve their own', () => {
    expect(actionsFor(row('pending_approval'), all, 'writer')).toEqual(['cancel']);
    expect(actionsFor(row('pending_approval'), all, 'other')).toEqual(['approve', 'send_back', 'cancel']);
  });
  it('offers Pay only for staff advances, only when approved, only with the permission', () => {
    expect(actionsFor(row('approved'), all, 'other')).toEqual(['pay', 'cancel']);
    expect(actionsFor(row('approved', { kind: 'supplier' }), all, 'other')).toEqual(['cancel']);
    expect(actionsFor(row('approved'), { ...all, pay: false }, 'other')).toEqual(['cancel']);
  });
  it('offers recovery and write-off on a paid staff advance with something left, each on its own permission', () => {
    expect(actionsFor(row('paid'), all, 'other')).toEqual(['recover', 'write_off']);
    expect(actionsFor(row('paid'), { ...all, writeOff: false }, 'other')).toEqual(['recover']);
    expect(actionsFor(row('paid', { recovered: '1000.00' }), all, 'other')).toEqual([]);
    expect(actionsFor(row('paid', { kind: 'supplier' }), all, 'other')).toEqual([]);
  });
  it('offers nothing on one that has ended', () => {
    for (const s of ['applied', 'refunded', 'written_off', 'cancelled'] as const) expect(actionsFor(row(s), all, 'other')).toEqual([]);
  });
});

describe('the words for a status', () => {
  it('calls a paid staff advance being taken back "In recovery", and a cleared one "Cleared"', () => {
    expect(statusWords({ status: 'paid', kind: 'salary', amount: '100.00', recovered: '10.00' }).label).toBe('In recovery');
    expect(statusWords({ status: 'paid', kind: 'salary', amount: '100.00', recovered: '0.00' }).label).toBe('Paid');
    expect(statusWords({ status: 'applied', kind: 'expense', amount: '100.00', recovered: '100.00' }).label).toBe('Cleared');
    expect(statusWords({ status: 'applied', kind: 'supplier', amount: '100.00', recovered: '100.00' }).label).toBe('Used up');
  });
});

describe('figures', () => {
  it('works out what is left and how much is recovered', () => {
    expect(leftOf({ amount: '1000.00', recovered: '250.50' })).toBe('749.50');
    expect(leftOf({ amount: '10.00', recovered: '10.00' })).toBe('0.00');
    expect(recoveredPercent({ amount: '200.00', recovered: '50.00' })).toBe(25);
    expect(recoveredPercent({ amount: '0.00', recovered: '0.00' })).toBe(0);
  });
  it('splits a salary advance into instalments', () => {
    expect(instalmentOf('1000.00', 3)).toBe('333.33');
    expect(instalmentOf('1000.00', 0)).toBe('1000.00');
  });
  it('finds the deadline and whether it has passed', () => {
    expect(retireBy('2026-12-20', 14)).toBe('2027-01-03');
    expect(isLate({ status: 'paid', kind: 'expense', deadline: '2026-12-01' }, '2026-12-20')).toBe(true);
    expect(isLate({ status: 'applied', kind: 'expense', deadline: '2026-12-01' }, '2026-12-20')).toBe(false);
    expect(isLate({ status: 'paid', kind: 'salary', deadline: '2026-12-01' }, '2026-12-20')).toBe(false);
  });
});

describe('the register filter', () => {
  it('drops what it does not understand', () => {
    expect(readAdvanceFilter({ view: 'nope', kind: 'x', from: '2026-13-45', to: 'abc', search: '  Wanjiku  ' })).toEqual({ view: 'all', search: 'Wanjiku', kind: '', from: '', to: '' });
    expect(readAdvanceFilter({ view: 'recovery', kind: 'salary', from: '2026-01-02' })).toMatchObject({ view: 'recovery', kind: 'salary', from: '2026-01-02' });
  });
  it('maps views to statuses', () => {
    expect(statusesOfAdvanceView('pay')).toEqual(['approved']);
    expect(statusesOfAdvanceView('cleared')).toContain('written_off');
  });
});

describe('checking a staff advance request', () => {
  const ok = { kind: 'salary' as const, payeeRef: 'u1', amount: '5000', reason: 'School fees', dueDate: '', instalments: '5' };
  it('accepts a good request', () => {
    expect(checkStaffAdvance(ok, { salary: '0', expense: '0' })).toEqual({});
  });
  it('refuses a false, empty or oversized one', () => {
    expect(checkStaffAdvance({ ...ok, amount: '-5' }, { salary: '0', expense: '0' }).amount).toBeDefined();
    expect(checkStaffAdvance({ ...ok, amount: '10.123' }, { salary: '0', expense: '0' }).amount).toBeDefined();
    expect(checkStaffAdvance({ ...ok, amount: '9000' }, { salary: '8000', expense: '0' }).amount).toContain('8000.00');
    expect(checkStaffAdvance({ ...ok, payeeRef: ' ' }, { salary: '0', expense: '0' }).payeeRef).toBeDefined();
    expect(checkStaffAdvance({ ...ok, reason: 'a' }, { salary: '0', expense: '0' }).reason).toBeDefined();
    expect(checkStaffAdvance({ ...ok, instalments: '0' }, { salary: '0', expense: '0' }).instalments).toBeDefined();
    expect(checkStaffAdvance({ ...ok, instalments: '25' }, { salary: '0', expense: '0' }).instalments).toBeDefined();
    expect(checkStaffAdvance({ ...ok, kind: 'supplier' }, { salary: '0', expense: '0' }).kind).toBeDefined();
  });
  it('does not ask an expense advance for instalments', () => {
    expect(checkStaffAdvance({ ...ok, kind: 'expense', instalments: '' }, { salary: '0', expense: '0' })).toEqual({});
  });
});

describe('the steps an advance goes through', () => {
  const at = { createdAt: '2026-12-10T07:00:00Z', approvedAt: null, paidAt: null };
  const of = (status: Parameters<typeof actionsFor>[0]['status'], kind: 'supplier' | 'salary' | 'expense' = 'expense') => advanceSteps({ status, kind, amount: '100.00', recovered: '0.00', ...at });
  const states = (status: Parameters<typeof actionsFor>[0]['status'], kind?: 'supplier' | 'salary' | 'expense') => of(status, kind).map((s) => s.state);
  it('walks written, approved, paid, cleared', () => {
    expect(states('draft')).toEqual(['current', 'waiting', 'waiting', 'waiting']);
    expect(states('approved')).toEqual(['done', 'done', 'current', 'waiting']);
    expect(states('paid')).toEqual(['done', 'done', 'done', 'current']);
    expect(states('applied')).toEqual(['done', 'done', 'done', 'done']);
  });
  it('says waiting for approval while it waits, and stops at a cancellation', () => {
    expect(of('pending_approval')[0]).toMatchObject({ label: 'Waiting for approval', state: 'current' });
    expect(states('cancelled')).toEqual(['done', 'waiting', 'waiting', 'waiting']);
  });
  it('names the last step for the kind, and a write-off', () => {
    expect(of('paid', 'supplier')[3]?.label).toBe('Used against invoices');
    expect(of('paid', 'salary')[3]?.label).toBe('Cleared');
    expect(of('written_off')[3]?.label).toBe('Written off');
  });
});

describe('the new advance form', () => {
  it('starts on the kind asked for, or on the order', () => {
    expect(startingKind(true, 'salary')).toBe('supplier');
    expect(startingKind(false, 'salary')).toBe('salary');
    expect(startingKind(false, 'supplier')).toBe('expense');
    expect(startingKind(false, null)).toBe('expense');
  });
  it('finds the limit of a kind, and none for a supplier advance', () => {
    expect(limitOf('salary', { salary: '5', expense: '9' })).toBe('5');
    expect(limitOf('expense', { salary: '5', expense: '9' })).toBe('9');
    expect(limitOf('supplier', { salary: '5', expense: '9' })).toBeNull();
  });
  it('checks a supplier advance', () => {
    expect(checkSupplierAdvance('500', 'A deposit')).toEqual({});
    expect(checkSupplierAdvance('0', 'a')).toEqual({ amount: 'Give the amount as a figure above zero.', reason: 'Say what the advance is for.' });
  });
});

describe('the amounts offered against an order', () => {
  it('offers a quarter, a half and all of what is allowed', () => {
    expect(amountChoices('1000.00')).toEqual([{ label: '25%', amount: '250.00' }, { label: '50%', amount: '500.00' }, { label: '100%', amount: '1000.00' }]);
  });
  it('offers nothing when nothing is allowed', () => {
    expect(amountChoices('0.00')).toEqual([]);
  });
});
