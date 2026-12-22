import { and, eq, sql, type SQL } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { glAccounts, supplierInvoices, type SupplierInvoiceRow, type SupplierInvoiceState } from '@/server/db/drizzle/schema';
import { escapeLike } from '@/server/domains/lookups/request';
import type { ImportRow } from '@/lib/line-import';
import { has } from '@/lib/values';
import { FinanceError, type FinanceContext } from '@/server/domains/finance/errors';
import { LINK_HOLDING, writeEvent, type Tx } from './invoice-support';

/** The most lines one call writes, the most rows one import reads, and the most lines a step on many lines reaches: stated, and far above a real invoice. */
export const PROCESS_CALL_MAX = 500;
export const PROCESS_IMPORT_MAX = 2_000;
export const PROCESS_BULK_MAX = 50_000;

export type ProcessSelector = { ids: string[] } | { query: string } | { all: true };

/** The states in which goods can be linked: after pick-up, until the invoice is sent for approval. */
const LINKABLE: SupplierInvoiceState[] = ['received', 'rgn_linked', 'matched'];

export interface ProcessingRow {
  /** The invoice line's id. */
  id: string;
  no: number;
  poLineId: string;
  description: string;
  sku: string;
  unit: string;
  quantity: string;
  unitPrice: string;
  orderPrice: string;
  taxRate: string;
  net: string;
  tax: string;
  total: string;
  /** A stock item is booked to stock; any other line is booked to an account chosen here. */
  stock: boolean;
  /** What is linked to received goods now, and what received goods still have free for this invoice. */
  linked: string;
  free: string;
  accountId: string;
  accountLabel: string;
  /** The posted received goods notes that accepted this line, oldest first, with the vendor's delivery note number on each. */
  receipts: { rgnId: string; rgnNumber: string; noteNo: string; delivered: string; rejected: string; accepted: string; returned: string; invoiced: string; linked: string }[];
  /** Everything received for the order line, over all the received goods notes: what the goods say, beside what the invoice charges. */
  received: { delivered: string; rejected: string; accepted: string; returned: string; invoiced: string };
  /** Null until the line has been checked. */
  match: { status: 'ok' | 'exception'; problems: string[] } | null;
  findings: { level: 'blocked' | 'note'; text: string }[];
}

// A type, not an interface: the query runner asks for an index signature.
// eslint-disable-next-line @typescript-eslint/consistent-type-definitions
type Raw = {
  id: string;
  no: number;
  po_line_id: string;
  description: string;
  sku: string | null;
  unit: string;
  quantity: string;
  unit_price: string;
  order_price: string;
  tax_rate: string;
  net_amount: string;
  tax_amount: string;
  stock: boolean;
  linked: string;
  free: string;
  account_id: string | null;
  account_label: string | null;
  m_status: 'ok' | 'exception' | null;
  m_problems: string[] | null;
  receipts: { rgnId: string; number: string | null; noteNo: string; delivered: string; rejected: string; accepted: string; returned: string; invoiced: string; linked: string }[];
  totals: { delivered: string; rejected: string; accepted: string; returned: string; invoiced: string };
};

const QTY = /^\d{1,11}(\.\d{1,3})?$/;
const list = (items: readonly string[]): SQL => sql.join(items.map((i) => sql`${i}`), sql`, `);
const plain = (v: string): string => String(Number(v));
const holding = (): SQL => sql.join(LINK_HOLDING.map((s) => sql`${s}`), sql`, `);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Staff processing of a supplier invoice, built for invoices of ten thousand lines or more: the lines come a page at a time with their free goods, their
 * link and their check worked out by the database; linking the goods that arrived (oldest delivery first) is one statement for every line it reaches; and
 * a changed link clears only the check of the lines it changed, so a correction never throws away the rest of the check.
 */
export class InvoiceProcessingService {
  constructor(private readonly db: DrizzleDb) {}

  private async invoice(db: Tx | DrizzleDb, ctx: FinanceContext, id: string, lock = false): Promise<SupplierInvoiceRow> {
    const q = db.select().from(supplierInvoices).where(and(eq(supplierInvoices.companyId, ctx.companyId), eq(supplierInvoices.id, id)));
    const [row] = lock ? await q.for('update') : await q;
    if (row === undefined || row.state === 'draft') throw new FinanceError('NOT_FOUND', 'That invoice does not exist.');
    return row;
  }

