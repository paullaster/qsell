/**
 * The prices of one item as the item card shows them: the item's own figures and the price lists that give it a price at a
 * branch or on a route. Plain data and pure rules; the readers are in `server/domains/item-card/facts.ts`.
 */

export interface PlacePrice {
  listId: string;
  listCode: string;
  listName: string;
  kind: 'list' | 'contract';
  status: 'draft' | 'active';
  currency: string;
  taxInclusive: boolean;
  /** The price of one of the item's base unit. */
  price: number;
  /** The list also has prices that change with the quantity bought. */
  hasQuantityPrices: boolean;
  /** Branches the list is limited to, by name. Empty when it is not limited by branch. */
  branches: string[];
  /** Routes the list is limited to, by name (or the code written when no route has it). */
  routes: string[];
  /** Any other limits of the list, in words: a customer group, a sales type, a channel. */
  otherLimits: string[];
  validFrom: string;
  validTo: string | null;
}

export interface ItemPrices {
  /** What the item is sold for. Null when no price is set. */
  selling: number | null;
  /** The price the pricing engine starts from. */
  standard: number | null;
  /** The standard price was set on its own; otherwise it follows the selling price. */
  ownStandard: boolean;
  /** The higher "was" price shown crossed out on the shop, when one is set. */
  compareAt: number | null;
  taxRate: number;
  /** Whether the item's own prices include tax. */
  taxInclusive: boolean;
  unitCode: string | null;
  /** The company-wide average cost. Null when the person may not see cost, never zero in its place. */
  cost: number | null;
  /** Price lists that give the item a price for particular branches or routes. */
  places: PlacePrice[];
}

const round2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;

/** A price without its tax, so it can be set against a cost that has none. */
export function priceNet(price: number, taxRate: number, taxInclusive: boolean): number {
  if (!taxInclusive || taxRate <= 0) return price;
  return round2(price / (1 + taxRate / 100));
}

/** Margin on the price without tax, as a percentage with one decimal. Null when there is nothing to compare. */
export function marginOn(
  price: number | null,
  cost: number | null,
  taxRate: number,
  taxInclusive: boolean,
): number | null {
  if (price === null || cost === null || price <= 0) return null;
  const net = priceNet(price, taxRate, taxInclusive);
  if (net <= 0) return null;
  return Math.round(((net - cost) / net) * 1000) / 10;
}

/** The place a price applies to, in one line: "Branch Westlands, Karen · Route Kisumu 1". */
export function placeWords(p: Pick<PlacePrice, 'branches' | 'routes'>): string {
  const parts: string[] = [];
  if (p.branches.length > 0)
    parts.push(`${p.branches.length === 1 ? 'Branch' : 'Branches'} ${p.branches.join(', ')}`);
  if (p.routes.length > 0)
    parts.push(`${p.routes.length === 1 ? 'Route' : 'Routes'} ${p.routes.join(', ')}`);
  return parts.join(' · ');
}
