import { and, eq, sql, type SQL } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { pettyCashFloats, users } from '@/server/db/drizzle/schema';
import { decodeCursor, encodeCursor, escapeLike } from '@/server/domains/lookups/request';
import type { FloatFilter, FloatSort } from '@/lib/petty-float-register';

const PAGE = 30;
/** The most rows one downloaded file holds; a longer list is narrowed first, never cut quietly. */
export const FLOAT_EXPORT_MAX = 20_000;

export interface FloatRow {
  id: string;
  code: string;
  name: string;
  active: boolean;
  currency: string;
  custodianId: string;
  custodianName: string | null;
  floatAmount: number;
  perVoucherLimit: number;
  dailyLimit: number;
  minimumBalance: number;
  /** Cash in the float now, from its own cash account's ledger. */
  balance: number;
  spentToday: number;
  /** Cash-outs paid that no top-up has covered yet. */
  waitingForTopUp: number;
  low: boolean;
  createdAt: string;
}

const balance = sql`(SELECT coalesce(sum(b.amount), 0) FROM bank_ledger_entries b WHERE b.bank_account_id = ${pettyCashFloats.bankAccountId})`;
const uncovered = sql`(SELECT count(*) FROM petty_cash_vouchers v WHERE v.float_id = ${pettyCashFloats.id} AND v.status = 'paid' AND v.replenishment_id IS NULL)`;
const spentOn = (today: string) =>
  sql`(SELECT coalesce(sum(v.amount), 0) FROM petty_cash_vouchers v WHERE v.float_id = ${pettyCashFloats.id} AND v.status = 'paid' AND v.paid_on = ${today}::date)`;

/** How each sort reads the table: what it orders by, which way, and the type its cursor value is turned back into. */
const SORTS: Record<FloatSort, { expr: SQL; dir: 'asc' | 'desc'; cast: string }> = {
  newest: { expr: sql`${pettyCashFloats.createdAt}`, dir: 'desc', cast: 'timestamptz' },
  oldest: { expr: sql`${pettyCashFloats.createdAt}`, dir: 'asc', cast: 'timestamptz' },
  name: { expr: sql`lower(${pettyCashFloats.name})`, dir: 'asc', cast: 'text' },
  lowest: { expr: balance, dir: 'asc', cast: 'numeric' },
  highest: { expr: balance, dir: 'desc', cast: 'numeric' },
};

/** The conditions a request asks for, each tied to the company. `me` is the person asking. */
function conditions(companyId: string, f: FloatFilter, me: string): SQL[] {
  const c: SQL[] = [eq(pettyCashFloats.companyId, companyId)];
  if (f.query !== '') {
    const like = `%${escapeLike(f.query)}%`;
    c.push(sql`(${pettyCashFloats.code} ILIKE ${like} OR ${pettyCashFloats.name} ILIKE ${like} OR ${users.name} ILIKE ${like})`);
  }
  if (f.state !== '') c.push(eq(pettyCashFloats.active, f.state === 'on'));
  if (f.custodianId !== '') c.push(sql`${pettyCashFloats.custodianId} = ${f.custodianId}`);
  if (f.currency !== '') c.push(eq(pettyCashFloats.currency, f.currency));
  if (f.minCash !== '') c.push(sql`${balance} >= ${f.minCash}::numeric`);
  if (f.maxCash !== '') c.push(sql`${balance} <= ${f.maxCash}::numeric`);
  if (f.lowOnly) c.push(eq(pettyCashFloats.active, true), sql`${balance} < ${pettyCashFloats.minimumBalance}`);
  if (f.needsTopUp) c.push(eq(pettyCashFloats.active, true), sql`${uncovered} > 0`);
  if (f.mine) c.push(sql`${pettyCashFloats.custodianId} = ${me}`);
  return c;
}

