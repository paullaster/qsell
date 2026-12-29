import { unitListPrice, type TileUnit } from './units';

/** The sale being rung up, as the till holds it. Pure: every change returns a new cart. Prices shown here are only a guide; the server prices the sale. */

export interface CartLine {
  key: string;
  productId: string;
  name: string;
  quantity: number;
  /** The list price shown before the server has priced the sale (never trusted: the total comes from the server). */
  listPrice: number | null;
  /** A price typed for one unit by someone who may change prices; the server checks it again (floors, their limit) and prices the sale with it. */
  price?: number;
  /** A discount typed for the line by someone who may offer one: a percentage, or an amount off each unit. The server checks the permission, the company's setting for the branch, the floors and their limit again. */
  discount?: LineDiscount;
  imageUrl: string;
  package?: { picks: unknown[]; note: string };
  /** The line is in a unit of the item (a carton), not in its base unit: `quantity` counts that unit and `listPrice` is the price of one of it. `size` is how many of the base unit it holds. */
  unit?: { id: string; code: string; size: number };
  /** The unit of measure the item is counted in, shown beside the quantity when the line is not in another unit. */
  unitCode?: string;
  /** What the line can be changed to: the item's price in its base unit, the base unit's code and the other units it is sold in. Only an item that has other units carries it. */
  choices?: { basePrice: number | null; baseCode: string | null; units: TileUnit[] };
  /** The item is followed by batch, so the line may ask for one. */
  tracksBatches?: boolean;
  /** The batch asked for. Left empty, the removal rules choose. */
  lot?: { id: string; code: string };
}

export interface LineDiscount {
  kind: 'percent' | 'amount';
  value: number;
}

export type Cart = readonly CartLine[];

export const MAX_LINES = 200;
export const MAX_QUANTITY = 99999;

const clamp = (n: number): number => Math.min(Math.max(Math.round(n * 1000) / 1000, 0.001), MAX_QUANTITY);

/** Adds a product: the same plain product already in the sale gets one more; a package or a new product is a line of its own. */
export function addToCart(cart: Cart, item: Omit<CartLine, 'key' | 'quantity'> & { quantity?: number }, key: string): Cart {
  const quantity = item.quantity ?? 1;
  if (item.package === undefined) {
    const same = cart.find((l) => l.productId === item.productId && l.package === undefined && l.lot === undefined && l.unit?.id === item.unit?.id);
    if (same !== undefined) return cart.map((l) => (l.key === same.key ? { ...l, quantity: clamp(l.quantity + quantity) } : l));
  }
  if (cart.length >= MAX_LINES) return cart;
  return [...cart, { ...item, key, quantity: clamp(quantity) }];
}

/** Asks for a batch of the line's item, or (with nothing) lets the removal rules choose. A line that asks for a batch stays a line of its own. */
export function setLot(cart: Cart, key: string, lot: { id: string; code: string } | null): Cart {
  return cart.map((l) => {
    if (l.key !== key) return l;
    const { lot: _was, ...rest } = l;
    return lot === null ? rest : { ...rest, lot };
  });
}

/**
 * Rings the line up in another unit of the item (unitId), or back in its base unit (null). The quantity stays, the list price follows the unit,
 * and a price or discount typed for the old unit is dropped since it was meant for that unit. When the sale already has the item in the new
 * unit the two lines become one.
 */
export function changeUnit(cart: Cart, key: string, unitId: string | null): Cart {
  const line = cart.find((l) => l.key === key);
  if (line?.choices === undefined) return cart;
  const { basePrice, units } = line.choices;
  const target = unitId === null ? undefined : units.find((u) => u.id === unitId);
  if (unitId !== null && target === undefined) return cart;
  if (line.unit?.id === target?.id) return cart;
  const { price: _price, discount: _discount, unit: _unit, ...rest } = line;
  const next: CartLine = { ...rest, listPrice: target === undefined ? basePrice : unitListPrice(basePrice, target), ...(target === undefined ? {} : { unit: { id: target.id, code: target.code, size: target.size } }) };
  const twin = cart.find((l) => l.key !== key && l.productId === line.productId && l.package === undefined && l.unit?.id === next.unit?.id);
  if (twin !== undefined) return cart.filter((l) => l.key !== key).map((l) => (l.key === twin.key ? { ...l, quantity: clamp(l.quantity + line.quantity) } : l));
  return cart.map((l) => (l.key === key ? next : l));
}

