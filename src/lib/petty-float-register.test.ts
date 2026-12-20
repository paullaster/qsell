import { describe, expect, it } from 'vitest';
import { EMPTY_FLOAT_FILTER, floatFilterQuery, floatsNarrowedBy, floatsUnfiltered, readFloatFilter } from './petty-float-register';

const ID = '3f2b8c1e-5a4d-4e8f-9b7a-1c2d3e4f5a6b';

describe('readFloatFilter', () => {
  it('reads nothing as the empty filter, newest first', () => {
    expect(readFloatFilter(undefined)).toEqual(EMPTY_FLOAT_FILTER);
    expect(readFloatFilter('x')).toEqual(EMPTY_FLOAT_FILTER);
    expect(readFloatFilter({})).toEqual(EMPTY_FLOAT_FILTER);
  });

  it('keeps what is valid and drops what is not', () => {
    const f = readFloatFilter({ query: '  front desk ', state: 'off', custodianId: ID, currency: 'kes', minCash: '1,000', maxCash: '5000.50', lowOnly: 'true', needsTopUp: true, mine: 'yes', sort: 'lowest' });
    expect(f).toEqual({ query: 'front desk', state: 'off', custodianId: ID, currency: 'KES', minCash: '1000', maxCash: '5000.50', lowOnly: true, needsTopUp: true, mine: false, sort: 'lowest' });
    const bad = readFloatFilter({ state: 'paused', custodianId: 'not-an-id', currency: 'K3', minCash: '-5', maxCash: '1e9', sort: 'drop table' });
    expect(bad).toEqual(EMPTY_FLOAT_FILTER);
  });

  it('puts a range that is the wrong way round right, and cuts a long search', () => {
    expect(readFloatFilter({ minCash: '900', maxCash: '100' })).toMatchObject({ minCash: '100', maxCash: '900' });
    expect(readFloatFilter({ query: 'a'.repeat(400) }).query).toHaveLength(100);
  });
});

describe('what a filter narrows by', () => {
  it('counts the choices in use but not the search or the sort', () => {
    expect(floatsNarrowedBy({ ...EMPTY_FLOAT_FILTER, query: 'x', sort: 'name' })).toBe(0);
    expect(floatsNarrowedBy({ ...EMPTY_FLOAT_FILTER, state: 'on', lowOnly: true })).toBe(2);
    expect(floatsUnfiltered({ ...EMPTY_FLOAT_FILTER, sort: 'oldest' })).toBe(true);
    expect(floatsUnfiltered({ ...EMPTY_FLOAT_FILTER, query: 'x' })).toBe(false);
  });

  it('writes a query string without what is empty or the default sort', () => {
    expect(floatFilterQuery(EMPTY_FLOAT_FILTER)).toBe('');
    expect(floatFilterQuery({ ...EMPTY_FLOAT_FILTER, lowOnly: true, sort: 'name', query: 'a b' })).toBe('query=a+b&lowOnly=true&sort=name');
  });
});
