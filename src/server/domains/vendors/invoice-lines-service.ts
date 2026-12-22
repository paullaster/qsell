import { and, eq, sql, type SQL } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { supplierInvoices } from '@/server/db/drizzle/schema';
import { escapeLike } from '@/server/domains/lookups/request';
import type { ImportRow } from '@/lib/line-import';
import { VENDOR_EDITABLE, deliveryNoteRule } from '@/lib/supplier-invoice';
import type { AdvancePaymentService } from './advance-service';
import { advanceRoomOf, claimedBy, fillFromOrder, goodsRoomOf, netOf, orderPriceOf, refreshTotals, taxOf, type Tx } from './invoice-support';
import { ProfileError, type PortalActor } from './profile-service';

/** The most lines one call writes, the most rows one import call reads, and the most lines a step on many lines reaches: stated, and far above a real invoice. */
export const INVOICE_CALL_MAX = 500;
export const INVOICE_IMPORT_MAX = 2_000;
export const INVOICE_BULK_MAX = 50_000;

export type InvoiceSelector = { ids: string[] } | { query: string } | { all: true };

export interface InvoiceLineRow {
  /** The order line's id: a line of the invoice is an order line charged for. */
  id: string;
  no: number;
  description: string;
  sku: string;
  unit: string;
  orderPrice: string;
  taxRate: string;
  /** What arrived and is not on an invoice yet, and what the order still has open for an advance. */
  goodsRoom: string;
  advanceRoom: string;
  quantity: string;
  unitPrice: string;
  net: string;
  tax: string;
  total: string;
  findings: { level: 'blocked' | 'note'; text: string }[];
}

// A type, not an interface: the query runner asks for an index signature.
// eslint-disable-next-line @typescript-eslint/consistent-type-definitions
type Raw = {
  po_line_id: string;
  no: number;
  description: string;
  sku: string | null;
  unit: string;
  order_price: string;
  tax_rate: string;
  goods_room: string;
  advance_room: string;
  quantity: string;
  unit_price: string;
  net_amount: string;
  tax_amount: string;
};

const WRITERS = ['owner', 'finance'];
const QTY = /^\d{1,11}(\.\d{1,3})?$/;
const PRICE = /^\d{1,11}(\.\d{1,2})?$/;
const list = (items: readonly string[]): SQL => sql.join(items.map((i) => sql`${i}`), sql`, `);
const plain = (v: string): string => String(Number(v));
const round3 = (n: number): number => Math.round(n * 1000) / 1000;

/**
 * The lines of a vendor's invoice, built for invoices of ten thousand lines or more: they are read a page at a time with their room worked out
 * by the database, a changed line is saved on its own, a pasted list is taken in chunks, a step on many lines is one statement per chunk, and the
 * totals are summed by the database, never by drawing lines. The vendor and the invoice come from the session, never from the request.
 */
export class InvoiceLinesPortalService {
  constructor(
    private readonly db: DrizzleDb,
    private readonly advances: AdvancePaymentService,
  ) {}

  private async mine(tx: Tx | DrizzleDb, actor: PortalActor, id: string, lock = false) {
    const q = tx.select().from(supplierInvoices).where(and(eq(supplierInvoices.id, id), eq(supplierInvoices.vendorId, actor.vendorId)));
    const [row] = lock ? await q.for('update') : await q;
    if (row === undefined) throw new ProfileError('NOT_FOUND', 'That invoice does not exist.');
    // A draft a staff member is recording is the company's until it is recorded: the vendor cannot reach it, and a staff member reaches only what staff recorded.
    if (actor.staffId === undefined && row.enteredBy !== null && row.state === 'draft') throw new ProfileError('NOT_FOUND', 'That invoice does not exist.');
    if (actor.staffId !== undefined && row.enteredBy === null) throw new ProfileError('NOT_FOUND', 'That invoice does not exist.');
    return row;
  }

  private async draft(tx: Tx, actor: PortalActor, id: string) {
    if (!WRITERS.includes(actor.portalRole)) throw new ProfileError('NOT_ALLOWED', 'Only the owner or the finance person can prepare or send invoices.');
    const inv = await this.mine(tx, actor, id, true);
    if (!(VENDOR_EDITABLE as readonly string[]).includes(inv.state)) throw new ProfileError('LOCKED', 'This invoice has been sent and cannot be changed now. If it has not been opened yet you can take it back first.');
    return inv;
  }

