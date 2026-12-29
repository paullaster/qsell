import { describe, expect, it } from 'vitest';
import { ISO_CURRENCIES, isoCurrency } from './iso-currencies';

describe('the standard currency list', () => {
  it('has each code once, in capitals, three letters', () => {
    const codes = ISO_CURRENCIES.map((c) => c.code);
    expect(new Set(codes).size).toBe(codes.length);
    for (const code of codes) expect(code).toMatch(/^[A-Z]{3}$/);
  });
  it('gives every currency a name, a symbol and 0 to 3 digits', () => {
    for (const c of ISO_CURRENCIES) {
      expect(c.name.trim()).not.toBe('');
      expect(c.symbol.trim()).not.toBe('');
      expect([0, 2, 3]).toContain(c.decimals);
    }
  });
  it('knows the East African currencies and their digits', () => {
    expect(isoCurrency('rwf')).toMatchObject({ code: 'RWF', decimals: 0 });
    expect(isoCurrency('KES')).toMatchObject({ decimals: 2 });
    expect(isoCurrency('UGX')?.decimals).toBe(0);
    expect(isoCurrency('KWD')?.decimals).toBe(3);
  });
  it('does not know a code that is not on the list', () => {
    expect(isoCurrency('ZZZ')).toBeUndefined();
  });
});
