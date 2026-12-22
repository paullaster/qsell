import { and, eq, inArray, sql, type SQL } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { purchaseOrders, supplierInvoices, users, vendors } from '@/server/db/drizzle/schema';
import { decodeCursor, encodeCursor, escapeLike } from '@/server/domains/lookups/request';
import { IN_QUEUE } from '@/lib/supplier-invoice';
import type { InvoiceFilter, InvoiceSort } from '@/lib/supplier-invoice-register';

const PAGE = 30;
/** The most rows one downloaded file holds; a longer list is narrowed first, never cut quietly. */
export const INVOICE_EXPORT_MAX = 20_000;

/** States that are over: nothing is owed on the paper any more, so it can not be past due. */
const FINISHED = ['posted', 'closed', 'rejected'];

export interface InvoiceRow {
  id: string;
  /** Our number, once the invoice was sent. */
  number: string | null;
  vendorInvoiceNo: string;
  /** The control unit (CU) invoice number printed on the vendor's invoice, when the vendor gave it. */
  cuInvoiceNo: string | null;
  state: string;
  vendorName: string;
  vendorNumber: string | null;
  orderNumber: string;
  currency: string;
  subtotal: number;
  tax: number;
  total: number;
  invoiceDate: string;
  dueDate: string | null;
  submittedAt: string | null;
  assignedTo: string | null;
  /** The staff member who recorded it for the vendor, when the vendor did not write it. */
  enteredBy: string | null;
  revision: number;
  pastDue: boolean;
  /** How many files the invoice has: the vendor's own invoice and each delivery note's copy. */
  files: number;
}

const stamp = sql`COALESCE(${supplierInvoices.submittedAt}, ${supplierInvoices.createdAt})`;
/** How each sort reads the table: what it orders by, which way, and the type its cursor value is turned back into. */
const SORTS: Record<InvoiceSort, { expr: SQL; dir: 'asc' | 'desc'; cast: string }> = {
  newest: { expr: stamp, dir: 'desc', cast: 'timestamptz' },
  oldest: { expr: stamp, dir: 'asc', cast: 'timestamptz' },
  largest: { expr: sql`${supplierInvoices.total}`, dir: 'desc', cast: 'numeric' },
  smallest: { expr: sql`${supplierInvoices.total}`, dir: 'asc', cast: 'numeric' },
  due: { expr: sql`coalesce(${supplierInvoices.dueDate}, '9999-12-31'::date)`, dir: 'asc', cast: 'date' },
  vendor: { expr: sql`lower(${vendors.legalName})`, dir: 'asc', cast: 'text' },
};

/** The conditions a request asks for, each tied to the company. `me` is the person asking; a draft is only ever shown to the person who wrote it. */
function conditions(companyId: string, f: InvoiceFilter, me: string): SQL[] {
  const c: SQL[] = [eq(supplierInvoices.companyId, companyId)];
  if (f.state === '') c.push(inArray(supplierInvoices.state, [...IN_QUEUE]));
  else if (f.state === 'draft') c.push(sql`${supplierInvoices.state} = 'draft' AND ${supplierInvoices.enteredBy} = ${me}`);
  else c.push(sql`${supplierInvoices.state} = ${f.state}`);
  if (f.query !== '') {
    const like = `%${escapeLike(f.query)}%`;
    c.push(sql`(${supplierInvoices.number} ILIKE ${like} OR ${supplierInvoices.vendorInvoiceNo} ILIKE ${like} OR ${supplierInvoices.etimsInvoiceNo} ILIKE ${like} OR ${vendors.legalName} ILIKE ${like} OR ${vendors.tradingName} ILIKE ${like} OR ${vendors.number} ILIKE ${like} OR ${purchaseOrders.number} ILIKE ${like})`);
  }
  if (f.vendorId !== '') c.push(eq(supplierInvoices.vendorId, f.vendorId));
  if (f.currency !== '') c.push(eq(supplierInvoices.currency, f.currency));
  if (f.dateFrom !== '') c.push(sql`${supplierInvoices.invoiceDate} >= ${f.dateFrom}::date`);
  if (f.dateTo !== '') c.push(sql`${supplierInvoices.invoiceDate} <= ${f.dateTo}::date`);
  if (f.minTotal !== '') c.push(sql`${supplierInvoices.total} >= ${f.minTotal}::numeric`);
  if (f.maxTotal !== '') c.push(sql`${supplierInvoices.total} <= ${f.maxTotal}::numeric`);
  if (f.mine) c.push(sql`${supplierInvoices.assignedTo} = ${me}`);
  if (f.recorded) c.push(sql`${supplierInvoices.enteredBy} IS NOT NULL`);
  return c;
}

const names = async (db: DrizzleDb, ids: readonly (string | null)[]): Promise<Map<string, string>> => {
  const clean = [...new Set(ids.filter((x): x is string => x !== null && /^[0-9a-f-]{36}$/i.test(x)))];
  if (clean.length === 0) return new Map();
  const rows = await db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, clean));
  return new Map(rows.map((r) => [r.id, r.name]));
};

