import { and, eq, inArray, ne, sql, type SQL } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { purchaseOrderLines, supplierInvoiceEvents, supplierInvoiceLineRgn, supplierInvoiceLines, supplierInvoices, vendorSettings, type SupplierInvoiceState } from '@/server/db/drizzle/schema';
import { DEFAULT_TOLERANCES, type Tolerances } from '@/lib/supplier-invoice';

export type Tx = Parameters<Parameters<DrizzleDb['transaction']>[0]>[0];
export interface Actor {
  type: 'user' | 'system' | 'job' | 'integration';
  id: string | null;
}

/** States in which an invoice has handed itself to our side and so holds a claim on the goods it names. */
export const CLAIMING: SupplierInvoiceState[] = ['submitted', 'received', 'rgn_linked', 'matched', 'pending_approval', 'approved'];
/** States in which staff have linked received goods to its lines, so those links hold the goods. */
export const LINK_HOLDING: SupplierInvoiceState[] = ['received', 'rgn_linked', 'matched', 'pending_approval', 'approved'];

export async function writeEvent(
  tx: Tx | DrizzleDb,
  actor: Actor,
  invoiceId: string,
  event: string,
  from: string | null,
  to: string | null,
  extra: { reason?: string | null; data?: Record<string, unknown> } = {},
): Promise<void> {
  await tx.insert(supplierInvoiceEvents).values({ invoiceId, event, fromState: from, toState: to, reasonText: extra.reason ?? null, data: extra.data ?? {}, actorType: actor.type, actorId: actor.id });
}

export async function tolerancesOf(db: Tx | DrizzleDb, companyId: string): Promise<Tolerances> {
  const [s] = await db.select().from(vendorSettings).where(eq(vendorSettings.companyId, companyId));
  if (s === undefined) return DEFAULT_TOLERANCES;
  return {
    quantityPercent: Number(s.invoiceQuantityTolerancePercent),
    pricePercent: Number(s.invoicePriceTolerancePercent),
    priceAmountCents: Math.round(Number(s.invoicePriceToleranceAmount) * 100),
  };
}

export interface PoLineRoom {
  poLineId: string;
  ordered: number;
  received: number;
  invoiced: number;
  /** What other invoices on our side already claim on this line. */
  claimed: number;
  /** Quantity still open to invoice against goods that arrived. */
  goodsRoom: number;
  /** Quantity still open to invoice against an advance (goods not needed). */
  advanceRoom: number;
}

const round = (n: number): number => Math.round(n * 1000) / 1000;

/** What each line of an order has room for, apart from one invoice (the one being worked on). */
export async function roomsFor(db: Tx | DrizzleDb, poId: string, exceptInvoiceId: string | null): Promise<Map<string, PoLineRoom>> {
  const lines = await db.select().from(purchaseOrderLines).where(eq(purchaseOrderLines.poId, poId));
  const claims = await db
    .select({ poLineId: supplierInvoiceLines.poLineId, q: sql<string>`COALESCE(SUM(${supplierInvoiceLines.quantity}), 0)::text` })
    .from(supplierInvoiceLines)
    .innerJoin(supplierInvoices, eq(supplierInvoices.id, supplierInvoiceLines.invoiceId))
    .where(and(eq(supplierInvoices.poId, poId), inArray(supplierInvoices.state, CLAIMING), exceptInvoiceId === null ? undefined : ne(supplierInvoices.id, exceptInvoiceId)))
    .groupBy(supplierInvoiceLines.poLineId);
  const claimed = new Map(claims.map((c) => [c.poLineId, Number(c.q)]));
  const out = new Map<string, PoLineRoom>();
  for (const l of lines) {
    const ordered = Number(l.quantity) - Number(l.cancelledQuantity);
    const taken = claimed.get(l.id) ?? 0;
    out.set(l.id, {
      poLineId: l.id,
      ordered: round(ordered),
      received: Number(l.receivedQuantity),
      invoiced: Number(l.invoicedQuantity),
      claimed: round(taken),
      goodsRoom: Math.max(0, round(Number(l.receivedQuantity) - Number(l.invoicedQuantity) - taken)),
      advanceRoom: Math.max(0, round(ordered - Number(l.invoicedQuantity) - taken)),
    });
  }
  return out;
}

/** What other invoices in process already hold of each received goods line (their stage 1 links). */
export async function heldByOthers(db: Tx | DrizzleDb, rgnLineIds: readonly string[], exceptInvoiceId: string): Promise<Map<string, number>> {
  if (rgnLineIds.length === 0) return new Map();
  const rows = await db
    .select({ rgnLineId: supplierInvoiceLineRgn.rgnLineId, q: sql<string>`COALESCE(SUM(${supplierInvoiceLineRgn.quantity}), 0)::text` })
    .from(supplierInvoiceLineRgn)
    .innerJoin(supplierInvoiceLines, eq(supplierInvoiceLines.id, supplierInvoiceLineRgn.invoiceLineId))
    .innerJoin(supplierInvoices, eq(supplierInvoices.id, supplierInvoiceLines.invoiceId))
    .where(and(inArray(supplierInvoiceLineRgn.rgnLineId, [...rgnLineIds]), inArray(supplierInvoices.state, LINK_HOLDING), ne(supplierInvoices.id, exceptInvoiceId)))
    .groupBy(supplierInvoiceLineRgn.rgnLineId);
  return new Map(rows.map((r) => [r.rgnLineId, Number(r.q)]));
}