  private async linkable(tx: Tx, ctx: FinanceContext, id: string): Promise<SupplierInvoiceRow> {
    const inv = await this.invoice(tx, ctx, id, true);
    if (!LINKABLE.includes(inv.state)) throw new FinanceError('WRONG_STATE', inv.state === 'submitted' ? 'Pick the invoice up first.' : 'Links can no longer be changed at this stage. Send the invoice back, or return it to the vendor.');
    if (inv.advanceBasis) throw new FinanceError('ADVANCE_INVOICE', 'This invoice is for an advance, so there are no goods to link.');
    return inv;
  }

  /** What other invoices in process already hold of each received goods line, and what each has free: the named queries every read and write below starts from. */
  private rooms(inv: { id: string; poId: string; vendorId: string }): SQL {
    return sql`held AS (
        SELECT lr.rgn_line_id, SUM(lr.quantity) AS q FROM supplier_invoice_line_rgn lr
        JOIN supplier_invoice_lines x ON x.id = lr.invoice_line_id JOIN supplier_invoices s ON s.id = x.invoice_id
        WHERE s.po_id = ${inv.poId}::uuid AND s.id <> ${inv.id}::uuid AND s.state IN (${holding()}) GROUP BY lr.rgn_line_id),
      room AS (
        SELECT rl.id AS rgn_line_id, rl.po_line_id, rn.posted_at, GREATEST(0, rl.accepted - rl.invoiced_quantity - rl.returned_quantity - COALESCE(h.q, 0)) AS room
        FROM rgn_lines rl JOIN rgns rn ON rn.id = rl.rgn_id AND rn.status = 'posted' AND rn.po_id = ${inv.poId}::uuid AND rn.vendor_id = ${inv.vendorId}::uuid
        LEFT JOIN held h ON h.rgn_line_id = rl.id)`;
  }

  private from(inv: { id: string }, query: string): SQL {
    const q = query.trim();
    let narrow: SQL = sql``;
    if (q === '@unlinked') narrow = sql` AND NOT EXISTS (SELECT 1 FROM supplier_invoice_line_rgn k WHERE k.invoice_line_id = il.id)`;
    else if (q === '@short') narrow = sql` AND (SELECT COALESCE(SUM(k.quantity), 0) FROM supplier_invoice_line_rgn k WHERE k.invoice_line_id = il.id) < il.quantity`;
    else if (q === '@differences') narrow = sql` AND m.status = 'exception'`;
    else if (q === '@unchecked') narrow = sql` AND m.invoice_line_id IS NULL`;
    else if (q !== '') {
      const like = `%${escapeLike(q.slice(0, 80))}%`;
      narrow = sql` AND (il.description ILIKE ${like} OR il.unit ILIKE ${like} OR p.sku ILIKE ${like} OR p.stock_code ILIKE ${like})`;
    }
    return sql`FROM supplier_invoice_lines il JOIN purchase_order_lines l ON l.id = il.po_line_id LEFT JOIN products p ON p.id = l.product_id
      LEFT JOIN supplier_invoice_matches m ON m.invoice_line_id = il.id LEFT JOIN gl_accounts g ON g.id = il.gl_account_id
      WHERE il.invoice_id = ${inv.id}::uuid${narrow}`;
  }

  private where(inv: { id: string }, s: ProcessSelector): SQL {
    if ('ids' in s) return sql`${this.from(inv, '')} AND il.id IN (${list(s.ids.slice(0, PROCESS_CALL_MAX))})`;
    if ('query' in s) return this.from(inv, s.query);
    return this.from(inv, '');
  }

  private shape(raw: Raw[]): ProcessingRow[] {
    return raw.map((r) => {
      const findings: ProcessingRow['findings'] = [];
      const linked = Number(r.linked);
      const quantity = Number(r.quantity);
      if (r.m_status === 'exception') for (const text of r.m_problems ?? []) findings.push({ level: 'blocked', text });
      if (linked > 0 && linked < quantity) findings.push({ level: 'note', text: `Only ${plain(r.linked)} of ${plain(r.quantity)} is linked to received goods.` });
      return {
        id: r.id, no: r.no, poLineId: r.po_line_id, description: r.description, sku: r.sku ?? '', unit: r.unit, quantity: plain(r.quantity), unitPrice: r.unit_price, orderPrice: r.order_price, taxRate: plain(r.tax_rate),
        net: r.net_amount, tax: r.tax_amount, total: (Number(r.net_amount) + Number(r.tax_amount)).toFixed(2), stock: r.stock, linked: plain(r.linked), free: plain(r.free),
        accountId: r.account_id ?? '', accountLabel: r.account_label ?? '', receipts: r.receipts.map((x) => ({ rgnId: x.rgnId, rgnNumber: x.number ?? '', noteNo: x.noteNo, delivered: plain(x.delivered), rejected: plain(x.rejected), accepted: plain(x.accepted), returned: plain(x.returned), invoiced: plain(x.invoiced), linked: plain(x.linked) })), received: { delivered: plain(r.totals.delivered), rejected: plain(r.totals.rejected), accepted: plain(r.totals.accepted), returned: plain(r.totals.returned), invoiced: plain(r.totals.invoiced) }, match: r.m_status === null ? null : { status: r.m_status, problems: r.m_problems ?? [] }, findings,
      };
    });
  }

