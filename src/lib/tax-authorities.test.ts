import { describe, expect, it } from 'vitest';
import { TAX_AUTHORITIES, taxAuthority, taxNumberLabel, taxNumberProblem } from './tax-authorities';

describe('tax authorities', () => {
  it('knows the authority a company names, and none until it does', () => {
    expect(taxAuthority('kra')?.invoicing).toBe('eTIMS');
    expect(taxAuthority(null)).toBeNull();
    expect(taxAuthority('unknown')).toBeNull();
    expect(new Set(TAX_AUTHORITIES.map((a) => a.code)).size).toBe(TAX_AUTHORITIES.length);
  });

  it('calls the taxpayer’s number what the authority calls it, and "Tax ID" with none', () => {
    expect(taxNumberLabel('kra')).toBe('KRA PIN');
    expect(taxNumberLabel(null)).toBe('Tax ID');
    expect(taxNumberLabel(undefined)).toBe('Tax ID');
  });

  it('checks a number against the authority’s shape', () => {
    expect(taxNumberProblem('P051234567Z', 'kra')).toBeNull();
    expect(taxNumberProblem('p051234567z', 'kra')).toBeNull();
    expect(taxNumberProblem('123456789', 'kra')).toBe('A KRA PIN looks like P051234567Z.');
    expect(taxNumberProblem('', 'kra')).toBeNull();
  });

  it('asks only for something sensible when no authority is named', () => {
    expect(taxNumberProblem('123456789', null)).toBeNull();
    expect(taxNumberProblem('12', null)).not.toBeNull();
    expect(taxNumberProblem('<script>', null)).not.toBeNull();
  });
});
