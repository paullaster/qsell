import { describe, expect, it } from 'vitest';
import { moneyWords } from './money-words';

describe('moneyWords', () => {
  it('writes the currency it was given, with the digits that currency uses', () => {
    expect(moneyWords(1250, 'RWF')).toBe('RWF 1,250');
    expect(moneyWords(1250, 'USD')).toBe('USD 1,250.00');
    expect(moneyWords(1250.5, 'kwd')).toBe('KWD 1,250.500');
  });
  it('writes the number of digits it was asked for', () => {
    expect(moneyWords(0.5, 'UGX', 0)).toBe('UGX 1');
    expect(moneyWords(1250, 'RWF', 2)).toBe('RWF 1,250.00');
  });
  it('writes the amount alone when there is no currency', () => {
    expect(moneyWords(1250, null)).toBe('1,250.00');
    expect(moneyWords(1250, undefined)).toBe('1,250.00');
    expect(moneyWords(1250, ' ')).toBe('1,250.00');
  });
  it('writes a code the platform does not know the plain way, and never NaN', () => {
    expect(moneyWords(5, 'ZZZ')).toMatch(/^ZZZ 5\.00$/);
    expect(moneyWords(Number.NaN, 'USD')).toBe('USD 0.00');
  });
});
