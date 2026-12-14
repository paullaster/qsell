import { and, eq, not, sql, type SQL } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { branches, orders } from '@/server/db/drizzle/schema';
import { decodeCursor, encodeCursor, escapeLike } from '@/server/domains/lookups/request';
import { WEB_SHOP_ORDER } from '@/server/domains/orders/order-origin';
import type { SellingFilter, SellingSort } from '@/lib/selling-register';
import { baseSelect, rowOf, type RawRow, type SalesInvoiceRow } from './sales-invoice-service';

const PAGE = 30;
/** The most rows one downloaded file holds; a longer list is narrowed first, never cut quietly. */
export const SELLING_EXPORT_MAX = 20_000;

/** One sales order or credit sale in the register. */
export interface OrderRegisterRow {
  id: string;
  orderNumber: string;
  customerName: string;
  customerId: string | null;
  branch: string | null;
  createdAt: string;
  status: string;
  paymentStatus: string;
  approvalStatus: string;
  total: number;
  currency: string;
  /** The tax invoice's number, when the order has one. */
  invoiceNumber: string | null;
}

export type OrderKind = 'sales_order' | 'credit_sale';

/** How each sort reads the orders: what it orders by, which way, and the type its cursor value is turned back into. */
const SORTS: Record<SellingSort, { expr: SQL; dir: 'asc' | 'desc'; cast: string }> = {
  newest: { expr: sql`${orders.createdAt}`, dir: 'desc', cast: 'timestamptz' },
  oldest: { expr: sql`${orders.createdAt}`, dir: 'asc', cast: 'timestamptz' },
  largest: { expr: sql`${orders.totalAmount}`, dir: 'desc', cast: 'numeric' },
  smallest: { expr: sql`${orders.totalAmount}`, dir: 'asc', cast: 'numeric' },
  customer: { expr: sql`lower(${orders.customerName})`, dir: 'asc', cast: 'text' },
};

/** What the payment choices mean in the order's own payment states. */
const PAID_STATES = ['paid', 'reconciled'];
const PART_STATES = ['partially_paid'];
const UNPAID_STATES = ['unpaid', 'pending_verification'];
const list = (values: readonly string[]): SQL => sql.join(values.map((v) => sql`${v}`), sql`, `);

const hasTaxInvoice = sql`EXISTS (SELECT 1 FROM invoice_documents d WHERE d.order_id = ${orders.id} AND d.document_type = 'tax_invoice')`;
const invoiceNumberOf = sql<string | null>`(SELECT d.invoice_number FROM invoice_documents d WHERE d.order_id = ${orders.id} AND d.document_type = 'tax_invoice' ORDER BY d.created_at LIMIT 1)`;

/** The conditions a request asks for, each tied to what the register lists. `zone` is the business time zone, so a day means the company's day. */
function orderConditions(kind: OrderKind, f: SellingFilter, zone: string): SQL[] {
  const c: (SQL | undefined)[] = [eq(orders.salesModule, kind), kind === 'credit_sale' ? not(WEB_SHOP_ORDER) : undefined];
  if (f.query !== '') {
    const like = `%${escapeLike(f.query)}%`;
    c.push(sql`(${orders.orderNumber} ILIKE ${like} OR ${orders.customerName} ILIKE ${like} OR ${orders.customerPhone} ILIKE ${like})`);
  }
  if (f.status !== '') c.push(eq(orders.status, f.status));
  if (f.payment === 'paid') c.push(sql`${orders.paymentStatus} IN (${list(PAID_STATES)})`);
  if (f.payment === 'partly_paid') c.push(sql`${orders.paymentStatus} IN (${list(PART_STATES)})`);
  if (f.payment === 'unpaid') c.push(sql`${orders.paymentStatus} IN (${list(UNPAID_STATES)})`);
  if (f.approval === 'pending') c.push(sql`${orders.approvalStatus} = 'pending'`);
  if (f.approval === 'none') c.push(sql`${orders.approvalStatus} <> 'pending'`);
  if (f.invoiced === 'with') c.push(hasTaxInvoice);
  if (f.invoiced === 'without') c.push(sql`NOT ${hasTaxInvoice}`);
  if (f.customerId !== '') c.push(sql`${orders.tradeCustomerId} = ${f.customerId}::uuid`);
  if (f.branchId !== '') c.push(sql`${orders.branchId} = ${f.branchId}::uuid`);
  if (f.currency !== '') c.push(eq(orders.currency, f.currency));
  if (f.from !== '') c.push(sql`(${orders.createdAt} AT TIME ZONE ${zone})::date >= ${f.from}::date`);
  if (f.to !== '') c.push(sql`(${orders.createdAt} AT TIME ZONE ${zone})::date <= ${f.to}::date`);
  if (f.minTotal !== '') c.push(sql`${orders.totalAmount} >= ${f.minTotal}::numeric`);
  if (f.maxTotal !== '') c.push(sql`${orders.totalAmount} <= ${f.maxTotal}::numeric`);
  return c.filter((x): x is SQL => x !== undefined);
}

