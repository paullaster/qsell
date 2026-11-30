import { describe, expect, it } from 'vitest';
import { pageRule, receiptBlockMm } from './receipt-page';

describe('the receipt page', () => {
  it('names both sides of a sheet', () => {
    expect(pageRule(297, 420, null)).toBe('@page { size: 297mm 420mm; margin: 0; }');
  });
  it('gives a roll the length that was measured, rounded up', () => {
    expect(pageRule(80, null, 131.2)).toBe('@page { size: 80mm 132mm; margin: 0; }');
    expect(pageRule(80, null, null)).toBe('@page { size: 80mm auto; margin: 0; }');
  });
  it('keeps the slip a slip on a big sheet', () => {
    expect(receiptBlockMm(80)).toBe(72);
    expect(receiptBlockMm(58)).toBe(50);
    expect(receiptBlockMm(297)).toBe(100);
  });
});
