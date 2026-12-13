import { describe, expect, it } from 'vitest';
import { effectiveHsCode, formatHsCode, normalizeHsCode } from './hs-code';

describe('normalizeHsCode', () => {
  it('leaves an empty entry as no code', () => {
    expect(normalizeHsCode('')).toEqual({ ok: true, value: null });
    expect(normalizeHsCode('   ')).toEqual({ ok: true, value: null });
    expect(normalizeHsCode(null)).toEqual({ ok: true, value: null });
  });
  it('keeps the digits however they were grouped', () => {
    for (const typed of ['8517.12.00', '8517 12 00', '8517-12-00', ' 85171200 ']) expect(normalizeHsCode(typed)).toEqual({ ok: true, value: '85171200' });
  });
  it('refuses letters and a wrong length, in words', () => {
    expect(normalizeHsCode('85A7')).toMatchObject({ ok: false });
    expect(normalizeHsCode('851')).toMatchObject({ ok: false, error: 'An HS code has between 4 and 10 digits.' });
    expect(normalizeHsCode('85171200123')).toMatchObject({ ok: false });
  });
});

describe('formatHsCode', () => {
  it('groups the digits', () => {
    expect(formatHsCode('85171200')).toBe('8517.12.00');
    expect(formatHsCode('0902')).toBe('0902');
    expect(formatHsCode('0902300000')).toBe('0902.30.00.00');
  });
});

describe('effectiveHsCode', () => {
  const chain = [{ name: 'Black tea', hsCode: null }, { name: 'Tea', hsCode: '0902' }];
  it('prefers the item’s own code', () => {
    expect(effectiveHsCode('09023000', chain)).toEqual({ code: '09023000', from: 'item', categoryName: null });
  });
  it('falls back to the nearest category that has one', () => {
    expect(effectiveHsCode(null, chain)).toEqual({ code: '0902', from: 'category', categoryName: 'Tea' });
  });
  it('is none when nothing has a code', () => {
    expect(effectiveHsCode(null, [{ name: 'Tea', hsCode: null }])).toBeNull();
  });
});