/** The amounts of a line in money, worked out the way the screens and `lineAmounts` do: the price in cents times the quantity, then the tax on that. */
export const netOf = (qty: SQL, price: SQL): SQL => sql`ROUND(ROUND(${price} * 100) * ${qty}) / 100`;
export const taxOf = (qty: SQL, price: SQL, rate: SQL): SQL => sql`ROUND(ROUND(ROUND(${price} * 100) * ${qty}) * ${rate} / 100) / 100`;

const states = (): SQL => sql.join(CLAIMING.map((s) => sql`${s}`), sql`, `);

/** What other invoices in process already hold of each line of the order, as a named query to put in front of a statement. */
export const claimedBy = (poId: string, exceptInvoiceId: string): SQL => sql`claimed AS (
  SELECT x.po_line_id, SUM(x.quantity) AS q FROM supplier_invoice_lines x JOIN supplier_invoices s ON s.id = x.invoice_id
  WHERE s.po_id = ${poId}::uuid AND s.id <> ${exceptInvoiceId}::uuid AND s.state IN (${states()}) GROUP BY x.po_line_id)`;

/** Room on an order line, in the same words as `roomsFor`: what arrived and is not invoiced, and what the order still has open for an advance. */
export const goodsRoomOf: SQL = sql`GREATEST(0, l.received_quantity - l.invoiced_quantity - COALESCE(c.q, 0))`;
export const advanceRoomOf: SQL = sql`GREATEST(0, l.quantity - l.cancelled_quantity - l.invoiced_quantity - COALESCE(c.q, 0))`;
/** The price on the order after its discount, to the cent. */
export const orderPriceOf: SQL = sql`ROUND(l.unit_price * (1 - l.discount_percent / 100), 2)`;

/** Works the invoice's own totals out again from its lines, in one statement, whatever the number of lines. */
export async function refreshTotals(db: Tx | DrizzleDb, invoiceId: string): Promise<{ subtotal: string; taxTotal: string; total: string }> {
  const [r] = await db.execute<{ subtotal: string; tax_total: string; total: string }>(sql`
    UPDATE supplier_invoices i SET subtotal = t.n, tax_total = t.x, total = t.n + t.x, updated_at = now()
    FROM (SELECT COALESCE(SUM(net_amount), 0) AS n, COALESCE(SUM(tax_amount), 0) AS x FROM supplier_invoice_lines WHERE invoice_id = ${invoiceId}::uuid) t
    WHERE i.id = ${invoiceId}::uuid RETURNING i.subtotal::text AS subtotal, i.tax_total::text AS tax_total, i.total::text AS total`);
  return { subtotal: r?.subtotal ?? '0.00', taxTotal: r?.tax_total ?? '0.00', total: r?.total ?? '0.00' };
}

/**
 * Puts on an invoice every line of its order that has room and is not on it yet, at the order's price, in one statement: ten thousand lines
 * are one insert, never a list of values. `goods` takes what arrived and is not yet invoiced; `advance` takes what the order still has open.
 */
export async function fillFromOrder(db: Tx | DrizzleDb, input: { invoiceId: string; poId: string; basis: 'goods' | 'advance' }): Promise<number> {
  const room = input.basis === 'goods' ? goodsRoomOf : advanceRoomOf;
  const added = await db.execute<{ one: number }>(sql`
    WITH ${claimedBy(input.poId, input.invoiceId)},
    cand AS (
      SELECT l.id, l.position AS lp, l.description, l.unit, l.tax_rate, ${orderPriceOf} AS price, ${room} AS room
      FROM purchase_order_lines l LEFT JOIN claimed c ON c.po_line_id = l.id
      WHERE l.po_id = ${input.poId}::uuid AND NOT EXISTS (SELECT 1 FROM supplier_invoice_lines x WHERE x.invoice_id = ${input.invoiceId}::uuid AND x.po_line_id = l.id)
    )
    INSERT INTO supplier_invoice_lines (invoice_id, position, po_line_id, description, unit, quantity, unit_price, tax_rate, net_amount, tax_amount)
    SELECT ${input.invoiceId}::uuid, (SELECT COALESCE(MAX(position), 0) FROM supplier_invoice_lines WHERE invoice_id = ${input.invoiceId}::uuid) + ROW_NUMBER() OVER (ORDER BY lp, id),
      id, description, unit, room, price, tax_rate, ${netOf(sql`room`, sql`price`)}, ${taxOf(sql`room`, sql`price`, sql`tax_rate`)}
    FROM cand WHERE room > 0 RETURNING 1 AS one`);
  return added.length;
}
