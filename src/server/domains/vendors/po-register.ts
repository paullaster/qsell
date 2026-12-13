import { and, eq, inArray, sql, type SQL } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import {
  branches,
  procurementCategories,
  purchaseOrders,
  users,
  vendors,
} from '@/server/db/drizzle/schema';
import { decodeCursor, encodeCursor, escapeLike } from '@/server/domains/lookups/request';
import {
  PO_DUE_STATUSES,
  PO_OPEN_STATUSES,
  isLate,
  receivedShare,
  type PoFilter,
  type PoSort,
} from '@/lib/po-register';

const PAGE = 30;
/** The most rows one downloaded file holds; a longer list is narrowed first, never cut quietly. */
export const PO_EXPORT_MAX = 20_000;

export interface PoRow {
  id: string;
  number: string | null;
  status: string;
  version: number;
  vendorName: string;
  vendorNumber: string | null;
  category: string;
  branch: string | null;
  buyer: string | null;
  orderDate: string;
  expectedDate: string | null;
  currency: string;
  subtotal: number;
  tax: number;
  total: number;
  /** Share of the quantity that has come in, 0 to 100. Null when nothing is owed. */
  receivedPercent: number | null;
  late: boolean;
}

/** How each sort reads the table: what it orders by, which way, and the type its cursor value is turned back into. */
const SORTS: Record<PoSort, { expr: SQL; dir: 'asc' | 'desc'; cast: string }> = {
  newest: { expr: sql`${purchaseOrders.createdAt}`, dir: 'desc', cast: 'timestamptz' },
  oldest: { expr: sql`${purchaseOrders.createdAt}`, dir: 'asc', cast: 'timestamptz' },
  largest: { expr: sql`${purchaseOrders.total}`, dir: 'desc', cast: 'numeric' },
  smallest: { expr: sql`${purchaseOrders.total}`, dir: 'asc', cast: 'numeric' },
  expected: {
    expr: sql`coalesce(${purchaseOrders.expectedDate}, '9999-12-31'::date)`,
    dir: 'asc',
    cast: 'date',
  },
  vendor: { expr: sql`lower(${vendors.legalName})`, dir: 'asc', cast: 'text' },
};

/** The conditions a request asks for, each tied to the company. `me` is the person asking. */
function conditions(companyId: string, f: PoFilter, me: string, today: string): SQL[] {
  const c: (SQL | undefined)[] = [eq(purchaseOrders.companyId, companyId)];
  if (f.query !== '') {
    const like = `%${escapeLike(f.query)}%`;
    c.push(
      sql`(${purchaseOrders.number} ILIKE ${like} OR ${vendors.legalName} ILIKE ${like} OR ${vendors.tradingName} ILIKE ${like} OR ${vendors.number} ILIKE ${like})`,
    );
  }
  if (f.status !== '') c.push(sql`${purchaseOrders.status} = ${f.status}`);
  if (f.vendorId !== '') c.push(eq(purchaseOrders.vendorId, f.vendorId));
  if (f.categoryId !== '') c.push(eq(purchaseOrders.categoryId, f.categoryId));
  if (f.branchId !== '') c.push(eq(purchaseOrders.branchId, f.branchId));
  if (f.currency !== '') c.push(eq(purchaseOrders.currency, f.currency));
  if (f.orderFrom !== '') c.push(sql`${purchaseOrders.orderDate} >= ${f.orderFrom}::date`);
  if (f.orderTo !== '') c.push(sql`${purchaseOrders.orderDate} <= ${f.orderTo}::date`);
  if (f.expectedFrom !== '') c.push(sql`${purchaseOrders.expectedDate} >= ${f.expectedFrom}::date`);
  if (f.expectedTo !== '') c.push(sql`${purchaseOrders.expectedDate} <= ${f.expectedTo}::date`);
  if (f.minTotal !== '') c.push(sql`${purchaseOrders.total} >= ${f.minTotal}::numeric`);
  if (f.maxTotal !== '') c.push(sql`${purchaseOrders.total} <= ${f.maxTotal}::numeric`);
  if (f.openOnly) c.push(inArray(purchaseOrders.status, [...PO_OPEN_STATUSES]));
  if (f.lateOnly)
    c.push(
      sql`${purchaseOrders.expectedDate} < ${today}::date`,
      inArray(purchaseOrders.status, [...PO_DUE_STATUSES]),
    );
  if (f.mine) c.push(sql`${purchaseOrders.createdBy} = ${me}`);
  return c.filter((x): x is SQL => x !== undefined);
}

const ordered = sql<string>`(SELECT coalesce(sum(l.quantity), 0) FROM purchase_order_lines l WHERE l.po_id = ${purchaseOrders.id})`;
const cancelled = sql<string>`(SELECT coalesce(sum(l.cancelled_quantity), 0) FROM purchase_order_lines l WHERE l.po_id = ${purchaseOrders.id})`;
const received = sql<string>`(SELECT coalesce(sum(l.received_quantity), 0) FROM purchase_order_lines l WHERE l.po_id = ${purchaseOrders.id})`;