async function rowsOf(db: DrizzleDb, where: SQL[], sort: InvoiceSort, limit: number, after: { k: string; id: string } | null, today: string): Promise<{ rows: InvoiceRow[]; next: string | null }> {
  const s = SORTS[sort];
  const keyset = after === null ? [] : [sql`(${s.expr}, ${supplierInvoices.id}::text) ${s.dir === 'desc' ? sql`<` : sql`>`} (${after.k}::${sql.raw(s.cast)}, ${after.id})`];
  const order = s.dir === 'desc' ? sql`${s.expr} DESC, ${supplierInvoices.id}::text DESC` : sql`${s.expr} ASC, ${supplierInvoices.id}::text ASC`;
  const found = await db
    .select({ i: supplierInvoices, files: sql<number>`((CASE WHEN ${supplierInvoices.invoiceFileId} IS NULL THEN 0 ELSE 1 END) + (SELECT count(*)::int FROM supplier_invoice_delivery_notes d WHERE d.invoice_id = ${supplierInvoices.id}))::int`, key: sql<string>`(${s.expr})::text`, vendor: vendors.legalName, vendorNumber: vendors.number, order: purchaseOrders.number })
    .from(supplierInvoices)
    .innerJoin(vendors, eq(vendors.id, supplierInvoices.vendorId))
    .innerJoin(purchaseOrders, eq(purchaseOrders.id, supplierInvoices.poId))
    .where(and(...where, ...keyset))
    .orderBy(order)
    .limit(limit + 1);
  const page = found.slice(0, limit);
  const who = await names(db, page.flatMap((x) => [x.i.assignedTo, x.i.enteredBy]));
  const last = page.at(-1);
  return {
    rows: page.map((x) => ({
      id: x.i.id,
      number: x.i.number,
      vendorInvoiceNo: x.i.vendorInvoiceNo,
      cuInvoiceNo: x.i.etimsInvoiceNo,
      state: x.i.state,
      vendorName: x.vendor,
      vendorNumber: x.vendorNumber,
      orderNumber: x.order ?? '',
      currency: x.i.currency,
      subtotal: Number(x.i.subtotal),
      tax: Number(x.i.taxTotal),
      total: Number(x.i.total),
      invoiceDate: x.i.invoiceDate,
      dueDate: x.i.dueDate,
      submittedAt: x.i.submittedAt?.toISOString() ?? null,
      assignedTo: x.i.assignedTo === null ? null : (who.get(x.i.assignedTo) ?? 'Someone'),
      enteredBy: x.i.enteredBy === null ? null : (who.get(x.i.enteredBy) ?? 'Someone'),
      revision: x.i.revision,
      pastDue: x.i.dueDate !== null && x.i.dueDate < today && !FINISHED.includes(x.i.state),
      files: x.files,
    })),
    next: found.length > limit && last !== undefined ? encodeCursor({ k: last.key, id: last.i.id }) : null,
  };
}

/** One page of the register. `cursor` is what the previous page returned; a cursor that is not ours starts from the top. */
export async function listSupplierInvoices(db: DrizzleDb, companyId: string, f: InvoiceFilter, me: string, today: string, cursor: string | null) {
  const after = cursor === null ? null : decodeCursor(cursor);
  return await rowsOf(db, conditions(companyId, f, me), f.sort, PAGE, after, today);
}

/** Everything the request matches, for a file. Null when it is more than a file may hold (the person narrows the list first). */
export async function exportSupplierInvoices(db: DrizzleDb, companyId: string, f: InvoiceFilter, me: string, today: string): Promise<InvoiceRow[] | null> {
  const { rows, next } = await rowsOf(db, conditions(companyId, f, me), f.sort, INVOICE_EXPORT_MAX, null, today);
  return next === null ? rows : null;
}

export interface InvoiceTotals {
  count: number;
  /** What the matching invoices come to, one line for each currency (money in different currencies is never added together). */
  byCurrency: { currency: string; total: number }[];
  notPickedUp: number;
  waitingForApproval: number;
  pastDue: number;
}

/** The figures over everything the request matches, not just the page on screen. */
export async function supplierInvoiceTotals(db: DrizzleDb, companyId: string, f: InvoiceFilter, me: string, today: string): Promise<InvoiceTotals> {
  const finished = sql.join(FINISHED.map((s) => sql`${s}`), sql`, `);
  const rows = await db
    .select({
      currency: supplierInvoices.currency,
      count: sql<number>`count(*)::int`,
      total: sql<string>`coalesce(sum(${supplierInvoices.total}), 0)`,
      notPicked: sql<number>`(count(*) FILTER (WHERE ${supplierInvoices.state} = 'submitted'))::int`,
      waiting: sql<number>`(count(*) FILTER (WHERE ${supplierInvoices.state} = 'pending_approval'))::int`,
      past: sql<number>`(count(*) FILTER (WHERE ${supplierInvoices.dueDate} < ${today}::date AND ${supplierInvoices.state} NOT IN (${finished})))::int`,
    })
    .from(supplierInvoices)
    .innerJoin(vendors, eq(vendors.id, supplierInvoices.vendorId))
    .innerJoin(purchaseOrders, eq(purchaseOrders.id, supplierInvoices.poId))
    .where(and(...conditions(companyId, f, me)))
    .groupBy(supplierInvoices.currency)
    .orderBy(supplierInvoices.currency);
  return {
    count: rows.reduce((n, r) => n + r.count, 0),
    byCurrency: rows.map((r) => ({ currency: r.currency, total: Number(r.total) })),
    notPickedUp: rows.reduce((n, r) => n + r.notPicked, 0),
    waitingForApproval: rows.reduce((n, r) => n + r.waiting, 0),
    pastDue: rows.reduce((n, r) => n + r.past, 0),
  };
}