  /** An invoice with no delivery note, on an order set up for an advance that has one approved, is charged against what the order has open. */
  private async advanceBasis(db: Tx | DrizzleDb, inv: { id: string; poId: string }): Promise<boolean> {
    const [po] = await db.execute<{ flagged: boolean; number: string | null; notes: number }>(sql`
      SELECT o.requires_advance_payment AS flagged, o.number, (SELECT count(*)::int FROM supplier_invoice_delivery_notes d WHERE d.invoice_id = ${inv.id}::uuid) AS notes
      FROM purchase_orders o WHERE o.id = ${inv.poId}::uuid`);
    if (po === undefined) return false;
    const cover = await this.advances.hasCover(inv.poId);
    return deliveryNoteRule({ deliveryNotes: po.notes, orders: [{ number: po.number ?? '', flagged: po.flagged, cover: cover.ok }] }).advance;
  }

  private roomOf(advance: boolean): SQL {
    return advance ? advanceRoomOf : goodsRoomOf;
  }

  /** The invoice's lines with their order line and what other invoices hold, as the start of a statement. */
  private from(inv: { id: string; poId: string }, advance: boolean, query: string): SQL {
    const q = query.trim();
    let narrow: SQL = sql``;
    if (q === '@over') narrow = sql` AND il.quantity > ${this.roomOf(advance)}`;
    else if (q === '@changed') narrow = sql` AND il.unit_price <> ${orderPriceOf}`;
    else if (q !== '') {
      const like = `%${escapeLike(q.slice(0, 80))}%`;
      narrow = sql` AND (il.description ILIKE ${like} OR il.unit ILIKE ${like} OR p.sku ILIKE ${like} OR p.stock_code ILIKE ${like})`;
    }
    return sql`FROM supplier_invoice_lines il JOIN purchase_order_lines l ON l.id = il.po_line_id LEFT JOIN products p ON p.id = l.product_id LEFT JOIN claimed c ON c.po_line_id = l.id WHERE il.invoice_id = ${inv.id}::uuid${narrow}`;
  }

  private where(inv: { id: string; poId: string }, advance: boolean, s: InvoiceSelector): SQL {
    if ('ids' in s) return sql`${this.from(inv, advance, '')} AND il.po_line_id IN (${list(s.ids.slice(0, INVOICE_CALL_MAX))})`;
    if ('query' in s) return this.from(inv, advance, s.query);
    return this.from(inv, advance, '');
  }

  private shape(raw: Raw[], advance: boolean): InvoiceLineRow[] {
    return raw.map((r) => {
      const room = Number(advance ? r.advance_room : r.goods_room);
      const quantity = Number(r.quantity);
      const findings: InvoiceLineRow['findings'] = [];
      if (round3(quantity) > room) {
        findings.push({ level: 'blocked', text: advance ? `Only ${String(room)} of this line is left to invoice.` : `Only ${String(room)} of this line have been received and not invoiced yet.` });
      }
      if (Number(r.unit_price) > Number(r.order_price)) findings.push({ level: 'note', text: `Your price is above the order price of ${r.order_price}.` });
      return {
        id: r.po_line_id, no: r.no, description: r.description, sku: r.sku ?? '', unit: r.unit, orderPrice: r.order_price, taxRate: plain(r.tax_rate),
        goodsRoom: plain(r.goods_room), advanceRoom: plain(r.advance_room), quantity: plain(r.quantity), unitPrice: r.unit_price,
        net: r.net_amount, tax: r.tax_amount, total: (Number(r.net_amount) + Number(r.tax_amount)).toFixed(2), findings,
      };
    });
  }

  /** One page of the invoice's lines, in the order they were put on it (the lines of a document keep their order). */
  async page(actor: PortalActor, id: string, q: { query: string; offset: number; limit: number }) {
    const inv = await this.mine(this.db, actor, id);
    const advance = await this.advanceBasis(this.db, inv);
    const cte = claimedBy(inv.poId, inv.id);
    const [counts] = await this.db.execute<{ everything: number; matching: number }>(sql`
      WITH ${cte} SELECT (SELECT count(*)::int FROM supplier_invoice_lines WHERE invoice_id = ${inv.id}::uuid) AS everything, count(*)::int AS matching ${this.from(inv, advance, q.query)}`);
    const raw = await this.db.execute<Raw>(sql`
      WITH ${cte}
      SELECT il.po_line_id, il.position AS no, il.description, p.sku, il.unit, ${orderPriceOf}::text AS order_price, il.tax_rate::text AS tax_rate,
        ${goodsRoomOf}::text AS goods_room, ${advanceRoomOf}::text AS advance_room, il.quantity::text AS quantity, il.unit_price::text AS unit_price, il.net_amount::text AS net_amount, il.tax_amount::text AS tax_amount
      ${this.from(inv, advance, q.query)} ORDER BY il.position LIMIT ${Math.min(Math.max(q.limit, 1), 200)} OFFSET ${Math.max(q.offset, 0)}`);
    return { rows: this.shape([...raw], advance), matching: counts?.matching ?? 0, count: counts?.everything ?? 0, total: inv.total };
  }