async function orderRows(db: DrizzleDb, where: SQL[], sort: SellingSort, limit: number, after: { k: string; id: string } | null): Promise<{ rows: OrderRegisterRow[]; next: string | null }> {
  const s = SORTS[sort];
  const keyset = after === null ? [] : [sql`(${s.expr}, ${orders.id}) ${s.dir === 'desc' ? sql`<` : sql`>`} (${after.k}::${sql.raw(s.cast)}, ${after.id})`];
  const order = s.dir === 'desc' ? sql`${s.expr} DESC, ${orders.id} DESC` : sql`${s.expr} ASC, ${orders.id} ASC`;
  const found = await db
    .select({
      id: orders.id,
      orderNumber: orders.orderNumber,
      customerName: orders.customerName,
      customerId: sql<string | null>`${orders.tradeCustomerId}::text`,
      branch: branches.name,
      createdAt: sql<string>`${orders.createdAt}::text`,
      status: orders.status,
      paymentStatus: orders.paymentStatus,
      approvalStatus: orders.approvalStatus,
      total: orders.totalAmount,
      currency: orders.currency,
      invoiceNumber: invoiceNumberOf,
      key: sql<string>`(${s.expr})::text`,
    })
    .from(orders)
    .leftJoin(branches, eq(branches.id, orders.branchId))
    .where(and(...where, ...keyset))
    .orderBy(order)
    .limit(limit + 1);
  const page = found.slice(0, limit);
  const last = page.at(-1);
  return {
    rows: page.map(({ key: _key, total, ...r }) => ({ ...r, total: Number(total) })),
    next: found.length > limit && last !== undefined ? encodeCursor({ k: last.key, id: last.id }) : null,
  };
}

/** One page of the register of sales orders or credit sales. `cursor` is what the previous page returned; one that is not ours starts from the top. */
export async function listOrders(db: DrizzleDb, kind: OrderKind, f: SellingFilter, zone: string, cursor: string | null, pageSize = PAGE) {
  const after = cursor === null || cursor === '' ? null : decodeCursor(cursor);
  return await orderRows(db, orderConditions(kind, f, zone), f.sort, pageSize, after);
}

/** Everything the request matches, for a file. Null when it is more than a file may hold (the person narrows the list first). */
export async function exportOrders(db: DrizzleDb, kind: OrderKind, f: SellingFilter, zone: string): Promise<OrderRegisterRow[] | null> {
  const { rows, next } = await orderRows(db, orderConditions(kind, f, zone), f.sort, SELLING_EXPORT_MAX, null);
  return next === null ? rows : null;
}

/** The figures over the whole list a request matches, not only the page on screen. */
export interface RegisterTotals {
  count: number;
  /** What the matching documents come to, a line for each currency (money in different currencies is never added together). */
  byCurrency: { currency: string; total: number; unpaid: number }[];
  /** Orders: waiting for approval. Invoices: signing failed. */
  attention: number;
  /** Orders: with no tax invoice yet. Invoices: not signed with KRA yet. */
  open: number;
}

