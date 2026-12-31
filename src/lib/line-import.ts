/**
 * Reads a pasted list or a spreadsheet saved as text into lines: one line a row, columns `code, quantity, price, unit` (price and unit
 * optional), separated by tabs, commas or semicolons. Pure: the screen reads the text, sends the rows to the server in chunks and the server
 * checks every one again. Nothing here is believed on its own.
 */

/** The most rows one paste or file may hold. */
export const IMPORT_MAX_ROWS = 50_000;
/** The rows sent to the server in one go. */
export const IMPORT_CHUNK = 500;

export interface ImportRow {
  /** The row's place in the pasted text (1-based), so a problem can name it. */
  row: number;
  code: string;
  quantity: string;
  price: string;
  unit: string;
}

export interface ImportProblem {
  row: number;
  text: string;
  message: string;
}

const HEADERS = new Set(['sku', 'code', 'item code', 'stock code', 'stockcode', 'item', 'product', 'description', 'name']);
const QTY = /^\d{1,11}(\.\d{1,3})?$/;
const MONEY = /^\d{1,12}(\.\d{1,2})?$/;

const cells = (line: string): string[] => {
  const separator = ['\t', ';', ','].find((s) => line.includes(s));
  const parts = separator === undefined ? line.trim().split(/\s+/) : line.split(separator);
  return parts.map((c) => c.trim().replace(/^"(.*)"$/, '$1').trim());
};

export function parseLineRows(text: string, options: { blankQuantity?: string } = {}): { rows: ImportRow[]; problems: ImportProblem[]; cut: boolean } {
  const rows: ImportRow[] = [];
  const problems: ImportProblem[] = [];
  const lines = text.split(/\r?\n/);
  let cut = false;
  for (const [i, raw] of lines.entries()) {
    const line = raw.trim();
    if (line === '') continue;
    const [code = '', quantity = '', price = '', unit = ''] = cells(line);
    // A header row ("code, quantity, price") is skipped, wherever it is, once.
    if (rows.length === 0 && problems.length === 0 && HEADERS.has(code.toLowerCase()) && !QTY.test(quantity)) continue;
    if (rows.length + problems.length >= IMPORT_MAX_ROWS) {
      cut = true;
      break;
    }
    const q = quantity === '' ? (options.blankQuantity ?? '1') : quantity.replace(/,/g, '');
    if (code === '') problems.push({ row: i + 1, text: line, message: 'There is no item code on this row.' });
    else if (q !== '' && (!QTY.test(q) || Number(q) <= 0)) problems.push({ row: i + 1, text: line, message: 'The quantity must be a number above zero, like 12 or 2.5.' });
    else if (price !== '' && !MONEY.test(price.replace(/,/g, ''))) problems.push({ row: i + 1, text: line, message: 'The price must be an amount, like 250 or 99.50, or left empty.' });
    else rows.push({ row: i + 1, code, quantity: q, price: price.replace(/,/g, ''), unit });
  }
  return { rows, problems, cut };
}

/** The rows in chunks the server takes in one call. */
export function inChunks<T>(rows: readonly T[], size: number = IMPORT_CHUNK): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < rows.length; i += size) out.push(rows.slice(i, i + size));
  return out;
}