  /** What the invoice comes to and how many lines need a look, worked out by the database. */
  async summary(actor: PortalActor, id: string) {
    const inv = await this.mine(this.db, actor, id);
    const advance = await this.advanceBasis(this.db, inv);
    const [n] = await this.db.execute<{ lines: number; over: number }>(sql`
      WITH ${claimedBy(inv.poId, inv.id)}
      SELECT count(*)::int AS lines, count(*) FILTER (WHERE il.quantity > ${this.roomOf(advance)})::int AS over ${this.from(inv, advance, '')}`);
    const [open] = await this.db.execute<{ n: number }>(sql`
      WITH ${claimedBy(inv.poId, inv.id)}
      SELECT count(*)::int AS n FROM purchase_order_lines l LEFT JOIN claimed c ON c.po_line_id = l.id
      WHERE l.po_id = ${inv.poId}::uuid AND ${this.roomOf(advance)} > 0 AND NOT EXISTS (SELECT 1 FROM supplier_invoice_lines x WHERE x.invoice_id = ${inv.id}::uuid AND x.po_line_id = l.id)`);
    return { lines: n?.lines ?? 0, over: n?.over ?? 0, notOnIt: open?.n ?? 0, subtotal: inv.subtotal, tax: inv.taxTotal, total: inv.total, advance };
  }

  /** The order line ids a selector reaches. */
  private async reach(tx: Tx, inv: { id: string; poId: string }, advance: boolean, s: InvoiceSelector): Promise<string[]> {
    const rows = await tx.execute<{ id: string }>(sql`WITH ${claimedBy(inv.poId, inv.id)} SELECT il.po_line_id AS id ${this.where(inv, advance, s)} ORDER BY il.position LIMIT ${INVOICE_BULK_MAX}`);
    return [...rows].map((r) => r.id);
  }

  /** Writes a quantity and a price on lines already on the invoice, the amounts worked out in the statement. */
  private async setLines(tx: Tx, invoiceId: string, rows: { poLineId: string; quantity: string; unitPrice: string }[]): Promise<void> {
    if (rows.length === 0) return;
    const values = sql.join(rows.map((r) => sql`(${r.poLineId}::uuid, ${r.quantity}::numeric, ${r.unitPrice}::numeric)`), sql`, `);
    await tx.execute(sql`
      UPDATE supplier_invoice_lines il SET quantity = v.q, unit_price = v.p, net_amount = ${netOf(sql`v.q`, sql`v.p`)}, tax_amount = ${taxOf(sql`v.q`, sql`v.p`, sql`il.tax_rate`)}
      FROM (VALUES ${values}) AS v(po_line_id, q, p) WHERE il.invoice_id = ${invoiceId}::uuid AND il.po_line_id = v.po_line_id`);
  }