  /** One page of the invoice's lines, in the order the vendor wrote them. */
  async page(ctx: FinanceContext, id: string, q: { query: string; offset: number; limit: number }) {
    const inv = await this.invoice(this.db, ctx, id);
    const rooms = this.rooms(inv);
    const [counts] = await this.db.execute<{ everything: number; matching: number }>(sql`
      SELECT (SELECT count(*)::int FROM supplier_invoice_lines WHERE invoice_id = ${inv.id}::uuid) AS everything, count(*)::int AS matching ${this.from(inv, q.query)}`);
    const raw = await this.db.execute<Raw>(sql`
      WITH ${rooms}
      SELECT il.id, il.position AS no, il.po_line_id, il.description, p.sku, il.unit, il.quantity::text AS quantity, il.unit_price::text AS unit_price,
        ROUND(l.unit_price * (1 - l.discount_percent / 100), 2)::text AS order_price, il.tax_rate::text AS tax_rate, il.net_amount::text AS net_amount, il.tax_amount::text AS tax_amount,
        (l.product_id IS NOT NULL) AS stock,
        (SELECT COALESCE(SUM(k.quantity), 0) FROM supplier_invoice_line_rgn k WHERE k.invoice_line_id = il.id)::text AS linked,
        (SELECT COALESCE(SUM(r.room), 0) FROM room r WHERE r.po_line_id = il.po_line_id)::text AS free,
        il.gl_account_id::text AS account_id, CASE WHEN g.id IS NULL THEN NULL ELSE g.no || ' ' || g.name END AS account_label, m.status AS m_status, m.problems AS m_problems,
        (SELECT COALESCE(jsonb_agg(jsonb_build_object('rgnId', x.rgn_id, 'number', x.number, 'noteNo', x.note_no, 'delivered', x.delivered, 'rejected', x.rejected, 'accepted', x.accepted, 'returned', x.returned, 'invoiced', x.invoiced, 'linked', x.linked) ORDER BY x.posted_at, x.rgn_id), '[]'::jsonb)
          FROM (SELECT rn.id AS rgn_id, rn.number, rn.delivery_note_no AS note_no, rl.delivered::text AS delivered, rl.rejected::text AS rejected, rl.accepted::text AS accepted, rl.returned_quantity::text AS returned, rl.invoiced_quantity::text AS invoiced, COALESCE(k.quantity, 0)::text AS linked, rn.posted_at
            FROM rgn_lines rl JOIN rgns rn ON rn.id = rl.rgn_id AND rn.status = 'posted' AND rn.po_id = ${inv.poId}::uuid AND rn.vendor_id = ${inv.vendorId}::uuid
            LEFT JOIN supplier_invoice_line_rgn k ON k.rgn_line_id = rl.id AND k.invoice_line_id = il.id
            WHERE rl.po_line_id = il.po_line_id AND rl.accepted > 0 ORDER BY rn.posted_at, rn.id LIMIT 6) x) AS receipts,
        (SELECT jsonb_build_object('delivered', COALESCE(SUM(rl.delivered), 0), 'rejected', COALESCE(SUM(rl.rejected), 0), 'accepted', COALESCE(SUM(rl.accepted), 0), 'returned', COALESCE(SUM(rl.returned_quantity), 0), 'invoiced', COALESCE(SUM(rl.invoiced_quantity), 0))
          FROM rgn_lines rl JOIN rgns rn ON rn.id = rl.rgn_id AND rn.status = 'posted' AND rn.po_id = ${inv.poId}::uuid AND rn.vendor_id = ${inv.vendorId}::uuid WHERE rl.po_line_id = il.po_line_id) AS totals
      ${this.from(inv, q.query)} ORDER BY il.position LIMIT ${Math.min(Math.max(q.limit, 1), 200)} OFFSET ${Math.max(q.offset, 0)}`);
    return { rows: this.shape([...raw]), matching: counts?.matching ?? 0, count: counts?.everything ?? 0, total: inv.total };
  }

