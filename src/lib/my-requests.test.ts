import { describe, expect, it } from 'vitest';
import { EMPTY_MY_FILTER, myFilterQuery, myNarrowedBy, readMyFilter } from './my-requests';

describe('my requests filter', () => {
  it('reads nothing as the plain list, newest first', () => {
    expect(readMyFilter(undefined)).toEqual(EMPTY_MY_FILTER);
    expect(readMyFilter({ status: 'canceled', sort: 'x', query: 5 })).toEqual(EMPTY_MY_FILTER);
  });
  it('keeps a known status and sort and trims the search', () => {
    expect(readMyFilter({ status: 'rejected', sort: 'largest', query: '  PRQ  ' })).toEqual({ query: 'PRQ', status: 'rejected', sort: 'largest' });
    expect(readMyFilter({ query: 'x'.repeat(300) }).query).toHaveLength(100);
  });
  it('counts a status as one narrowing choice and writes only what is set', () => {
    expect(myNarrowedBy({ ...EMPTY_MY_FILTER, status: 'pending' })).toBe(1);
    expect(myNarrowedBy(EMPTY_MY_FILTER)).toBe(0);
    expect(myFilterQuery(EMPTY_MY_FILTER)).toBe('');
    expect(myFilterQuery({ query: 'a b', status: 'approved', sort: 'oldest' })).toBe('query=a+b&status=approved&sort=oldest');
  });
});
