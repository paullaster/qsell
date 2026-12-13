import type { PgTable } from 'drizzle-orm/pg-core';

/** The most rows one insert sends: a statement holds at most 65,535 values, so a long document is written in parts, inside the caller's transaction. */
export const INSERT_CHUNK = 500;
/** The most lines a purchase document holds: a stated safety limit far above any real order, not a design. */
export const DOCUMENT_LINES_MAX = 50_000;

type Inserter = { insert: (table: PgTable) => { values: (rows: never) => Promise<unknown> } };

/** Inserts rows in parts of 500, in order. */
export async function insertInChunks<Row extends object>(
  tx: unknown,
  table: PgTable,
  rows: readonly Row[],
): Promise<void> {
  const db = tx as Inserter;
  for (let i = 0; i < rows.length; i += INSERT_CHUNK)
    await db.insert(table).values(rows.slice(i, i + INSERT_CHUNK) as never);
}
