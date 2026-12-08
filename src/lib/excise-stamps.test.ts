import { describe, expect, it } from 'vitest';
import { checkRange, countProblem, overlaps, rangeSize, rangeWords } from './excise-stamps';

describe('excise stamp ranges', () => {
  it('reads a range, tidying the series', () => {
    expect(checkRange({ prefix: ' kra ', from: '1000', to: '1099' })).toEqual({ ok: true, range: { prefix: 'KRA', from: 1000, to: 1099 } });
    expect(checkRange({ prefix: '', from: '5', to: '5' })).toEqual({ ok: true, range: { prefix: '', from: 5, to: 5 } });
  });
  it('refuses a series with spaces, serials that are not digits, and a last before the first', () => {
    expect(checkRange({ prefix: 'K R', from: '1', to: '2' }).ok).toBe(false);
    expect(checkRange({ prefix: '', from: '1a', to: '2' }).ok).toBe(false);
    expect(checkRange({ prefix: '', from: '', to: '2' }).ok).toBe(false);
    expect(checkRange({ prefix: '', from: '9', to: '3' })).toMatchObject({ ok: false, error: expect.stringContaining('before the first') });
  });
  it('counts and describes a range', () => {
    expect(rangeSize({ from: 1000, to: 1099 })).toBe(100);
    expect(rangeWords({ prefix: 'KRA', from: 1000, to: 1099 })).toBe('KRA 1000 to 1099 (100 stamps)');
    expect(rangeWords({ prefix: '', from: 7, to: 7 })).toBe('7 to 7 (1 stamp)');
  });
  it('finds ranges of one series that share a serial number, and none across series', () => {
    const a = { prefix: 'A', from: 10, to: 20 };
    expect(overlaps(a, { prefix: 'A', from: 20, to: 30 })).toBe(true);
    expect(overlaps(a, { prefix: 'A', from: 21, to: 30 })).toBe(false);
    expect(overlaps(a, { prefix: 'B', from: 10, to: 20 })).toBe(false);
  });
  it('accepts a count that fits what is left and says why when it does not', () => {
    expect(countProblem(100, 40, 10, 30, 20)).toBeNull();
    expect(countProblem(100, 40, 10, 40, 11)).toContain('Only 50 stamps');
    expect(countProblem(100, 90, 10, 1, 0)).toContain('already accounted for');
    expect(countProblem(100, 0, 0, 0, 0)).toContain('how many');
    expect(countProblem(100, 0, 0, 1.5, 0)).toContain('whole numbers');
  });
});
