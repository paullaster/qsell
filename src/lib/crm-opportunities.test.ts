import { describe, expect, it } from 'vitest';
import { isIdle, readOppFilter, readOpportunity, readProbability, readStageName } from './crm-opportunities';

const CUSTOMER = '0b6d6a0e-3a4f-4c75-8f0e-2f6a1c1d9a11';
const base = { customerId: CUSTOMER, name: 'Hotel supply' };

describe('readOpportunity', () => {
  it('takes a deal with a customer and a name, with or without the rest', () => {
    expect(readOpportunity(base)).toMatchObject({ ok: true, value: { name: 'Hotel supply', lines: [], expectedValue: null, expectedClose: null } });
    expect(readOpportunity({ ...base, expectedValue: '1,250.50', expectedClose: '2027-02-28' })).toMatchObject({ ok: true, value: { expectedValue: 1250.5, expectedClose: '2027-02-28' } });
  });
  it('refuses a missing customer or name, a bad amount and a date that is not real', () => {
    expect(readOpportunity({ name: 'x' }).ok).toBe(false);
    expect(readOpportunity({ customerId: CUSTOMER, name: ' ' }).ok).toBe(false);
    expect(readOpportunity({ ...base, expectedValue: '-5' }).ok).toBe(false);
    expect(readOpportunity({ ...base, expectedValue: 'lots' }).ok).toBe(false);
    expect(readOpportunity({ ...base, expectedClose: '2027-02-31' }).ok).toBe(false);
  });
  it('checks the products: none missing, none twice, quantities above zero, units real', () => {
    expect(readOpportunity({ ...base, lines: [{ productId: 'p1', quantity: '2.5' }] })).toMatchObject({ ok: true, value: { lines: [{ productId: 'p1', unitId: null, quantity: 2.5 }] } });
    expect(readOpportunity({ ...base, lines: [{ productId: '', quantity: 1 }] }).ok).toBe(false);
    expect(readOpportunity({ ...base, lines: [{ productId: 'p1', quantity: 1 }, { productId: 'p1', quantity: 2 }] }).ok).toBe(false);
    expect(readOpportunity({ ...base, lines: [{ productId: 'p1', quantity: 0 }] }).ok).toBe(false);
    expect(readOpportunity({ ...base, lines: [{ productId: 'p1', quantity: 1, unitId: 'kg' }] }).ok).toBe(false);
    expect(readOpportunity({ ...base, lines: Array.from({ length: 501 }, (_, n) => ({ productId: `p${String(n)}`, quantity: 1 })) }).ok).toBe(false);
  });
});

describe('stages and chances', () => {
  it('reads a step name and a chance from 0 to 100 or empty', () => {
    expect(readStageName('  Site   visit ')).toEqual({ ok: true, value: 'Site visit' });
    expect(readStageName('  ').ok).toBe(false);
    expect(readProbability('')).toEqual({ ok: true, value: null });
    expect(readProbability('40')).toEqual({ ok: true, value: 40 });
    expect(readProbability('101').ok).toBe(false);
    expect(readProbability('2.5').ok).toBe(false);
  });
});

describe('readOppFilter and isIdle', () => {
  it('starts on open deals and ignores what it cannot read', () => {
    expect(readOppFilter({ status: 'weird', owner: 'x', sort: 'z', stageId: 'q' })).toEqual({ query: '', pipelineId: '', stageId: '', status: 'open', owner: '', idle: false, sort: 'newest' });
    expect(readOppFilter({ status: '' }).status).toBe('');
  });
  it('flags only open deals, only when a number of days is set, and only once that many have passed', () => {
    const now = new Date('2027-01-31T00:00:00Z');
    const longAgo = new Date('2027-01-10T00:00:00Z');
    expect(isIdle('open', longAgo, 14, now)).toBe(true);
    expect(isIdle('open', longAgo, 30, now)).toBe(false);
    expect(isIdle('open', longAgo, null, now)).toBe(false);
    expect(isIdle('won', longAgo, 14, now)).toBe(false);
  });
});
