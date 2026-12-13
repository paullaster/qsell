import { describe, expect, it } from 'vitest';
import { figuresOf, percentOf, periodProblem, shareWords } from './vendor-performance';

describe('vendor performance', () => {
  it('gives a share with one decimal, and none when nothing was counted', () => {
    expect(percentOf(2, 57)).toBe(3.5);
    expect(percentOf(0, 10)).toBe(0);
    expect(percentOf(1, 0)).toBeNull();
    expect(percentOf(-1, 5)).toBeNull();
  });
  it('works the three shares from the counts', () => {
    const f = figuresOf({ notes: 4, lines: 40, refusedLines: 3, datedNotes: 4, lateNotes: 1, mostDaysLate: 6, shortLines: 0, closedLines: 0 });
    expect(f.refusedPercent).toBe(7.5);
    expect(f.latePercent).toBe(25);
    expect(f.shortPercent).toBeNull();
  });
  it('words a share, and says nothing for none', () => {
    expect(shareWords(7.5, 3, 40, 'lines')).toBe('7.5% (3 of 40 lines)');
    expect(shareWords(null, 0, 0, 'lines')).toBe('');
  });
  it('checks the period', () => {
    expect(periodProblem('2026-01-01', '2026-03-31')).toBeNull();
    expect(periodProblem('', '2026-03-31')).not.toBeNull();
    expect(periodProblem('2026-04-01', '2026-03-31')).not.toBeNull();
    expect(periodProblem('2026-02-30x', '2026-03-31')).not.toBeNull();
    expect(periodProblem('2020-01-01', '2026-03-31')).not.toBeNull();
  });
});
