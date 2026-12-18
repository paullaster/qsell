import { describe, expect, it } from 'vitest';
import { EMPTY_TRANSFER_FILTER, readTransferFilter, transferFilterQuery, transferNarrowedBy } from './transfer-register';

describe('the transfer register filter', () => {
  it('reads nothing as the empty filter', () => {
    expect(readTransferFilter(undefined)).toEqual(EMPTY_TRANSFER_FILTER);
    expect(readTransferFilter({})).toEqual(EMPTY_TRANSFER_FILTER);
  });
  it('drops what is not a state, an id, a day or a known order, and never believes a request', () => {
    const f = readTransferFilter({ state: 'drop table', fromId: 'not-an-id', toId: '3f2c762d-5fe8-4c1a-9ddd-f1f0d0ecb665', productId: "x'; --", raisedFrom: '2026-13-40', sentFrom: '2026-12-01', sort: 'whatever', query: 'a'.repeat(500) });
    expect(f).toMatchObject({ state: '', fromId: '', toId: '3f2c762d-5fe8-4c1a-9ddd-f1f0d0ecb665', productId: '', raisedFrom: '', sentFrom: '2026-12-01', sort: 'newest' });
    expect(f.query).toHaveLength(100);
  });
  it('puts a range the wrong way round the right way round', () => {
    expect(readTransferFilter({ sentFrom: '2026-12-20', sentTo: '2026-12-01' })).toMatchObject({ sentFrom: '2026-12-01', sentTo: '2026-12-20' });
  });
  it('counts what narrows, and carries only that in a download address', () => {
    const f = readTransferFilter({ query: 'TRF', state: 'shipped', sentFrom: '2026-12-01', lateOnly: 'true', sort: 'longest' });
    expect(transferNarrowedBy(f)).toBe(3);
    expect(transferFilterQuery(f)).toBe('query=TRF&state=shipped&sentFrom=2026-12-01&lateOnly=true&sort=longest');
    expect(transferFilterQuery(EMPTY_TRANSFER_FILTER)).toBe('');
  });
});
