import { describe, expect, it } from 'vitest';
import { classifyVelocity, expiryBandOf, median, percentOf, slottingAdvice } from './bins-reports';

describe('sales speed from picks', () => {
  it('makes the first share of all picks A, the next B and the rest C, and a never-picked product C', () => {
    const picks = [
      { productId: 'p1', lines: 60 },
      { productId: 'p2', lines: 25 },
      { productId: 'p3', lines: 10 },
      { productId: 'p4', lines: 5 },
      { productId: 'p5', lines: 0 },
    ];
    const c = classifyVelocity(picks);
    expect([...c.entries()]).toEqual([['p1', 'A'], ['p2', 'A'], ['p3', 'B'], ['p4', 'C'], ['p5', 'C']]);
  });
  it('is the same each time for equal picks', () => {
    const a = classifyVelocity([{ productId: 'b', lines: 5 }, { productId: 'a', lines: 5 }]);
    expect([...a.keys()]).toEqual(['a', 'b']);
  });
  it('gives C to everything when nothing was picked', () => {
    expect([...classifyVelocity([{ productId: 'x', lines: 0 }]).values()]).toEqual(['C']);
  });
});

describe('expiry bands', () => {
  it('puts a batch in the band its days left fall in, with the last day still saleable', () => {
    expect([-1, 0, 30, 31, 60, 61, 90, 91, null].map((d) => expiryBandOf(d))).toEqual(['expired', 'd30', 'd30', 'd60', 'd60', 'd90', 'd90', 'later', 'none']);
  });
});

describe('slotting advice', () => {
  const bins = [1, 2, 3, 4, 5, 6, 7, 8, 9];
  it('suggests bringing fast sellers from the far third closer, and sending slow ones from the near third further', () => {
    const advice = slottingAdvice(
      [
        { productId: 'fast-far', name: 'Fast far', speed: 'A', lines: 90, pickSequence: 8, binCode: 'C-2' },
        { productId: 'fast-near', name: 'Fast near', speed: 'A', lines: 80, pickSequence: 1, binCode: 'A-1' },
        { productId: 'slow-near', name: 'Slow near', speed: 'C', lines: 2, pickSequence: 2, binCode: 'A-2' },
        { productId: 'nobin', name: 'No bin', speed: 'A', lines: 70, pickSequence: null, binCode: null },
      ],
      bins,
    );
    expect(advice.map((a) => [a.productId, a.advice])).toEqual([['fast-far', 'move_closer'], ['slow-near', 'move_further']]);
    expect(advice[0]?.why).toContain('90 times');
  });
  it('says nothing for a layout too small to compare', () => expect(slottingAdvice([{ productId: 'x', name: 'X', speed: 'A', lines: 9, pickSequence: 2, binCode: 'A' }], [1, 2])).toEqual([]));
});

describe('shares and middles', () => {
  it('works out a share to one decimal, and nothing from nothing', () => {
    expect(percentOf(1, 3)).toBe(33.3);
    expect(percentOf(0, 0)).toBeNull();
  });
  it('finds the median', () => {
    expect(median([5, 1, 9])).toBe(5);
    expect(median([1, 2, 3, 4])).toBe(2.5);
    expect(median([])).toBeNull();
  });
});
