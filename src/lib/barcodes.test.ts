import { describe, expect, it } from 'vitest';
import { codeProblem, gs1CheckDigit, kindOfCode, normaliseCode } from './barcodes';

describe('a code as it is kept', () => {
  it('has no spaces and capital letters, and keeps leading zeros', () => {
    expect(normaliseCode(' 0123 4567 \n')).toBe('01234567');
    expect(normaliseCode('tea-250g')).toBe('TEA-250G');
    expect(normaliseCode('00012345678905')).toBe('00012345678905');
  });
});

describe('the check digit', () => {
  it('follows the GS1 rule', () => {
    expect(gs1CheckDigit('400638133393')).toBe(1); // 4006381333931
    expect(gs1CheckDigit('03600029145')).toBe(2); // UPC-A 036000291452
    expect(gs1CheckDigit('7351353')).toBe(7); // EAN-8 73513537
    expect(gs1CheckDigit('0001234567890')).toBe(5);
  });
});

describe('what is wrong with a code', () => {
  it('accepts real trade codes', () => {
    for (const code of ['4006381333931', '036000291452', '73513537']) expect(codeProblem(code), code).toBeNull();
  });
  it('names the digit a mistyped trade code should end in', () => {
    expect(codeProblem('4006381333932')).toMatch(/should be 1/);
    expect(codeProblem('036000291453')).toMatch(/should be 2/);
  });
  it('accepts an own code of any length or letters, without a check digit', () => {
    for (const code of ['TEA-250G', '12345', '99', 'A.B_C/D-1', '12345678901']) expect(codeProblem(code), code).toBeNull();
  });
  it('refuses nothing, too long, and odd characters', () => {
    expect(codeProblem('')).toMatch(/Enter/);
    expect(codeProblem('A'.repeat(49))).toMatch(/at most 48/);
    expect(codeProblem('AB CD')).toMatch(/letters, digits/);
    expect(codeProblem("1';--")).toMatch(/letters, digits/);
    expect(codeProblem('ÄÖ12')).toMatch(/letters, digits/);
  });
});

describe('the kind of a code', () => {
  it('comes from its length and digits', () => {
    expect(kindOfCode('4006381333931')).toBe('ean13');
    expect(kindOfCode('73513537')).toBe('ean8');
    expect(kindOfCode('036000291452')).toBe('upca');
    expect(kindOfCode('00012345678905')).toBe('gtin14');
    expect(kindOfCode('TEA-250G')).toBe('other');
    expect(kindOfCode('12345')).toBe('other');
  });
});
