/**
 * The text of a price list import, read into rows: `sku, price, floor price, breaks, unit`. Breaks read like `50:90;100:85` (from 50,
 * 90 each). A row with a unit (the code of one of the item's own units, like CT) is the price of one of that unit and its breaks count
 * that unit; a row without one is the price of the item's base unit. Nothing here looks at the database: whether a SKU or a unit
 * exists is checked by the caller, which names the row.
 */

export interface PriceLineRow {
  sku: string;
  price: number;
  floor: number | null;
  tiers: { fromQty: number; price: number }[];
  /** The unit's code, or empty for the base unit. */
  unit: string;
  /** The row in the file, counting the header. */
  row: number;
}

export interface PriceLineIssue {
  path: string;
  message: string;
}

export function readPriceLinesCsv(csv: string): { rows: PriceLineRow[]; issues: PriceLineIssue[] } {
  const lines = csv
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const first = lines[0]?.split(',')[0]?.trim().toLowerCase();
  const body = first === 'sku' ? lines.slice(1) : lines;
  const issues: PriceLineIssue[] = [];
  const rows: PriceLineRow[] = [];
  body.forEach((line, i) => {
    const row = i + (first === 'sku' ? 2 : 1);
    const bad = (message: string) => issues.push({ path: `row ${String(row)}`, message: `Row ${String(row)}: ${message}` });
    const [sku = '', price = '', floor = '', breaks = '', unit = ''] = line.split(',').map((c) => c.trim());
    const p = Number(price);
    if (sku === '') return bad('the SKU is missing.');
    if (price === '' || !Number.isFinite(p) || p < 0) return bad(`"${price}" is not a price.`);
    let floorPrice: number | null = null;
    if (floor !== '') {
      floorPrice = Number(floor);
      if (!Number.isFinite(floorPrice) || floorPrice < 0) return bad(`"${floor}" is not a floor price.`);
    }
    const tiers: PriceLineRow['tiers'] = [];
    for (const part of breaks.split(';').filter(Boolean)) {
      const [q, tp] = part.split(':').map((x) => Number(x));
      if (q === undefined || tp === undefined || !Number.isFinite(q) || !Number.isFinite(tp)) return bad('a quantity break reads "50:90" (from 50 units, price 90).');
      tiers.push({ fromQty: q, price: tp });
    }
    rows.push({ sku, price: p, floor: floorPrice, tiers, unit, row });
  });
  return { rows, issues };
}
