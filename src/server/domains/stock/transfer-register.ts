import { and, eq, inArray, sql, type SQL } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { stockDocuments, users } from '@/server/db/drizzle/schema';
import { decodeCursor, encodeCursor, escapeLike } from '@/server/domains/lookups/request';
import { LATE_DAYS, type TransferFilter, type TransferSort } from '@/lib/transfer-register';

const PAGE = 25;
export const TRANSFER_EXPORT_MAX = 20_000;

const ON_ITS_WAY = ['shipped', 'partly_received'] as const;
const WAITING = ['requested', 'approved'] as const;
const D = stockDocuments;

export interface TransferRow {
  id: string;
  number: string;
  state: string;
  fromCode: string;
  fromName: string;
  toCode: string;
  toName: string;
  /** How many products the transfer carries. */
  lines: number;
  note: string;
  createdByName: string;
  createdAt: string;
  shippedAt: string | null;
  lastReceivedAt: string | null;
  /** Whole days a transfer still on its way has been on its way; null for any other. */
  daysOnItsWay: number | null;
  late: boolean;
}

export interface TransferTotals {
  count: number;
  waiting: number;
  onItsWay: number;
  late: number;
}

const lineCount = sql<number>`(SELECT count(*)::int FROM stock_document_lines l WHERE l.document_id = ${D.id})`;

const SORTS: Record<TransferSort, { expr: SQL; dir: 'asc' | 'desc'; cast: string }> = {
  newest: { expr: sql`${D.createdAt}`, dir: 'desc', cast: 'timestamptz' },
  oldest: { expr: sql`${D.createdAt}`, dir: 'asc', cast: 'timestamptz' },
  sent: { expr: sql`coalesce(${D.shippedAt}, '-infinity'::timestamptz)`, dir: 'desc', cast: 'timestamptz' },
  longest: { expr: sql`CASE WHEN ${D.state} IN ('shipped', 'partly_received') THEN ${D.shippedAt} ELSE 'infinity'::timestamptz END`, dir: 'asc', cast: 'timestamptz' },
  products: { expr: lineCount, dir: 'desc', cast: 'int' },
};

/** A column's calendar day in the business's time zone, so a date filter means the day the business saw. */
const dayIn = (column: SQL, tz: string): SQL => sql`(${column} AT TIME ZONE ${tz})::date`;

function conditions(companyId: string, f: TransferFilter, me: string, tz: string): SQL[] {
  const c: (SQL | undefined)[] = [eq(D.companyId, companyId), eq(D.kind, 'transfer')];
  if (f.query !== '') {
    const like = `%${escapeLike(f.query)}%`;
    c.push(sql`(${D.number} ILIKE ${like} OR ${D.note} ILIKE ${like} OR EXISTS (SELECT 1 FROM stock_locations sl WHERE sl.id IN (${D.fromLocationId}, ${D.toLocationId}) AND (sl.code ILIKE ${like} OR sl.name ILIKE ${like})))`);
  }
  if (f.state !== '') c.push(eq(D.state, f.state));
  if (f.fromId !== '') c.push(eq(D.fromLocationId, f.fromId));
  if (f.toId !== '') c.push(eq(D.toLocationId, f.toId));
  if (f.productId !== '') c.push(sql`EXISTS (SELECT 1 FROM stock_document_lines l WHERE l.document_id = ${D.id} AND l.product_id = ${f.productId})`);
  if (f.raisedFrom !== '') c.push(sql`${dayIn(sql`${D.createdAt}`, tz)} >= ${f.raisedFrom}::date`);
  if (f.raisedTo !== '') c.push(sql`${dayIn(sql`${D.createdAt}`, tz)} <= ${f.raisedTo}::date`);
  if (f.sentFrom !== '') c.push(sql`${dayIn(sql`${D.shippedAt}`, tz)} >= ${f.sentFrom}::date`);
  if (f.sentTo !== '') c.push(sql`${dayIn(sql`${D.shippedAt}`, tz)} <= ${f.sentTo}::date`);
  if (f.receivedFrom !== '') c.push(sql`${dayIn(sql`${D.lastReceivedAt}`, tz)} >= ${f.receivedFrom}::date`);
  if (f.receivedTo !== '') c.push(sql`${dayIn(sql`${D.lastReceivedAt}`, tz)} <= ${f.receivedTo}::date`);
  if (f.waitingOnly) c.push(inArray(D.state, [...WAITING]));
  if (f.onItsWayOnly) c.push(inArray(D.state, [...ON_ITS_WAY]));
  if (f.lateOnly) c.push(inArray(D.state, [...ON_ITS_WAY]), sql`${D.shippedAt} < now() - make_interval(days => ${LATE_DAYS})`);
  if (f.mine) c.push(eq(D.createdBy, me));
  return c.filter((x): x is SQL => x !== undefined);
}

