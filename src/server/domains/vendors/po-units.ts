import { asc, eq } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { productUnits, products, unitsOfMeasure } from '@/server/db/drizzle/schema';

export interface ItemUnit {
  code: string;
  name: string;
  /** How many of the item's own unit one of this holds (1 for the item's own unit). */
  perBase: number;
  /** The unit the company usually buys the item in. */
  usual: boolean;
}

/** The units an item can be ordered in: its own unit first, then its cases and packs, with the one it is usually bought in marked. */
export async function unitsOfItem(db: DrizzleDb, productId: string): Promise<ItemUnit[] | null> {
  const [own] = await db.select({ code: unitsOfMeasure.code, name: unitsOfMeasure.name }).from(products).innerJoin(unitsOfMeasure, eq(unitsOfMeasure.id, products.baseUnitId)).where(eq(products.id, productId));
  if (own === undefined) return null;
  const others = await db.select({ code: unitsOfMeasure.code, name: unitsOfMeasure.name, size: productUnits.qtyPerBase, usual: productUnits.isPurchaseDefault }).from(productUnits).innerJoin(unitsOfMeasure, eq(unitsOfMeasure.id, productUnits.unitId)).where(eq(productUnits.productId, productId)).orderBy(asc(unitsOfMeasure.code));
  const alternates = others.filter((o) => o.code !== own.code).map((o) => ({ code: o.code, name: o.name, perBase: Number(o.size), usual: o.usual }));
  const anyUsual = alternates.some((a) => a.usual);
  return [{ code: own.code, name: own.name, perBase: 1, usual: !anyUsual }, ...alternates];
}
