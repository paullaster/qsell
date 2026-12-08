/**
 * What a scan does on a document that already lists its items (a count sheet, a goods-received note): it finds the one line for
 * the scanned item and adds what the scanned code stands for, so a carton code adds a whole carton in the base unit.
 */

export interface ScanLine {
  id: string;
  productId: string | null;
}

export type ScanTarget = { kind: 'one'; id: string } | { kind: 'none' } | { kind: 'many'; count: number };

/** The line a scan belongs to. An item on two lines (a bin each, or two order lines) cannot be chosen for the person. */
export function scanTarget(lines: readonly ScanLine[], productId: string): ScanTarget {
  const hits = lines.filter((l) => l.productId === productId);
  const [only] = hits;
  if (only === undefined) return { kind: 'none' };
  return hits.length === 1 ? { kind: 'one', id: only.id } : { kind: 'many', count: hits.length };
}

/** What was typed in a quantity box plus what the scan adds, as text for the box. A blank or unreadable box counts as nothing yet. */
export function addScanned(typed: string, perBase: number): string {
  const current = Number(typed.trim().replace(/,/g, ''));
  const base = Number.isFinite(current) && typed.trim() !== '' ? current : 0;
  return String(Math.round((base + perBase) * 1000) / 1000);
}
