import { and, asc, eq, sql } from 'drizzle-orm';
import { stockTaskLists, stockTasks } from '@/server/db/drizzle/schema';
import type { GivenBin } from './bin-ledger';
import type { Queryable } from './ledger';

const SCALE = 1000;
const milli = (n: number): number => Math.round(n * SCALE);

/**
 * The bins to issue a document's stock from, when its pick has been done: exactly the jobs that were confirmed, so the stock that
 * leaves is the stock that was picked, and the hold each pick put on its bin is let go as the goods leave. Returns nothing when no
 * confirmed pick covers the whole quantity (the bins are then chosen by the removal rule). Marks what it hands out as issued, so
 * nothing leaves twice.
 */
export async function givenForIssue(
  tx: Queryable,
  input: { companyId: string; locationId: string; refType: string; refId: string; productId: string; quantity: number },
): Promise<GivenBin[] | undefined> {
  const rows = await tx
    .select({ t: stockTasks })
    .from(stockTasks)
    .innerJoin(stockTaskLists, eq(stockTaskLists.id, stockTasks.listId))
    .where(
      and(
        eq(stockTasks.companyId, input.companyId),
        eq(stockTaskLists.kind, 'pick'),
        eq(stockTaskLists.locationId, input.locationId),
        eq(stockTaskLists.sourceType, input.refType),
        eq(stockTaskLists.sourceId, input.refId),
        eq(stockTasks.productId, input.productId),
        sql`${stockTasks.state} IN ('done','short') AND ${stockTasks.quantityDone} > ${stockTasks.quantityIssued}`,
      ),
    )
    .orderBy(asc(stockTasks.sequence))
    .for('update');
  const available = rows.reduce((n, r) => n + milli(r.t.quantityDone) - milli(r.t.quantityIssued), 0);
  if (rows.length === 0 || available < milli(input.quantity)) return undefined;
  let need = milli(input.quantity);
  const out: GivenBin[] = [];
  for (const { t } of rows) {
    if (need <= 0 || t.fromBinId === null) continue;
    const take = Math.min(need, milli(t.quantityDone) - milli(t.quantityIssued));
    out.push({ binId: t.fromBinId, lotId: t.lotId, quantity: take / SCALE, fromAllocation: true });
    await tx.update(stockTasks).set({ quantityIssued: sql`${stockTasks.quantityIssued} + ${take / SCALE}` }).where(eq(stockTasks.id, t.id));
    need -= take;
  }
  return out;
}

/** Whether a pick for this document and product has been confirmed and not yet all issued (so the picked bins decide, not the batch named on the line). */
export async function hasConfirmedPick(
  tx: Queryable,
  input: { companyId: string; locationId: string; refType: string; refId: string; productId: string },
): Promise<boolean> {
  const rows = await tx
    .select({ id: stockTasks.id })
    .from(stockTasks)
    .innerJoin(stockTaskLists, eq(stockTaskLists.id, stockTasks.listId))
    .where(
      and(
        eq(stockTasks.companyId, input.companyId),
        eq(stockTaskLists.kind, 'pick'),
        eq(stockTaskLists.locationId, input.locationId),
        eq(stockTaskLists.sourceType, input.refType),
        eq(stockTaskLists.sourceId, input.refId),
        eq(stockTasks.productId, input.productId),
        sql`${stockTasks.state} IN ('done','short') AND ${stockTasks.quantityDone} > ${stockTasks.quantityIssued}`,
      ),
    )
    .limit(1);
  return rows.length > 0;
}
