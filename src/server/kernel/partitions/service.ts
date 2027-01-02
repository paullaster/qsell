import { sql } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';

/**
 * Tables cut into one piece per month, and how far ahead their pieces are kept. A table that grows without end (history, messages,
 * activity) is listed here when it is partitioned; the one daily job then keeps the next months ready, so a row never falls into the
 * catch-all piece because nobody made the month in time. The ledger keeps its own job (finance) and is not repeated here.
 */
export const MONTHLY_TABLES: readonly { table: string; monthsAhead: number }[] = [{ table: 'crm_timeline_events', monthsAhead: 24 }];

/** Makes the monthly pieces of one partitioned table from this month to `monthsAhead` months on. Safe to run again; returns how many were made. */
export async function ensureMonthPartitions(db: Pick<DrizzleDb, 'execute'>, table: string, monthsAhead: number): Promise<number> {
  const res = await db.execute<{ n: number }>(sql`
    SELECT kernel_ensure_month_partitions(
      ${table}::regclass,
      date_trunc('month', now())::date,
      (date_trunc('month', now()) + make_interval(months => ${monthsAhead}))::date) AS n`);
  return [...res][0]?.n ?? 0;
}

/** Keeps every listed table ready. */
export async function ensureAllPartitions(db: Pick<DrizzleDb, 'execute'>): Promise<{ table: string; created: number }[]> {
  const out: { table: string; created: number }[] = [];
  for (const t of MONTHLY_TABLES) out.push({ table: t.table, created: await ensureMonthPartitions(db, t.table, t.monthsAhead) });
  return out;
}

/** The pieces of a partitioned table with the month each holds, oldest first (for the operations page and the tests). */
export async function listMonthPartitions(db: Pick<DrizzleDb, 'execute'>, table: string): Promise<{ name: string; bound: string }[]> {
  const res = await db.execute<{ name: string; bound: string }>(sql`
    SELECT c.relname AS name, pg_get_expr(c.relpartbound, c.oid) AS bound
    FROM pg_inherits i JOIN pg_class c ON c.oid = i.inhrelid
    WHERE i.inhparent = ${table}::regclass
    ORDER BY c.relname`);
  return [...res];
}