  /** How far linking and checking have got, for the whole invoice, worked out by the database. */
  async summary(ctx: FinanceContext, id: string) {
    const inv = await this.invoice(this.db, ctx, id);
    const [n] = await this.db.execute<{ lines: number; linked: number; short: number; checked: number; exceptions: number }>(sql`
      SELECT count(*)::int AS lines,
        (count(*) FILTER (WHERE EXISTS (SELECT 1 FROM supplier_invoice_line_rgn k WHERE k.invoice_line_id = il.id)))::int AS linked,
        (count(*) FILTER (WHERE (SELECT COALESCE(SUM(k.quantity), 0) FROM supplier_invoice_line_rgn k WHERE k.invoice_line_id = il.id) < il.quantity))::int AS short,
        (count(m.invoice_line_id))::int AS checked,
        (count(*) FILTER (WHERE m.status = 'exception'))::int AS exceptions
      FROM supplier_invoice_lines il LEFT JOIN supplier_invoice_matches m ON m.invoice_line_id = il.id WHERE il.invoice_id = ${inv.id}::uuid`);
    const [d] = await this.db.execute<{ notes: number; unmatched: number }>(sql`SELECT count(*)::int AS notes, (count(*) FILTER (WHERE matched_rgn_id IS NULL))::int AS unmatched FROM supplier_invoice_delivery_notes WHERE invoice_id = ${inv.id}::uuid`);
    const lines = n?.lines ?? 0;
    return { lines, linked: n?.linked ?? 0, unlinked: lines - (n?.linked ?? 0), short: n?.short ?? 0, checked: n?.checked ?? 0, unchecked: lines - (n?.checked ?? 0), exceptions: n?.exceptions ?? 0, notes: d?.notes ?? 0, notesUnmatched: d?.unmatched ?? 0, advance: inv.advanceBasis, state: inv.state };
  }

  /** The order line ids a selector reaches. */
  private async reach(tx: Tx, inv: { id: string }, s: ProcessSelector): Promise<string[]> {
    const rows = await tx.execute<{ id: string }>(sql`SELECT il.id ${this.where(inv, s)} ORDER BY il.position LIMIT ${PROCESS_BULK_MAX}`);
    return [...rows].map((r) => r.id);
  }

  /**
   * Links each line to received goods, oldest delivery first, as one statement: for each line the goods are taken in the order they arrived until the
   * quantity wanted is met. The lines' earlier links are replaced. A line given more than the goods have free gets what is free.
   */
  private async allocate(tx: Tx, inv: { id: string; poId: string; vendorId: string }, wants: { lineId: string; quantity: string }[]): Promise<void> {
    for (let at = 0; at < wants.length; at += 1000) {
      const chunk = wants.slice(at, at + 1000);
      await tx.execute(sql`DELETE FROM supplier_invoice_line_rgn WHERE invoice_line_id IN (${list(chunk.map((w) => w.lineId))})`);
      const values = sql.join(chunk.map((w) => sql`(${w.lineId}::uuid, ${w.quantity}::numeric)`), sql`, `);
      await tx.execute(sql`
        WITH ${this.rooms(inv)},
        want(line_id, po_line_id, need) AS (SELECT il.id, il.po_line_id, v.q FROM (VALUES ${values}) AS v(id, q) JOIN supplier_invoice_lines il ON il.id = v.id WHERE v.q > 0),
        cum AS (
          SELECT w.line_id, r.rgn_line_id, w.need, r.room,
            COALESCE(SUM(r.room) OVER (PARTITION BY w.line_id ORDER BY r.posted_at, r.rgn_line_id ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0) AS before
          FROM want w JOIN room r ON r.po_line_id = w.po_line_id WHERE r.room > 0)
        INSERT INTO supplier_invoice_line_rgn (invoice_line_id, rgn_line_id, quantity)
        SELECT line_id, rgn_line_id, LEAST(room, need - before) FROM cum WHERE need - before > 0`);
    }
  }

