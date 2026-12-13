import { describe, expect, it } from 'vitest';
import { fitWithin, worthShrinking } from './image-fit';

describe('image fitting', () => {
  it('shrinks the longer side to the limit and keeps the shape', () => {
    expect(fitWithin(4000, 3000, 1600)).toEqual({ width: 1600, height: 1200 });
    expect(fitWithin(3000, 4000, 1600)).toEqual({ width: 1200, height: 1600 });
    expect(fitWithin(1000, 800, 1600)).toEqual({ width: 1000, height: 800 });
    expect(fitWithin(10000, 3, 1600)).toEqual({ width: 1600, height: 1 });
  });
  it('gives nothing for a size that makes no sense', () => {
    expect(fitWithin(0, 100, 1600)).toEqual({ width: 0, height: 0 });
    expect(fitWithin(100, 100, 0)).toEqual({ width: 0, height: 0 });
  });
  it('shrinks big pictures only, and never a paper', () => {
    expect(worthShrinking('image/jpeg', 5_000_000)).toBe(true);
    expect(worthShrinking('image/jpeg', 100_000)).toBe(false);
    expect(worthShrinking('application/pdf', 9_000_000)).toBe(false);
  });
});
