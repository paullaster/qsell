import { and, eq, not, sql, type SQL } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { branches, customers, orders } from '@/server/db/drizzle/schema';
import { decodeCursor, encodeCursor, escapeLike } from '@/server/domains/lookups/request';
import { WEB_SHOP_ORDER } from '@/server/domains/orders/order-origin';
import type { SellingFilter, SellingSort } from '@/lib/selling-register';
import { baseSelect, rowOf, type RawRow, type SalesInvoiceRow } from './sales-invoice-service';

const PAGE = 30;

/** One sales order or credit sale in the register. */
export interface OrderRegisterRow {
  id: string;
  orderNumber: string;
  customerName: string;
  customerId: string | null;
  /** The number on the customer's card, when the order is for a customer on file. */
  customerNumber: string | null;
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

/** How each sort reads the orders: the day and time they were made, newest or oldest first. */
const SORTS: Record<SellingSort, { dir: 'asc' | 'desc' }> = { newest: { dir: 'desc' }, oldest: { dir: 'asc' } };

/** What the payment choices mean in the order's own payment states. */
const PAID_STATES = ['paid', 'reconciled'];
const PART_STATES = ['partially_paid'];
const UNPAID_STATES = ['unpaid', 'pending_verification'];
const list = (values: readonly string[]): SQL => sql.join(values.map((v) => sql`${v}`), sql`, `);

const hasTaxInvoice = sql`EXISTS (SELECT 1 FROM invoice_documents d WHERE d.order_id = ${orders.id} AND d.document_type = 'tax_invoice')`;
const invoiceNumberOf = sql<string | null>`(SELECT d.invoice_number FROM invoice_documents d WHERE d.order_id = ${orders.id} AND d.document_type = 'tax_invoice' ORDER BY d.created_at LIMIT 1)`;

/** Orders this person placed: the order's first stage records who placed it, so "mine" is read from there. */
const placedBy = (orderId: SQL, me: string): SQL =>
  sql`EXISTS (SELECT 1 FROM order_stage_events e WHERE e.order_id = ${orderId} AND e.stage = 'order_placed' AND e.actor_type = 'user' AND e.actor_id = ${me})`;

/** The conditions a request asks for. `zone` is the business time zone, so a day means the company's day; `me` is the person asking. */
function orderConditions(kind: OrderKind, f: SellingFilter, zone: string, me: string): SQL[] {
  const c: (SQL | undefined)[] = [eq(orders.salesModule, kind), kind === 'credit_sale' ? not(WEB_SHOP_ORDER) : undefined];
  if (f.who === 'mine') c.push(placedBy(sql`${orders.id}`, me));
  if (f.query !== '') {
    const like = `%${escapeLike(f.query)}%`;
    c.push(sql`(${orders.orderNumber} ILIKE ${like} OR ${orders.customerName} ILIKE ${like} OR ${orders.customerPhone} ILIKE ${like})`);
  }
  if (f.payment === 'paid') c.push(sql`${orders.paymentStatus} IN (${list(PAID_STATES)})`);
  if (f.payment === 'partly_paid') c.push(sql`${orders.paymentStatus} IN (${list(PART_STATES)})`);
  if (f.payment === 'unpaid') c.push(sql`${orders.paymentStatus} IN (${list(UNPAID_STATES)})`);
  if (f.approval === 'pending') c.push(sql`${orders.approvalStatus} = 'pending'`);
  if (f.approval === 'none') c.push(sql`${orders.approvalStatus} <> 'pending'`);
  if (f.invoiced === 'with') c.push(hasTaxInvoice);
  if (f.invoiced === 'without') c.push(sql`NOT ${hasTaxInvoice}`);
  if (f.from !== '') c.push(sql`(${orders.createdAt} AT TIME ZONE ${zone})::date >= ${f.from}::date`);
  if (f.to !== '') c.push(sql`(${orders.createdAt} AT TIME ZONE ${zone})::date <= ${f.to}::date`);
  return c.filter((x): x is SQL => x !== undefined);
}

async function orderRows(db: DrizzleDb, where: SQL[], sort: SellingSort, limit: number, after: { k: string; id: string } | null): Promise<{ rows: OrderRegisterRow[]; next: string | null }> {
  const s = SORTS[sort];
  const keyset = after === null ? [] : [sql`(${orders.createdAt}, ${orders.id}) ${s.dir === 'desc' ? sql`<` : sql`>`} (${after.k}::timestamptz, ${after.id})`];
  const order = s.dir === 'desc' ? sql`${orders.createdAt} DESC, ${orders.id} DESC` : sql`${orders.createdAt} ASC, ${orders.id} ASC`;
  const found = await db
    .select({
      id: orders.id,
      orderNumber: orders.orderNumber,
      customerName: orders.customerName,
      customerId: sql<string | null>`${orders.tradeCustomerId}::text`,
      customerNumber: customers.number,
      branch: branches.name,
      createdAt: sql<string>`${orders.createdAt}::text`,
      status: orders.status,
      paymentStatus: orders.paymentStatus,
      approvalStatus: orders.approvalStatus,
      total: orders.totalAmount,
      currency: orders.currency,
      invoiceNumber: invoiceNumberOf,
      key: sql<string>`${orders.createdAt}::text`,
    })
    .from(orders)
    .leftJoin(branches, eq(branches.id, orders.branchId))
    .leftJoin(customers, eq(customers.id, orders.tradeCustomerId))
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

/** One page of sales orders or credit sales. `cursor` is what the previous page returned; one that is not ours starts from the top. */
export async function listOrders(db: DrizzleDb, kind: OrderKind, f: SellingFilter, zone: string, me: string, cursor: string | null, pageSize = PAGE) {
  const after = cursor === null || cursor === '' ? null : decodeCursor(cursor);
  return await orderRows(db, orderConditions(kind, f, zone, me), f.sort, pageSize, after);
}

/** How many the request matches and what they come to (a line for each currency: money in different currencies is never added together). */
export interface RegisterTotals {
  count: number;
  byCurrency: { currency: string; total: number }[];
}

export async function orderTotals(db: DrizzleDb, kind: OrderKind, f: SellingFilter, zone: string, me: string): Promise<RegisterTotals> {
  const where = and(...orderConditions(kind, f, zone, me));
  const live = sql`${orders.status} NOT IN ('cancelled', 'failed')`;
  const rows = await db
    .select({
      currency: orders.currency,
      count: sql<number>`count(*)::int`,
      total: sql<string>`coalesce(sum(${orders.totalAmount}) FILTER (WHERE ${live}), 0)`,
    })
    .from(orders)
    .where(where)
    .groupBy(orders.currency)
    .orderBy(orders.currency);
  return {
    count: rows.reduce((n, r) => n + r.count, 0),
    byCurrency: rows.map((r) => ({ currency: r.currency, total: Number(r.total) })),
  };
}

// ── Invoices ────────────────────────────────────────────────────────────────────────────────

/** The invoice's money as the screen words it, worked out in the query so it can be asked for and counted. */
const payState = sql`CASE WHEN x.credited::numeric > 0 AND x.credited::numeric + 0.005 >= x.total_amount::numeric THEN 'credited'
  WHEN x.payment_status IN ('paid', 'reconciled') THEN 'paid' WHEN x.payment_status = 'partially_paid' THEN 'partly_paid' ELSE 'unpaid' END`;
/** How signing with KRA stands, in the filter's words: the latest event decides, and an invoice with none is not signed. */
const signState = sql`CASE WHEN x.signing_outcome = 'fail' THEN 'failed' WHEN x.signing_outcome = 'defer' THEN 'waiting'
  WHEN x.signing_outcome = 'sign' AND x.signing_event = 'transmission' THEN 'signed' WHEN x.signing_outcome = 'sign' THEN 'waiting' ELSE 'not_signed' END`;

function invoiceConditions(f: SellingFilter, zone: string, me: string): SQL[] {
  const c: SQL[] = [sql`x.document_type <> 'proforma'`];
  // An invoice is the person's own when they placed the order it is for.
  if (f.who === 'mine') c.push(placedBy(sql`x.order_id`, me));
  if (f.query !== '') {
    const like = `%${escapeLike(f.query)}%`;
    c.push(sql`(x.invoice_number ILIKE ${like} OR x.order_number ILIKE ${like} OR x.customer_name ILIKE ${like})`);
  }
  if (f.payment !== '') c.push(sql`${payState} = ${f.payment}`);
  if (f.signing !== '') c.push(sql`${signState} = ${f.signing}`);
  if (f.from !== '') c.push(sql`(x.key::timestamptz AT TIME ZONE ${zone})::date >= ${f.from}::date`);
  if (f.to !== '') c.push(sql`(x.key::timestamptz AT TIME ZONE ${zone})::date <= ${f.to}::date`);
  return c;
}

async function invoiceRows(db: DrizzleDb, where: SQL[], sort: SellingSort, limit: number, after: { k: string; id: string } | null): Promise<{ rows: SalesInvoiceRow[]; next: string | null }> {
  const dir = SORTS[sort].dir;
  const keyset = after === null ? [] : [sql`(x.key::timestamptz, x.id) ${dir === 'desc' ? sql`<` : sql`>`} (${after.k}::timestamptz, ${after.id})`];
  const order = dir === 'desc' ? sql`x.key::timestamptz DESC, x.id DESC` : sql`x.key::timestamptz ASC, x.id ASC`;
  const found = await db.execute<RawRow>(sql`
    SELECT x.* FROM (${baseSelect}) x
    WHERE ${sql.join([...where, ...keyset], sql` AND `)}
    ORDER BY ${order}
    LIMIT ${limit + 1}`);
  const all = [...found];
  const page = all.slice(0, limit);
  const last = page.at(-1);
  return { rows: page.map(rowOf), next: all.length > limit && last !== undefined ? encodeCursor({ k: last.key, id: last.id }) : null };
}

/** One page of sales invoices (the whole-order, part and delivery invoices; a proforma belongs to a quote). */
export async function listInvoices(db: DrizzleDb, f: SellingFilter, zone: string, me: string, cursor: string | null, pageSize = PAGE) {
  const after = cursor === null || cursor === '' ? null : decodeCursor(cursor);
  return await invoiceRows(db, invoiceConditions(f, zone, me), f.sort, pageSize, after);
}

export async function invoiceTotals(db: DrizzleDb, f: SellingFilter, zone: string, me: string): Promise<RegisterTotals> {
  const rows = await db.execute<{ currency: string; count: number; total: string }>(sql`
    SELECT x.currency, count(*)::int AS count, coalesce(sum(x.total_amount::numeric), 0)::text AS total
      FROM (${baseSelect}) x
     WHERE ${sql.join(invoiceConditions(f, zone, me), sql` AND `)}
     GROUP BY x.currency ORDER BY x.currency`);
  const all = [...rows];
  return {
    count: all.reduce((n, r) => n + r.count, 0),
    byCurrency: all.map((r) => ({ currency: r.currency, total: Number(r.total) })),
  };
}
