import { and, eq, inArray, sql } from 'drizzle-orm';
import { drizzleDb } from '@/server/db/drizzle/client';
import { pricingSettings, productUnits, products, unitsOfMeasure } from '@/server/db/drizzle/schema';
import type { BasketItem } from '@/lib/basket-items';
import type { CartonWeightWay } from '@/lib/unit-prices';

/** A unit of an item as a shop basket line is in it: what the server read, never what the browser said. */
export interface ShopUnitFacts {
  id: string;
  code: string;
  qtyPerBase: number;
  price: number | null;
  weightKg: number | null;
  count: number;
}

/** A basket line as the order sees it: the quantity is in the base unit, and a line in a unit also says which unit and how many. */
export type ResolvedBasketItem = Omit<BasketItem, 'unitId'> & { unit?: { id: string; count: number } };

export type ResolvedBasket = { ok: true; items: ResolvedBasketItem[]; units: Map<number, ShopUnitFacts> } | { ok: false; error: string };

/**
 * Turns the shop's basket lines into the lines an order takes. A line in a unit (a carton) is accepted only when the unit is one of that
 * item's own, is offered on the web shop, and the item is shown there; its size and price are read here, and the base quantity is the
 * count times the size. One read for every unit in the basket. The word "unit" in the answer is keyed by the line's position.
 */
export async function resolveShopUnits(items: readonly BasketItem[]): Promise<ResolvedBasket> {
  const asked = items.flatMap((item, index) => (item.unitId === undefined ? [] : [{ item, index, unitId: item.unitId }]));
  if (asked.length === 0) return { ok: true, items: items.map((item) => ({ ...item })), units: new Map() };
  const rows = await drizzleDb
    .select({ productId: productUnits.productId, unitId: productUnits.unitId, qty: productUnits.qtyPerBase, price: productUnits.price, weight: productUnits.weightKg, code: unitsOfMeasure.code, name: products.name, base: products.baseUnitId })
    .from(productUnits)
    .innerJoin(unitsOfMeasure, eq(unitsOfMeasure.id, productUnits.unitId))
    .innerJoin(products, eq(products.id, productUnits.productId))
    .where(and(inArray(productUnits.productId, asked.map((a) => a.item.productId)), eq(productUnits.soldOnWebShop, true), eq(products.showOnWebShop, true), sql`${products.deletedAt} IS NULL`));
  const units = new Map<number, ShopUnitFacts>();
  const resolved: ResolvedBasketItem[] = [];
  for (const [index, item] of items.entries()) {
    const { unitId, ...rest } = item;
    if (unitId === undefined) {
      resolved.push({ ...rest });
      continue;
    }
    const row = rows.find((r) => r.productId === item.productId && r.unitId === unitId && r.base !== unitId);
    if (row === undefined) return { ok: false, error: 'Something in your basket is no longer sold by the carton. Please look at your basket again.' };
    const size = Number(row.qty);
    units.set(index, { id: row.unitId, code: row.code, qtyPerBase: size, price: row.price === null ? null : Number(row.price), weightKg: row.weight === null ? null : Number(row.weight), count: item.quantity });
    resolved.push({ ...rest, quantity: Math.round(item.quantity * size * 1e6) / 1e6, unit: { id: row.unitId, count: item.quantity } });
  }
  return { ok: true, items: resolved, units };
}

/** How the company works out the weight of a carton for a delivery. */
export async function cartonWeightWay(companyId: string): Promise<CartonWeightWay> {
  const [row] = await drizzleDb.select({ way: pricingSettings.cartonWeight }).from(pricingSettings).where(eq(pricingSettings.companyId, companyId));
  return row?.way === 'pieces' ? 'pieces' : 'own';
}
