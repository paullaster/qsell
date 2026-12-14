import { inArray, eq, sql } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { productUnits, products, unitsOfMeasure } from '@/server/db/drizzle/schema';

/**
 * The unit of measure each item is counted in, by product id, read in one query. A line that records no unit of its own is shown with
 * this one, so no item is ever drawn with a quantity and no unit (an item with none recorded at all is simply left out of the map).
 */
export async function baseUnitCodes(db: Pick<DrizzleDb, 'select'>, productIds: readonly string[]): Promise<Map<string, string>> {
  const ids = [...new Set(productIds)].filter((id) => id !== '');
  if (ids.length === 0) return new Map();
  const rows = await db
    .select({ id: products.id, code: unitsOfMeasure.code })
    .from(products)
    .innerJoin(unitsOfMeasure, eq(unitsOfMeasure.id, products.baseUnitId))
    .where(inArray(products.id, ids));
  return new Map(rows.map((r) => [r.id, r.code]));
}

/** The product's unit code as a column of a lookup query, so a picker can say which unit a chosen item is counted in. */
export const baseUnitCodeColumn = sql<string>`(SELECT u.code FROM units_of_measure u WHERE u.id = ${products.baseUnitId})`;
/** Gives the lookup option the unit it was read with, for the screen to show beside the quantity. */
export const unitMeta = (row: Record<string, unknown>): { unit: string } => ({ unit: typeof row.unit === 'string' ? row.unit : '' });

/** A unit an item is also sold in, with how many of its base unit one of it holds. */
export interface AlternateUnit {
  id: string;
  code: string;
  perUnit: number;
}

/**
 * The units each item is sold in besides its base unit, by product id, read in one query. A catalogue carries them so a screen that
 * knows a line's unit can say how many of the base unit it holds, without asking the server again for each item.
 */
export async function alternateUnits(db: Pick<DrizzleDb, 'select'>, productIds: readonly string[]): Promise<Map<string, AlternateUnit[]>> {
  const ids = [...new Set(productIds)].filter((id) => id !== '');
  const found = new Map<string, AlternateUnit[]>();
  if (ids.length === 0) return found;
  const rows = await db
    .select({ productId: productUnits.productId, id: unitsOfMeasure.id, code: unitsOfMeasure.code, perUnit: productUnits.qtyPerBase })
    .from(productUnits)
    .innerJoin(unitsOfMeasure, eq(unitsOfMeasure.id, productUnits.unitId))
    .where(inArray(productUnits.productId, ids));
  for (const r of rows) found.set(r.productId, [...(found.get(r.productId) ?? []), { id: r.id, code: r.code, perUnit: Number(r.perUnit) }]);
  return found;
}
