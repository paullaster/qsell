import { describe, expect, it } from 'vitest';
import { BAR_TABLES, barRuns, ean13Modules, ean8Modules, modulesFor } from './barcode-bars';

const { L, G, R, PARITY } = BAR_TABLES;

describe('the digit patterns', () => {
  it('are seven modules each, with the right number of dark runs', () => {
    for (const set of [L, G, R]) for (const p of set) expect(p).toMatch(/^[01]{7}$/);
    // Left digits start light and end dark (L: two runs, G: two runs); right digits are the opposite.
    for (const p of [...L, ...G]) expect(p.startsWith('0') && p.endsWith('1')).toBe(true);
    for (const p of R) expect(p.startsWith('1') && p.endsWith('0')).toBe(true);
  });
  it('relate as the standard says: the right set is the left set inverted, and the second left set is the right set read backwards', () => {
    for (let d = 0; d < 10; d += 1) {
      expect(R[d]).toBe(Array.from(L[d] ?? '').map((b) => (b === '1' ? '0' : '1')).join(''));
      expect(G[d]).toBe(Array.from(R[d] ?? '').reverse().join(''));
    }
  });
  it('are all different within a set, so no two digits look alike', () => {
    for (const set of [L, G, R]) expect(new Set(set).size).toBe(10);
  });
  it('give each first digit a parity pattern of six, the first being all of the first set', () => {
    expect(PARITY).toHaveLength(10);
    expect(PARITY[0]).toBe('LLLLLL');
    for (const p of PARITY) expect(p).toMatch(/^[LG]{6}$/);
    expect(new Set(PARITY).size).toBe(10);
  });
});

describe('EAN-13', () => {
  it('is 95 modules between guards, with the middle guard in the middle', () => {
    const m = ean13Modules('4006381333931');
    expect(m).toHaveLength(95);
    expect(m?.slice(0, 3)).toBe('101');
    expect(m?.slice(45, 50)).toBe('01010');
    expect(m?.slice(92)).toBe('101');
  });
  it('is the same bars for a UPC-A as for the same digits behind a zero', () => {
    expect(modulesFor('036000291452', 'upca')).toBe(ean13Modules('0036000291452'));
    // With a leading zero the left half is all of the first set, so the first digit is not hidden in the pattern.
    expect(modulesFor('036000291452', 'upca')?.slice(3, 10)).toBe(L[0]);
  });
  it('refuses a code that is not good: wrong length, letters, or a wrong last digit', () => {
    for (const bad of ['4006381333932', '400638133393', '40063813339311', 'ABCDEFGHIJKLM', '']) expect(ean13Modules(bad), bad).toBeNull();
    expect(modulesFor('036000291453', 'upca')).toBeNull();
  });
  it('encodes the first digit in the pattern of the next six, as the standard says', () => {
    // First digit 4 uses L G L L G G for the digits after it.
    const m = ean13Modules('4006381333931') ?? '';
    const left = [m.slice(3, 10), m.slice(10, 17), m.slice(17, 24), m.slice(24, 31), m.slice(31, 38), m.slice(38, 45)];
    expect(left).toEqual([L[0], G[0], L[6], L[3], G[8], G[1]]);
  });
});

describe('EAN-8 and the rest', () => {
  it('is 67 modules, the left four in the first set and the right four in the third', () => {
    const m = ean8Modules('96385074');
    expect(m).toHaveLength(67);
    expect(m?.slice(3, 10)).toBe(L[9]);
    expect(m?.slice(31, 36)).toBe('01010');
    expect(m?.slice(36, 43)).toBe(R[5]);
    expect(ean8Modules('96385075')).toBeNull();
  });
  it('has no bars for a carton code or an own code, which are printed as text', () => {
    expect(modulesFor('10036000291459', 'gtin14')).toBeNull();
    expect(modulesFor('TEA-250', 'other')).toBeNull();
  });
});

describe('barRuns', () => {
  it('lists each dark run with where it starts and how wide it is', () => {
    expect(barRuns('0110100111')).toEqual([{ x: 1, w: 2 }, { x: 4, w: 1 }, { x: 7, w: 3 }]);
    expect(barRuns('000')).toEqual([]);
  });
  it('draws an EAN-13 as dark runs that add up to the dark modules', () => {
    const m = ean13Modules('4006381333931') ?? '';
    expect(barRuns(m).reduce((n, r) => n + r.w, 0)).toBe(Array.from(m).filter((b) => b === '1').length);
  });
});