export function setQuantity(cart: Cart, key: string, quantity: number): Cart {
  if (!Number.isFinite(quantity) || quantity <= 0) return removeLine(cart, key);
  return cart.map((l) => (l.key === key ? { ...l, quantity: clamp(quantity) } : l));
}

/** One more or one fewer; taking the last one off removes the line. */
export function stepLine(cart: Cart, key: string, step: 1 | -1): Cart {
  const line = cart.find((l) => l.key === key);
  if (line === undefined) return cart;
  const next = line.quantity + step;
  return next < 1 && step === -1 ? removeLine(cart, key) : setQuantity(cart, key, next);
}

/** Sets the price of one unit on a line (a price typed at the till), or clears it (null) so the price list decides again. */
export function setPrice(cart: Cart, key: string, price: number | null): Cart {
  return cart.map((l) => {
    if (l.key !== key) return l;
    const { price: _was, ...rest } = l;
    return price === null || !Number.isFinite(price) || price <= 0 ? rest : { ...rest, price: Math.round(price * 100) / 100 };
  });
}

/** What a typed discount is worth, read for real: a percentage above 0 and under 100, or an amount above 0, to the cent. Null when it is neither. */
export function readDiscount(kind: LineDiscount['kind'], value: number): LineDiscount | null {
  if (!Number.isFinite(value)) return null;
  const cents = Math.round(value * 100) / 100;
  if (cents <= 0) return null;
  if (kind === 'percent' && cents >= 100) return null;
  return { kind, value: cents };
}

/** Sets the discount on one line, or clears it (null) so the price stands as it was. */
export function setDiscount(cart: Cart, key: string, discount: LineDiscount | null): Cart {
  return cart.map((l) => {
    if (l.key !== key) return l;
    const { discount: _was, ...rest } = l;
    return discount === null ? rest : { ...rest, discount };
  });
}

/** "10% off" or "RWF 50.00 off each"; `money` writes an amount in the company's currency. */
export function discountWords(discount: LineDiscount, money: (amount: number) => string): string {
  return discount.kind === 'percent' ? `${String(discount.value)}% off` : `${money(discount.value)} off each`;
}

export function removeLine(cart: Cart, key: string): Cart {
  return cart.filter((l) => l.key !== key);
}

/** How many units are in the sale (for the badge on a phone). */
export function unitCount(cart: Cart): number {
  return cart.reduce((n, l) => n + l.quantity, 0);
}

/** What the lines would come to at their list prices, a guide shown until the server has answered. Null when any price is unknown. */
export function guideTotal(cart: Cart): number | null {
  let total = 0;
  for (const l of cart) {
    if (l.listPrice === null) return null;
    total += l.listPrice * l.quantity;
  }
  return Math.round(total * 100) / 100;
}

/** What the total reads as: the server's figure once it has priced the sale, until then a guide from list prices, or a dash for an empty sale. */
export function totalShown(pricedTotal: number | null, cart: Cart, money: (amount: number) => string): string {
  if (pricedTotal !== null) return money(pricedTotal);
  if (cart.length === 0) return '—';
  const guide = guideTotal(cart);
  return guide === null ? '…' : money(guide);
}

/** "RWF 50.00 each" for a line, from the server's price when it has one, else the list price, else nothing. A line in a unit reads "per CT". */
export function eachShown(serverUnit: number | null, listPrice: number | null, money: (amount: number) => string, unitCode?: string): string {
  const unit = serverUnit ?? listPrice;
  if (unit === null) return '';
  return unitCode === undefined ? `${money(unit)} each` : `${money(unit)} per ${unitCode}`;
}
