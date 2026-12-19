/** What a person can ask of the prices in one price list, read from a request that is never trusted. Pure: the screen, the page and the files read it the same way. */

export const PRICE_LINE_SORTS = {
  name: 'Item name',
  cheapest: 'Lowest price first',
  dearest: 'Highest price first',
  below: 'Furthest below standard first',
  newest: 'Newest change first',
} as const;
export type PriceLineSort = keyof typeof PRICE_LINE_SORTS;
export const isPriceLineSort = (v: unknown): v is PriceLineSort => typeof v === 'string' && Object.hasOwn(PRICE_LINE_SORTS, v);

export interface PriceLineFilter {
  query: string;
  /** The item's own unit, or a carton, pack or other unit. */
  unit: '' | 'own' | 'other';
  breaksOnly: boolean;
  floorOnly: boolean;
  /** Priced under the item's standard price for that unit. */
  belowOnly: boolean;
  /** Fixed for a time, so it cannot be changed by accident. */
  fixedOnly: boolean;
  sort: PriceLineSort;
}

export const EMPTY_PRICE_LINE_FILTER: PriceLineFilter = { query: '', unit: '', breaksOnly: false, floorOnly: false, belowOnly: false, fixedOnly: false, sort: 'name' };

const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');

export function readPriceLineFilter(raw: unknown): PriceLineFilter {
  const i = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
  const flag = (v: unknown) => v === true || v === 'true';
  const unit = text(i.unit, 5);
  return {
    query: text(i.query, 100),
    unit: unit === 'own' || unit === 'other' ? unit : '',
    breaksOnly: flag(i.breaksOnly),
    floorOnly: flag(i.floorOnly),
    belowOnly: flag(i.belowOnly),
    fixedOnly: flag(i.fixedOnly),
    sort: isPriceLineSort(i.sort) ? i.sort : 'name',
  };
}

export function priceLineNarrowedBy(f: PriceLineFilter): number {
  const { query: _q, sort: _s, ...rest } = f;
  return Object.values(rest).filter((v) => v !== '' && v !== false).length;
}

export function priceLineFilterQuery(f: PriceLineFilter): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(f)) {
    if (v === '' || v === false || (k === 'sort' && v === 'name')) continue;
    p.set(k, String(v));
  }
  return p.toString();
}
