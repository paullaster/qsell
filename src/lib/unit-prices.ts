/** The prices of an item's units, as the item card shows them. Design: docs/architecture/unit-pricing.md. */

export interface UnitPriceRow {
  unitId: string;
  code: string;
  name: string;
  /** How many of the base unit one of this unit holds. */
  qtyPerBase: number;
  /** The price set for one of this unit, or null when none is set. */
  price: number | null;
  /** What one of this unit costs when it is priced as the pieces are: the base price times `qtyPerBase`. */
  derivedPrice: number | null;
  /** Shoppers can buy the item in this unit on the web shop. */
  onWebShop: boolean;
}

export interface UnitPricesView {
  baseUnit: { code: string; name: string };
  /** The item's price for one of its base unit (its standard price), or null when it has none. */
  basePrice: number | null;
  /** What one of the base unit costs the shop, for saying when a unit price is below cost. */
  baseCost: number;
  units: UnitPriceRow[];
  /** What the company chose for units that have a price of their own. */
  breaks: 'none' | 'piece_breaks';
}

export const MAX_UNIT_PRICE = 9_999_999_999.99;

/** What was typed as a unit price: blank clears it, otherwise a number of zero or more with at most two decimals. */
export function parseUnitPrice(value: unknown): { price: number | null } | { error: string } {
  if (value === null || value === undefined || (typeof value === 'string' && value.trim() === '')) return { price: null };
  let text = '';
  if (typeof value === 'number') text = String(value);
  else if (typeof value === 'string') text = value.trim().replace(/,/g, '');
  if (!/^\d{1,10}(\.\d{1,2})?$/.test(text)) return { error: 'The price is a number of zero or more, with up to two decimals.' };
  const price = Number(text);
  if (price > MAX_UNIT_PRICE) return { error: 'That price is too large.' };
  return { price };
}

/** The price of one unit when none is set: the base price times how many it holds, to the cent. */
export function derivedUnitPrice(basePrice: number | null, qtyPerBase: number): number | null {
  return basePrice === null ? null : Math.round(basePrice * qtyPerBase * 100) / 100;
}

/** What a unit price is worth against what the pieces in it cost: below cost is said in words, at cost or above is not. */
export function costWords(price: number | null, qtyPerBase: number, baseCost: number): string | null {
  if (price === null || baseCost <= 0) return null;
  const cost = Math.round(baseCost * qtyPerBase * 100) / 100;
  return price < cost ? `Below what the pieces in it cost (${cost.toLocaleString('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}).` : null;
}

export const BREAKS_WORDS = {
  none: 'A carton price is the carton’s price',
  piece_breaks: 'Count the pieces inside the cartons',
} as const;

/** The two ways a company can let price lists meet a unit that has a price of its own, in the words the settings screen shows. */
export const BREAKS_CHOICES = [
  {
    value: 'none',
    title: 'A carton price is the carton\u2019s price',
    recommended: true,
    does: 'When you set a price for a carton on an item, that is what one carton costs, however many are bought. The piece prices and the quantity breaks in your price lists do not reach it. A customer group gets a different carton price only from a price list that names the carton itself, and that list counts cartons.',
    example: 'A carton of 12 is 1,300. Five cartons are 6,500, even if a wholesale list sells pieces cheaper from 50 pieces. A carton with no price set is still sold as its pieces, and then the lists do apply.',
    use: 'You want the carton price to mean what it says, with no extra discount that nobody chose.',
    expect: 'The price on the till, on a quote and on the receipt is always the carton price times the number of cartons.',
  },
  {
    value: 'piece_breaks',
    title: 'Count the pieces inside the cartons',
    recommended: false,
    does: 'The piece prices and quantity breaks in your price lists also reach cartons that have a price set, by counting the pieces in them. The carton price moves by the same share that the pieces get.',
    example: 'A piece is 120 and a carton of 12 is 1,300. A list sells pieces at 100 from 50 pieces, which is one sixth off. Five cartons are 60 pieces, so each carton is 1,083.33 instead of 1,300.',
    use: 'Your volume discounts are really on pieces, and the carton is only a convenient size to sell them in.',
    expect: 'The price of a carton can fall as more are bought, without anyone choosing it at the till. Check your piece breaks before turning this on, and tell your cashiers, because two sales of the same carton on the same day can have different prices. A carton priced by a list that names the carton is not changed by this: that list\u2019s own breaks decide.',
  },
] as const;

/** How the weight of a carton is worked out for a delivery charge. */
export type CartonWeightWay = 'own' | 'pieces';

export const CARTON_WEIGHT_CHOICES = [
  {
    value: 'own',
    title: 'The carton\u2019s own weight',
    recommended: true,
    does: 'A delivery charge by weight uses the weight written on the carton\u2019s unit on the item card, which includes its packing. A carton with no weight written is worked out from the pieces inside.',
    example: 'A tin weighs 0.4 kg and a carton of 12 is written as 5.2 kg. Three cartons weigh 15.6 kg, not 14.4 kg.',
    use: 'You weigh your cartons, or the packing is heavy enough to change the delivery charge.',
    expect: 'The weight on the checkout is only as good as the weights written on the units, so fill them in for the cartons you sell online.',
  },
  {
    value: 'pieces',
    title: 'The pieces inside',
    recommended: false,
    does: 'The weight of a carton is always the pieces inside it times the weight of one piece. The weight written on a carton\u2019s unit is not used for deliveries.',
    example: 'A tin weighs 0.4 kg, so a carton of 12 is 4.8 kg and three cartons are 14.4 kg.',
    use: 'You do not weigh cartons, or the packing weighs next to nothing.',
    expect: 'A carton weighs the same as the same number of loose pieces, so the delivery charge is the same either way.',
  },
] as const;

export interface PricingSettingsView {
  unitPriceBreaks: 'none' | 'piece_breaks';
  cartonWeight: CartonWeightWay;
  version: number;
}

/** The weight of what a carton line holds, in kg: by the unit's own weight when the company chose that and the unit has one, else by its pieces. */
export function cartonLineWeightKg(way: CartonWeightWay, count: number, piecesInOne: number, unitWeightKg: number | null, pieceWeightKg: number): number {
  if (way === 'own' && unitWeightKg !== null && unitWeightKg > 0) return count * unitWeightKg;
  return count * piecesInOne * pieceWeightKg;
}

/**
 * The price of one of the unit a line was typed in (a carton), from what the engine worked out for its pieces. When the line has a total
 * and no discount has moved it, that is the total over how many were typed, so a carton at 1,300 reads 1,300 and not 1,299.9996; otherwise
 * it is the price of a piece times the pieces in one.
 */
export function priceOfOneTyped(answer: { unitPrice: number | null; lineTotal: number | null; discounted: boolean }, typedQuantity: number, piecesInOne: number): number {
  if (piecesInOne !== 1 && answer.lineTotal !== null && !answer.discounted && typedQuantity > 0) return Math.round((answer.lineTotal / typedQuantity) * 1e4) / 1e4;
  return Math.round((answer.unitPrice ?? 0) * piecesInOne * 1e4) / 1e4;
}
