import { describe, expect, it } from 'vitest';
import {
  EMPTY_REQ_FILTER,
  isOverdue,
  readReqFilter,
  reqFilterQuery,
  reqNarrowedBy,
} from './requisition-register';

const ID = '0b1f0b6a-6f0d-4a6e-9a59-2f6a1f7c9a11';

describe('readReqFilter', () => {
  it('reads nothing from nothing', () => expect(readReqFilter(null)).toEqual(EMPTY_REQ_FILTER));
  it('keeps good values and drops the rest', () => {
    expect(
      readReqFilter({
        query: ' chairs ',
        status: 'approved',
        categoryId: ID,
        branchId: 'x',
        currency: 'kes',
        neededFrom: '2026-02-30',
        minTotal: '1,500',
        sort: 'needed',
        mine: 'true',
      }),
    ).toMatchObject({
      query: 'chairs',
      status: 'approved',
      categoryId: ID,
      branchId: '',
      currency: 'KES',
      neededFrom: '',
      minTotal: '1500',
      sort: 'needed',
      mine: true,
    });
  });
  it('refuses a status or a sort it does not know', () =>
    expect(readReqFilter({ status: "x' OR '1'='1", sort: 'drop' })).toMatchObject({
      status: '',
      sort: 'newest',
    }));
  it('puts ranges the wrong way round right', () => {
    expect(
      readReqFilter({
        neededFrom: '2026-05-01',
        neededTo: '2026-01-01',
        minTotal: '9',
        maxTotal: '3',
      }),
    ).toMatchObject({
      neededFrom: '2026-01-01',
      neededTo: '2026-05-01',
      minTotal: '3',
      maxTotal: '9',
    });
  });
});

describe('helpers', () => {
  it('counts what narrows, not the search or sort', () =>
    expect(
      reqNarrowedBy(
        readReqFilter({ query: 'a', sort: 'oldest', status: 'draft', overdueOnly: true }),
      ),
    ).toBe(2));
  it('writes the filter for a download link', () =>
    expect(reqFilterQuery(readReqFilter({ status: 'draft', sort: 'newest' }))).toBe(
      'status=draft',
    ));
  it('calls it overdue only while it is still on its way', () => {
    expect(isOverdue('approved', '2026-05-01', '2026-05-02')).toBe(true);
    expect(isOverdue('converted', '2026-05-01', '2026-05-02')).toBe(false);
    expect(isOverdue('approved', null, '2026-05-02')).toBe(false);
    expect(isOverdue('approved', '2026-05-02', '2026-05-02')).toBe(false);
  });
});
