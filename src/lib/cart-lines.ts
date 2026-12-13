import type { PublicProduct, ShopUnit } from '@/types/index';
import { availableOf, cartQuantityWords, clampCartQuantity, decimalsOf } from '@/lib/cart-quantity';
import { roundQty } from '@/lib/decimal';
import { limitsOf, type QuantityLimits } from '@/lib/quantity-limits';
import type { SavedCartLine } from '@/lib/cart-storage';
import { lineKey, piecesIn, unitLabel } from '@/lib/shop-units';

/** A line of the cart: a product in its base unit, or in one of its own units (a carton), in which case `quantity` counts that unit. */
export interface CartLine {
  product: PublicProduct;
  quantity: number;
  unit?: ShopUnit;
  /** The best-before date the shopper chose, by the batch it belongs to. Left out, the shop gives the soonest-expiry stock. */
  batch?: { id: string; expiresOn: string };
}

export const keyOfLine = (line: Pick<CartLine, 'product' | 'unit' | 'batch'>): string => lineKey(line.product.id, line.unit?.id, line.batch?.id);

/** What one of the line's unit costs now: the carton's price for a carton line, the item's price otherwise. */
export const priceOfLine = (line: Pick<CartLine, 'product' | 'unit'>): number => (line.unit === undefined ? (line.product.price ?? 0) : (line.unit.price ?? 0));

/**
 * What a line may be, given what the product's other lines in the cart already take: stock and the item's own least and most are
 * counted in the base unit over the whole product (as the order counts them), then turned into the line's own unit.
 */
function roomFor(product: PublicProduct, unit: ShopUnit | undefined, others: number): { decimals: number; available: number; limits: QuantityLimits } {
  const limits = limitsOf(product);
  const available = Math.max(0, availableOf(product) - others);
  if (unit === undefined) {
    return {
      decimals: decimalsOf(product),
      available,
      limits: { minQty: limits.minQty === null || limits.minQty - others <= 0 ? null : limits.minQty - others, maxQty: limits.maxQty === null ? null : Math.max(0, limits.maxQty - others) },
    };
  }
  const size = unit.qtyPerBase;
  return {
    decimals: 0,
    available: Math.floor(available / size + 1e-9),
    limits: { minQty: limits.minQty === null || limits.minQty - others <= 0 ? null : Math.ceil((limits.minQty - others) / size - 1e-9), maxQty: limits.maxQty === null ? null : Math.floor(Math.max(0, limits.maxQty - others) / size + 1e-9) },
  };
}

/** What a line of the cart may be now: the most (stock and the item's limits, shared with the product's other lines), the least, and its decimals. */
export const roomOfLine = (lines: readonly CartLine[], line: CartLine): { decimals: number; available: number; limits: QuantityLimits } => roomFor(line.product, line.unit, othersOf(lines, line.product, keyOfLine(line)));

/** What the other lines of this product take, in the base unit. */
const othersOf = (lines: readonly CartLine[], product: { id: string }, key: string): number =>
  lines.reduce((sum, line) => (line.product.id === product.id && keyOfLine(line) !== key ? sum + piecesIn(line) : sum), 0);

/** Something the shopper should be told about their cart, in plain words. */
export interface CartNotice {
  productId: string;
  kind: 'removed' | 'reduced' | 'raised' | 'limited' | 'price';
  message: string;
}

export const savedLines = (lines: readonly CartLine[]): SavedCartLine[] =>
  lines.map((line) => ({ productId: line.product.id, ...(line.unit === undefined ? {} : { unitId: line.unit.id }), ...(line.batch === undefined ? {} : { lotId: line.batch.id, expiresOn: line.batch.expiresOn }), quantity: line.quantity, price: (line.unit === undefined ? line.product.price : line.unit.price) ?? null }));

/**
 * The cart a page has once the shop has answered about the saved one. What the shopper put in while the answer was on its way is
 * kept after it: that is not in the saved cart, so the answer knows nothing of it and would otherwise wipe it. Pure.
 */
export function keepAddedDuringLoad(checked: readonly CartLine[], nowInCart: readonly CartLine[], saved: readonly SavedCartLine[]): CartLine[] {
  const known = new Set([...saved.map((line) => lineKey(line.productId, line.unitId, line.lotId)), ...checked.map(keyOfLine)]);
  return [...checked, ...nowInCart.filter((line) => !known.has(keyOfLine(line)))];
}

/** `at_maximum`: more than the item's maximum was asked for; `short_of_minimum`: there is less in stock than the least that may be bought. */
export type AddOutcome = 'added' | 'capped' | 'at_maximum' | 'short_of_minimum' | 'sold_out';

