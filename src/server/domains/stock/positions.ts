import { and, eq, inArray, sql } from 'drizzle-orm';
import type { drizzleDb } from '@/server/db/drizzle/client';
import { stockBalances, stockLocations } from '@/server/db/drizzle/schema';
import { NO_POSITION, availableOf, type StockPosition } from '@/lib/stock-position';

type Db = typeof drizzleDb;

/** Purchase orders that are on their way to the shelves: sent to the supplier and not yet fully received. */
const OPEN_ORDER_STATES = ['approved', 'sent', 'confirmed', 'amendment_pending', 'partially_received'] as const;

/**
 * On hand, held, on order and available for the given products at the given locations, in the product's own unit. Three set-based
 * reads however many products and places: the balances (summed over shards), the locations' branches, and the open order lines.
 * On order is what open purchase orders still expect for the branch the location belongs to (a location of no branch takes the
 * company's own orders). Result key is `locationId:productId`.
 */
export async function loadPositions(db: Db, companyId: string, locationIds: readonly string[], productIds: readonly string[]): Promise<Map<string, StockPosition>> {
  const out = new Map<string, StockPosition>();
  if (locationIds.length === 0 || productIds.length === 0) return out;
  const [balances, places, orders] = await Promise.all([
    db
      .select({
        productId: stockBalances.productId,
        locationId: stockBalances.locationId,
        onHand: sql<string>`COALESCE(SUM(${stockBalances.onHand}), 0)`,
        reserved: sql<string>`COALESCE(SUM(${stockBalances.reserved}), 0)`,
        unavailable: sql<string>`COALESCE(SUM(${stockBalances.unavailable}), 0)`,
      })
      .from(stockBalances)
      .where(and(eq(stockBalances.companyId, companyId), inArray(stockBalances.locationId, [...locationIds]), inArray(stockBalances.productId, [...productIds])))
      .groupBy(stockBalances.productId, stockBalances.locationId),
    db.select({ id: stockLocations.id, branchId: stockLocations.branchId }).from(stockLocations).where(and(eq(stockLocations.companyId, companyId), inArray(stockLocations.id, [...locationIds]))),
    db.execute<{ product_id: string; branch_id: string | null; open: string }>(sql`
      SELECT l.product_id, o.branch_id,
             SUM(GREATEST((l.quantity - l.received_quantity - l.cancelled_quantity) * l.unit_size, 0))::text AS open
        FROM purchase_order_lines l
        JOIN purchase_orders o ON o.id = l.po_id
       WHERE o.company_id = ${companyId}::uuid
         AND o.status IN (${sql.join(OPEN_ORDER_STATES.map((s) => sql`${s}`), sql`, `)})
         AND l.product_id IN (${sql.join(productIds.map((p) => sql`${p}`), sql`, `)})
       GROUP BY l.product_id, o.branch_id`),
  ]);
  const branchOf = new Map(places.map((p) => [p.id, p.branchId]));
  for (const locationId of locationIds) {
    if (!branchOf.has(locationId)) continue; // not this company's: shows nothing
    for (const productId of productIds) out.set(`${locationId}:${productId}`, { ...NO_POSITION });
  }
  for (const b of balances) {
    const onHand = Number(b.onHand);
    const reserved = Number(b.reserved);
    out.set(`${b.locationId}:${b.productId}`, { onHand, reserved, onOrder: 0, available: availableOf(onHand, reserved, Number(b.unavailable)) });
  }
  for (const row of orders) {
    const open = Math.round(Number(row.open) * 1000) / 1000;
    if (open <= 0) continue;
    for (const [locationId, branchId] of branchOf) {
      if ((branchId ?? null) !== (row.branch_id ?? null)) continue;
      const key = `${locationId}:${row.product_id}`;
      const at = out.get(key);
      if (at !== undefined) out.set(key, { ...at, onOrder: at.onOrder + open });
    }
  }
  return out;
}
