import { describe, expect, it } from 'vitest';
import { EMPTY_SELLING_FILTER, forKind, isUnfiltered, narrowedBy, readSellingFilter, sellingFilterQuery } from './selling-register';

describe('readSellingFilter', () => {
  it('starts from nothing narrowed and the newest first', () => {
    expect(readSellingFilter(undefined)).toEqual(EMPTY_SELLING_FILTER);
    expect(readSellingFilter('nonsense')).toEqual(EMPTY_SELLING_FILTER);
    expect(isUnfiltered(readSellingFilter({}))).toBe(true);
  });
  it('keeps what is valid and drops what is not, never guessing', () => {
    const f = readSellingFilter({
      query: '  ORD-1  ',
      status: 'shipped',
      payment: 'weird',
      approval: 'pending',
      customerId: 'not-an-id',
      branchId: '3f2a6d0e-1b2c-4d5e-8f90-a1b2c3d4e5f6',
      currency: 'kes',
      from: '2026-02-30',
      to: '2026-03-01',
      minTotal: '1,200.50',
      maxTotal: '12a',
      sort: 'largest',
    });
    expect(f).toMatchObject({ query: 'ORD-1', status: 'shipped', payment: '', approval: 'pending', customerId: '', branchId: '3f2a6d0e-1b2c-4d5e-8f90-a1b2c3d4e5f6', currency: 'KES', from: '', to: '2026-03-01', minTotal: '1200.50', maxTotal: '', sort: 'largest' });
  });
  it('puts a range that is the wrong way round right', () => {
    expect(readSellingFilter({ from: '2026-05-10', to: '2026-05-01' })).toMatchObject({ from: '2026-05-01', to: '2026-05-10' });
    expect(readSellingFilter({ minTotal: '500', maxTotal: '100' })).toMatchObject({ minTotal: '100', maxTotal: '500' });
  });
  it('does not accept a sort or a choice it does not offer, nor a script in a word', () => {
    const f = readSellingFilter({ sort: 'drop table', status: '<script>', kind: 'proforma', signing: 'maybe', invoiced: 'yes' });
    expect(f).toMatchObject({ sort: 'newest', status: '', kind: '', signing: '', invoiced: '' });
  });
  it('cuts a very long search to a sensible size', () => {
    expect(readSellingFilter({ query: 'x'.repeat(500) }).query).toHaveLength(100);
  });
});

describe('the narrowing counts and the download address', () => {
  it('counts the choices in use, not the search or the sort', () => {
    expect(narrowedBy({ ...EMPTY_SELLING_FILTER, query: 'a', sort: 'oldest' })).toBe(0);
    expect(narrowedBy({ ...EMPTY_SELLING_FILTER, status: 'pending', from: '2026-01-01' })).toBe(2);
  });
  it('writes only what is set, and leaves the usual sort out', () => {
    expect(sellingFilterQuery(EMPTY_SELLING_FILTER)).toBe('');
    expect(sellingFilterQuery({ ...EMPTY_SELLING_FILTER, status: 'pending', sort: 'oldest' })).toBe('status=pending&sort=oldest');
  });
  it('drops the choices a register does not have, so a stale one never hides rows', () => {
    const f = { ...EMPTY_SELLING_FILTER, status: 'pending', kind: 'tax_invoice', signing: 'failed', approval: 'pending', payment: 'credited' };
    expect(forKind(f, 'sales_order')).toMatchObject({ status: 'pending', approval: 'pending', kind: '', signing: '', payment: '' });
    expect(forKind(f, 'sales_invoice')).toMatchObject({ status: '', approval: '', kind: 'tax_invoice', signing: 'failed', payment: 'credited' });
  });
});
