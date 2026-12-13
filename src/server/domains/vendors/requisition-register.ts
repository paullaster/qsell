import { and, eq, inArray, sql, type SQL } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import {
  branches,
  procurementCategories,
  purchaseRequisitions,
  users,
} from '@/server/db/drizzle/schema';
import { decodeCursor, encodeCursor, escapeLike } from '@/server/domains/lookups/request';
import { REQ_OPEN, isOverdue, type ReqFilter, type ReqSort } from '@/lib/requisition-register';

const PAGE = 30;
export const REQ_EXPORT_MAX = 20_000;

export interface ReqRow {
  id: string;
  number: string | null;
  status: string;
  title: string;
  category: string;
  branch: string | null;
  requester: string | null;
  currency: string;
  estimatedTotal: number;
  neededBy: string | null;
  createdAt: string;
  items: number;
  overdue: boolean;
}

const SORTS: Record<ReqSort, { expr: SQL; dir: 'asc' | 'desc'; cast: string }> = {
  newest: { expr: sql`${purchaseRequisitions.createdAt}`, dir: 'desc', cast: 'timestamptz' },
  oldest: { expr: sql`${purchaseRequisitions.createdAt}`, dir: 'asc', cast: 'timestamptz' },
  largest: { expr: sql`${purchaseRequisitions.estimatedTotal}`, dir: 'desc', cast: 'numeric' },
  smallest: { expr: sql`${purchaseRequisitions.estimatedTotal}`, dir: 'asc', cast: 'numeric' },
  needed: {
    expr: sql`coalesce(${purchaseRequisitions.neededBy}, '9999-12-31'::date)`,
    dir: 'asc',
    cast: 'date',
  },
};

function conditions(companyId: string, f: ReqFilter, me: string, today: string): SQL[] {
  const c: (SQL | undefined)[] = [eq(purchaseRequisitions.companyId, companyId)];
  if (f.query !== '') {
    const like = `%${escapeLike(f.query)}%`;
    c.push(
      sql`(${purchaseRequisitions.number} ILIKE ${like} OR ${purchaseRequisitions.title} ILIKE ${like} OR ${users.name} ILIKE ${like})`,
    );
  }
  if (f.status !== '') c.push(sql`${purchaseRequisitions.status} = ${f.status}`);
  if (f.categoryId !== '') c.push(eq(purchaseRequisitions.categoryId, f.categoryId));
  if (f.branchId !== '') c.push(eq(purchaseRequisitions.branchId, f.branchId));
  if (f.currency !== '') c.push(eq(purchaseRequisitions.currency, f.currency));
  if (f.neededFrom !== '') c.push(sql`${purchaseRequisitions.neededBy} >= ${f.neededFrom}::date`);
  if (f.neededTo !== '') c.push(sql`${purchaseRequisitions.neededBy} <= ${f.neededTo}::date`);
  if (f.minTotal !== '')
    c.push(sql`${purchaseRequisitions.estimatedTotal} >= ${f.minTotal}::numeric`);
  if (f.maxTotal !== '')
    c.push(sql`${purchaseRequisitions.estimatedTotal} <= ${f.maxTotal}::numeric`);
  if (f.openOnly) c.push(inArray(purchaseRequisitions.status, [...REQ_OPEN]));
  if (f.overdueOnly)
    c.push(
      sql`${purchaseRequisitions.neededBy} < ${today}::date`,
      inArray(purchaseRequisitions.status, [...REQ_OPEN]),
    );
  if (f.mine) c.push(sql`${purchaseRequisitions.requesterId} = ${me}`);
  return c.filter((x): x is SQL => x !== undefined);
}

const items = sql<number>`(SELECT count(*)::int FROM purchase_requisition_lines l WHERE l.requisition_id = ${purchaseRequisitions.id})`;

