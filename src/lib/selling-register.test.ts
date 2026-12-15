import { describe, expect, it } from 'vitest';
import { EMPTY_SELLING_FILTER, dayAfter, forKind, readSellingFilter } from './selling-register';

describe('readSellingFilter', () => {
  it('starts from the person\'s own, newest first, with no day named', () => {
    expect(readSellingFilter(undefined)).toEqual(EMPTY_SELLING_FILTER);
    expect(readSellingFilter('nonsense')).toEqual(EMPTY_SELLING_FILTER);
    expect(EMPTY_SELLING_FILTER.who).toBe('mine');
  });
  it('keeps what is valid and drops what is not, never guessing', () => {
    const f = readSellingFilter({ query: '  ORD-1  ', from: '2026-02-30', to: '2026-03-01', payment: 'weird', approval: 'pending', who: 'all', sort: 'oldest' });
    expect(f).toMatchObject({ query: 'ORD-1', from: '', to: '2026-03-01', payment: '', approval: 'pending', who: 'all', sort: 'oldest' });
  });
  it('asks for everyone\'s only when it says so exactly', () => {
    expect(readSellingFilter({ who: 'ALL' }).who).toBe('mine');
    expect(readSellingFilter({ who: true }).who).toBe('mine');
    expect(readSellingFilter({ who: 'all' }).who).toBe('all');
  });
  it('puts a range of days that is the wrong way round right', () => {
    expect(readSellingFilter({ from: '2026-05-10', to: '2026-05-01' })).toMatchObject({ from: '2026-05-01', to: '2026-05-10' });
  });
  it('does not accept a sort or a choice it does not offer, nor a script in a word', () => {
    const f = readSellingFilter({ sort: 'drop table', payment: '<script>', signing: 'maybe', invoiced: 'yes' });
    expect(f).toMatchObject({ sort: 'newest', payment: '', signing: '', invoiced: '' });
  });
  it('cuts a very long search to a sensible size', () => {
    expect(readSellingFilter({ query: 'x'.repeat(500) }).query).toHaveLength(100);
  });
});

describe('the choices a list has', () => {
  it('drops the ones a list does not have, so a stale one never hides rows', () => {
    const f = { ...EMPTY_SELLING_FILTER, signing: 'failed', approval: 'pending', payment: 'credited', invoiced: 'with' };
    expect(forKind(f, 'sales_order')).toMatchObject({ signing: '', approval: 'pending', payment: '', invoiced: 'with' });
    expect(forKind(f, 'sales_invoice')).toMatchObject({ signing: 'failed', approval: '', invoiced: '', payment: 'credited' });
  });
});

describe('dayAfter', () => {
  it('moves the day by days, across a month and a year', () => {
    expect(dayAfter('2026-12-31', 1)).toBe('2027-01-01');
    expect(dayAfter('2026-03-01', -1)).toBe('2026-02-28');
    expect(dayAfter('2026-12-15', 0)).toBe('2026-12-15');
  });
});
