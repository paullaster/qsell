import { describe, expect, it } from 'vitest';
import { addScanned, scanTarget } from './scan-lines';

describe('scanTarget', () => {
  const lines = [
    { id: 'a', productId: 'p1' },
    { id: 'b', productId: 'p2' },
    { id: 'c', productId: 'p2' },
    { id: 'd', productId: null },
  ];
  it('finds the one line of an item', () => {
    expect(scanTarget(lines, 'p1')).toEqual({ kind: 'one', id: 'a' });
  });
  it('does not choose between two lines of the same item', () => {
    expect(scanTarget(lines, 'p2')).toEqual({ kind: 'many', count: 2 });
  });
  it('says so when the item is not on the document', () => {
    expect(scanTarget(lines, 'p9')).toEqual({ kind: 'none' });
    expect(scanTarget([], 'p1')).toEqual({ kind: 'none' });
  });
});

describe('addScanned', () => {
  it('starts from nothing in a blank box and adds what the code stands for', () => {
    expect(addScanned('', 1)).toBe('1');
    expect(addScanned('  ', 12)).toBe('12');
  });
  it('adds to what is there, without float noise', () => {
    expect(addScanned('2', 12)).toBe('14');
    expect(addScanned('0.1', 0.2)).toBe('0.3');
    expect(addScanned('1,000', 1)).toBe('1001');
  });
  it('treats text that is not a number as nothing', () => {
    expect(addScanned('abc', 3)).toBe('3');
  });
});
