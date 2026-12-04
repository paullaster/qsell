/**
 * A QR code for a short piece of text: byte mode, error correction level M, version 2 (25 by 25 modules, up to 26 bytes). That is all
 * a shelf label needs (`qsell:bin:B0000001` is 18 bytes), and keeping to one version keeps this small enough to read in one sitting.
 * The layout follows the QR standard (ISO/IEC 18004).
 */

const SIZE = 25;
const DATA_CODEWORDS = 28;
const ECC_CODEWORDS = 16;
export const QR_MAX_BYTES = 26;

// Arithmetic on bytes as the standard defines it: the field with 256 elements, reduced by 0x11D.
const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
{
  let x = 1;
  for (let i = 0; i < 255; i += 1) {
    EXP[i] = x;
    LOG[x] = i;
    x <<= 1;
    if (x >= 256) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i += 1) EXP[i] = EXP[i - 255] ?? 0;
}
const mul = (a: number, b: number): number =>
  a === 0 || b === 0 ? 0 : (EXP[(LOG[a] ?? 0) + (LOG[b] ?? 0)] ?? 0);

/** The generator polynomial of the given degree, highest power first, without its leading 1. */
function generator(degree: number): number[] {
  let poly = [1];
  for (let i = 0; i < degree; i += 1) {
    const next = new Array<number>(poly.length + 1).fill(0);
    poly.forEach((c, j) => {
      next[j] = (next[j] ?? 0) ^ c;
      next[j + 1] = (next[j + 1] ?? 0) ^ mul(c, EXP[i] ?? 0);
    });
    poly = next;
  }
  return poly.slice(1);
}

/** The error-correction bytes for the data bytes. */
export function eccOf(data: readonly number[], degree: number): number[] {
  const gen = generator(degree);
  const rest = new Array<number>(degree).fill(0);
  for (const byte of data) {
    const factor = byte ^ (rest.shift() ?? 0);
    rest.push(0);
    gen.forEach((g, i) => {
      rest[i] = (rest[i] ?? 0) ^ mul(g, factor);
    });
  }
  return rest;
}

/** The 28 data bytes of version 2-M for text in byte mode. */
function dataBytes(bytes: Uint8Array): number[] {
  const bits: number[] = [];
  const push = (value: number, count: number) => {
    for (let i = count - 1; i >= 0; i -= 1) bits.push((value >>> i) & 1);
  };
  push(0b0100, 4);
  push(bytes.length, 8);
  for (const b of bytes) push(b, 8);
  push(0, Math.min(4, DATA_CODEWORDS * 8 - bits.length));
  while (bits.length % 8 !== 0) bits.push(0);
  const out: number[] = [];
  for (let i = 0; i < bits.length; i += 8)
    out.push(bits.slice(i, i + 8).reduce((a, b) => (a << 1) | b, 0));
  for (let pad = 0xec; out.length < DATA_CODEWORDS; pad = pad === 0xec ? 0x11 : 0xec) out.push(pad);
  return out;
}

/** The 15 format bits: error level M and the mask, protected by a BCH code and scrambled as the standard says. */
export function formatBits(mask: number): number {
  const data = mask; // level M is 00 in the top two bits
  let rem = data;
  for (let i = 0; i < 10; i += 1) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  return ((data << 10) | rem) ^ 0x5412;
}

