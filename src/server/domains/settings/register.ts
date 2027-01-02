import { sql, type SQL } from 'drizzle-orm';
import { decodeCursor, encodeCursor } from '@/server/domains/lookups/request';

/** How a sort reads a table: what it orders by, which way, and the type its cursor value is turned back into. */
export interface RegisterSort {
  expr: SQL;
  dir: 'asc' | 'desc';
  cast: 'text' | 'timestamptz';
}

/** The condition that starts a page after the row a cursor names (a cursor that is not ours starts from the top), and the order itself. */
export function keysetOf(sort: RegisterSort, id: SQL, cursor: string | null | undefined): { where: SQL[]; order: SQL } {
  const after = typeof cursor === 'string' && cursor !== '' ? decodeCursor(cursor) : null;
  const op = sort.dir === 'desc' ? sql`<` : sql`>`;
  const where = after === null ? [] : [sql`(${sort.expr}, ${id}) ${op} (${after.k}::${sql.raw(sort.cast)}, ${after.id})`];
  const order = sort.dir === 'desc' ? sql`${sort.expr} DESC, ${id} DESC` : sql`${sort.expr} ASC, ${id} ASC`;
  return { where, order };
}

/** One page cut from `limit + 1` rows read, and the cursor of the next page. */
export function pageFrom<Row>(found: Row[], limit: number, keyOf: (row: Row) => { k: string; id: string }): { rows: Row[]; nextCursor: string | null } {
  const rows = found.slice(0, limit);
  const last = rows.at(-1);
  return { rows, nextCursor: found.length > limit && last !== undefined ? encodeCursor(keyOf(last)) : null };
}

/** The most rows one downloaded file holds; a longer list is refused in words and narrowed first. */
export const REGISTER_EXPORT_MAX = 20_000;