export async function orderTotals(db: DrizzleDb, kind: OrderKind, f: SellingFilter, zone: string): Promise<RegisterTotals> {
  const where = and(...orderConditions(kind, f, zone));
  const live = sql`${orders.status} NOT IN ('cancelled', 'failed')`;
  const rows = await db
    .select({
      currency: orders.currency,
      count: sql<number>`count(*)::int`,
      total: sql<string>`coalesce(sum(${orders.totalAmount}) FILTER (WHERE ${live}), 0)`,
      unpaid: sql<string>`coalesce(sum(${orders.totalAmount}) FILTER (WHERE ${live} AND ${orders.paymentStatus} IN (${list([...UNPAID_STATES, ...PART_STATES])})), 0)`,
      waiting: sql<number>`(count(*) FILTER (WHERE ${orders.approvalStatus} = 'pending'))::int`,
      uninvoiced: sql<number>`(count(*) FILTER (WHERE ${live} AND NOT ${hasTaxInvoice} AND ${orders.approvalStatus} NOT IN ('pending', 'rejected', 'draft')))::int`,
    })
    .from(orders)
    .where(where)
    .groupBy(orders.currency)
    .orderBy(orders.currency);
  return {
    count: rows.reduce((n, r) => n + r.count, 0),
    byCurrency: rows.map((r) => ({ currency: r.currency, total: Number(r.total), unpaid: Number(r.unpaid) })),
    attention: rows.reduce((n, r) => n + r.waiting, 0),
    open: rows.reduce((n, r) => n + r.uninvoiced, 0),
  };
}

// ── Invoices ────────────────────────────────────────────────────────────────────────────────

/** The invoice's money as the screen words it, worked out in the query so it can be asked for and counted. */
const payState = sql`CASE WHEN x.credited::numeric > 0 AND x.credited::numeric + 0.005 >= x.total_amount::numeric THEN 'credited'
  WHEN x.payment_status IN ('paid', 'reconciled') THEN 'paid' WHEN x.payment_status = 'partially_paid' THEN 'partly_paid' ELSE 'unpaid' END`;
/** How signing with KRA stands, in the filter's words: the latest event decides, and an invoice with none is not signed. */
const signState = sql`CASE WHEN x.signing_outcome = 'fail' THEN 'failed' WHEN x.signing_outcome = 'defer' THEN 'waiting'
  WHEN x.signing_outcome = 'sign' AND x.signing_event = 'transmission' THEN 'signed' WHEN x.signing_outcome = 'sign' THEN 'waiting' ELSE 'not_signed' END`;

const INVOICE_SORTS: Record<SellingSort, { expr: SQL; dir: 'asc' | 'desc'; cast: string }> = {
  newest: { expr: sql`x.key::timestamptz`, dir: 'desc', cast: 'timestamptz' },
  oldest: { expr: sql`x.key::timestamptz`, dir: 'asc', cast: 'timestamptz' },
  largest: { expr: sql`x.total_amount::numeric`, dir: 'desc', cast: 'numeric' },
  smallest: { expr: sql`x.total_amount::numeric`, dir: 'asc', cast: 'numeric' },
  customer: { expr: sql`lower(x.customer_name)`, dir: 'asc', cast: 'text' },
};

