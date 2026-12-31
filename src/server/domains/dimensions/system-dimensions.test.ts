import { describe, expect, it } from 'vitest';
import { deriveCompanyCode, valueCodeOf } from './system-dimensions';

describe('company code', () => {
  it('is made from the trading name in capitals', () => {
    expect(deriveCompanyCode('Acme Traders Ltd')).toBe('ACME_TRADERS_LTD');
    expect(deriveCompanyCode('  Mama Njeri\'s Shop  ')).toBe('MAMA_NJERI_S_SHOP');
  });
  it('is cut at 20 characters without a dangling underscore', () => {
    const code = deriveCompanyCode('Very Long Company Name Limited');
    expect(code.length).toBeLessThanOrEqual(20);
    expect(code.endsWith('_')).toBe(false);
  });
  it('is COMPANY when the name has no letters or digits', () => {
    expect(deriveCompanyCode('---')).toBe('COMPANY');
  });
  it('matches how the dimensions screen writes a value code', () => {
    expect(valueCodeOf(' head office ')).toBe('HEAD_OFFICE');
  });
});
