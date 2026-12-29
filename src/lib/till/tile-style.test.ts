import { describe, expect, it } from 'vitest';
import { hueOf, initials } from './tile-style';

describe('tile style', () => {
  it('takes two letters from the name', () => {
    expect(initials('Blue Band 500g')).toBe('BB');
    expect(initials('Milk')).toBe('MI');
    expect(initials('  ')).toBe('?');
  });
  it('gives a product the same colour every time, within the colour wheel', () => {
    expect(hueOf('Sugar')).toBe(hueOf('Sugar'));
    expect(hueOf('Sugar')).toBeGreaterThanOrEqual(0);
    expect(hueOf('Sugar')).toBeLessThan(360);
  });
});
