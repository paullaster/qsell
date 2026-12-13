import { describe, expect, it } from 'vitest';
import {
  EMPTY_PO_FILTER,
  isLate,
  poSteps,
  narrowedBy,
  poFilterQuery,
  readPoFilter,
  receivedShare,
} from './po-register';

const UUID = '0b1f0b6a-6f0d-4a6e-9a59-2f6a1f7c9a11';

describe('readPoFilter', () => {
  it('reads nothing from nothing', () => expect(readPoFilter(undefined)).toEqual(EMPTY_PO_FILTER));
  it('keeps good values and drops the rest', () => {
    const f = readPoFilter({
      query: '  PO-1 ',
      status: 'sent',
      vendorId: UUID,
      categoryId: 'x',
      currency: 'kes',
      orderFrom: '2026-01-05',
      orderTo: '2026-02-30',
      minTotal: '1,000',
      maxTotal: '-5',
      sort: 'largest',
      lateOnly: true,
    });
    expect(f).toMatchObject({
      query: 'PO-1',
      status: 'sent',
      vendorId: UUID,
      categoryId: '',
      currency: 'KES',
      orderFrom: '2026-01-05',
      orderTo: '',
      minTotal: '1000',
      maxTotal: '',
      sort: 'largest',
      lateOnly: true,
    });
  });
  it('refuses a status or sort it does not know the shape of', () => {
    expect(readPoFilter({ status: "x'; drop", sort: 'price; drop' })).toMatchObject({
      status: '',
      sort: 'newest',
    });
  });
  it('puts a range the wrong way round right', () => {
    expect(
      readPoFilter({
        orderFrom: '2026-03-01',
        orderTo: '2026-01-01',
        minTotal: '500',
        maxTotal: '100',
      }),
    ).toMatchObject({
      orderFrom: '2026-01-01',
      orderTo: '2026-03-01',
      minTotal: '100',
      maxTotal: '500',
    });
  });
  it('reads the flags only when they are true', () => {
    expect(readPoFilter({ openOnly: 'yes', mine: 1 })).toMatchObject({
      openOnly: false,
      mine: false,
    });
    expect(readPoFilter({ openOnly: 'true', mine: true })).toMatchObject({
      openOnly: true,
      mine: true,
    });
  });
});

describe('the register helpers', () => {
  it('counts what narrows the list, not the search or the sort', () => {
    expect(narrowedBy(readPoFilter({ query: 'a', sort: 'oldest' }))).toBe(0);
    expect(
      narrowedBy(readPoFilter({ status: 'sent', lateOnly: true, orderFrom: '2026-01-01' })),
    ).toBe(3);
  });
  it('writes the filter for a download link without the empty parts', () => {
    expect(poFilterQuery(readPoFilter({ status: 'sent', sort: 'newest' }))).toBe('status=sent');
    expect(poFilterQuery(readPoFilter({ lateOnly: true, sort: 'vendor' }))).toBe(
      'lateOnly=true&sort=vendor',
    );
  });
  it('works out how much has come in, leaving out what was cancelled', () => {
    expect(receivedShare(100, 0, 25)).toBe(25);
    expect(receivedShare(100, 20, 80)).toBe(100);
    expect(receivedShare(10, 10, 0)).toBeNull();
  });
  it('calls an order late only when goods are still due', () => {
    expect(isLate('sent', '2026-05-01', '2026-05-02')).toBe(true);
    expect(isLate('sent', '2026-05-02', '2026-05-02')).toBe(false);
    expect(isLate('received', '2026-01-01', '2026-05-02')).toBe(false);
    expect(isLate('sent', null, '2026-05-02')).toBe(false);
  });
});

describe('poSteps', () => {
  const states = (status: string) =>
    poSteps(status)
      ?.map((s) => s.state)
      .join(',');
  it('shows a draft as the first step in progress', () =>
    expect(states('draft')).toBe('current,next,next,next,next,next,next'));
  it('shows an approved order as written and approved', () =>
    expect(states('approved')).toBe('done,done,next,next,next,next,next'));
  it('marks receiving as going on while goods are still coming', () => {
    expect(states('partially_received')).toBe('done,done,done,done,current,next,next');
    expect(states('received')).toBe('done,done,done,done,done,next,next');
  });
  it('shows a closed order as complete', () =>
    expect(states('closed')).toBe('done,done,done,done,done,done,done'));
  it('has no path for a cancelled order', () => expect(poSteps('cancelled')).toBeNull());
});
