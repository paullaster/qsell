import { describe, expect, it } from 'vitest';
import { ageBucket, approvalRefusal, checkAllocations, checkVoucherHeader, needsThreePeople, releaseRefusal } from './vendor-payment';

describe('voucher forms', () => {
  it('names what is missing', () => {
    expect(checkVoucherHeader({ kind: 'invoices', vendorId: 'v', methodId: 'm', narration: '', advanceId: '' })).toEqual({});
    expect(Object.keys(checkVoucherHeader({ kind: 'advance', vendorId: '', methodId: '', narration: '', advanceId: '' })).sort()).toEqual(['advanceId', 'methodId', 'vendorId']);
  });
  it('allocates within what is open, once per invoice', () => {
    const items = [{ purchaseInvoiceId: 'a', availableCents: 10_000 }, { purchaseInvoiceId: 'b', availableCents: 500 }];
    expect(checkAllocations(items, [{ purchaseInvoiceId: 'a', amount: '60.50' }, { purchaseInvoiceId: 'b', amount: '5' }])).toEqual({ problems: {}, totalCents: 6550 });
    const bad = checkAllocations(items, [{ purchaseInvoiceId: 'a', amount: '100.01' }, { purchaseInvoiceId: 'a', amount: '1' }, { purchaseInvoiceId: 'z', amount: '1' }, { purchaseInvoiceId: 'b', amount: '0' }]);
    expect(Object.keys(bad.problems).sort()).toEqual(['allocation.0', 'allocation.1', 'allocation.2', 'allocation.3']);
    expect(checkAllocations(items, []).problems.allocations).toMatch(/at least one/);
  });
});

describe('a payment on account', () => {
  it('needs an amount and a reason, since there is no invoice to say', () => {
    expect(checkVoucherHeader({ kind: 'on_account', vendorId: 'v', methodId: 'm', narration: 'Deposit for next season', advanceId: '', amount: '1500.50' })).toEqual({});
    expect(Object.keys(checkVoucherHeader({ kind: 'on_account', vendorId: 'v', methodId: 'm', narration: ' ', advanceId: '', amount: '0' })).sort()).toEqual(['amount', 'narration']);
  });
});

describe('who may do what', () => {
  it('needs three people only from the threshold up, and 0 turns it off', () => {
    expect(needsThreePeople(9_999_999, 10_000_000)).toBe(false);
    expect(needsThreePeople(10_000_000, 10_000_000)).toBe(true);
    expect(needsThreePeople(99_999_999, 0)).toBe(false);
  });
  it('keeps the approver from the preparer, and the payer from both when the sum is large', () => {
    expect(approvalRefusal('u1', 'u1')).toMatch(/another person/);
    expect(approvalRefusal('u2', 'u1')).toBeNull();
    expect(releaseRefusal('u1', 'u1', 'u2', true)).toMatch(/third person/);
    expect(releaseRefusal('u2', 'u1', 'u2', true)).toMatch(/third person/);
    expect(releaseRefusal('u3', 'u1', 'u2', true)).toBeNull();
    expect(releaseRefusal('u1', 'u1', 'u2', false)).toBeNull();
  });
});

describe('ageing', () => {
  it('puts an open invoice in its column by due date, using the invoice date when there is none', () => {
    expect(ageBucket('2026-11-01', '2026-10-01', '2026-10-25')).toBe('not_due');
    expect(ageBucket('2026-10-25', '2026-10-01', '2026-10-25')).toBe('not_due');
    expect(ageBucket('2026-10-24', '2026-10-01', '2026-10-25')).toBe('d1_30');
    expect(ageBucket('2026-09-24', '2026-08-01', '2026-10-25')).toBe('d31_60');
    expect(ageBucket('2026-08-25', '2026-08-01', '2026-10-25')).toBe('d61_90');
    expect(ageBucket(null, '2026-06-01', '2026-10-25')).toBe('d90_plus');
  });
});

describe('voucher views', () => {
  it('reads a view from the browser, and anything unexpected is "all"', async () => {
    const { readVoucherView, statusesOfView } = await import('./vendor-payment');
    expect(readVoucherView('approve')).toBe('approve');
    expect(readVoucherView('x; drop table')).toBe('all');
    expect(readVoucherView(undefined)).toBe('all');
    expect(statusesOfView('pay')).toEqual(['approved']);
    expect(statusesOfView('all')).toContain('reversed');
  });
});

describe('voucher filter', () => {
  it('reads what the browser sends and drops what it cannot trust', async () => {
    const { readVoucherFilter, voucherFilterQuery, voucherNarrowedBy, EMPTY_VOUCHER_FILTER } = await import('./vendor-payment');
    expect(readVoucherFilter({})).toEqual(EMPTY_VOUCHER_FILTER);
    const f = readVoucherFilter({ view: 'pay', search: '  PV-12 ', kind: 'advance', from: '2026-12-01', to: '2026-13-45' });
    expect(f).toEqual({ view: 'pay', search: 'PV-12', kind: 'advance', from: '2026-12-01', to: '' });
    expect(readVoucherFilter({ kind: 'x', from: 'yesterday', search: 5 })).toEqual(EMPTY_VOUCHER_FILTER);
    expect(voucherNarrowedBy(f)).toBe(2);
    expect(voucherFilterQuery(f)).toBe('view=pay&search=PV-12&kind=advance&from=2026-12-01');
    expect(voucherFilterQuery(EMPTY_VOUCHER_FILTER)).toBe('');
  });
});

describe('look-alike payments and evidence', () => {
  it('names the earlier voucher', async () => {
    const { duplicateWords } = await import('./vendor-payment');
    expect(duplicateWords([], 30)).toBe('');
    expect(duplicateWords([{ number: 'PV-12', status: 'paid', createdOn: '2026-12-12' }], 30)).toContain('PV-12 (paid, written 2026-12-12)');
    expect(duplicateWords([{ number: null, status: 'draft', createdOn: '2026-12-12' }, { number: 'PV-9', status: 'approved', createdOn: '2026-12-01' }], 7)).toContain('a draft (draft, written 2026-12-12) and 1 more');
  });
  it('asks for a document only at or above the limit, and never when the limit is 0', async () => {
    const { needsDocument } = await import('./vendor-payment');
    expect(needsDocument(5_000_000, 5_000_000, 0)).toBe(true);
    expect(needsDocument(4_999_999, 5_000_000, 0)).toBe(false);
    expect(needsDocument(5_000_000, 5_000_000, 1)).toBe(false);
    expect(needsDocument(99_999_999, 0, 0)).toBe(false);
  });
});