async function rowsOf(db: DrizzleDb, where: SQL[], sort: FloatSort, limit: number, after: { k: string; id: string } | null, today: string): Promise<{ rows: FloatRow[]; next: string | null }> {
  const s = SORTS[sort];
  const keyset =
    after === null ? [] : [sql`(${s.expr}, ${pettyCashFloats.id}::text) ${s.dir === 'desc' ? sql`<` : sql`>`} (${after.k}::${sql.raw(s.cast)}, ${after.id})`];
  const order = s.dir === 'desc' ? sql`${s.expr} DESC, ${pettyCashFloats.id}::text DESC` : sql`${s.expr} ASC, ${pettyCashFloats.id}::text ASC`;
  const found = await db
    .select({
      f: pettyCashFloats,
      key: sql<string>`(${s.expr})::text`,
      custodian: users.name,
      cash: sql<string>`${balance}::text`,
      spent: sql<string>`${spentOn(today)}::text`,
      waiting: sql<number>`${uncovered}::int`,
    })
    .from(pettyCashFloats)
    .leftJoin(users, sql`${users.id}::text = ${pettyCashFloats.custodianId}`)
    .where(and(...where, ...keyset))
    .orderBy(order)
    .limit(limit + 1);
  const page = found.slice(0, limit);
  const last = page.at(-1);
  return {
    rows: page.map((x) => ({
      id: x.f.id,
      code: x.f.code,
      name: x.f.name,
      active: x.f.active,
      currency: x.f.currency,
      custodianId: x.f.custodianId,
      custodianName: x.custodian,
      floatAmount: Number(x.f.floatAmount),
      perVoucherLimit: Number(x.f.perVoucherLimit),
      dailyLimit: Number(x.f.dailyLimit),
      minimumBalance: Number(x.f.minimumBalance),
      balance: Number(x.cash),
      spentToday: Number(x.spent),
      waitingForTopUp: x.waiting,
      low: Number(x.cash) < Number(x.f.minimumBalance),
      createdAt: x.f.createdAt.toISOString(),
    })),
    next: found.length > limit && last !== undefined ? encodeCursor({ k: last.key, id: last.f.id }) : null,
  };
}

/** One page of the register. `cursor` is what the previous page returned; a cursor that is not ours starts from the top. */
export async function listFloats(db: DrizzleDb, companyId: string, f: FloatFilter, me: string, today: string, cursor: string | null, size: number = PAGE) {
  const after = cursor === null ? null : decodeCursor(cursor);
  return await rowsOf(db, conditions(companyId, f, me), f.sort, size, after, today);
}

/** Everything the request matches, for a file. Null when it is more than a file may hold (the person narrows the list first). */
export async function exportFloats(db: DrizzleDb, companyId: string, f: FloatFilter, me: string, today: string): Promise<FloatRow[] | null> {
  const { rows, next } = await rowsOf(db, conditions(companyId, f, me), f.sort, FLOAT_EXPORT_MAX, null, today);
  return next === null ? rows : null;
}

export interface FloatTotals {
  count: number;
  inUse: number;
  switchedOff: number;
  /** Cash held by every float and the level the floats in use are topped up to, one line for each currency (money in different currencies is never added together). */
  byCurrency: { currency: string; cash: number; toppedUpTo: number }[];
  low: number;
  waitingForTopUp: number;
}

/** The figures over everything the request matches, not just the page on screen. */
export async function floatTotals(db: DrizzleDb, companyId: string, f: FloatFilter, me: string): Promise<FloatTotals> {
  const rows = await db
    .select({
      currency: pettyCashFloats.currency,
      count: sql<number>`count(*)::int`,
      inUse: sql<number>`(count(*) FILTER (WHERE ${pettyCashFloats.active}))::int`,
      cash: sql<string>`coalesce(sum(${balance}), 0)::text`,
      toppedUpTo: sql<string>`coalesce(sum(${pettyCashFloats.floatAmount}) FILTER (WHERE ${pettyCashFloats.active}), 0)::text`,
      low: sql<number>`(count(*) FILTER (WHERE ${pettyCashFloats.active} AND ${balance} < ${pettyCashFloats.minimumBalance}))::int`,
      waiting: sql<number>`(count(*) FILTER (WHERE ${pettyCashFloats.active} AND ${uncovered} > 0))::int`,
    })
    .from(pettyCashFloats)
    .leftJoin(users, sql`${users.id}::text = ${pettyCashFloats.custodianId}`)
    .where(and(...conditions(companyId, f, me)))
    .groupBy(pettyCashFloats.currency)
    .orderBy(pettyCashFloats.currency);
  const count = rows.reduce((n, r) => n + r.count, 0);
  const inUse = rows.reduce((n, r) => n + r.inUse, 0);
  return {
    count,
    inUse,
    switchedOff: count - inUse,
    byCurrency: rows.map((r) => ({ currency: r.currency, cash: Number(r.cash), toppedUpTo: Number(r.toppedUpTo) })),
    low: rows.reduce((n, r) => n + r.low, 0),
    waitingForTopUp: rows.reduce((n, r) => n + r.waiting, 0),
  };
}
