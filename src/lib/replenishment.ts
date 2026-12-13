/**
 * Replenishment: when an item needs ordering and how much. Pure rules, no reading of the clock or the database.
 * Design: docs/architecture/item-card.md, slice IC-3.
 */

/** The four numbers set on an item, or for one place. A number left out is not set, and the next level up answers. */
export interface ReorderNumbers {
  reorderPoint: number | null;
  reorderMax: number | null;
  safetyStock: number | null;
  leadTimeDays: number | null;
}

export const NO_NUMBERS: ReorderNumbers = { reorderPoint: null, reorderMax: null, safetyStock: null, leadTimeDays: null };

export const MAX_LEAD_TIME_DAYS = 365;

/** What the person typed for one number: blank means "not set". Returns the number, null for blank, or the reason it is refused. */
export function parseNumber(value: unknown, label: string, whole = false): { value: number | null } | { error: string } {
  if (value === null || value === undefined || (typeof value === 'string' && value.trim() === '')) return { value: null };
  const n = typeof value === 'number' ? value : Number(typeof value === 'string' ? value.trim().replace(/,/g, '') : Number.NaN);
  if (!Number.isFinite(n) || n < 0) return { error: `${label} must be a number, zero or more.` };
  if (whole && !Number.isInteger(n)) return { error: `${label} must be a whole number.` };
  if (n > 1_000_000_000) return { error: `${label} is too large.` };
  return { value: Math.round(n * 1000) / 1000 };
}

/** Checks the four numbers together. Blank numbers are fine; a maximum below the reorder point is not. */
export function numbersProblem(n: ReorderNumbers): string | null {
  if (n.leadTimeDays !== null && n.leadTimeDays > MAX_LEAD_TIME_DAYS) return `Lead time is at most ${String(MAX_LEAD_TIME_DAYS)} days.`;
  if (n.reorderMax !== null && n.reorderMax > 0 && n.reorderPoint !== null && n.reorderMax < n.reorderPoint) {
    return 'The maximum cannot be below the reorder point.';
  }
  return null;
}

/** A place's own numbers where it has them, otherwise the item's, otherwise (for the point only) the old low-stock figure. */
export function effectiveNumbers(place: ReorderNumbers | null, item: ReorderNumbers | null, oldLowStock: number): ReorderNumbers {
  const pick = (a: number | null | undefined, b: number | null | undefined): number | null => a ?? b ?? null;
  const point = pick(place?.reorderPoint, item?.reorderPoint);
  return {
    reorderPoint: point ?? (oldLowStock > 0 ? oldLowStock : null),
    reorderMax: pick(place?.reorderMax, item?.reorderMax),
    safetyStock: pick(place?.safetyStock, item?.safetyStock),
    leadTimeDays: pick(place?.leadTimeDays, item?.leadTimeDays),
  };
}

export interface ReorderVerdict {
  needed: boolean;
  /** What is on hand, less promised, plus what is already on order. */
  position: number;
  suggested: number;
}

/**
 * An item needs ordering when what can be sold plus what is already coming is at or below its reorder point. The suggestion brings the
 * position up to the maximum when one is set, otherwise up to the reorder point plus the safety stock, and is never less than one.
 */
export function reorderVerdict(n: ReorderNumbers, available: number, onOrder: number): ReorderVerdict {
  const position = Math.round((available + onOrder) * 1000) / 1000;
  if (n.reorderPoint === null || position > n.reorderPoint) return { needed: false, position, suggested: 0 };
  const target = n.reorderMax !== null && n.reorderMax > 0 ? n.reorderMax : n.reorderPoint + (n.safetyStock ?? 0);
  return { needed: true, position, suggested: Math.max(1, Math.ceil(target - position)) };
}

/** When an order placed today should arrive: today plus the lead time, as a date. Today is passed in. */
export function arrivesBy(today: string, leadTimeDays: number | null): string | null {
  if (leadTimeDays === null) return null;
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + leadTimeDays);
  return d.toISOString().slice(0, 10);
}

/** A vendor's code for an item: letters, digits and . _ / - only, so it can be printed and searched. */
export function vendorCodeProblem(code: string): string | null {
  if (code === '') return null;
  if (code.length > 60) return 'A vendor item code is at most 60 characters.';
  if (!/^[A-Za-z0-9._/\- ]+$/.test(code)) return 'A vendor item code may use letters, digits and . _ / - only.';
  return null;
}

export interface ItemVendorRow {
  id: string;
  vendorId: string;
  vendorName: string;
  vendorItemCode: string;
  vendorBarcode: string;
  /** What the vendor last charged per unit, when known. */
  lastCost: number | null;
  leadTimeDays: number | null;
  minOrderQuantity: number | null;
  isPreferred: boolean;
  note: string;
}

export interface PlaceNumbers {
  locationId: string;
  code: string;
  name: string;
  numbers: ReorderNumbers;
}

export interface ReplenishmentView {
  /** The item's own numbers, and the old low-stock figure it falls back on. */
  item: ReorderNumbers;
  oldLowStock: number;
  places: PlaceNumbers[];
  vendors: ItemVendorRow[];
}

export interface ReorderLine {
  productId: string;
  name: string;
  sku: string;
  /** Null for the item as a whole, or the place the numbers belong to. */
  locationId: string | null;
  locationName: string | null;
  available: number;
  onOrder: number;
  reorderPoint: number;
  reorderMax: number | null;
  suggested: number;
  leadTimeDays: number | null;
  vendorId: string | null;
  vendorName: string | null;
  vendorItemCode: string | null;
  /** The unit of measure the figures are in, for its own column. */
  unit: string;
}

/** What to order of an item: what the list suggests, but never below the vendor's smallest order. */
export function orderQuantity(suggested: number, minOrderQuantity: number | null): number {
  const wanted = Math.max(suggested, minOrderQuantity ?? 0);
  return Math.ceil(wanted * 1000) / 1000;
}

export interface DraftItem {
  productId: string;
  vendorId: string;
  vendorName: string;
  quantity: number;
}

export interface VendorDraft {
  vendorId: string;
  vendorName: string;
  items: DraftItem[];
}

/** One draft order for each vendor, the items of the same vendor together, vendors in the order they first appear. */
export function groupByVendor(items: readonly DraftItem[]): VendorDraft[] {
  const out = new Map<string, VendorDraft>();
  for (const it of items) {
    const have = out.get(it.vendorId);
    if (have === undefined) out.set(it.vendorId, { vendorId: it.vendorId, vendorName: it.vendorName, items: [it] });
    else have.items.push(it);
  }
  return [...out.values()];
}

/** What came of asking for draft orders: the drafts made, and each item left out with the reason, in words. */
export interface DraftsResult {
  made: { poId: string; vendorName: string; lines: number }[];
  left: { name: string; reason: string }[];
}
