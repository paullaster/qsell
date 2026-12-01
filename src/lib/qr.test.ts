import { describe, expect, it } from 'vitest';
import { QR_MAX_BYTES, eccOf, formatBits, qrModules, qrSvg } from './qr';

describe('qr', () => {
  it('writes the format bits the standard lists for level M', () => {
    const listed = [
      '101010000010010',
      '101000100100101',
      '101111001111100',
      '101101101001011',
      '100010111111001',
      '100000011001110',
      '100111110010111',
      '100101010100000',
    ];
    listed.forEach((bits, mask) =>
      expect(formatBits(mask).toString(2).padStart(15, '0')).toBe(bits),
    );
  });

  it('makes error-correction bytes that divide out: the whole message is a multiple of the generator', () => {
    const data = Array.from({ length: 28 }, (_, i) => (i * 37 + 11) % 256);
    const whole = [...data, ...eccOf(data, 16)];
    // A valid codeword evaluates to zero at each of the first 16 powers of 2 in the field.
    let x = 1;
    for (let i = 0; i < 16; i += 1) {
      let acc = 0;
      for (const c of whole) acc = gfMul(acc, x) ^ c;
      expect(acc).toBe(0);
      x = gfMul(x, 2);
    }
  });

  it('draws a 25 by 25 code with the three finder squares and the timing lines', () => {
    const m = qrModules('qsell:bin:B0000001');
    expect(m).toHaveLength(25);
    expect(m.every((row) => row.length === 25)).toBe(true);
    for (const [x, y] of [
      [0, 0],
      [18, 0],
      [0, 18],
    ] as const) {
      for (let d = 0; d < 7; d += 1) {
        expect(m[y]?.[x + d]).toBe(true);
        expect(m[y + 6]?.[x + d]).toBe(true);
        expect(m[y + d]?.[x]).toBe(true);
        expect(m[y + d]?.[x + 6]).toBe(true);
      }
      expect(m[y + 3]?.[x + 3]).toBe(true);
      expect(m[y + 1]?.[x + 1]).toBe(false);
    }
    for (let i = 8; i < 17; i += 1) {
      expect(m[6]?.[i]).toBe(i % 2 === 0);
      expect(m[i]?.[6]).toBe(i % 2 === 0);
    }
    expect(m[17]?.[8]).toBe(true);
  });

  it('gives different codes for different text and the same code for the same text', () => {
    expect(qrModules('qsell:bin:B0000001')).toEqual(qrModules('qsell:bin:B0000001'));
    expect(qrModules('qsell:bin:B0000001')).not.toEqual(qrModules('qsell:bin:B0000002'));
  });

  it('refuses text that does not fit', () => {
    expect(() => qrModules('x'.repeat(QR_MAX_BYTES))).not.toThrow();
    expect(() => qrModules('x'.repeat(QR_MAX_BYTES + 1))).toThrow(RangeError);
  });

  it('draws as one path inside a border of four modules', () => {
    const { path, size } = qrSvg('qsell:bin:B0000001');
    expect(size).toBe(33);
    expect(path.startsWith('M')).toBe(true);
    expect(path).not.toMatch(/[^Mhvz0-9 -]/);
  });
});

function gfMul(a: number, b: number): number {
  let r = 0;
  let x = a;
  for (let bit = b; bit > 0; bit >>= 1) {
    if ((bit & 1) === 1) r ^= x;
    x <<= 1;
    if ((x & 0x100) !== 0) x ^= 0x11d;
  }
  return r;
}