async function rowsOf(
  db: DrizzleDb,
  where: SQL[],
  sort: PoSort,
  limit: number,
  after: { k: string; id: string } | null,
  today: string,
): Promise<{ rows: PoRow[]; next: string | null }> {
  const s = SORTS[sort];
  const keyset =
    after === null
      ? []
      : [
          sql`(${s.expr}, ${purchaseOrders.id}::text) ${s.dir === 'desc' ? sql`<` : sql`>`} (${after.k}::${sql.raw(s.cast)}, ${after.id})`,
        ];
  const order =
    s.dir === 'desc'
      ? sql`${s.expr} DESC, ${purchaseOrders.id}::text DESC`
      : sql`${s.expr} ASC, ${purchaseOrders.id}::text ASC`;
  const found = await db
    .select({
      po: purchaseOrders,
      key: sql<string>`(${s.expr})::text`,
      vendor: vendors.legalName,
      vendorNumber: vendors.number,
      category: procurementCategories.name,
      branch: branches.name,
      buyer: users.name,
      ordered,
      cancelled,
      received,
    })
    .from(purchaseOrders)
    .innerJoin(vendors, eq(vendors.id, purchaseOrders.vendorId))
    .innerJoin(procurementCategories, eq(procurementCategories.id, purchaseOrders.categoryId))
    .leftJoin(branches, eq(branches.id, purchaseOrders.branchId))
    .leftJoin(users, sql`${users.id}::text = ${purchaseOrders.buyerId}`)
    .where(and(...where, ...keyset))
    .orderBy(order)
    .limit(limit + 1);
  const page = found.slice(0, limit);
  const last = page.at(-1);
  return {
    rows: page.map((x) => ({
      id: x.po.id,
      number: x.po.number,
      status: x.po.status,
      version: x.po.version,
      vendorName: x.vendor,
      vendorNumber: x.vendorNumber,
      category: x.category,
      branch: x.branch,
      buyer: x.buyer,
      orderDate: x.po.orderDate,
      expectedDate: x.po.expectedDate,
      currency: x.po.currency,
      subtotal: Number(x.po.subtotal),
      tax: Number(x.po.taxTotal),
      total: Number(x.po.total),
      receivedPercent: receivedShare(Number(x.ordered), Number(x.cancelled), Number(x.received)),
      late: isLate(x.po.status, x.po.expectedDate, today),
    })),
    next:
      found.length > limit && last !== undefined
        ? encodeCursor({ k: last.key, id: last.po.id })
        : null,
  };
}

/** One page of the register. `cursor` is what the previous page returned; a cursor that is not ours starts from the top. */
export async function listPurchaseOrders(
  db: DrizzleDb,
  companyId: string,
  f: PoFilter,
  me: string,
  today: string,
  cursor: string | null,
) {
  const after = cursor === null ? null : decodeCursor(cursor);
  return await rowsOf(db, conditions(companyId, f, me, today), f.sort, PAGE, after, today);
}

/** Everything the request matches, for a file. Null when it is more than a file may hold (the person narrows the list first). */
export async function exportPurchaseOrders(
  db: DrizzleDb,
  companyId: string,
  f: PoFilter,
  me: string,
  today: string,
): Promise<PoRow[] | null> {
  const where = conditions(companyId, f, me, today);
  const { rows, next } = await rowsOf(db, where, f.sort, PO_EXPORT_MAX, null, today);
  return next === null ? rows : null;
}

export interface PoTotals {
  count: number;
  /** What the matching orders come to, one line for each currency (money in different currencies is never added together). */
  byCurrency: { currency: string; total: number; open: number }[];
  late: number;
  waitingForApproval: number;
}

/** The figures over everything the request matches, not just the page on screen. */
export async function purchaseOrderTotals(
  db: DrizzleDb,
  companyId: string,
  f: PoFilter,
  me: string,
  today: string,
): Promise<PoTotals> {
  const where = and(...conditions(companyId, f, me, today));
  const open = sql`${purchaseOrders.status} IN (${sql.join(
    PO_OPEN_STATUSES.map((s) => sql`${s}`),
    sql`, `,
  )})`;
  const due = sql`${purchaseOrders.status} IN (${sql.join(
    PO_DUE_STATUSES.map((s) => sql`${s}`),
    sql`, `,
  )}) AND ${purchaseOrders.expectedDate} < ${today}::date`;
  const rows = await db
    .select({
      currency: purchaseOrders.currency,
      count: sql<number>`count(*)::int`,
      total: sql<string>`coalesce(sum(${purchaseOrders.total}) FILTER (WHERE ${purchaseOrders.status} <> 'cancelled'), 0)`,
      open: sql<string>`coalesce(sum(${purchaseOrders.total}) FILTER (WHERE ${open}), 0)`,
      late: sql<number>`(count(*) FILTER (WHERE ${due}))::int`,
      waiting: sql<number>`(count(*) FILTER (WHERE ${purchaseOrders.status} = 'pending_approval'))::int`,
    })
    .from(purchaseOrders)
    .innerJoin(vendors, eq(vendors.id, purchaseOrders.vendorId))
    .where(where)
    .groupBy(purchaseOrders.currency)
    .orderBy(purchaseOrders.currency);
  return {
    count: rows.reduce((n, r) => n + r.count, 0),
    byCurrency: rows.map((r) => ({
      currency: r.currency,
      total: Number(r.total),
      open: Number(r.open),
    })),
    late: rows.reduce((n, r) => n + r.late, 0),
    waitingForApproval: rows.reduce((n, r) => n + r.waiting, 0),
  };
}
