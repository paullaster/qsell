/**
 * The prices of one item as the item card shows them: the item's own figures and the price lists that give it a price at a
 * branch or on a route. Plain data and pure rules; the readers are in `server/domains/item-card/facts.ts`.
 */

/** One price a price list gives the item: for one unit, to whoever the list is for. */
export interface ListPrice {
  listId: string;
  listCode: string;
  listName: string;
  kind: 'list' | 'contract';
  status: 'draft' | 'active';
  currency: string;
  taxInclusive: boolean;
  /** The unit the price is for, as its own column: the item's own unit, or a carton or pack. */
  unitCode: string;
  unitName: string;
  /** How many of the item's own unit one of this holds; null for the item's own unit. */
  perBase: number | null;
  /** The price of one of that unit. */
  price: number;
  /** What the item's standard price comes to for that unit, to set the list's price against. */
  standardForUnit: number | null;
  floorPrice: number | null;
  /** Prices that change with the quantity bought, counted in the unit of the line. */
  breaks: { fromQty: number; price: number }[];
  /** Who the list is for, in words: "Branch Head quarters · Customer group Wholesale A". */
  appliesTo: string;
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
  /** Every price list that gives the item a price, for anyone and in any unit, the ones in force first. */
  lists: ListPrice[];
  /** There are more lists than are shown here. */
  moreLists: boolean;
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
