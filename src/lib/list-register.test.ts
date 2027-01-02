import { describe, expect, it } from 'vitest';
import { defaultSortOf, emptyRegisterFilter, readRegisterFilter, registerNarrowedBy, registerQuery, registerUnfiltered, registerWords, type RegisterSpec } from './list-register';

const spec: RegisterSpec = { sorts: { newest: 'Newest first', name: 'Name A to Z' }, states: { on: 'Open', off: 'Closed' }, kinds: { head: 'Head office' } };

describe('a simple register request', () => {
  it('starts on the first sort, newest first, with nothing narrowed', () => {
    expect(defaultSortOf(spec)).toBe('newest');
    expect(emptyRegisterFilter(spec)).toEqual({ query: '', state: '', kind: '', sort: 'newest' });
  });

  it('keeps only what the register offers and drops the rest', () => {
    expect(readRegisterFilter({ query: '  Nairobi ', state: 'off', kind: 'head', sort: 'name' }, spec)).toEqual({ query: 'Nairobi', state: 'off', kind: 'head', sort: 'name' });
    expect(readRegisterFilter({ state: 'toString', kind: 'nope', sort: '__proto__', query: 42 }, spec)).toEqual({ query: '', state: '', kind: '', sort: 'newest' });
    expect(readRegisterFilter(null, spec)).toEqual(emptyRegisterFilter(spec));
  });

  it('cuts a long search to a sane length', () => {
    expect(readRegisterFilter({ query: 'x'.repeat(500) }, spec).query).toHaveLength(100);
  });

  it('counts the narrowing choices, not the search or the sort', () => {
    expect(registerNarrowedBy({ query: 'a', state: '', kind: '', sort: 'name' })).toBe(0);
    expect(registerNarrowedBy({ query: '', state: 'on', kind: 'head', sort: 'newest' })).toBe(2);
    expect(registerUnfiltered({ query: '', state: '', kind: '', sort: 'name' })).toBe(true);
    expect(registerUnfiltered({ query: 'a', state: '', kind: '', sort: 'newest' })).toBe(false);
  });

  it('writes the filter as a query for the download links, leaving out the defaults', () => {
    expect(registerQuery(emptyRegisterFilter(spec), spec)).toBe('');
    expect(registerQuery({ query: 'a b', state: 'on', kind: '', sort: 'name' }, spec)).toBe('query=a+b&state=on&sort=name');
  });

  it('says in words what a file holds', () => {
    expect(registerWords(emptyRegisterFilter(spec), spec, 'All branches')).toBe('All branches');
    expect(registerWords({ query: 'Nai', state: 'off', kind: 'head', sort: 'newest' }, spec, 'Branches')).toBe('Branches, matching “Nai”, closed, head office');
  });
});
