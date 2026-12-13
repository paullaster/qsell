import { describe, expect, it } from 'vitest';
import { asRecord, compareValues, emptyToNull, firstNonZero, filledStrings, firstFilled, has, isRecord, labelled, nth, orElse, readText, required, toList, trimToNull, usable } from './values';

describe('values', () => {
  it('knows when a text has something in it', () => {
    expect(has('a')).toBe(true);
    expect(has('')).toBe(false);
    expect(has(null)).toBe(false);
    expect(has(undefined)).toBe(false);
    expect(has(' ')).toBe(true);
  });

  it('turns empty or blank text into null, and picks the first filled one', () => {
    expect(emptyToNull('')).toBeNull();
    expect(emptyToNull('x')).toBe('x');
    expect(trimToNull('  ')).toBeNull();
    expect(trimToNull(' x ')).toBe('x');
    expect(trimToNull(undefined)).toBeNull();
    expect(firstFilled(null, '', 'b', 'c')).toBe('b');
    expect(firstFilled(null, undefined)).toBeNull();
    expect(orElse('', 'fallback')).toBe('fallback');
    expect(orElse('a', 'fallback')).toBe('a');
    expect(orElse(null, 3)).toBe(3);
  });

  it('insists on a value where a missing one is a bug', () => {
    expect(required(0)).toBe(0);
    expect(() => required(null, 'the customer')).toThrow('Expected the customer, but there was none.');
    expect(() => required(undefined)).toThrow();
    expect(nth([1, 2, 3], 1)).toBe(2);
    expect(nth([1, 2, 3], -1)).toBe(3);
    expect(() => nth([], 0)).toThrow('position 0');
  });

  it('writes out the first usable text from loose data', () => {
    expect(readText(undefined, '', 'a')).toBe('a');
    expect(readText(null, 12, 'b')).toBe('12');
    expect(readText({}, [], NaN)).toBe('');
    expect(readText(10n)).toBe('10');
    expect(readText()).toBe('');
  });
});


describe('loose objects and lists', () => {
  it('tells an object from everything else, and reads one safely', () => {
    expect(isRecord({})).toBe(true);
    expect(isRecord([])).toBe(false);
    expect(isRecord(null)).toBe(false);
    expect(isRecord('x')).toBe(false);
    expect(asRecord({ a: 1 })).toEqual({ a: 1 });
    expect(asRecord(null)).toEqual({});
    expect(asRecord([1])).toEqual({});
  });

  it('turns one-or-many into a list', () => {
    expect(toList([1, 2])).toEqual([1, 2]);
    expect(toList({ a: 1 })).toEqual([{ a: 1 }]);
    expect(toList(undefined)).toEqual([]);
    expect(toList(null)).toEqual([]);
    expect(toList('')).toEqual([]);
  });
});


describe('ordering helpers', () => {
  it('falls back from one key to the next', () => {
    expect(firstNonZero(0, 0, 3)).toBe(3);
    expect(firstNonZero(-2, 5)).toBe(-2);
    expect(firstNonZero(0, 0)).toBe(0);
    expect(firstNonZero()).toBe(0);
  });
  it('orders texts and numbers', () => {
    expect(compareValues('a', 'b')).toBe(-1);
    expect(compareValues('b', 'a')).toBe(1);
    expect(compareValues('a', 'a')).toBe(0);
    expect(compareValues(2, 10)).toBe(-1);
  });
});


describe('filledStrings', () => {
  it('keeps trimmed non-empty text and drops the rest', () => {
    expect(filledStrings({ a: ' x ', b: '  ', c: 3, d: null })).toEqual({ a: 'x' });
    expect(filledStrings(null)).toEqual({});
  });
});

describe('labelled', () => {
  it('joins a label and a value', () => {
    expect(labelled('Tel: ', '0700 000 000')).toBe('Tel: 0700 000 000');
  });
  it('gives nothing when there is no value, so a label is never printed alone', () => {
    expect(labelled('Tel: ', '')).toBeNull();
    expect(labelled('Tel: ', '   ')).toBeNull();
    expect(labelled('Tel: ', null)).toBeNull();
    expect(labelled('Tel: ', undefined)).toBeNull();
  });
});

describe('a stand-in for a missing value', () => {
  it('is not usable, whatever the case or the spaces', () => {
    for (const word of ['Not given', ' not given ', 'N/A', 'n/a', 'NA', 'N', 'None', 'unknown', 'null', 'Not provided', '-', '\u2014', '']) {
      expect(usable(word), JSON.stringify(word)).toBe(false);
    }
    expect(usable(null)).toBe(false);
    expect(usable(undefined)).toBe(false);
  });

  it('lets real words through, including ones that only start like a stand-in', () => {
    for (const word of ['Nairobi', 'Nakuru', 'Naivasha Road', 'Kenya', 'Nyeri', '0712 345 678', 'Noneville Rd']) {
      expect(usable(word), word).toBe(true);
    }
  });
});