const MASKS: ((x: number, y: number) => boolean)[] = [
  (x, y) => (x + y) % 2 === 0,
  (_x, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

/** A square of modules, one byte each (1 is dark), read and written by column and row. */
class Grid {
  readonly cells: Uint8Array;
  constructor(from?: Uint8Array) {
    this.cells = from === undefined ? new Uint8Array(SIZE * SIZE) : from.slice();
  }
  get(x: number, y: number): boolean {
    return (this.cells[y * SIZE + x] ?? 0) === 1;
  }
  set(x: number, y: number, dark: boolean): void {
    this.cells[y * SIZE + x] = dark ? 1 : 0;
  }
  flip(x: number, y: number): void {
    this.set(x, y, !this.get(x, y));
  }
}

/** Which modules are fixed patterns and so carry no data, and what the fixed patterns look like (format bits are added per mask). */
function functionPatterns(): { fixed: Grid; drawn: Grid } {
  const fixed = new Grid();
  const drawn = new Grid();
  const put = (x: number, y: number, dark: boolean) => {
    if (x < 0 || y < 0 || x >= SIZE || y >= SIZE) return;
    drawn.set(x, y, dark);
    fixed.set(x, y, true);
  };
  for (let i = 0; i < SIZE; i += 1) {
    put(6, i, i % 2 === 0);
    put(i, 6, i % 2 === 0);
  }
  for (const [cx, cy] of [
    [3, 3],
    [SIZE - 4, 3],
    [3, SIZE - 4],
  ] as const) {
    for (let dy = -4; dy <= 4; dy += 1) {
      for (let dx = -4; dx <= 4; dx += 1) {
        const dist = Math.max(Math.abs(dx), Math.abs(dy));
        put(cx + dx, cy + dy, dist !== 2 && dist !== 4);
      }
    }
  }
  for (let dy = -2; dy <= 2; dy += 1) {
    for (let dx = -2; dx <= 2; dx += 1)
      put(18 + dx, 18 + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
  }
  // The format strips are reserved now and written for the chosen mask. The timing lines cross them at 6 and stay as they are.
  for (let i = 0; i < 9; i += 1) {
    if (i === 6) continue;
    put(8, i, false);
    put(i, 8, false);
  }
  for (let i = 0; i < 8; i += 1) {
    put(SIZE - 1 - i, 8, false);
    put(8, SIZE - 1 - i, false);
  }
  put(8, SIZE - 8, true);
  return { fixed, drawn };
}

function drawFormat(m: Grid, mask: number): void {
  const bits = formatBits(mask);
  const bit = (i: number) => ((bits >>> i) & 1) !== 0;
  for (let i = 0; i <= 5; i += 1) m.set(8, i, bit(i));
  m.set(8, 7, bit(6));
  m.set(8, 8, bit(7));
  m.set(7, 8, bit(8));
  for (let i = 9; i < 15; i += 1) m.set(14 - i, 8, bit(i));
  for (let i = 0; i < 8; i += 1) m.set(SIZE - 1 - i, 8, bit(i));
  for (let i = 8; i < 15; i += 1) m.set(8, SIZE - 15 + i, bit(i));
  m.set(8, SIZE - 8, true);
}

/** How badly a pattern could confuse a reader, by the four rules of the standard; the lowest score is used. */
function penalty(m: Grid): number {
  let score = 0;
  const lines: string[] = [];
  for (let a = 0; a < SIZE; a += 1) {
    let row = '';
    let col = '';
    for (let b = 0; b < SIZE; b += 1) {
      row += m.get(b, a) ? '1' : '0';
      col += m.get(a, b) ? '1' : '0';
    }
    lines.push(row, col);
  }
  for (const line of lines) {
    let run = 1;
    for (let i = 1; i <= SIZE; i += 1) {
      if (i < SIZE && line[i] === line[i - 1]) run += 1;
      else {
        if (run >= 5) score += run - 2;
        run = 1;
      }
    }
    for (const pattern of ['00001011101', '10111010000']) {
      let at = line.indexOf(pattern);
      while (at !== -1) {
        score += 40;
        at = line.indexOf(pattern, at + 1);
      }
    }
  }
  for (let y = 0; y < SIZE - 1; y += 1) {
    for (let x = 0; x < SIZE - 1; x += 1) {
      const c = m.get(x, y);
      if (c === m.get(x + 1, y) && c === m.get(x, y + 1) && c === m.get(x + 1, y + 1)) score += 3;
    }
  }
  const dark = m.cells.reduce((n, c) => n + c, 0);
  return score + Math.floor(Math.abs((dark * 100) / (SIZE * SIZE) - 50) / 5) * 10;
}

/** The modules of the code, row by row; true is dark. Throws for text longer than 26 bytes. */
export function qrModules(text: string): boolean[][] {
  const bytes = new TextEncoder().encode(text);
  if (bytes.length > QR_MAX_BYTES)
    throw new RangeError(`A label code is at most ${String(QR_MAX_BYTES)} bytes.`);
  const data = dataBytes(bytes);
  const all = [...data, ...eccOf(data, ECC_CODEWORDS)];
  const { fixed, drawn } = functionPatterns();

  // Data goes in strips two modules wide from the bottom right, up and down in turn, skipping the timing column.
  const placed = new Grid(drawn.cells);
  const carries = new Grid();
  let i = 0;
  for (let right = SIZE - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < SIZE; vert += 1) {
      for (let j = 0; j < 2; j += 1) {
        const x = right - j;
        const y = ((right + 1) & 2) === 0 ? SIZE - 1 - vert : vert;
        if (!fixed.get(x, y) && i < all.length * 8) {
          placed.set(x, y, (((all[i >>> 3] ?? 0) >>> (7 - (i & 7))) & 1) !== 0);
          carries.set(x, y, true);
          i += 1;
        }
      }
    }
  }

  let best = placed;
  let bestScore = Infinity;
  MASKS.forEach((applies, mask) => {
    const candidate = new Grid(placed.cells);
    for (let y = 0; y < SIZE; y += 1) {
      for (let x = 0; x < SIZE; x += 1)
        if (carries.get(x, y) && applies(x, y)) candidate.flip(x, y);
    }
    drawFormat(candidate, mask);
    const score = penalty(candidate);
    if (score < bestScore) {
      bestScore = score;
      best = candidate;
    }
  });
  return Array.from({ length: SIZE }, (_, y) =>
    Array.from({ length: SIZE }, (_, x) => best.get(x, y)),
  );
}

/** One SVG path for every dark module, with the quiet border the standard asks for, in units of one module. */
export function qrSvg(text: string, quiet = 4): { path: string; size: number } {
  const m = qrModules(text);
  const parts: string[] = [];
  m.forEach((row, y) => {
    let x = 0;
    while (x < SIZE) {
      if (row[x] !== true) {
        x += 1;
        continue;
      }
      let end = x;
      while (end < SIZE && row[end] === true) end += 1;
      parts.push(
        `M${String(x + quiet)} ${String(y + quiet)}h${String(end - x)}v1h${String(x - end)}z`,
      );
      x = end;
    }
  });
  return { path: parts.join(''), size: SIZE + quiet * 2 };
}