  /**
   * After links changed: the check of the changed lines is cleared and nothing else, and the invoice is "linked" when every line has goods and every
   * delivery note is matched, otherwise "received". An invoice that had been checked is no longer, so it goes back to be checked again; the lines that
   * were not touched keep their result.
   */
  private async afterChange(tx: Tx, ctx: FinanceContext, inv: SupplierInvoiceRow, changed: string[], now: Date, explicit: boolean): Promise<{ complete: boolean }> {
    for (let at = 0; at < changed.length; at += 1000) await tx.execute(sql`DELETE FROM supplier_invoice_matches WHERE invoice_line_id IN (${list(changed.slice(at, at + 1000))})`);
    const [m] = await tx.execute<{ unlinked: number; unmatched: number }>(sql`
      SELECT (SELECT count(*)::int FROM supplier_invoice_lines il WHERE il.invoice_id = ${inv.id}::uuid AND NOT EXISTS (SELECT 1 FROM supplier_invoice_line_rgn k WHERE k.invoice_line_id = il.id)) AS unlinked,
        (SELECT count(*)::int FROM supplier_invoice_delivery_notes n WHERE n.invoice_id = ${inv.id}::uuid AND n.matched_rgn_id IS NULL) AS unmatched`);
    const complete = (m?.unlinked ?? 0) === 0 && (m?.unmatched ?? 0) === 0;
    const next: SupplierInvoiceState = complete ? 'rgn_linked' : 'received';
    if (changed.length > 0 || next !== inv.state) {
      await tx.update(supplierInvoices).set({ state: next, linkedBy: complete ? ctx.actor.id : null, linkedAt: complete ? now : null, matchedBy: null, matchedAt: null, matchOverrideReason: null, updatedAt: now }).where(eq(supplierInvoices.id, inv.id));
    }
    if (explicit || next !== inv.state) await writeEvent(tx, ctx.actor, inv.id, 'linked', inv.state, next, { data: { lines: changed.length, complete } });
    return { complete };
  }

  /** Saves the linked quantity and the account of the lines of a page. A line that cannot be saved comes back named by its id; the others are kept. */
  async save(ctx: FinanceContext, id: string, items: { lineId: string; quantity: string; accountId: string }[], now: Date = new Date()) {
    if (items.length === 0 || items.length > PROCESS_CALL_MAX) throw new FinanceError('INVALID', `Send between 1 and ${PROCESS_CALL_MAX.toLocaleString('en-KE')} lines at a time.`);
    return await this.db.transaction(async (tx) => {
      const inv = await this.linkable(tx, ctx, id);
      const problems: { key: string; message: string }[] = [];
      const ids = items.map((i) => i.lineId).filter((x) => UUID.test(x));
      const found = ids.length === 0 ? [] : await tx.execute<{ id: string; quantity: string; po_line_id: string; stock: boolean; free: string }>(sql`
        WITH ${this.rooms(inv)}
        SELECT il.id, il.quantity::text AS quantity, il.po_line_id, (l.product_id IS NOT NULL) AS stock, (SELECT COALESCE(SUM(r.room), 0) FROM room r WHERE r.po_line_id = il.po_line_id)::text AS free
        FROM supplier_invoice_lines il JOIN purchase_order_lines l ON l.id = il.po_line_id WHERE il.invoice_id = ${inv.id}::uuid AND il.id IN (${list(ids)})`);
      const byId = new Map([...found].map((f) => [f.id, f]));
      const accountIds = [...new Set(items.map((i) => i.accountId).filter((a) => has(a) && UUID.test(a)))];
      const okAccounts = new Set<string>();
      if (accountIds.length > 0) {
        const rows = await tx.select({ id: glAccounts.id }).from(glAccounts).where(and(eq(glAccounts.companyId, ctx.companyId), sql`${glAccounts.id} IN (${list(accountIds)})`, eq(glAccounts.type, 'posting'), eq(glAccounts.blocked, false), eq(glAccounts.postingSource, 'manual')));
        for (const r of rows) okAccounts.add(r.id);
      }
      const wants: { lineId: string; quantity: string }[] = [];
      const accounts: { lineId: string; accountId: string | null }[] = [];
      for (const i of items) {
        const line = byId.get(i.lineId);
        const quantity = i.quantity.trim();
        if (line === undefined) {
          problems.push({ key: i.lineId, message: 'This line is not on the invoice.' });
          continue;
        }
        if (quantity !== '' && !QTY.test(quantity)) {
          problems.push({ key: i.lineId, message: 'Enter the quantity to link as a number, with up to 3 decimals.' });
          continue;
        }
        if (Number(quantity === '' ? '0' : quantity) > Number(line.quantity)) {
          problems.push({ key: i.lineId, message: `That is more than the invoice charges for (${plain(line.quantity)}).` });
          continue;
        }
        if (Number(quantity === '' ? '0' : quantity) > Number(line.free)) {
          problems.push({ key: i.lineId, message: `Only ${plain(line.free)} of the goods received can still be invoiced; other invoices hold the rest.` });
          continue;
        }
        if (has(i.accountId) && !okAccounts.has(i.accountId)) {
          problems.push({ key: i.lineId, message: 'Choose an account that can be posted to (not blocked, not a control account).' });
          continue;
        }
        if (!line.stock) accounts.push({ lineId: i.lineId, accountId: has(i.accountId) ? i.accountId : null });
        wants.push({ lineId: i.lineId, quantity: quantity === '' ? '0' : quantity });
      }
      await this.allocate(tx, inv, wants);
      for (const a of accounts) await tx.execute(sql`UPDATE supplier_invoice_lines SET gl_account_id = ${a.accountId}::uuid WHERE id = ${a.lineId}::uuid AND invoice_id = ${inv.id}::uuid`);
      const changed = [...new Set([...wants.map((w) => w.lineId), ...accounts.map((a) => a.lineId)])];
      await this.afterChange(tx, ctx, inv, changed, now, false);
      return { problems, total: String(changed.length) };
    });
  }

