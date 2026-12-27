import { and, eq, sql } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { approvalParkedActions, creditNotes } from '@/server/db/drizzle/schema';
import { owedBackNote, returnStateOf, type ReturnState } from '@/lib/order-standing';

type Queryable = Pick<DrizzleDb, 'execute' | 'select'>;

/**
 * Which of these orders have had goods returned, read for all of them in one query. Only credit notes that are returns count (a return
 * reason, or goods expected back), never a price correction or a cancellation, and a cancelled order is not "returned".
 */
export async function returnStates(
  db: Queryable,
  orderIds: readonly string[],
): Promise<Map<string, ReturnState>> {
  const out = new Map<string, ReturnState>();
  if (orderIds.length === 0) return out;
  const ids = sql.join(
    orderIds.map((id) => sql`${id}`),
    sql`, `,
  );
  const rows = await db.execute<{ order_id: string; sold: number; returned: number }>(sql`
    SELECT o.id AS order_id,
           COALESCE((SELECT SUM(oi.quantity) FROM order_items oi WHERE oi.order_id = o.id), 0)::float8 AS sold,
           COALESCE((SELECT SUM(l.quantity)
                       FROM credit_notes cn
                       JOIN credit_note_lines l ON l.credit_note_id = cn.id
                      WHERE cn.source_kind = 'order' AND cn.source_id = o.id
                        AND (cn.reason_code IN ('returned_goods', 'damaged_goods') OR EXISTS (SELECT 1 FROM return_receipts rr WHERE rr.credit_note_id = cn.id))
                        AND l.product_id IN (SELECT oi.product_id FROM order_items oi WHERE oi.order_id = o.id)), 0)::float8 AS returned
      FROM orders o
     WHERE o.id IN (${ids}) AND o.status <> 'cancelled'`);
  for (const r of rows) {
    const state = returnStateOf(r.sold, r.returned);
    if (state !== null) out.set(r.order_id, state);
  }
  return out;
}

/** The sentence describing a cancellation of this order that waits for approval, or null when none does. */
export async function waitingCancellation(db: Queryable, orderId: string): Promise<string | null> {
  const [row] = await db
    .select({ summary: approvalParkedActions.summary })
    .from(approvalParkedActions)
    .where(
      and(
        eq(approvalParkedActions.action, 'order_cancel'),
        eq(approvalParkedActions.status, 'parked'),
        sql`${approvalParkedActions.payload}->>'orderId' = ${orderId}`,
      ),
    )
    .limit(1);
  return row?.summary ?? null;
}

/** What is owed back to the customer on the credit notes of this order: put in the wallet already, and still waiting to be settled. */
export async function owedBackFor(db: Queryable, orderId: string): Promise<string | null> {
  const notes = await db
    .select({ id: creditNotes.id })
    .from(creditNotes)
    .where(and(eq(creditNotes.sourceKind, 'order'), eq(creditNotes.sourceId, orderId)));
  return await owedBackForNotes(
    db,
    notes.map((n) => n.id),
  );
}

export async function owedBackForNotes(
  db: Queryable,
  creditNoteIds: readonly string[],
): Promise<string | null> {
  if (creditNoteIds.length === 0) return null;
  const ids = sql.join(
    creditNoteIds.map((id) => sql`${id}::uuid`),
    sql`, `,
  );
  const [row] = await db.execute<{
    currency: string | null;
    excess: string;
    settled: string;
    wallet: string;
  }>(sql`
    SELECT MIN(a.currency) AS currency,
           COALESCE(SUM(a.excess), 0)::text AS excess,
           COALESCE(SUM((SELECT COALESCE(SUM(r.amount), 0) FROM credit_note_resolutions r WHERE r.credit_note_id = a.credit_note_id)), 0)::text AS settled,
           COALESCE(SUM((SELECT COALESCE(SUM(r.amount), 0) FROM credit_note_resolutions r WHERE r.credit_note_id = a.credit_note_id AND r.kind = 'wallet')), 0)::text AS wallet
      FROM credit_note_accounting a
     WHERE a.credit_note_id IN (${ids})`);
  if (row === undefined || row.currency === null) return null;
  return owedBackNote({
    open: Math.max(0, Number(row.excess) - Number(row.settled)),
    wallet: Number(row.wallet),
    currency: row.currency,
  });
}

export const standingOf = async (
  db: Queryable,
  orderId: string,
): Promise<{ returnState: ReturnState | null; cancellationWaiting: string | null }> => ({
  returnState: (await returnStates(db, [orderId])).get(orderId) ?? null,
  cancellationWaiting: await waitingCancellation(db, orderId),
});
