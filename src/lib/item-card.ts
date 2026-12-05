import { targetMatches, type DiscountProduct, type DiscountTarget } from '@/server/domains/pricing/domain/discounts';
import type { MixConfig, MixSlot } from '@/server/domains/pricing/domain/mix';

/**
 * What the item card shows, as plain data. The page reads each box with its own server action, so none of these waits for another.
 * Design: docs/architecture/item-card.md.
 */

export interface ItemHeader {
  id: string;
  name: string;
  sku: string;
  stockCode: string;
  imageUrl: string;
  categoryName: string;
  brand: string | null;
  inventoryKind: string;
  tracking: 'none' | 'lot' | 'lot_expiry';
  isActive: boolean;
  isSellable: boolean;
  showOnWebShop: boolean;
  /** The code of the unit the item is counted in, when one is set. */
  unitCode: string | null;
  /** Over every active place. */
  onHand: number;
  reserved: number;
  unavailable: number;
  /** On hand less reserved less what sits where it cannot be sold, over the places that sell. */
  available: number;
  /** Ordered from vendors and not yet received or cancelled. */
  onOrder: number;
}

export interface LocationStockRow {
  locationId: string;
  code: string;
  name: string;
  kind: string;
  isActive: boolean;
  isSellable: boolean;
  binMode: string;
  onHand: number;
  reserved: number;
  unavailable: number;
  available: number;
}

export interface BinStockRow {
  binId: string;
  binCode: string;
  locationId: string;
  lotCode: string | null;
  onHand: number;
  allocated: number;
  unavailable: boolean;
  expiresOn: string | null;
}

export interface BatchRow {
  id: string;
  code: string;
  supplierLot: string | null;
  expiresOn: string | null;
  state: string;
  onHand: number;
}

export interface OnOrderRow {
  poId: string;
  number: string | null;
  vendorName: string;
  status: string;
  expectedDate: string | null;
  ordered: number;
  received: number;
  cancelled: number;
  /** What is still to come. */
  open: number;
}

export interface CostFacts {
  /** The company-wide moving average the books use. */
  average: number;
  /** What the last receipt cost, per unit. Null when the item was never received. */
  lastReceiptCost: number | null;
  lastReceiptAt: string | null;
  lastVendorName: string | null;
  /** On hand times the average, over every active place. */
  stockValue: number;
}

export interface CoverDiscount {
  id: string;
  code: string;
  name: string;
  kind: string;
  status: string;
  validFrom: string;
  validTo: string | null;
  /** Why this rule reaches the item: the product itself, its category, brand or group, every product, or a mix. */
  via: 'product' | 'category' | 'brand' | 'group' | 'everything' | 'mix';
}

export interface CoverPriceList {
  id: string;
  code: string;
  name: string;
  kind: string;
  status: string;
  currency: string;
  price: number;
  validFrom: string;
  validTo: string | null;
}

export interface CoverageFacts {
  discounts: CoverDiscount[];
  priceLists: CoverPriceList[];
}

export interface MovementRow {
  id: number;
  occurredAt: string;
  type: string;
  quantity: number;
  unitCost: number | null;
  locationCode: string;
  documentType: string | null;
  documentId: string | null;
  actor: string;
  reason: string | null;
  note: string;
}

export interface MovementPage {
  rows: MovementRow[];
  nextCursor: number | null;
}

/** Purchase orders that can still bring goods. A draft or a cancelled order promises nothing; a closed one is finished. */
export const OPEN_PURCHASE_STATUSES = [
  'approved',
  'sent',
  'confirmed',
  'amendment_pending',
  'partially_received',
  'partially_invoiced',
] as const;

/** What is still to come on one order line: ordered less received less cancelled, never below nothing. */
export function openQuantity(ordered: number, received: number, cancelled: number): number {
  return Math.max(0, Math.round((ordered - received - cancelled) * 1000) / 1000);
}

/** Available at one place: on hand less reserved less unavailable, never shown below nothing. */
export function availableAt(onHand: number, reserved: number, unavailable: number): number {
  return Math.max(0, Math.round((onHand - reserved - unavailable) * 1000) / 1000);
}