/** Adds a product (or a carton of it) to a cart: more of what is there, up to what is in stock. Pure. */
export function addToCart(
  lines: readonly CartLine[],
  product: PublicProduct,
  quantity: number,
  unit?: ShopUnit,
  batch?: { id: string; expiresOn: string },
): { lines: CartLine[]; outcome: AddOutcome; quantity: number } {
  const key = lineKey(product.id, unit?.id, batch?.id);
  const { decimals, available, limits } = roomFor(product, unit, othersOf(lines, product, key));
  const existing = lines.find((line) => keyOfLine(line) === key);
  const wanted = roundQty((existing?.quantity ?? 0) + quantity);
  const next = clampCartQuantity(wanted, decimals, available, limits);
  if (next === 0) {
    const short = available > 0 && limits.minQty !== null && available < limits.minQty;
    return { lines: [...lines], outcome: short ? 'short_of_minimum' : 'sold_out', quantity: existing?.quantity ?? 0 };
  }
  // More was asked for than the stock allows ('capped'), or than the item's own maximum ('at_maximum').
  let outcome: AddOutcome = 'added';
  if (next < wanted) outcome = limits.maxQty !== null && next === limits.maxQty && limits.maxQty < available ? 'at_maximum' : 'capped';
  const line: CartLine = { product, quantity: next, ...(unit === undefined ? {} : { unit }), ...(batch === undefined ? {} : { batch }) };
  if (existing === undefined) return { lines: [...lines, line], outcome, quantity: next };
  return { lines: lines.map((l) => (keyOfLine(l) === key ? line : l)), outcome, quantity: next };
}

/** Sets a line's quantity within what can be bought; nothing or less removes it. `key` is the line's (`lineKey`). */
export function setCartQuantity(lines: readonly CartLine[], key: string, quantity: number): CartLine[] {
  return lines.flatMap((line) => {
    if (keyOfLine(line) !== key) return [line];
    if (!(quantity > 0)) return [];
    const { decimals, available, limits } = roomFor(line.product, line.unit, othersOf(lines, line.product, key));
    const next = clampCartQuantity(quantity, decimals, available, limits);
    return next === 0 ? [] : [{ ...line, quantity: next }];
  });
}

/**
 * Brings a saved cart up to date with what the shop sells now: current prices and stock, products that are gone
 * dropped, quantities cut to what is left. Says what changed so nothing moves without the shopper knowing. The lines of one product
 * share its stock, in the order they are in the cart.
 */
export function reconcileCart(saved: readonly SavedCartLine[], fresh: readonly PublicProduct[], money: (amount: number) => string): { lines: CartLine[]; notices: CartNotice[] } {
  const byId = new Map(fresh.map((product) => [product.id, product]));
  const lines: CartLine[] = [];
  const notices: CartNotice[] = [];
  const taken = new Map<string, number>();
  for (const line of saved) {
    const product = byId.get(line.productId);
    if (product === undefined) {
      notices.push({ productId: line.productId, kind: 'removed', message: 'An item in your cart is no longer for sale and was removed.' });
      continue;
    }
    let unit: ShopUnit | undefined;
    if (line.unitId !== undefined) {
      unit = product.shopUnits?.find((u) => u.id === line.unitId);
      if (unit === undefined) {
        notices.push({ productId: product.id, kind: 'removed', message: `${product.name} is no longer sold by the carton. It was taken out of your cart.` });
        continue;
      }
    }
    const name = unit === undefined ? product.name : `${product.name} (${unitLabel(unit)})`;
    const { decimals, available, limits } = roomFor(product, unit, taken.get(product.id) ?? 0);
    const quantity = clampCartQuantity(line.quantity, decimals, available, limits);
    if (quantity === 0) {
      const short = available > 0 && limits.minQty !== null && available < limits.minQty;
      notices.push({ productId: product.id, kind: 'removed', message: short ? `${name} was removed: there is less in stock than the least that can be bought.` : `${name} is sold out and was removed from your cart.` });
      continue;
    }
    const words = (n: number): string => (unit === undefined ? cartQuantityWords(n, product) : String(n));
    if (quantity < line.quantity) {
      const byLimit = limits.maxQty !== null && quantity === limits.maxQty;
      notices.push(byLimit
        ? { productId: product.id, kind: 'limited', message: `The most you can buy of ${name} is ${words(quantity)}, so the quantity was reduced.` }
        : { productId: product.id, kind: 'reduced', message: `Only ${words(quantity)} of ${name} ${quantity === 1 ? 'is' : 'are'} left, so the quantity was reduced.` });
    } else if (quantity > line.quantity) {
      notices.push({ productId: product.id, kind: 'raised', message: `The least you can buy of ${name} is ${words(quantity)}, so the quantity was raised.` });
    }
    const price = (unit === undefined ? product.price : unit.price) ?? null;
    if (line.price !== null && price !== null && line.price !== price) {
      notices.push({ productId: product.id, kind: 'price', message: `The price of ${name} changed from ${money(line.price)} to ${money(price)}.` });
    }
    taken.set(product.id, (taken.get(product.id) ?? 0) + quantity * (unit?.qtyPerBase ?? 1));
    const batch = line.lotId === undefined || line.expiresOn === undefined ? undefined : { id: line.lotId, expiresOn: line.expiresOn };
    lines.push({ product, quantity, ...(unit === undefined ? {} : { unit }), ...(batch === undefined ? {} : { batch }) });
  }
  return { lines, notices };
}
