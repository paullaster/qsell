/**
 * The bars of a trade barcode, as pure data, so a label can be drawn without a library: EAN-13, UPC-A (an EAN-13 that starts with 0) and
 * EAN-8. Each answer is a string of modules, "1" for a dark one and "0" for a light one, 95 for EAN-13 and 67 for EAN-8, and draws
 * the same on a screen and on paper. A code that is not a good trade code has no bars: its text is printed instead.
 */
import { gs1CheckDigit } from './barcodes';

/** How each digit looks on the left of an EAN-13 (the two sets differ so that the first digit can be read from the pattern), and on the right. */
const L = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011'] as const;
const G = ['0100111', '0110011', '0011011', '0100001', '0011101', '0111001', '0000101', '0010001', '0001001', '0010111'] as const;
const R = ['1110010', '1100110', '1101100', '1000010', '1011100', '1001110', '1010000', '1000100', '1001000', '1110100'] as const;
/** Which set each of the six left digits uses, by the first digit. */
const PARITY = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL'] as const;

const GUARD = '101';
const MIDDLE = '01010';

export const BAR_TABLES = { L, G, R, PARITY };

const goodDigits = (code: string, length: number): boolean => code.length === length && /^\d+$/.test(code) && Number(code.slice(-1)) === gs1CheckDigit(code.slice(0, -1));

function pick(set: string, digit: number): string {
  const table = set === 'L' ? L : G;
  return table[digit] ?? '';
}

/** The 95 modules of an EAN-13, or null when the code is not 13 digits with the right last digit. */
export function ean13Modules(code: string): string | null {
  if (!goodDigits(code, 13)) return null;
  const digits = Array.from(code, Number);
  const parity = PARITY[digits[0] ?? 0] ?? '';
  let out = GUARD;
  for (let i = 0; i < 6; i += 1) out += pick(parity.charAt(i), digits[i + 1] ?? 0);
  out += MIDDLE;
  for (let i = 7; i < 13; i += 1) out += R[digits[i] ?? 0] ?? '';
  return out + GUARD;
}

/** The 67 modules of an EAN-8, or null when the code is not 8 digits with the right last digit. */
export function ean8Modules(code: string): string | null {
  if (!goodDigits(code, 8)) return null;
  const digits = Array.from(code, Number);
  let out = GUARD;
  for (let i = 0; i < 4; i += 1) out += L[digits[i] ?? 0] ?? '';
  out += MIDDLE;
  for (let i = 4; i < 8; i += 1) out += R[digits[i] ?? 0] ?? '';
  return out + GUARD;
}

/** The bars for a code of a kind the card knows, or null for a kind that has none here (GTIN-14 and own codes are printed as text). */
export function modulesFor(code: string, kind: string): string | null {
  if (kind === 'ean13') return ean13Modules(code);
  if (kind === 'upca') return goodDigits(code, 12) ? ean13Modules(`0${code}`) : null;
  if (kind === 'ean8') return ean8Modules(code);
  return null;
}

/** Runs of dark modules, as where each starts and how wide it is, for drawing one rectangle each. */
export function barRuns(modules: string): { x: number; w: number }[] {
  const runs: { x: number; w: number }[] = [];
  let start = -1;
  for (let i = 0; i <= modules.length; i += 1) {
    const dark = modules.charAt(i) === '1';
    if (dark && start < 0) start = i;
    if (!dark && start >= 0) {
      runs.push({ x: start, w: i - start });
      start = -1;
    }
  }
  return runs;
}

/** Light modules on each side that a scanner needs to find where the bars begin. */
export const QUIET_MODULES = 9;