  /** Saves the lines of a page. A line that cannot be saved comes back named by its order line; the others are kept. */
  async save(actor: PortalActor, id: string, forms: { poLineId: string; quantity: string; unitPrice: string }[]) {
    if (forms.length === 0 || forms.length > INVOICE_CALL_MAX) throw new ProfileError('INVALID', `Send between 1 and ${INVOICE_CALL_MAX.toLocaleString('en-KE')} lines at a time.`);
    return await this.db.transaction(async (tx) => {
      const inv = await this.draft(tx, actor, id);
      const problems: { key: string; message: string }[] = [];
      const named = forms.map((f) => f.poLineId).filter((x) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x));
      const onIt = new Set(named.length === 0 ? [] : [...(await tx.execute<{ id: string }>(sql`SELECT po_line_id AS id FROM supplier_invoice_lines WHERE invoice_id = ${id}::uuid AND po_line_id IN (${list(named)})`))].map((r) => r.id));
      const keep: { poLineId: string; quantity: string; unitPrice: string }[] = [];
      for (const f of forms) {
        const quantity = f.quantity.trim();
        const price = f.unitPrice.trim();
        if (!onIt.has(f.poLineId)) problems.push({ key: f.poLineId, message: 'This line is not on the invoice.' });
        else if (!QTY.test(quantity) || Number(quantity) <= 0) problems.push({ key: f.poLineId, message: 'Enter a quantity above zero, with up to 3 decimals.' });
        else if (!PRICE.test(price)) problems.push({ key: f.poLineId, message: 'Enter the price per unit, with up to 2 decimals.' });
        else keep.push({ poLineId: f.poLineId, quantity, unitPrice: price });
      }
      await this.setLines(tx, inv.id, keep);
      const totals = await refreshTotals(tx, inv.id);
      return { problems, total: totals.total };
    });
  }

  /** A pasted list or a spreadsheet: item code, quantity and, if it differs from the order, price. The quantity and price are set on the line, which is added if it is not on the invoice. */
  async importRows(actor: PortalActor, id: string, rows: ImportRow[]) {
    if (rows.length === 0 || rows.length > INVOICE_IMPORT_MAX) throw new ProfileError('INVALID', `Send between 1 and ${INVOICE_IMPORT_MAX.toLocaleString('en-KE')} rows at a time.`);
    return await this.db.transaction(async (tx) => {
      const inv = await this.draft(tx, actor, id);
      const codes = [...new Set(rows.map((r) => r.code.trim().toLowerCase()).filter((c) => c !== '' && c.length <= 80))];
      const found = codes.length === 0 ? [] : await tx.execute<{ line_id: string; sku: string; stock_code: string; price: string }>(sql`
        SELECT l.id AS line_id, lower(p.sku) AS sku, lower(p.stock_code) AS stock_code, ${orderPriceOf}::text AS price FROM purchase_order_lines l JOIN products p ON p.id = l.product_id
        WHERE l.po_id = ${inv.poId}::uuid AND (lower(p.sku) IN (${list(codes)}) OR lower(p.stock_code) IN (${list(codes)}))`);
      const byCode = new Map<string, { id: string; price: string }[]>();
      for (const f of found) for (const k of new Set([f.sku, f.stock_code])) byCode.set(k, [...(byCode.get(k) ?? []), { id: f.line_id, price: f.price }]);
      const problems: { row: number; code: string; message: string }[] = [];
      const sums = new Map<string, { quantity: number; price: string }>();
      for (const r of rows) {
        const hits = byCode.get(r.code.trim().toLowerCase()) ?? [];
        if (hits.length === 0) problems.push({ row: r.row, code: r.code, message: 'This item is not on the order.' });
        else if (hits.length > 1) problems.push({ row: r.row, code: r.code, message: `This item is on ${String(hits.length)} lines of the order. Charge it on the line you mean.` });
        else if (!QTY.test(r.quantity.trim()) || Number(r.quantity) <= 0) problems.push({ row: r.row, code: r.code, message: 'Write the quantity to charge, like 12 or 2.5.' });
        else if (r.price.trim() !== '' && !PRICE.test(r.price.trim())) problems.push({ row: r.row, code: r.code, message: 'Write the price like 120 or 99.50.' });
        else {
          const line = hits[0];
          if (line === undefined) continue;
          const before = sums.get(line.id);
          sums.set(line.id, { quantity: (before?.quantity ?? 0) + Number(r.quantity), price: r.price.trim() === '' ? (before?.price ?? line.price) : r.price.trim() });
        }
      }
      const ids = [...sums.keys()];
      if (ids.length > 0) {
        const have = new Set([...(await tx.execute<{ id: string }>(sql`SELECT po_line_id AS id FROM supplier_invoice_lines WHERE invoice_id = ${id}::uuid AND po_line_id IN (${list(ids)})`))].map((r) => r.id));
        const fresh = ids.filter((x) => !have.has(x));
        if (fresh.length > 0) {
          const base = (await tx.execute<{ m: number }>(sql`SELECT COALESCE(MAX(position), 0)::int AS m FROM supplier_invoice_lines WHERE invoice_id = ${id}::uuid`))[0]?.m ?? 0;
          const values = sql.join(fresh.map((x, i) => {
            const s = sums.get(x);
            return sql`(${x}::uuid, ${base + i + 1}::int, ${String(s?.quantity ?? 0)}::numeric, ${s?.price ?? '0'}::numeric)`;
          }), sql`, `);
          await tx.execute(sql`
            INSERT INTO supplier_invoice_lines (invoice_id, position, po_line_id, description, unit, quantity, unit_price, tax_rate, net_amount, tax_amount)
            SELECT ${id}::uuid, v.pos, l.id, l.description, l.unit, v.q, v.p, l.tax_rate, ${netOf(sql`v.q`, sql`v.p`)}, ${taxOf(sql`v.q`, sql`v.p`, sql`l.tax_rate`)}
            FROM (VALUES ${values}) AS v(po_line_id, pos, q, p) JOIN purchase_order_lines l ON l.id = v.po_line_id`);
        }
        await this.setLines(tx, id, have.size === 0 ? [] : [...have].map((x) => ({ poLineId: x, quantity: String(sums.get(x)?.quantity ?? 0), unitPrice: sums.get(x)?.price ?? '0' })));
      }
      const totals = await refreshTotals(tx, id);
      return { added: sums.size, problems, total: totals.total };
    });
  }

  /** Puts on the invoice every line of the order with room that is not on it yet, at the order's price. */
  async addOpen(actor: PortalActor, id: string) {
    return await this.db.transaction(async (tx) => {
      const inv = await this.draft(tx, actor, id);
      const advance = await this.advanceBasis(tx, inv);
      const added = await fillFromOrder(tx, { invoiceId: inv.id, poId: inv.poId, basis: advance ? 'advance' : 'goods' });
      const totals = await refreshTotals(tx, inv.id);
      return { added, total: totals.total };
    });
  }

  /** A step on many lines at once: charge all that has room, or put the price back to the order's. Lines it cannot help are left as they were and counted. */
  async change(actor: PortalActor, id: string, s: InvoiceSelector, patch: { mode: 'all_room' | 'order_price' }) {
    return await this.db.transaction(async (tx) => {
      const inv = await this.draft(tx, actor, id);
      const advance = await this.advanceBasis(tx, inv);
      const ids = await this.reach(tx, inv, advance, s);
      let changed = 0;
      for (let at = 0; at < ids.length; at += 1000) {
        const chunk = ids.slice(at, at + 1000);
        const room = this.roomOf(advance);
        const set = patch.mode === 'all_room'
          ? sql`quantity = v.room, net_amount = ${netOf(sql`v.room`, sql`il.unit_price`)}, tax_amount = ${taxOf(sql`v.room`, sql`il.unit_price`, sql`il.tax_rate`)}`
          : sql`unit_price = v.price, net_amount = ${netOf(sql`il.quantity`, sql`v.price`)}, tax_amount = ${taxOf(sql`il.quantity`, sql`v.price`, sql`il.tax_rate`)}`;
        const done = await tx.execute<{ one: number }>(sql`
          WITH ${claimedBy(inv.poId, inv.id)},
          v AS (SELECT l.id AS po_line_id, ${room} AS room, ${orderPriceOf} AS price FROM purchase_order_lines l LEFT JOIN claimed c ON c.po_line_id = l.id WHERE l.id IN (${list(chunk)}))
          UPDATE supplier_invoice_lines il SET ${set} FROM v WHERE il.invoice_id = ${inv.id}::uuid AND il.po_line_id = v.po_line_id${patch.mode === 'all_room' ? sql` AND v.room > 0` : sql``} RETURNING 1 AS one`);
        changed += done.length;
      }
      const totals = await refreshTotals(tx, inv.id);
      return { changed, skipped: ids.length - changed, total: totals.total };
    });
  }

  /** Takes lines off the invoice: the ones ticked, the ones a search found, or all of them. */
  async remove(actor: PortalActor, id: string, s: InvoiceSelector) {
    return await this.db.transaction(async (tx) => {
      const inv = await this.draft(tx, actor, id);
      const advance = await this.advanceBasis(tx, inv);
      const ids = await this.reach(tx, inv, advance, s);
      for (let at = 0; at < ids.length; at += 1000) await tx.execute(sql`DELETE FROM supplier_invoice_lines WHERE invoice_id = ${inv.id}::uuid AND po_line_id IN (${list(ids.slice(at, at + 1000))})`);
      const totals = await refreshTotals(tx, inv.id);
      return { removed: ids.length, total: totals.total };
    });
  }
}
