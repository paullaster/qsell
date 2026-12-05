import { describe, expect, it } from 'vitest';
import { arrivesBy, effectiveNumbers, NO_NUMBERS, numbersProblem, parseNumber, reorderVerdict, vendorCodeProblem } from './replenishment';

describe('parseNumber', () => {
  it('reads blank as not set and numbers as numbers', () => {
    expect(parseNumber('', 'Reorder point')).toEqual({ value: null });
    expect(parseNumber(null, 'x')).toEqual({ value: null });
    expect(parseNumber('1,250.5', 'x')).toEqual({ value: 1250.5 });
    expect(parseNumber(0, 'x')).toEqual({ value: 0 });
  });
  it('refuses negatives, words and fractions of a day', () => {
    expect(parseNumber('-1', 'Safety stock')).toEqual({ error: 'Safety stock must be a number, zero or more.' });
    expect(parseNumber('abc', 'x')).toHaveProperty('error');
    expect(parseNumber('2.5', 'Lead time', true)).toEqual({ error: 'Lead time must be a whole number.' });
  });
});

describe('numbersProblem', () => {
  it('refuses a maximum below the point, and an absurd lead time', () => {
    expect(numbersProblem({ ...NO_NUMBERS, reorderPoint: 10, reorderMax: 5 })).toMatch(/maximum/i);
    expect(numbersProblem({ ...NO_NUMBERS, leadTimeDays: 400 })).toMatch(/at most 365/);
    expect(numbersProblem({ ...NO_NUMBERS, reorderPoint: 10, reorderMax: 0 })).toBeNull();
    expect(numbersProblem(NO_NUMBERS)).toBeNull();
  });
});

describe('effectiveNumbers', () => {
  const item = { reorderPoint: 10, reorderMax: 40, safetyStock: 3, leadTimeDays: 7 };
  it('lets a place override one number and inherit the rest', () => {
    expect(effectiveNumbers({ ...NO_NUMBERS, reorderPoint: 4 }, item, 0)).toEqual({ ...item, reorderPoint: 4 });
  });
  it('falls back on the old low-stock figure only for the point', () => {
    expect(effectiveNumbers(null, null, 6)).toEqual({ ...NO_NUMBERS, reorderPoint: 6 });
    expect(effectiveNumbers(null, null, 0)).toEqual(NO_NUMBERS);
  });
  it('keeps a point of zero the person set, rather than the old figure', () => {
    expect(effectiveNumbers({ ...NO_NUMBERS, reorderPoint: 0 }, null, 6).reorderPoint).toBe(0);
  });
});

describe('reorderVerdict', () => {
  const n = { reorderPoint: 10, reorderMax: 40, safetyStock: 5, leadTimeDays: null };
  it('does not ask for an order while available plus on order is above the point', () => {
    expect(reorderVerdict(n, 8, 5)).toEqual({ needed: false, position: 13, suggested: 0 });
  });
  it('asks at the point, and orders up to the maximum', () => {
    expect(reorderVerdict(n, 6, 4)).toEqual({ needed: true, position: 10, suggested: 30 });
  });
  it('without a maximum orders up to the point plus the safety stock', () => {
    expect(reorderVerdict({ ...n, reorderMax: null }, 2, 0)).toEqual({ needed: true, position: 2, suggested: 13 });
  });
  it('never suggests less than one, and says nothing when no point is set', () => {
    expect(reorderVerdict({ ...n, reorderMax: null, safetyStock: null }, 10, 0).suggested).toBe(1);
    expect(reorderVerdict(NO_NUMBERS, 0, 0).needed).toBe(false);
  });
});

describe('arrivesBy and vendor codes', () => {
  it('adds the lead time across month ends', () => {
    expect(arrivesBy('2026-12-28', 7)).toBe('2027-01-04');
    expect(arrivesBy('2026-12-28', null)).toBeNull();
  });
  it('accepts plain codes and refuses odd characters', () => {
    expect(vendorCodeProblem('')).toBeNull();
    expect(vendorCodeProblem('AB-12/3')).toBeNull();
    expect(vendorCodeProblem('a;b')).toMatch(/letters, digits/);
  });
});
