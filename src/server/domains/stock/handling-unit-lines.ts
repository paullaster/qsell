import { and, asc, eq, sql } from 'drizzle-orm';
import { stockBinBalances, stockHandlingUnitLines, stockHandlingUnits } from '@/server/db/drizzle/schema';
import { shrinkPlan } from '@/lib/handling-units';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import type { Queryable } from './ledger';

/**
 * Stock has left a bin. The pallets in it may now claim more than the bin holds, so their lines are cut back, newest first, until
 * they do not. Called by the bin ledger wherever stock goes out of a bin; a whole pallet that is moved puts its lines back itself.
 */
export async function shrinkUnitLines(tx: Queryable, binId: string, productId: string, lotId: string | null): Promise<void> {
  const lotIs = lotId === null ? sql`${stockHandlingUnitLines.lotId} IS NULL` : eq(stockHandlingUnitLines.lotId, lotId);
  const lines = await tx
    .select({ id: stockHandlingUnitLines.id, quantity: sql<number>`${stockHandlingUnitLines.quantity}::float8` })
    .from(stockHandlingUnitLines)
    .innerJoin(stockHandlingUnits, eq(stockHandlingUnits.id, stockHandlingUnitLines.unitId))
    .where(and(eq(stockHandlingUnits.binId, binId), eq(stockHandlingUnits.state, 'active'), eq(stockHandlingUnitLines.productId, productId), lotIs))
    .orderBy(asc(stockHandlingUnitLines.createdAt), asc(stockHandlingUnitLines.id))
    .for('update');
  if (lines.length === 0) return;
  const [held] = await tx
    .select({ onHand: sql<number>`${stockBinBalances.onHand}::float8` })
    .from(stockBinBalances)
    .where(and(eq(stockBinBalances.binId, binId), eq(stockBinBalances.productId, productId), lotId === null ? sql`${stockBinBalances.lotId} IS NULL` : eq(stockBinBalances.lotId, lotId)))
    .limit(1);
  for (const cut of shrinkPlan(lines, held?.onHand ?? 0)) {
    if (cut.to <= 0) await tx.delete(stockHandlingUnitLines).where(eq(stockHandlingUnitLines.id, cut.id));
    else await tx.update(stockHandlingUnitLines).set({ quantity: cut.to }).where(eq(stockHandlingUnitLines.id, cut.id));
  }
}

/** Pallets whose lines claim more than their bin holds, or that sit in a retired bin, in words. */
export async function unitDisagreements(db: DrizzleDb, companyId: string, locationId?: string): Promise<string[]> {
  const where = locationId === undefined ? sql`` : sql`AND hu.location_id = ${locationId}::uuid`;
  const over = [...(await db.execute<{ code: string; bin: string; product: string; claimed: string; held: string }>(sql`
    SELECT c.code AS code, b.full_code AS bin, p.name AS product, c.claimed::text AS claimed, coalesce(sb.on_hand, 0)::text AS held
      FROM (SELECT DISTINCT ON (hu.id, hul.product_id, hul.lot_id) hu.id, hu.code, hu.bin_id, hul.product_id, hul.lot_id,
                   sum(hul.quantity) OVER (PARTITION BY hu.bin_id, hul.product_id, coalesce(hul.lot_id, '00000000-0000-0000-0000-000000000000'::uuid)) AS claimed
              FROM stock_handling_units hu JOIN stock_handling_unit_lines hul ON hul.unit_id = hu.id
             WHERE hu.state = 'active' AND hu.company_id = ${companyId}::uuid ${where}) c
      JOIN stock_bins b ON b.id = c.bin_id JOIN products p ON p.id = c.product_id
      LEFT JOIN stock_bin_balances sb ON sb.bin_id = c.bin_id AND sb.product_id = c.product_id AND coalesce(sb.lot_id, '00000000-0000-0000-0000-000000000000'::uuid) = coalesce(c.lot_id, '00000000-0000-0000-0000-000000000000'::uuid)
     WHERE c.claimed > coalesce(sb.on_hand, 0) LIMIT 50`))];
  const retired = [...(await db.execute<{ code: string; bin: string }>(sql`
    SELECT hu.code, b.full_code AS bin FROM stock_handling_units hu JOIN stock_bins b ON b.id = hu.bin_id
     WHERE hu.state = 'active' AND hu.company_id = ${companyId}::uuid AND b.is_active = false ${where} LIMIT 50`))];
  return [
    ...over.map((r) => `Pallet ${r.code} in ${r.bin} claims ${String(Number(r.claimed))} of ${r.product}, and the bin holds ${String(Number(r.held))}.`),
    ...retired.map((r) => `Pallet ${r.code} sits in ${r.bin}, which is retired.`),
  ];
}