const slotsOf = (mix: MixConfig): DiscountTarget[] => {
  switch (mix.type) {
    case 'buy_get':
      return [mix.buy.target, mix.get.target];
    case 'mix_match':
      return [mix.set];
    case 'bundle_deal':
      return mix.slots.map((s: MixSlot) => s.target);
    case 'gift':
      return [...(mix.trigger.target === undefined ? [] : [mix.trigger.target]), ...mix.gifts.map((g) => ({ productIds: [g.productId] }))];
  }
};

/**
 * Whether a discount rule reaches an item, and how. A rule that names no products, categories, brands or groups reaches everything.
 * Mix rules (buy and get, bundles, gifts) reach an item through any of their slots. Uses the same matching the sale itself uses.
 */
export function discountReach(target: DiscountTarget, mix: MixConfig | null, item: DiscountProduct): CoverDiscount['via'] | null {
  const checks: DiscountTarget[] = mix === null ? [target] : [target, ...slotsOf(mix)];
  for (const t of checks) {
    if (!targetMatches(t, item)) continue;
    const everything =
      t.all === true ||
      ((t.categoryIds?.length ?? 0) === 0 &&
        (t.brands?.length ?? 0) === 0 &&
        (t.productGroupIds?.length ?? 0) === 0 &&
        (t.productIds?.length ?? 0) === 0);
    if (mix !== null && t !== target) return 'mix';
    if (everything) return 'everything';
    if (t.productIds?.includes(item.id) === true) return 'product';
    if (t.productGroupIds?.some((g) => item.groupIds.includes(g)) === true) return 'group';
    if (item.brand !== null && t.brands?.some((b) => b.trim().toLowerCase() === item.brand?.trim().toLowerCase()) === true) return 'brand';
    return 'category';
  }
  return null;
}

export const REACH_WORDS: Record<CoverDiscount['via'], string> = {
  product: 'Named on the rule',
  category: 'Through its category',
  brand: 'Through its brand',
  group: 'Through a product group',
  everything: 'Every product',
  mix: 'Part of a deal',
};

/** How soon a batch runs out, in words, from today's date (passed in: nothing here reads the clock). */
export function expiryWords(expiresOn: string | null, today: string): string {
  if (expiresOn === null) return 'No date';
  const days = Math.round((Date.parse(`${expiresOn}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
  if (days < 0) return `Expired ${String(-days)} ${days === -1 ? 'day' : 'days'} ago`;
  if (days === 0) return 'Expires today';
  if (days === 1) return 'Expires tomorrow';
  return `Expires in ${String(days)} days`;
}

/** What each kind of stock movement is called on screen. */
export const MOVEMENT_WORDS: Record<string, string> = {
  receipt: 'Goods received',
  purchase_return: 'Sent back to vendor',
  receipt_reversal: 'Receipt undone',
  sale_issue: 'Sold',
  sale_return: 'Returned by a customer',
  transfer_out: 'Transferred out',
  transfer_in: 'Transferred in',
  adjustment: 'Adjusted',
  count_variance: 'Count difference',
  write_off: 'Written off',
  opening: 'Opening stock',
  delete_adjust: 'Removed with the item',
  cost_revaluation: 'Cost changed',
};

export const PURCHASE_STATUS_WORDS: Record<string, string> = {
  approved: 'Approved',
  sent: 'Sent to vendor',
  confirmed: 'Confirmed by vendor',
  amendment_pending: 'Change waiting',
  partially_received: 'Partly received',
  partially_invoiced: 'Partly invoiced',
};

export const DISCOUNT_KIND_WORDS: Record<string, string> = {
  line: 'On a line',
  order: 'On the whole order',
  mix: 'A deal',
  gift: 'A free gift',
};

export const LOT_STATE_WORDS: Record<string, string> = {
  ok: 'Good',
  hold: 'On hold',
  recalled: 'Recalled',
  expired: 'Expired',
};

/** A figure of stock without trailing zeros, to at most three decimals. */
export const figure = (n: number): string => String(Math.round(n * 1000) / 1000);