async function rowsOf(
  db: DrizzleDb,
  where: SQL[],
  sort: ReqSort,
  limit: number,
  after: { k: string; id: string } | null,
  today: string,
) {
  const s = SORTS[sort];
  const keyset =
    after === null
      ? []
      : [
          sql`(${s.expr}, ${purchaseRequisitions.id}::text) ${s.dir === 'desc' ? sql`<` : sql`>`} (${after.k}::${sql.raw(s.cast)}, ${after.id})`,
        ];
  const order =
    s.dir === 'desc'
      ? sql`${s.expr} DESC, ${purchaseRequisitions.id}::text DESC`
      : sql`${s.expr} ASC, ${purchaseRequisitions.id}::text ASC`;
  const found = await db
    .select({
      r: purchaseRequisitions,
      key: sql<string>`(${s.expr})::text`,
      category: procurementCategories.name,
      branch: branches.name,
      requester: users.name,
      items,
    })
    .from(purchaseRequisitions)
    .innerJoin(procurementCategories, eq(procurementCategories.id, purchaseRequisitions.categoryId))
    .leftJoin(branches, eq(branches.id, purchaseRequisitions.branchId))
    .leftJoin(users, sql`${users.id}::text = ${purchaseRequisitions.requesterId}`)
    .where(and(...where, ...keyset))
    .orderBy(order)
    .limit(limit + 1);
  const page = found.slice(0, limit);
  const last = page.at(-1);
  const rows: ReqRow[] = page.map((x) => ({
    id: x.r.id,
    number: x.r.number,
    status: x.r.status,
    title: x.r.title,
    category: x.category,
    branch: x.branch,
    requester: x.requester,
    currency: x.r.currency,
    estimatedTotal: Number(x.r.estimatedTotal),
    neededBy: x.r.neededBy,
    createdAt: x.r.createdAt.toISOString(),
    items: x.items,
    overdue: isOverdue(x.r.status, x.r.neededBy, today),
  }));
  return {
    rows,
    next:
      found.length > limit && last !== undefined
        ? encodeCursor({ k: last.key, id: last.r.id })
        : null,
  };
}

export async function listRequisitions(
  db: DrizzleDb,
  companyId: string,
  f: ReqFilter,
  me: string,
  today: string,
  cursor: string | null,
) {
  return await rowsOf(
    db,
    conditions(companyId, f, me, today),
    f.sort,
    PAGE,
    cursor === null ? null : decodeCursor(cursor),
    today,
  );
}

/** Everything the request matches, for a file; null when it is more than a file may hold (the person narrows the list first). */
export async function exportRequisitions(
  db: DrizzleDb,
  companyId: string,
  f: ReqFilter,
  me: string,
  today: string,
): Promise<ReqRow[] | null> {
  const { rows, next } = await rowsOf(
    db,
    conditions(companyId, f, me, today),
    f.sort,
    REQ_EXPORT_MAX,
    null,
    today,
  );
  return next === null ? rows : null;
}

export interface ReqTotals {
  count: number;
  byCurrency: { currency: string; total: number; open: number }[];
  overdue: number;
  waiting: number;
}

export async function requisitionTotals(
  db: DrizzleDb,
  companyId: string,
  f: ReqFilter,
  me: string,
  today: string,
): Promise<ReqTotals> {
  const open = sql`${purchaseRequisitions.status} IN (${sql.join(
    REQ_OPEN.map((s) => sql`${s}`),
    sql`, `,
  )})`;
  const rows = await db
    .select({
      currency: purchaseRequisitions.currency,
      count: sql<number>`count(*)::int`,
      total: sql<string>`coalesce(sum(${purchaseRequisitions.estimatedTotal}) FILTER (WHERE ${purchaseRequisitions.status} NOT IN ('cancelled', 'rejected')), 0)`,
      open: sql<string>`coalesce(sum(${purchaseRequisitions.estimatedTotal}) FILTER (WHERE ${open}), 0)`,
      overdue: sql<number>`(count(*) FILTER (WHERE ${open} AND ${purchaseRequisitions.neededBy} < ${today}::date))::int`,
      waiting: sql<number>`(count(*) FILTER (WHERE ${purchaseRequisitions.status} = 'submitted'))::int`,
    })
    .from(purchaseRequisitions)
    .leftJoin(users, sql`${users.id}::text = ${purchaseRequisitions.requesterId}`)
    .where(and(...conditions(companyId, f, me, today)))
    .groupBy(purchaseRequisitions.currency)
    .orderBy(purchaseRequisitions.currency);
  return {
    count: rows.reduce((n, r) => n + r.count, 0),
    byCurrency: rows.map((r) => ({
      currency: r.currency,
      total: Number(r.total),
      open: Number(r.open),
    })),
    overdue: rows.reduce((n, r) => n + r.overdue, 0),
    waiting: rows.reduce((n, r) => n + r.waiting, 0),
  };
}