  /** Links the goods that arrived, oldest delivery first, for the lines a selector reaches: the quantity the invoice charges for, or as much as is free. */
  async autoLink(ctx: FinanceContext, id: string, s: ProcessSelector, now: Date = new Date()) {
    return await this.db.transaction(async (tx) => {
      const inv = await this.linkable(tx, ctx, id);
      const ids = await this.reach(tx, inv, s);
      const targets = ids.length === 0 ? [] : [...(await tx.execute<{ id: string; quantity: string }>(sql`SELECT il.id, il.quantity::text AS quantity FROM supplier_invoice_lines il WHERE il.invoice_id = ${inv.id}::uuid AND il.id IN (${list(ids.slice(0, PROCESS_BULK_MAX))})`))];
      await this.allocate(tx, inv, targets.map((r) => ({ lineId: r.id, quantity: r.quantity })));
      // The vendor's delivery notes are matched to the received goods notes that carry the same number, as a person would.
      await tx.execute(sql`
        UPDATE supplier_invoice_delivery_notes n SET matched_rgn_id = r.id FROM rgns r
        WHERE n.invoice_id = ${inv.id}::uuid AND n.matched_rgn_id IS NULL AND r.po_id = ${inv.poId}::uuid AND r.vendor_id = ${inv.vendorId}::uuid AND r.status = 'posted' AND lower(trim(r.delivery_note_no)) = lower(trim(n.note_no))`);
      const { complete } = await this.afterChange(tx, ctx, inv, targets.map((r) => r.id), now, true);
      return { changed: targets.length, skipped: ids.length - targets.length, complete };
    });
  }

  /** Takes the links off the lines a selector reaches. */
  async clearLinks(ctx: FinanceContext, id: string, s: ProcessSelector, now: Date = new Date()) {
    return await this.db.transaction(async (tx) => {
      const inv = await this.linkable(tx, ctx, id);
      const ids = await this.reach(tx, inv, s);
      for (let at = 0; at < ids.length; at += 1000) await tx.execute(sql`DELETE FROM supplier_invoice_line_rgn WHERE invoice_line_id IN (${list(ids.slice(at, at + 1000))})`);
      await this.afterChange(tx, ctx, inv, ids, now, true);
      return { changed: ids.length, skipped: 0 };
    });
  }

