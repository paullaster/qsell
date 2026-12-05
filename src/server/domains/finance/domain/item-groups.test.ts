import { describe, expect, it } from 'vitest';
import { allocateCents, shareByGroup, weightsByGroup } from './item-groups';

describe('allocateCents', () => {
  it('adds up to the whole, to the cent', () => {
    for (const [total, weights] of [
      [1000, [1, 1, 1]],
      [1, [1, 1]],
      [999, [3, 3, 3, 1]],
      [12345, [0.1, 0.2, 0.7]],
      [0, [5, 5]],
    ] as [number, number[]][]) {
      const parts = allocateCents(total, weights);
      expect(parts.reduce((n, p) => n + p, 0), JSON.stringify([total, weights])).toBe(total);
      expect(parts.every((p) => p >= 0)).toBe(true);
    }
  });
  it('gives the leftover cents to the largest remainders, earlier first on a tie', () => {
    expect(allocateCents(100, [1, 1, 1])).toEqual([34, 33, 33]);
    expect(allocateCents(10, [1, 3])).toEqual([3, 7]);
  });
  it('keeps the sign of a negative amount', () => {
    const parts = allocateCents(-100, [1, 1, 1]);
    expect(parts).toEqual([-34, -33, -33]);
  });
  it('gives it all to the first when there is nothing to go by', () => {
    expect(allocateCents(500, [0, 0])).toEqual([500, 0]);
    expect(allocateCents(500, [])).toEqual([]);
  });
});

describe('shareByGroup', () => {
  it('shares the amount over the groups, an item with no group counting as the default', () => {
    const shares = shareByGroup(1000, [
      { group: null, weight: 60 },
      { group: 'FOOD', weight: 30 },
      { group: null, weight: 0 },
      { group: 'FOOD', weight: 10 },
    ]);
    expect(shares).toEqual([
      { group: null, cents: 600 },
      { group: 'FOOD', cents: 400 },
    ]);
  });
  it('is one line for one group, so a company that sets none posts as before', () => {
    expect(shareByGroup(777, [{ group: null, weight: 1 }, { group: null, weight: 5 }])).toEqual([{ group: null, cents: 777 }]);
  });
  it('leaves out a group that gets nothing', () => {
    expect(shareByGroup(100, [{ group: null, weight: 1 }, { group: 'X', weight: 0 }])).toEqual([{ group: null, cents: 100 }]);
  });
  it('adds the weights of one group', () => {
    expect(weightsByGroup([{ group: 'A', weight: 1 }, { group: 'A', weight: 2 }])).toEqual([{ group: 'A', weight: 3 }]);
  });
});