function invoiceConditions(f: SellingFilter, zone: string): SQL[] {
  const c: SQL[] = [sql`x.document_type <> 'proforma'`];
  if (f.query !== '') {
    const like = `%${escapeLike(f.query)}%`;
    c.push(sql`(x.invoice_number ILIKE ${like} OR x.order_number ILIKE ${like} OR x.customer_name ILIKE ${like})`);
  }
  if (f.kind !== '') c.push(sql`x.document_type = ${f.kind}`);
  if (f.payment !== '') c.push(sql`${payState} = ${f.payment}`);
  if (f.signing !== '') c.push(sql`${signState} = ${f.signing}`);
  if (f.customerId !== '') c.push(sql`x.customer_id = ${f.customerId}`);
  if (f.branchId !== '') c.push(sql`x.branch_id = ${f.branchId}`);
  if (f.currency !== '') c.push(sql`x.currency = ${f.currency}`);
  if (f.from !== '') c.push(sql`(x.key::timestamptz AT TIME ZONE ${zone})::date >= ${f.from}::date`);
  if (f.to !== '') c.push(sql`(x.key::timestamptz AT TIME ZONE ${zone})::date <= ${f.to}::date`);
  if (f.minTotal !== '') c.push(sql`x.total_amount::numeric >= ${f.minTotal}::numeric`);
  if (f.maxTotal !== '') c.push(sql`x.total_amount::numeric <= ${f.maxTotal}::numeric`);
  return c;
}

async function invoiceRows(db: DrizzleDb, where: SQL[], sort: SellingSort, limit: number, after: { k: string; id: string } | null): Promise<{ rows: SalesInvoiceRow[]; next: string | null }> {
  const s = INVOICE_SORTS[sort];
  const keyset = after === null ? [] : [sql`(${s.expr}, x.id) ${s.dir === 'desc' ? sql`<` : sql`>`} (${after.k}::${sql.raw(s.cast)}, ${after.id})`];
  const order = s.dir === 'desc' ? sql`${s.expr} DESC, x.id DESC` : sql`${s.expr} ASC, x.id ASC`;
  const found = await db.execute<RawRow & { sort_key: string }>(sql`
    SELECT x.*, (${s.expr})::text AS sort_key FROM (${baseSelect}) x
    WHERE ${sql.join([...where, ...keyset], sql` AND `)}
    ORDER BY ${order}
    LIMIT ${limit + 1}`);
  const all = [...found];
  const page = all.slice(0, limit);
  const last = page.at(-1);
  return { rows: page.map(rowOf), next: all.length > limit && last !== undefined ? encodeCursor({ k: last.sort_key, id: last.id }) : null };
}

/** One page of the register of sales invoices (the whole-order, part and delivery invoices; a proforma belongs to a quote). */
export async function listInvoices(db: DrizzleDb, f: SellingFilter, zone: string, cursor: string | null, pageSize = PAGE) {
  const after = cursor === null || cursor === '' ? null : decodeCursor(cursor);
  return await invoiceRows(db, invoiceConditions(f, zone), f.sort, pageSize, after);
}

export async function exportInvoices(db: DrizzleDb, f: SellingFilter, zone: string): Promise<SalesInvoiceRow[] | null> {
  const { rows, next } = await invoiceRows(db, invoiceConditions(f, zone), f.sort, SELLING_EXPORT_MAX, null);
  return next === null ? rows : null;
}

export async function invoiceTotals(db: DrizzleDb, f: SellingFilter, zone: string): Promise<RegisterTotals> {
  const rows = await db.execute<{ currency: string; count: number; total: string; unpaid: string; failed: number; unsigned: number }>(sql`
    SELECT x.currency, count(*)::int AS count,
           coalesce(sum(x.total_amount::numeric), 0)::text AS total,
           coalesce(sum(x.total_amount::numeric - x.credited::numeric) FILTER (WHERE ${payState} IN ('unpaid', 'partly_paid')), 0)::text AS unpaid,
           (count(*) FILTER (WHERE ${signState} = 'failed'))::int AS failed,
           (count(*) FILTER (WHERE ${signState} IN ('waiting', 'not_signed')))::int AS unsigned
      FROM (${baseSelect}) x
     WHERE ${sql.join(invoiceConditions(f, zone), sql` AND `)}
     GROUP BY x.currency ORDER BY x.currency`);
  const all = [...rows];
  return {
    count: all.reduce((n, r) => n + r.count, 0),
    byCurrency: all.map((r) => ({ currency: r.currency, total: Number(r.total), unpaid: Number(r.unpaid) })),
    attention: all.reduce((n, r) => n + r.failed, 0),
    open: all.reduce((n, r) => n + r.unsigned, 0),
  };
}