  /** A pasted list or a spreadsheet: item code and the quantity to link. */
  async importRows(ctx: FinanceContext, id: string, rows: ImportRow[], now: Date = new Date()) {
    if (rows.length === 0 || rows.length > PROCESS_IMPORT_MAX) throw new FinanceError('INVALID', `Send between 1 and ${PROCESS_IMPORT_MAX.toLocaleString('en-KE')} rows at a time.`);
    return await this.db.transaction(async (tx) => {
      const inv = await this.linkable(tx, ctx, id);
      const codes = [...new Set(rows.map((r) => r.code.trim().toLowerCase()).filter((c) => c !== '' && c.length <= 80))];
      const found = codes.length === 0 ? [] : await tx.execute<{ id: string; sku: string; stock_code: string; quantity: string; free: string }>(sql`
        WITH ${this.rooms(inv)}
        SELECT il.id, lower(p.sku) AS sku, lower(p.stock_code) AS stock_code, il.quantity::text AS quantity, (SELECT COALESCE(SUM(r.room), 0) FROM room r WHERE r.po_line_id = il.po_line_id)::text AS free
        FROM supplier_invoice_lines il JOIN purchase_order_lines l ON l.id = il.po_line_id JOIN products p ON p.id = l.product_id
        WHERE il.invoice_id = ${inv.id}::uuid AND (lower(p.sku) IN (${list(codes)}) OR lower(p.stock_code) IN (${list(codes)}))`);
      const byCode = new Map<string, { id: string; quantity: string; free: string }[]>();
      for (const f of found) for (const k of new Set([f.sku, f.stock_code])) byCode.set(k, [...(byCode.get(k) ?? []), f]);
      const problems: { row: number; code: string; message: string }[] = [];
      const sums = new Map<string, { quantity: number; line: { quantity: string; free: string } }>();
      for (const r of rows) {
        const hits = byCode.get(r.code.trim().toLowerCase()) ?? [];
        const line = hits[0];
        if (line === undefined) problems.push({ row: r.row, code: r.code, message: 'This item is not on the invoice.' });
        else if (hits.length > 1) problems.push({ row: r.row, code: r.code, message: `This item is on ${String(hits.length)} lines of the invoice. Link it on the line you mean.` });
        else if (!QTY.test(r.quantity.trim()) || Number(r.quantity) <= 0) problems.push({ row: r.row, code: r.code, message: 'Write the quantity to link, like 12 or 2.5.' });
        else sums.set(line.id, { quantity: (sums.get(line.id)?.quantity ?? 0) + Number(r.quantity), line });
      }
      const wants: { lineId: string; quantity: string }[] = [];
      for (const [lineId, s] of sums) {
        if (s.quantity > Number(s.line.quantity)) problems.push({ row: 0, code: lineId, message: `That is more than the invoice charges for (${plain(s.line.quantity)}).` });
        else if (s.quantity > Number(s.line.free)) problems.push({ row: 0, code: lineId, message: `Only ${plain(s.line.free)} of the goods received can still be invoiced.` });
        else wants.push({ lineId, quantity: String(s.quantity) });
      }
      await this.allocate(tx, inv, wants);
      await this.afterChange(tx, ctx, inv, wants.map((w) => w.lineId), now, true);
      return { added: wants.length, problems, total: String(wants.length) };
    });
  }

  /** The deliveries that can serve one line, with what each has free and what this line takes from it, for splitting a line across deliveries by hand. */
  async deliveries(ctx: FinanceContext, id: string, lineId: string) {
    const inv = await this.invoice(this.db, ctx, id);
    const rows = await this.db.execute<{ rgn_line_id: string; number: string | null; note_no: string; received: string; room: string; mine: string }>(sql`
      WITH ${this.rooms(inv)}
      SELECT r.rgn_line_id, rn.number, rn.delivery_note_no AS note_no, rn.received_date::text AS received, r.room::text AS room,
        COALESCE((SELECT k.quantity FROM supplier_invoice_line_rgn k WHERE k.invoice_line_id = il.id AND k.rgn_line_id = r.rgn_line_id), 0)::text AS mine
      FROM supplier_invoice_lines il JOIN room r ON r.po_line_id = il.po_line_id JOIN rgn_lines rl ON rl.id = r.rgn_line_id JOIN rgns rn ON rn.id = rl.rgn_id
      WHERE il.id = ${lineId}::uuid AND il.invoice_id = ${inv.id}::uuid ORDER BY r.posted_at, r.rgn_line_id`);
    return [...rows].map((r) => ({ rgnLineId: r.rgn_line_id, rgnNumber: r.number ?? '', noteNo: r.note_no, receivedDate: r.received, free: plain(r.room), linked: plain(r.mine) }));
  }

