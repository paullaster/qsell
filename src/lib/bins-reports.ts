/**
 * The calculations behind the warehouse reports that need no database: sales speed classes, expiry bands, slotting advice, and
 * shares. Pure. Design: docs/architecture/bins-and-putaway.md §16.
 */

export type SpeedClass = 'A' | 'B' | 'C';

/**
 * Sales speed from how often each product was picked: the products that make up the first share of all picks are A, the next B,
 * the rest C. Products never picked are C. Ties are broken by product so the answer is the same each time.
 */
export function classifyVelocity(picks: readonly { productId: string; lines: number }[], shares: { a: number; b: number } = { a: 0.8, b: 0.95 }): Map<string, SpeedClass> {
  const sorted = [...picks].sort((x, y) => (y.lines !== x.lines ? y.lines - x.lines : x.productId.localeCompare(y.productId)));
  const total = sorted.reduce((n, p) => n + p.lines, 0);
  const out = new Map<string, SpeedClass>();
  let run = 0;
  for (const p of sorted) {
    // A product belongs to the class its share of picks begins in, so the first product is always A.
    const before = total === 0 ? 1 : run / total;
    let cls: SpeedClass = 'C';
    if (p.lines > 0 && before < shares.a) cls = 'A';
    else if (p.lines > 0 && before < shares.b) cls = 'B';
    out.set(p.productId, cls);
    run += p.lines;
  }
  return out;
}

export const EXPIRY_BANDS = ['expired', 'd30', 'd60', 'd90', 'later', 'none'] as const;
export type ExpiryBand = (typeof EXPIRY_BANDS)[number];
export const EXPIRY_BAND_WORDS: Record<ExpiryBand, string> = {
  expired: 'Expired',
  d30: 'Within 30 days',
  d60: '31 to 60 days',
  d90: '61 to 90 days',
  later: 'More than 90 days',
  none: 'No date',
};

/** Which band a number of days to expiry falls in (null for stock with no date). Zero days left is still saleable. */
export function expiryBandOf(daysLeft: number | null): ExpiryBand {
  if (daysLeft === null) return 'none';
  if (daysLeft < 0) return 'expired';
  if (daysLeft <= 30) return 'd30';
  if (daysLeft <= 60) return 'd60';
  if (daysLeft <= 90) return 'd90';
  return 'later';
}

export interface SlotProduct {
  productId: string;
  name: string;
  speed: SpeedClass | null;
  /** How many times it was picked in the period. */
  lines: number;
  /** Where it sits: the walking-order number of its main bin (lower is nearer dispatch), or null when it has none. */
  pickSequence: number | null;
  binCode: string | null;
}

export interface SlotAdvice {
  productId: string;
  name: string;
  binCode: string | null;
  lines: number;
  advice: 'move_closer' | 'move_further';
  why: string;
}

/**
 * Suggestions only. Fast sellers sitting in the far third of the walk should move closer to dispatch; slow ones sitting in the near
 * third are taking room a fast one needs. People decide: nothing here moves stock. `bins` is every walking-order number in use, so
 * "far" and "near" are measured against the layout the company has.
 */
export function slottingAdvice(products: readonly SlotProduct[], bins: readonly number[], limit = 50): SlotAdvice[] {
  if (bins.length < 3) return [];
  const sorted = [...bins].sort((a, b) => a - b);
  const near = sorted[Math.floor(sorted.length / 3) - 1] ?? sorted[0] ?? 0;
  const far = sorted[Math.ceil((sorted.length * 2) / 3) - 1] ?? sorted[sorted.length - 1] ?? 0;
  const out: SlotAdvice[] = [];
  for (const p of products) {
    if (p.pickSequence === null) continue;
    if (p.speed === 'A' && p.pickSequence > far) out.push({ productId: p.productId, name: p.name, binCode: p.binCode, lines: p.lines, advice: 'move_closer', why: `Picked ${String(p.lines)} times, and kept in the far third of the walk.` });
    if (p.speed === 'C' && p.pickSequence <= near) out.push({ productId: p.productId, name: p.name, binCode: p.binCode, lines: p.lines, advice: 'move_further', why: `Picked ${String(p.lines)} times, and kept in the near third of the walk where faster sellers belong.` });
  }
  const rank = (a: SlotAdvice): number => (a.advice === 'move_closer' ? 0 : 1);
  const order = (a: SlotAdvice, b: SlotAdvice): number => {
    if (a.advice !== b.advice) return rank(a) - rank(b);
    return b.lines === a.lines ? a.name.localeCompare(b.name) : b.lines - a.lines;
  };
  return out.sort(order).slice(0, limit);
}

/** A whole-number share, or null when there is nothing to divide. */
export const percentOf = (part: number, whole: number): number | null => (whole <= 0 ? null : Math.round((part / whole) * 1000) / 10);

/** The median of a list of numbers, or null for none. */
export function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? (s[mid] ?? null) : (((s[mid - 1] ?? 0) + (s[mid] ?? 0)) / 2);
}
