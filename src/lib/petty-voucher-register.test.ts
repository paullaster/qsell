import { describe, expect, it } from 'vitest';
import { EMPTY_VOUCHER_FILTER, readVoucherFilter, voucherFilterQuery, vouchersNarrowedBy, vouchersUnfiltered } from './petty-voucher-register';

const ID = '3f2b8c1e-5a4d-4e8f-9b7a-1c2d3e4f5a6b';

describe('readVoucherFilter', () => {
  it('reads nothing as the empty filter, newest first', () => {
    expect(readVoucherFilter(undefined)).toEqual(EMPTY_VOUCHER_FILTER);
    expect(readVoucherFilter(42)).toEqual(EMPTY_VOUCHER_FILTER);
    expect(readVoucherFilter({})).toEqual(EMPTY_VOUCHER_FILTER);
  });

  it('keeps what is valid and drops what is not', () => {
    const f = readVoucherFilter({ query: ' tea ', status: 'paid', kind: 'expense', floatId: ID, writtenFrom: '2026-12-01', writtenTo: '2026-12-31', minAmount: '1,000', maxAmount: '5000.5', mine: 'true', sort: 'largest' });
    expect(f).toEqual({ query: 'tea', status: 'paid', kind: 'expense', floatId: ID, writtenFrom: '2026-12-01', writtenTo: '2026-12-31', minAmount: '1000', maxAmount: '5000.5', mine: true, sort: 'largest' });
    const bad = readVoucherFilter({ status: 'lost', kind: 'gift', floatId: 'x', writtenFrom: '2026-02-30', writtenTo: 'tomorrow', minAmount: '-1', maxAmount: '1e3', sort: 'random' });
    expect(bad).toEqual(EMPTY_VOUCHER_FILTER);
  });

  it('puts ranges that are the wrong way round right', () => {
    expect(readVoucherFilter({ writtenFrom: '2026-12-31', writtenTo: '2026-12-01' })).toMatchObject({ writtenFrom: '2026-12-01', writtenTo: '2026-12-31' });
    expect(readVoucherFilter({ minAmount: '900', maxAmount: '100' })).toMatchObject({ minAmount: '100', maxAmount: '900' });
  });
});

describe('what a filter narrows by', () => {
  it('counts the choices in use but not the search or the sort', () => {
    expect(vouchersNarrowedBy({ ...EMPTY_VOUCHER_FILTER, query: 'x', sort: 'payee' })).toBe(0);
    expect(vouchersNarrowedBy({ ...EMPTY_VOUCHER_FILTER, status: 'paid', mine: true })).toBe(2);
    expect(vouchersUnfiltered({ ...EMPTY_VOUCHER_FILTER, sort: 'oldest' })).toBe(true);
    expect(vouchersUnfiltered({ ...EMPTY_VOUCHER_FILTER, status: 'draft' })).toBe(false);
  });

  it('writes a query string without what is empty or the default sort', () => {
    expect(voucherFilterQuery(EMPTY_VOUCHER_FILTER)).toBe('');
    expect(voucherFilterQuery({ ...EMPTY_VOUCHER_FILTER, status: 'paid', sort: 'payee' })).toBe('status=paid&sort=payee');
  });
});
