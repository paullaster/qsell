import { describe, expect, it } from 'vitest';
import {
  BULK_MAX,
  BULK_STEPS,
  EMPTY_CUSTOMER_FILTER,
  blockedWords,
  customerFilterQuery,
  isBulkStep,
  isOverLimit,
  narrowedBy,
  readCustomerFilter,
} from './customer-register';

const ID = '4c17a012-72b6-4f38-8dc4-5c5e497ab78e';

describe('readCustomerFilter', () => {
  it('starts from nothing narrowed and newest first', () => {
    expect(readCustomerFilter({})).toEqual(EMPTY_CUSTOMER_FILTER);
    expect(readCustomerFilter(null)).toEqual(EMPTY_CUSTOMER_FILTER);
    expect(readCustomerFilter('x')).toEqual(EMPTY_CUSTOMER_FILTER);
  });

  it('drops what is not one of the allowed values instead of guessing', () => {
    const f = readCustomerFilter({ accountType: 'platinum', blocked: 'sometimes', status: 'asleep', sort: 'random', profileId: 'not-an-id', groupId: '1; drop table customers' });
    expect(f).toEqual(EMPTY_CUSTOMER_FILTER);
  });

  it('keeps the values it recognises', () => {
    const f = readCustomerFilter({ accountType: 'credit', blocked: 'any', status: 'inactive', profileId: ID, groupId: ID, sort: 'owing', owing: 'true', overLimit: true });
    expect(f).toMatchObject({ accountType: 'credit', blocked: 'any', status: 'inactive', profileId: ID, groupId: ID, sort: 'owing', owing: true, overLimit: true });
  });

  it('puts a date range the wrong way round right and drops a day that does not exist', () => {
    expect(readCustomerFilter({ createdFrom: '2026-03-10', createdTo: '2026-01-02' })).toMatchObject({ createdFrom: '2026-01-02', createdTo: '2026-03-10' });
    expect(readCustomerFilter({ createdFrom: '2026-02-31' }).createdFrom).toBe('');
    expect(readCustomerFilter({ createdFrom: 'yesterday' }).createdFrom).toBe('');
  });

  it('trims and caps the search text', () => {
    expect(readCustomerFilter({ query: '  Elphas  ' }).query).toBe('Elphas');
    expect(readCustomerFilter({ query: 'x'.repeat(500) }).query).toHaveLength(100);
    expect(readCustomerFilter({ query: 42 }).query).toBe('');
  });
});

describe('narrowedBy and the download address', () => {
  it('does not count the search or the sort', () => {
    expect(narrowedBy({ ...EMPTY_CUSTOMER_FILTER, query: 'a', sort: 'name' })).toBe(0);
    expect(narrowedBy({ ...EMPTY_CUSTOMER_FILTER, accountType: 'credit', owing: true })).toBe(2);
  });

  it('writes only what is set, and carries the sort unless it is the default', () => {
    expect(customerFilterQuery(EMPTY_CUSTOMER_FILTER)).toBe('');
    const q = new URLSearchParams(customerFilterQuery({ ...EMPTY_CUSTOMER_FILTER, accountType: 'cash', owing: true, sort: 'name' }));
    expect(Object.fromEntries(q.entries())).toEqual({ accountType: 'cash', owing: 'true', sort: 'name' });
  });

  it('reads back what it wrote', () => {
    const f = { ...EMPTY_CUSTOMER_FILTER, query: 'mary', accountType: 'credit', blocked: 'ship', createdFrom: '2026-01-01', groupId: ID, overLimit: true, sort: 'limit' as const };
    expect(readCustomerFilter(Object.fromEntries(new URLSearchParams(customerFilterQuery(f)).entries()))).toEqual(f);
  });
});

describe('words and rules', () => {
  it('says nothing for a customer who is not blocked', () => {
    expect(blockedWords('none')).toBe('');
    expect(blockedWords('invoice')).toBe('Cannot be invoiced');
  });

  it('is over the limit only for a credit customer who owes more than the limit', () => {
    expect(isOverLimit('credit', 30000.01, 30000)).toBe(true);
    expect(isOverLimit('credit', 30000, 30000)).toBe(false);
    expect(isOverLimit('cash', 500, 0)).toBe(false);
  });

  it('knows its bulk steps, each with the permission that guards it', () => {
    expect(isBulkStep('block')).toBe(true);
    expect(isBulkStep('delete')).toBe(false);
    expect(BULK_STEPS.add_to_group.needs).toBe('pricing:manage');
    expect(BULK_STEPS.block.needs).toBe('customers:update');
    expect(BULK_MAX).toBeGreaterThan(0);
  });
});