const locationName = (side: 'from' | 'to', field: 'code' | 'name') => sql<string>`coalesce((SELECT ${sql.raw(field)} FROM stock_locations WHERE id = ${side === 'from' ? D.fromLocationId : D.toLocationId}), '')`;

async function rowsOf(db: DrizzleDb, where: SQL[], sort: TransferSort, limit: number, after: { k: string; id: string } | null, now: Date) {
  const s = SORTS[sort];
  const keyset = after === null ? [] : [sql`(${s.expr}, ${D.id}::text) ${s.dir === 'desc' ? sql`<` : sql`>`} (${after.k}::${sql.raw(s.cast)}, ${after.id})`];
  const order = s.dir === 'desc' ? sql`${s.expr} DESC, ${D.id}::text DESC` : sql`${s.expr} ASC, ${D.id}::text ASC`;
  const found = await db
    .select({
      d: D,
      key: sql<string>`(${s.expr})::text`,
      lines: lineCount,
      fromCode: locationName('from', 'code'),
      fromName: locationName('from', 'name'),
      toCode: locationName('to', 'code'),
      toName: locationName('to', 'name'),
      by: users.name,
    })
    .from(D)
    .leftJoin(users, sql`${users.id}::text = ${D.createdBy}`)
    .where(and(...where, ...keyset))
    .orderBy(order)
    .limit(limit + 1);
  const page = found.slice(0, limit);
  const last = page.at(-1);
  const rows: TransferRow[] = page.map((x) => {
    const open = (ON_ITS_WAY as readonly string[]).includes(x.d.state) && x.d.shippedAt !== null;
    const days = open && x.d.shippedAt !== null ? Math.floor((now.getTime() - x.d.shippedAt.getTime()) / 86_400_000) : null;
    return {
      id: x.d.id,
      number: x.d.number,
      state: x.d.state,
      fromCode: x.fromCode,
      fromName: x.fromName,
      toCode: x.toCode,
      toName: x.toName,
      lines: x.lines,
      note: x.d.note,
      createdByName: x.by ?? x.d.createdBy,
      createdAt: x.d.createdAt.toISOString(),
      shippedAt: x.d.shippedAt === null ? null : x.d.shippedAt.toISOString(),
      lastReceivedAt: x.d.lastReceivedAt === null ? null : x.d.lastReceivedAt.toISOString(),
      daysOnItsWay: days,
      late: days !== null && days > LATE_DAYS,
    };
  });
  return { rows, next: found.length > limit && last !== undefined ? encodeCursor({ k: last.key, id: last.d.id }) : null };
}

export async function listTransfers(db: DrizzleDb, companyId: string, f: TransferFilter, me: string, tz: string, now: Date, cursor: string | null) {
  return await rowsOf(db, conditions(companyId, f, me, tz), f.sort, PAGE, cursor === null ? null : decodeCursor(cursor), now);
}

/** Everything the request matches, for a file; null when it is more than a file may hold (the person narrows the list first). */
export async function exportTransfers(db: DrizzleDb, companyId: string, f: TransferFilter, me: string, tz: string, now: Date): Promise<TransferRow[] | null> {
  const { rows, next } = await rowsOf(db, conditions(companyId, f, me, tz), f.sort, TRANSFER_EXPORT_MAX, null, now);
  return next === null ? rows : null;
}

/** The figures over everything the request matches, not only the page on screen. */
export async function transferTotals(db: DrizzleDb, companyId: string, f: TransferFilter, me: string, tz: string): Promise<TransferTotals> {
  const [row] = await db
    .select({
      count: sql<number>`count(*)::int`,
      waiting: sql<number>`(count(*) FILTER (WHERE ${D.state} IN ('requested', 'approved')))::int`,
      onItsWay: sql<number>`(count(*) FILTER (WHERE ${D.state} IN ('shipped', 'partly_received')))::int`,
      late: sql<number>`(count(*) FILTER (WHERE ${D.state} IN ('shipped', 'partly_received') AND ${D.shippedAt} < now() - make_interval(days => ${LATE_DAYS})))::int`,
    })
    .from(D)
    .where(and(...conditions(companyId, f, me, tz)));
  return { count: row?.count ?? 0, waiting: row?.waiting ?? 0, onItsWay: row?.onItsWay ?? 0, late: row?.late ?? 0 };
}