  /** Splits one line across deliveries by hand: the quantities given replace the line's links. */
  async saveAllocations(ctx: FinanceContext, id: string, lineId: string, allocations: { rgnLineId: string; quantity: string }[], now: Date = new Date()) {
    return await this.db.transaction(async (tx) => {
      const inv = await this.linkable(tx, ctx, id);
      const [line] = await tx.execute<{ quantity: string }>(sql`SELECT il.quantity::text AS quantity FROM supplier_invoice_lines il WHERE il.id = ${lineId}::uuid AND il.invoice_id = ${inv.id}::uuid`);
      if (line === undefined) throw new FinanceError('NOT_FOUND', 'That line is not on the invoice.');
      const given = allocations.filter((a) => a.quantity.trim() !== '' && Number(a.quantity) > 0);
      if (given.some((a) => !QTY.test(a.quantity.trim()) || !UUID.test(a.rgnLineId))) throw new FinanceError('INVALID', 'Enter each quantity as a number, with up to 3 decimals.');
      const total = given.reduce((n, a) => n + Number(a.quantity), 0);
      if (total > Number(line.quantity) + 1e-9) throw new FinanceError('TOO_MUCH', `The goods linked are more than the invoice charges for (${plain(line.quantity)}).`);
      if (given.length > 0) {
        const room = await tx.execute<{ rgn_line_id: string; room: string }>(sql`
          WITH ${this.rooms(inv)} SELECT r.rgn_line_id, r.room::text AS room FROM room r JOIN supplier_invoice_lines il ON il.po_line_id = r.po_line_id WHERE il.id = ${lineId}::uuid`);
        const free = new Map([...room].map((r) => [r.rgn_line_id, Number(r.room)]));
        for (const a of given) {
          if (!free.has(a.rgnLineId)) throw new FinanceError('INVALID', 'You can only link goods that were received, and posted, against this invoice’s order.');
          if (Number(a.quantity) > (free.get(a.rgnLineId) ?? 0) + 1e-9) throw new FinanceError('TOO_MUCH', `Only ${plain(String(free.get(a.rgnLineId) ?? 0))} of those goods can still be invoiced; other invoices already hold the rest.`);
        }
      }
      await tx.execute(sql`DELETE FROM supplier_invoice_line_rgn WHERE invoice_line_id = ${lineId}::uuid`);
      if (given.length > 0) await tx.execute(sql`INSERT INTO supplier_invoice_line_rgn (invoice_line_id, rgn_line_id, quantity) VALUES ${sql.join(given.map((a) => sql`(${lineId}::uuid, ${a.rgnLineId}::uuid, ${a.quantity.trim()}::numeric)`), sql`, `)}`);
      return await this.afterChange(tx, ctx, inv, [lineId], now, false);
    });
  }

  /** Matches the vendor's delivery notes to the received goods notes of the order. A note is matched only to a posted note of this order with the same number. */
  async matchNotes(ctx: FinanceContext, id: string, notes: { noteId: string; rgnId: string | null }[], now: Date = new Date()) {
    return await this.db.transaction(async (tx) => {
      const inv = await this.invoice(tx, ctx, id, true);
      if (!LINKABLE.includes(inv.state)) throw new FinanceError('WRONG_STATE', inv.state === 'submitted' ? 'Pick the invoice up first.' : 'Delivery notes can no longer be matched at this stage.');
      for (const n of notes) {
        if (!UUID.test(n.noteId)) throw new FinanceError('INVALID', 'One of the delivery notes is not on this invoice.');
        const [note] = await tx.execute<{ id: string; note_no: string }>(sql`SELECT id, note_no FROM supplier_invoice_delivery_notes WHERE id = ${n.noteId}::uuid AND invoice_id = ${inv.id}::uuid`);
        if (note === undefined) throw new FinanceError('INVALID', 'One of the delivery notes is not on this invoice.');
        if (n.rgnId === null) {
          await tx.execute(sql`UPDATE supplier_invoice_delivery_notes SET matched_rgn_id = NULL WHERE id = ${n.noteId}::uuid`);
          continue;
        }
        const [r] = UUID.test(n.rgnId) ? await tx.execute<{ id: string; note_no: string }>(sql`SELECT id, delivery_note_no AS note_no FROM rgns WHERE id = ${n.rgnId}::uuid AND po_id = ${inv.poId}::uuid AND vendor_id = ${inv.vendorId}::uuid AND status = 'posted'`) : [];
        if (r === undefined) throw new FinanceError('INVALID', 'That received goods note is not a posted one for this order.');
        if (r.note_no.trim().toLowerCase() !== note.note_no.trim().toLowerCase()) throw new FinanceError('INVALID', `Delivery note ${note.note_no} does not match the number recorded on that received goods note (${r.note_no}).`);
        await tx.execute(sql`UPDATE supplier_invoice_delivery_notes SET matched_rgn_id = ${r.id}::uuid WHERE id = ${n.noteId}::uuid`);
      }
      const { complete } = await this.afterChange(tx, ctx, inv, [], now, true);
      return { complete };
    });
  }
}
