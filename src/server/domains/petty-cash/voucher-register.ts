import { and, eq, sql, type SQL } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { pettyCashFloats, pettyCashVouchers } from '@/server/db/drizzle/schema';
import { decodeCursor, encodeCursor, escapeLike } from '@/server/domains/lookups/request';
import { businessTimeZone } from '@/server/kernel/numbering/business-date';
import type { VoucherFilter, VoucherSort } from '@/lib/petty-voucher-register';
import type { PettyStatus } from '@/lib/petty-cash';

const PAGE = 30;
/** The most rows one downloaded file holds; a longer list is narrowed first, never cut quietly. */
export const VOUCHER_EXPORT_MAX = 20_000;

export interface VoucherRow {
  id: string;
  number: string | null;
  status: PettyStatus;
  kind: 'expense' | 'vendor_invoice';
  payeeName: string;
  description: string;
  receiptRef: string;
  floatId: string;
  floatName: string;
  amount: number;
  currency: string;
  createdAt: string;
  paidOn: string | null;
}

const V = pettyCashVouchers;

/** How each sort reads the table: what it orders by, which way, and the type its cursor value is turned back into. */
const SORTS: Record<VoucherSort, { expr: SQL; dir: 'asc' | 'desc'; cast: string }> = {
  newest: { expr: sql`${V.createdAt}`, dir: 'desc', cast: 'timestamptz' },
  oldest: { expr: sql`${V.createdAt}`, dir: 'asc', cast: 'timestamptz' },
  largest: { expr: sql`${V.amount}`, dir: 'desc', cast: 'numeric' },
  smallest: { expr: sql`${V.amount}`, dir: 'asc', cast: 'numeric' },
  payee: { expr: sql`lower(${V.payeeName})`, dir: 'asc', cast: 'text' },
};

/** The conditions a request asks for, each tied to the company. `me` is the person asking. */
function conditions(companyId: string, f: VoucherFilter, me: string): SQL[] {
  const c: SQL[] = [eq(V.companyId, companyId)];
  if (f.query !== '') {
    const like = `%${escapeLike(f.query)}%`;
    c.push(sql`(${V.number} ILIKE ${like} OR ${V.payeeName} ILIKE ${like} OR ${V.description} ILIKE ${like} OR ${V.receiptRef} ILIKE ${like} OR ${pettyCashFloats.name} ILIKE ${like})`);
  }
  if (f.status !== '') c.push(eq(V.status, f.status));
  if (f.kind !== '') c.push(eq(V.kind, f.kind));
  if (f.floatId !== '') c.push(eq(V.floatId, f.floatId));
  // A day is a day in the business's own time, not the server's.
  const written = sql`(${V.createdAt} AT TIME ZONE ${businessTimeZone()})::date`;
  if (f.writtenFrom !== '') c.push(sql`${written} >= ${f.writtenFrom}::date`);
  if (f.writtenTo !== '') c.push(sql`${written} <= ${f.writtenTo}::date`);
  if (f.minAmount !== '') c.push(sql`${V.amount} >= ${f.minAmount}::numeric`);
  if (f.maxAmount !== '') c.push(sql`${V.amount} <= ${f.maxAmount}::numeric`);
  if (f.mine) c.push(sql`${V.createdBy} = ${me}`);
  return c;
}

async function rowsOf(db: DrizzleDb, where: SQL[], sort: VoucherSort, limit: number, after: { k: string; id: string } | null): Promise<{ rows: VoucherRow[]; next: string | null }> {
  const s = SORTS[sort];
  const keyset = after === null ? [] : [sql`(${s.expr}, ${V.id}::text) ${s.dir === 'desc' ? sql`<` : sql`>`} (${after.k}::${sql.raw(s.cast)}, ${after.id})`];
  const order = s.dir === 'desc' ? sql`${s.expr} DESC, ${V.id}::text DESC` : sql`${s.expr} ASC, ${V.id}::text ASC`;
  const found = await db
    .select({ v: V, key: sql<string>`(${s.expr})::text`, floatName: pettyCashFloats.name })
    .from(V)
    .innerJoin(pettyCashFloats, eq(pettyCashFloats.id, V.floatId))
    .where(and(...where, ...keyset))
    .orderBy(order)
    .limit(limit + 1);
  const page = found.slice(0, limit);
  const last = page.at(-1);
  return {
    rows: page.map((x) => ({
      id: x.v.id,
      number: x.v.number,
      status: x.v.status,
      kind: x.v.kind,
      payeeName: x.v.payeeName,
      description: x.v.description,
      receiptRef: x.v.receiptRef,
      floatId: x.v.floatId,
      floatName: x.floatName,
      amount: Number(x.v.amount),
      currency: x.v.currency,
      createdAt: x.v.createdAt.toISOString(),
      paidOn: x.v.paidOn,
    })),
    next: found.length > limit && last !== undefined ? encodeCursor({ k: last.key, id: last.v.id }) : null,
  };
}

/** One page of the register. `cursor` is what the previous page returned; a cursor that is not ours starts from the top. */
export async function listVouchers(db: DrizzleDb, companyId: string, f: VoucherFilter, me: string, cursor: string | null, size: number = PAGE) {
  const after = cursor === null ? null : decodeCursor(cursor);
  return await rowsOf(db, conditions(companyId, f, me), f.sort, size, after);
}

/** Everything the request matches, for a file. Null when it is more than a file may hold (the person narrows the list first). */
export async function exportVouchers(db: DrizzleDb, companyId: string, f: VoucherFilter, me: string): Promise<VoucherRow[] | null> {
  const { rows, next } = await rowsOf(db, conditions(companyId, f, me), f.sort, VOUCHER_EXPORT_MAX, null);
  return next === null ? rows : null;
}

export interface VoucherTotals {
  count: number;
  /** What the matching cash-outs paid out, one line for each currency (money in different currencies is never added together). */
  paidOut: { currency: string; amount: number }[];
  toApprove: number;
  toPay: number;
}

/** The figures over everything the request matches, not just the page on screen. */
export async function voucherTotals(db: DrizzleDb, companyId: string, f: VoucherFilter, me: string): Promise<VoucherTotals> {
  const rows = await db
    .select({
      currency: V.currency,
      count: sql<number>`count(*)::int`,
      paid: sql<string>`coalesce(sum(${V.amount}) FILTER (WHERE ${V.status} = 'paid'), 0)::text`,
      approve: sql<number>`(count(*) FILTER (WHERE ${V.status} = 'pending_approval'))::int`,
      pay: sql<number>`(count(*) FILTER (WHERE ${V.status} = 'approved'))::int`,
    })
    .from(V)
    .innerJoin(pettyCashFloats, eq(pettyCashFloats.id, V.floatId))
    .where(and(...conditions(companyId, f, me)))
    .groupBy(V.currency)
    .orderBy(V.currency);
  return {
    count: rows.reduce((n, r) => n + r.count, 0),
    paidOut: rows.filter((r) => Number(r.paid) > 0).map((r) => ({ currency: r.currency, amount: Number(r.paid) })),
    toApprove: rows.reduce((n, r) => n + r.approve, 0),
    toPay: rows.reduce((n, r) => n + r.pay, 0),
  };
}
