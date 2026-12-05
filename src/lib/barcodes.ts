/**
 * Barcodes on an item, as pure rules shared by the card, the till and the server. A code is text: leading zeros are part of it and
 * must survive. The kind is worked out from the code itself, never taken from the browser.
 */

export const BARCODE_KINDS = ['ean13', 'ean8', 'upca', 'gtin14', 'other'] as const;
export type BarcodeKind = (typeof BARCODE_KINDS)[number];

export const BARCODE_KIND_WORDS: Record<BarcodeKind, string> = {
  ean13: 'EAN-13',
  ean8: 'EAN-8',
  upca: 'UPC-A',
  gtin14: 'GTIN-14 (carton)',
  other: 'Own code',
};

export const MAX_BARCODE_LENGTH = 48;

/** What a person typed or a scanner sent, made into the form it is kept and looked up in: no spaces, capital letters. */
export function normaliseCode(raw: string): string {
  return raw.replace(/\s+/g, '').toUpperCase();
}

/** The check digit the first digits call for, by the GS1 rule (weights 3 and 1 from the right). */
export function gs1CheckDigit(body: string): number {
  let sum = 0;
  for (let i = 0; i < body.length; i += 1) {
    const digit = Number(body.charAt(body.length - 1 - i));
    sum += digit * (i % 2 === 0 ? 3 : 1);
  }
  return (10 - (sum % 10)) % 10;
}

const GS1_LENGTHS: Record<number, BarcodeKind> = { 8: 'ean8', 12: 'upca', 13: 'ean13', 14: 'gtin14' };

/**
 * What is wrong with a code, in words, or null when it can be kept. A code of 8, 12, 13 or 14 digits is taken to be a trade code, and
 * its last digit must be the right check digit: a wrong one is nearly always a typing slip, and a scanner would never read it.
 */
export function codeProblem(code: string): string | null {
  if (code === '') return 'Enter the barcode.';
  if (code.length > MAX_BARCODE_LENGTH) return `A barcode is at most ${String(MAX_BARCODE_LENGTH)} characters.`;
  if (!/^[A-Z0-9._/-]+$/.test(code)) return 'A barcode may have letters, digits and . _ / - only.';
  const kind = GS1_LENGTHS[code.length];
  if (kind !== undefined && /^\d+$/.test(code)) {
    const expected = gs1CheckDigit(code.slice(0, -1));
    if (Number(code.slice(-1)) !== expected) return `The last digit looks wrong: for these digits it should be ${String(expected)}. Check the code against the label.`;
  }
  return null;
}

/** The kind of a code that passed {@link codeProblem}. */
export function kindOfCode(code: string): BarcodeKind {
  const kind = GS1_LENGTHS[code.length];
  return kind !== undefined && /^\d+$/.test(code) ? kind : 'other';
}

/** One barcode as the item card lists it. */
export interface BarcodeRow {
  id: string;
  code: string;
  kind: BarcodeKind;
  isPrimary: boolean;
  /** The unit the code stands for (its code, such as "CTN"), or null when it stands for the item's base unit. */
  unitId: string | null;
  unitCode: string | null;
  note: string;
}

/** What a scan or a typed code finds. */
export interface BarcodeHit {
  barcodeId: string;
  productId: string;
  name: string;
  sku: string;
  unitId: string | null;
  unitCode: string | null;
  /** How many of the item's base unit one of this unit holds (1 for the base unit). */
  qtyPerBase: number;
}

export const MAX_BARCODES_PER_ITEM = 20;

/** A unit an item can be counted in, for choosing which unit a barcode stands for. */
export interface ItemUnit {
  id: string;
  code: string;
  name: string;
  /** How many of the base unit one of this holds. */
  perBase: number;
  isBase: boolean;
}

/**
 * A code of the shop's own for an item that has none: an EAN-13 in the range the GS1 standard sets aside for use inside one business
 * (it starts with 20), so it can never be the same as a code a manufacturer printed. `digits` are ten digits chosen by the caller;
 * the last digit is worked out here, so every scanner reads it.
 */
export function internalCode(digits: string): string {
  if (!/^\d{10}$/.test(digits)) throw new Error('An own code needs ten digits to start from.');
  const body = `20${digits}`;
  return `${body}${String(gs1CheckDigit(body))}`;
}
