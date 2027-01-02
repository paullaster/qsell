import { and, eq, sql, type SQL } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { branches, type BranchRow } from '@/server/db/drizzle/schema';
import { escapeLike } from '@/server/domains/lookups/request';
import { keysetOf, pageFrom, REGISTER_EXPORT_MAX, type RegisterSort } from '@/server/domains/settings/register';
import { PAGE_SIZE } from '@/server/domains/settings/paging';
import type { RegisterFilter } from '@/lib/list-register';

const NEWEST: RegisterSort = { expr: sql`${branches.createdAt}`, dir: 'desc', cast: 'timestamptz' };
const SORTS: Record<string, RegisterSort> = {
  newest: NEWEST,
  oldest: { expr: sql`${branches.createdAt}`, dir: 'asc', cast: 'timestamptz' },
  name: { expr: sql`lower(${branches.name})`, dir: 'asc', cast: 'text' },
  code: { expr: sql`${branches.code}`, dir: 'asc', cast: 'text' },
};

/** The conditions a request asks for, each tied to the company. */
function conditions(companyId: string, f: RegisterFilter): SQL[] {
  const c: SQL[] = [eq(branches.companyId, companyId)];
  if (f.query !== '') {
    const like = `%${escapeLike(f.query)}%`;
    c.push(sql`(${branches.code} ILIKE ${like} OR ${branches.name} ILIKE ${like})`);
  }
  if (f.state !== '') c.push(eq(branches.isActive, f.state === 'on'));
  if (f.kind === 'independent') c.push(eq(branches.actsIndependently, true));
  if (f.kind === 'head') c.push(eq(branches.isHq, true));
  if (f.kind === 'default') c.push(eq(branches.isDefault, true));
  if (f.kind === 'pinned') c.push(sql`${branches.latitude} IS NOT NULL AND ${branches.longitude} IS NOT NULL`);
  if (f.kind === 'nopin') c.push(sql`(${branches.latitude} IS NULL OR ${branches.longitude} IS NULL)`);
  return c;
}

async function rowsOf(db: DrizzleDb, companyId: string, f: RegisterFilter, limit: number, cursor: string | null) {
  const sort = SORTS[f.sort] ?? NEWEST;
  const { where, order } = keysetOf(sort, sql`${branches.id}::text`, cursor);
  const found = await db
    .select({ b: branches, key: sql<string>`(${sort.expr})::text` })
    .from(branches)
    .where(and(...conditions(companyId, f), ...where))
    .orderBy(order)
    .limit(limit + 1);
  const page = pageFrom(found, limit, (x) => ({ k: x.key, id: x.b.id }));
  return { rows: page.rows.map((x): BranchRow => x.b), nextCursor: page.nextCursor };
}

/** One page of the register. `cursor` is what the previous page returned; a cursor that is not ours starts from the top. */
export const listBranches = (db: DrizzleDb, companyId: string, f: RegisterFilter, cursor: string | null) => rowsOf(db, companyId, f, PAGE_SIZE, cursor);

/** Everything the request matches, for a file. Null when it is more than a file may hold (the person narrows the list first). */
export async function exportBranches(db: DrizzleDb, companyId: string, f: RegisterFilter): Promise<BranchRow[] | null> {
  const { rows, nextCursor } = await rowsOf(db, companyId, f, REGISTER_EXPORT_MAX, null);
  return nextCursor === null ? rows : null;
}

export interface BranchTotals {
  count: number;
  open: number;
  closed: number;
  independent: number;
  /** Open branches with no map pin: delivery leaves them out when it chooses the nearest branch. */
  withoutPin: number;
}

/** Figures over everything the request matches, not only the page on screen. */
export async function branchTotals(db: DrizzleDb, companyId: string, f: RegisterFilter): Promise<BranchTotals> {
  const [row] = await db
    .select({
      count: sql<number>`count(*)::int`,
      open: sql<number>`count(*) FILTER (WHERE ${branches.isActive})::int`,
      independent: sql<number>`count(*) FILTER (WHERE ${branches.actsIndependently})::int`,
      withoutPin: sql<number>`count(*) FILTER (WHERE ${branches.isActive} AND (${branches.latitude} IS NULL OR ${branches.longitude} IS NULL))::int`,
    })
    .from(branches)
    .where(and(...conditions(companyId, f)));
  const count = row?.count ?? 0;
  const open = row?.open ?? 0;
  return { count, open, closed: count - open, independent: row?.independent ?? 0, withoutPin: row?.withoutPin ?? 0 };
}
