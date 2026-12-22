import { and, eq, inArray, sql, type SQL } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { exciseStampRanges, purchaseOrderLines, rgnLines, rgns, stockBins } from '@/server/db/drizzle/schema';
import { has } from '@/lib/values';
import { escapeLike } from '@/server/domains/lookups/request';
import type { ImportRow } from '@/lib/line-import';
import { acceptedOf, checkRgnLine, countedOfBase, DISPOSITION_WORDS, sameUnit, type RgnLineForm } from '@/lib/rgn';
import { reviewLine, type Finding } from '@/lib/rgn-review';
import { businessDate } from '@/server/kernel/numbering/business-date';
import { FinanceError, type FinanceContext } from '@/server/domains/finance/errors';
import type { RgnService } from '@/server/domains/vendors/rgn-service';

type Tx = Parameters<Parameters<DrizzleDb['transaction']>[0]>[0];

/** The most lines one call writes, and the most rows one import call reads. */
export const RGN_CALL_MAX = 500;
export const RGN_IMPORT_MAX = 2_000;
/** The most lines a bulk step reaches in one call: far above any real delivery, and stated. */
export const RGN_BULK_MAX = 50_000;

export type RgnSelector = { ids: string[] } | { query: string } | { all: true };

export interface RgnLineRow {
  /** The order line's id: a line of the note is the order line counted. */
  id: string;
  no: number;
  productId: string | null;
  description: string;
  sku: string;
  unit: string;
  /** Empty when the company counts blind. */
  ordered: string;
  received: string;
  toCome: string;
  tracking: string;
  shelfLifeDays: number | null;
  units: { id: string; name: string; size: string }[];
  unitId: string;
  /** How many of the item's own unit one counted unit holds, and how many one order-line unit holds. */
  size: string;
  perLine: string;
  delivered: string;
  rejected: string;
  rejectReason: string;
  held: string;
  accepted: string | null;
  inBond: boolean;
  binId: string;
  binLabel: string;
  lotCode: string;
  madeOn: string;
  expiresOn: string;
  supplierLot: string;
  stamps: { prefix: string; from: string; to: string }[];
  findings: { level: Finding['level']; text: string }[];
}

// A type, not an interface: the query runner asks for an index signature.
// eslint-disable-next-line @typescript-eslint/consistent-type-definitions
type Raw = {
  id: string;
  no: number;
  product_id: string | null;
  description: string;
  unit: string;
  unit_size: string;
  ordered: string;
  received: string;
  cancelled: string;
  sku: string | null;
  tracking: string | null;
  shelf: number | null;
  r_id: string | null;
  delivered: string | null;
  rejected: string | null;
  reject_reason: string | null;
  held: string | null;
  accepted: string | null;
  in_bond: boolean | null;
  bin_id: string | null;
  lot_code: string | null;
  made_on: string | null;
  expires_on: string | null;
  supplier_lot: string | null;
  r_unit_id: string | null;
  r_unit_size: string | null;
  disposition: string | null;
  base_code: string | null;
  base_name: string | null;
  base_symbol: string | null;
};

const QTY = /^\d{1,11}(\.\d{1,3})?$/;
const list = (items: readonly string[]): SQL => sql.join(items.map((i) => sql`${i}`), sql`, `);
const round3 = (n: number): number => Math.round(n * 1000) / 1000;
/** A quantity kept in the order line's unit, shown in the unit it was counted in. */
const plain = (v: string): string => String(Number(v));
const shownIn = (v: string | null, size: number, per: number): string => {
  if (v === null) return '';
  return size === per ? plain(v) : countedOfBase(v, size / per);
};

/**
 * The lines of a received goods note, built for deliveries of ten thousand lines or more: they are read a page at a time, counted lines are
 * saved a page at a time as they are typed, a pasted list or a scan is taken in chunks, and a step on many lines is one statement per chunk.
 * A draft shows every line of the order that still expects goods, with what has been counted against it; a posted note shows only the lines
 * that arrived.
 */
export class RgnLinesService {
  constructor(
    private readonly db: DrizzleDb,
    private readonly rgnService: RgnService,
  ) {}

  private async note(db: Tx | DrizzleDb, companyId: string, id: string) {
    const [r] = await db.select().from(rgns).where(and(eq(rgns.companyId, companyId), eq(rgns.id, id)));
    if (r === undefined) throw new FinanceError('NOT_FOUND', 'That received goods note does not exist.');
    return r;
  }

  /** The order lines a note works on, with what has been counted. A draft: the lines still expecting goods and the ones counted. Otherwise: the lines that arrived. */
  private from(note: { id: string; poId: string; status: string }): SQL {
    const open = note.status === 'draft' ? sql`((l.quantity - l.cancelled_quantity - l.received_quantity) > 0 OR r.id IS NOT NULL)` : sql`r.id IS NOT NULL`;
    return sql`FROM purchase_order_lines l LEFT JOIN products p ON p.id = l.product_id LEFT JOIN units_of_measure bu ON bu.id = p.base_unit_id LEFT JOIN rgn_lines r ON r.po_line_id = l.id AND r.rgn_id = ${note.id}::uuid WHERE l.po_id = ${note.poId}::uuid AND ${open}`;
  }

  private filter(query: string): SQL {
    const q = query.trim();
    if (q === '@counted') return sql` AND r.id IS NOT NULL`;
    if (q === '@uncounted') return sql` AND r.id IS NULL`;
    if (q === '@refused') return sql` AND r.rejected > 0`;
    if (q === '') return sql``;
    const like = `%${escapeLike(q.slice(0, 80))}%`;
    return sql` AND (l.description ILIKE ${like} OR l.unit ILIKE ${like} OR p.sku ILIKE ${like} OR p.stock_code ILIKE ${like})`;
  }

  private where(note: { id: string; poId: string; status: string }, s: RgnSelector): SQL {
    const base = this.from(note);
    if ('ids' in s) return sql`${base} AND l.id IN (${list(s.ids.slice(0, RGN_CALL_MAX))})`;
    if ('query' in s) return sql`${base}${this.filter(s.query)}`;
    return base;
  }

  async page(companyId: string, id: string, q: { query: string; offset: number; limit: number }) {
    const note = await this.note(this.db, companyId, id);
    const settings = await this.rgnService.settings(companyId);
    const blind = note.status === 'draft' && settings.blindReceiving;
    const base = this.from(note);
    const [counts] = await this.db.execute<{ everything: number; counted: number; matching: number }>(sql`
      SELECT count(*)::int AS everything, count(r.id)::int AS counted, count(*) FILTER (WHERE true ${this.filter(q.query)})::int AS matching ${base}`);
    const matchingQuery = sql`${base}${this.filter(q.query)}`;
    const raw = await this.db.execute<Raw>(sql`
      SELECT l.id, l.position + 1 AS no, l.product_id, l.description, l.unit, l.unit_size::text AS unit_size, l.quantity::text AS ordered, l.received_quantity::text AS received, l.cancelled_quantity::text AS cancelled,
        p.sku, p.tracking, p.shelf_life_days AS shelf, r.id AS r_id, r.delivered::text AS delivered, r.rejected::text AS rejected, r.reject_reason, r.held_quantity::text AS held, r.accepted::text AS accepted,
        r.in_bond, r.bin_id::text AS bin_id, r.lot_code, r.lot_made_on::text AS made_on, r.lot_expires_on::text AS expires_on, r.supplier_lot, r.unit_id::text AS r_unit_id, r.unit_size::text AS r_unit_size, r.disposition, bu.code AS base_code, bu.name AS base_name, bu.symbol AS base_symbol
      ${matchingQuery} ORDER BY l.position, l.id LIMIT ${Math.min(Math.max(q.limit, 1), 200)} OFFSET ${Math.max(q.offset, 0)}`);
    const rows = await this.shape(companyId, note, [...raw], blind);
    return { rows, matching: counts?.matching ?? 0, count: counts?.everything ?? 0, total: String(counts?.counted ?? 0) };
  }

  private async shape(companyId: string, note: { id: string; vendorId: string }, raw: Raw[], blind: boolean): Promise<RgnLineRow[]> {
    if (raw.length === 0) return [];
    const productIds = [...new Set(raw.flatMap((r) => (r.product_id === null ? [] : [r.product_id])))];
    const { of: figuresOf, settings } = await this.rgnService.figuresFor(this.db, companyId, note.vendorId, productIds);
    const units = await this.rgnService.unitsOf(productIds, settings.otherUnits);
    const reasons = new Map((await this.rgnService.reasons(companyId, { stopped: true })).map((x) => [x.code, x.disposition]));
    const binIds = [...new Set(raw.flatMap((r) => (r.bin_id === null ? [] : [r.bin_id])))];
    const bins = binIds.length === 0 ? [] : await this.db.select({ id: stockBins.id, code: stockBins.fullCode }).from(stockBins).where(inArray(stockBins.id, binIds));
    const counted = raw.flatMap((r) => (r.r_id === null ? [] : [r.r_id]));
    const stampRows = counted.length === 0 ? [] : await this.db.select({ line: rgnLines.poLineId, prefix: exciseStampRanges.prefix, from: exciseStampRanges.fromSerial, to: exciseStampRanges.toSerial }).from(exciseStampRanges).innerJoin(rgnLines, eq(rgnLines.id, exciseStampRanges.rgnLineId)).where(inArray(exciseStampRanges.rgnLineId, counted));
    const today = businessDate();
    return raw.map((r) => {
      const per = Number(r.unit_size);
      const size = r.r_unit_size === null ? per : Number(r.r_unit_size);
      const shown = (v: string | null): string => shownIn(v, size, per);
      const fig = figuresOf(r.product_id);
      const toCome = round3(Number(r.ordered) - Number(r.cancelled) - Number(r.received));
      const deliveredShown = r.delivered === null ? '' : shown(r.delivered);
      const rejectedShown = r.rejected === null || Number(r.rejected) === 0 ? '' : shown(r.rejected);
      const heldShown = r.held === null || Number(r.held) === 0 ? '' : shown(r.held);
      const findings: RgnLineRow['findings'] = [];
      // Posting refuses a line ordered in one unit for an item that is counted in another: it is said here, before anything is counted.
      if (r.product_id !== null && r.base_code !== null && per === 1 && !sameUnit(r.unit, { code: r.base_code, name: r.base_name ?? '', symbol: r.base_symbol })) {
        findings.push({ level: 'blocked', text: `“${r.description}” is ordered in ${r.unit}, but the item is counted in ${r.base_name ?? r.base_code}. Amend the order line to the same unit first.` });
      }
      if (!blind && r.r_id !== null && Number(r.delivered) > 0) {
        const disposition = r.reject_reason === null ? null : (reasons.get(r.reject_reason) ?? null);
        findings.push(...reviewLine({ description: r.description, unit: r.unit, ordered: Number(r.ordered), received: Number(r.received), cancelled: Number(r.cancelled), delivered: Number(r.delivered), rejected: Number(r.rejected ?? '0'), held: Number(r.held ?? '0'), refusedGoes: DISPOSITION_WORDS[disposition ?? 'return'].goes, tolerancePercent: fig.overPercent, overAction: settings.overDeliveryAction, expiresOn: r.expires_on, minShelfLifeDays: fig.minShelfLifeDays, today }).map((f) => ({ level: f.level, text: f.text })));
      }
      return {
        id: r.id, no: r.no, productId: r.product_id, description: r.description, sku: r.sku ?? '', unit: r.unit,
        ordered: blind ? '' : plain(r.ordered), received: blind ? '' : plain(r.received), toCome: blind ? '' : String(Math.max(toCome, 0)),
        tracking: r.tracking ?? 'none', shelfLifeDays: r.shelf, units: r.product_id === null ? [] : (units.get(r.product_id) ?? []),
        unitId: r.r_unit_id ?? '', size: String(size), perLine: String(per),
        delivered: deliveredShown, rejected: rejectedShown, rejectReason: r.reject_reason ?? '', held: heldShown,
        accepted: r.accepted, inBond: r.in_bond ?? false, binId: r.bin_id ?? '', binLabel: bins.find((b) => b.id === r.bin_id)?.code ?? '',
        lotCode: r.lot_code ?? '', madeOn: r.made_on ?? '', expiresOn: r.expires_on ?? '', supplierLot: r.supplier_lot ?? '',
        stamps: stampRows.filter((s) => s.line === r.id).map((s) => ({ prefix: s.prefix, from: String(s.from), to: String(s.to) })),
        findings,
      };
    });
  }

  /** What the counted lines say as a whole: how many are counted, how many were refused in part, and what a person should look at before posting. */
  async summary(companyId: string, id: string) {
    const note = await this.note(this.db, companyId, id);
    const settings = await this.rgnService.settings(companyId);
    const blind = note.status === 'draft' && settings.blindReceiving;
    const raw = await this.db.execute<Raw>(sql`
      SELECT l.id, l.position + 1 AS no, l.product_id, l.description, l.unit, l.unit_size::text AS unit_size, l.quantity::text AS ordered, l.received_quantity::text AS received, l.cancelled_quantity::text AS cancelled,
        p.sku, p.tracking, p.shelf_life_days AS shelf, r.id AS r_id, r.delivered::text AS delivered, r.rejected::text AS rejected, r.reject_reason, r.held_quantity::text AS held, r.accepted::text AS accepted,
        r.in_bond, r.bin_id::text AS bin_id, r.lot_code, r.lot_made_on::text AS made_on, r.lot_expires_on::text AS expires_on, r.supplier_lot, r.unit_id::text AS r_unit_id, r.unit_size::text AS r_unit_size, r.disposition, bu.code AS base_code, bu.name AS base_name, bu.symbol AS base_symbol
      FROM rgn_lines r JOIN purchase_order_lines l ON l.id = r.po_line_id LEFT JOIN products p ON p.id = l.product_id LEFT JOIN units_of_measure bu ON bu.id = p.base_unit_id WHERE r.rgn_id = ${id}::uuid`);
    const rows: RgnLineRow[] = [];
    for (let at = 0; at < raw.length; at += 1000) rows.push(...(await this.shape(companyId, note, [...raw].slice(at, at + 1000), blind)));
    const withFindings = rows.filter((r) => r.findings.length > 0);
    const texts = [...new Set(withFindings.flatMap((r) => r.findings.map((f) => f.text)))];
    return {
      counted: rows.length,
      refused: rows.filter((r) => Number(r.rejected) > 0).length,
      attention: withFindings.length,
      findings: texts.slice(0, 20).map((text) => ({ text, level: withFindings.flatMap((r) => r.findings).find((f) => f.text === text)?.level ?? 'info' })),
    };
  }

  /** The order line ids a selector reaches. */
  private async reach(tx: Tx, note: { id: string; poId: string; status: string }, s: RgnSelector): Promise<string[]> {
    const rows = await tx.execute<{ id: string }>(sql`SELECT l.id ${this.where(note, s)} ORDER BY l.position, l.id LIMIT ${RGN_BULK_MAX}`);
    return [...rows].map((r) => r.id);
  }

  /**
   * Writes counted lines: a line with nothing delivered is taken off the note, the rest are checked against the order line, the unit, the bin, the
   * reason and the stamps, and saved. A line that cannot be saved is reported by its id and left as it was.
   */
  private async write(tx: Tx, ctx: FinanceContext, note: { id: string; poId: string; locationId: string | null }, forms: RgnLineForm[]): Promise<{ problems: { key: string; message: string }[]; written: number }> {
    const problems: { key: string; message: string }[] = [];
    if (forms.length === 0) return { problems, written: 0 };
    const orderLines = await tx.select({ id: purchaseOrderLines.id, productId: purchaseOrderLines.productId, description: purchaseOrderLines.description, unitSize: purchaseOrderLines.unitSize }).from(purchaseOrderLines).where(and(eq(purchaseOrderLines.poId, note.poId), inArray(purchaseOrderLines.id, forms.map((f) => f.poLineId))));
    const gone: string[] = [];
    const keep: RgnLineForm[] = [];
    for (const f of forms) {
      if (!orderLines.some((o) => o.id === f.poLineId)) {
        problems.push({ key: f.poLineId, message: 'This line is not on the order.' });
        continue;
      }
      if (f.delivered.trim() === '' || Number(f.delivered) === 0) {
        gone.push(f.poLineId);
        continue;
      }
      const bad = Object.values(checkRgnLine(f))[0];
      if (has(bad)) {
        problems.push({ key: f.poLineId, message: bad });
        continue;
      }
      keep.push(f);
    }
    if (gone.length > 0) await tx.delete(rgnLines).where(and(eq(rgnLines.rgnId, note.id), inArray(rgnLines.poLineId, gone)));
    const given = has(note.locationId) ? note.locationId : null;
    const { quarantineLocationId: quarantine, bondedLocationId: bonded } = await this.rgnService.settings(ctx.companyId, tx);
    const message = (e: unknown): string => (e instanceof FinanceError ? e.message : 'This line could not be saved.');
    const saveSome = async (some: RgnLineForm[]): Promise<void> => {
      await tx.transaction(async (sp) => {
        const counted = await this.rgnService.countedLines(sp, ctx.companyId, some, orderLines, given);
        await sp.delete(rgnLines).where(and(eq(rgnLines.rgnId, note.id), inArray(rgnLines.poLineId, some.map((f) => f.poLineId))));
        const stampsOf = await this.rgnService.checkStamps(sp, ctx.companyId, some, counted);
        const made = await sp.insert(rgnLines).values(some.map((l) => {
          const c = counted.get(l.poLineId);
          if (c === undefined) throw new FinanceError('INVALID', 'A line could not be read.');
          const clean = (v: string | undefined): string | null => (v === undefined || v.trim() === '' ? null : v.trim());
          return { rgnId: note.id, poLineId: l.poLineId, delivered: c.delivered, accepted: String(acceptedOf(c)), rejected: c.rejected, rejectReason: Number(c.rejected) > 0 ? l.rejectReason : null, disposition: c.disposition, heldQuantity: c.held, heldLocationId: Number(c.held) > 0 ? quarantine : null, inBond: c.inBond, bondedLocationId: c.inBond ? bonded : null, lotCode: clean(l.lotCode), lotMadeOn: clean(l.madeOn), lotExpiresOn: clean(l.expiresOn), supplierLot: clean(l.supplierLot), unitId: c.unitId, unitSize: c.unitSize, binId: acceptedOf(c) > 0 ? c.binId : null };
        })).returning({ id: rgnLines.id, poLineId: rgnLines.poLineId });
        const stampRows = made.flatMap((m) => (stampsOf.get(m.poLineId) ?? []).map((r) => ({ companyId: ctx.companyId, rgnLineId: m.id, prefix: r.prefix, fromSerial: r.from, toSerial: r.to })));
        if (stampRows.length > 0) await sp.insert(exciseStampRanges).values(stampRows);
      });
    };
    let written = 0;
    if (keep.length > 0) {
      try {
        await saveSome(keep);
        written = keep.length;
      } catch {
        // One line at fault must not stop the others: they are tried one by one and the faulty ones are named.
        for (const f of keep) {
          try {
            await saveSome([f]);
            written += 1;
          } catch (e) {
            problems.push({ key: f.poLineId, message: message(e) });
          }
        }
      }
    }
    return { problems, written: written + gone.length };
  }

  private async draft(tx: Tx, ctx: FinanceContext, id: string) {
    const r = await this.rgnService.lock(tx, ctx.companyId, id);
    if (r.status !== 'draft') throw new FinanceError('NOT_DRAFT', 'Only a draft can be counted. A posted note is reversed.');
    return r;
  }

  private async total(tx: Tx | DrizzleDb, id: string): Promise<string> {
    const [n] = await tx.execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM rgn_lines WHERE rgn_id = ${id}::uuid`);
    return String(n?.n ?? 0);
  }

  /** Saves the counted lines of a page. Lines that cannot be saved come back named; the others are kept. */
  async save(ctx: FinanceContext, id: string, forms: RgnLineForm[]) {
    if (forms.length === 0 || forms.length > RGN_CALL_MAX) throw new FinanceError('INVALID', `Send between 1 and ${RGN_CALL_MAX.toLocaleString('en-KE')} lines at a time.`);
    return await this.db.transaction(async (tx) => {
      const note = await this.draft(tx, ctx, id);
      const { problems } = await this.write(tx, ctx, note, forms);
      return { problems, total: await this.total(tx, id) };
    });
  }

  /** A pasted list or a scan: item code and quantity. The quantity is what arrived, in the unit of the order line; what is already counted on the line is replaced. */
  async importRows(ctx: FinanceContext, id: string, rows: ImportRow[]) {
    if (rows.length === 0 || rows.length > RGN_IMPORT_MAX) throw new FinanceError('INVALID', `Send between 1 and ${RGN_IMPORT_MAX.toLocaleString('en-KE')} rows at a time.`);
    return await this.db.transaction(async (tx) => {
      const note = await this.draft(tx, ctx, id);
      const codes = [...new Set(rows.map((r) => r.code.trim().toLowerCase()).filter((c) => c !== '' && c.length <= 80))];
      const found = codes.length === 0 ? [] : await tx.execute<{ line_id: string; sku: string; stock_code: string }>(sql`
        SELECT l.id AS line_id, lower(p.sku) AS sku, lower(p.stock_code) AS stock_code FROM purchase_order_lines l JOIN products p ON p.id = l.product_id
        WHERE l.po_id = ${note.poId}::uuid AND (lower(p.sku) IN (${list(codes)}) OR lower(p.stock_code) IN (${list(codes)}))`);
      const byCode = new Map<string, string[]>();
      for (const f of found) for (const k of new Set([f.sku, f.stock_code])) byCode.set(k, [...(byCode.get(k) ?? []), f.line_id]);
      const problems: { row: number; code: string; message: string }[] = [];
      const sums = new Map<string, number>();
      for (const r of rows) {
        const hits = byCode.get(r.code.trim().toLowerCase()) ?? [];
        if (hits.length === 0) {
          problems.push({ row: r.row, code: r.code, message: 'This item is not on the order.' });
          continue;
        }
        if (hits.length > 1) {
          problems.push({ row: r.row, code: r.code, message: `This item is on ${String(hits.length)} lines of the order. Count it on the line you mean.` });
          continue;
        }
        if (!QTY.test(r.quantity.trim())) {
          problems.push({ row: r.row, code: r.code, message: 'Write the quantity that arrived, like 12 or 2.5.' });
          continue;
        }
        const line = hits[0] ?? '';
        sums.set(line, round3((sums.get(line) ?? 0) + Number(r.quantity)));
      }
      const ids = [...sums.keys()];
      const current = ids.length === 0 ? [] : await this.forms(tx, id, ids);
      const forms = ids.map((lineId) => ({ ...(current.find((c) => c.poLineId === lineId) ?? { poLineId: lineId, delivered: '', rejected: '', rejectReason: '' }), delivered: String(sums.get(lineId) ?? 0) }));
      const done = await this.write(tx, ctx, note, forms);
      for (const p of done.problems) problems.push({ row: 0, code: p.key, message: p.message });
      return { added: done.written, problems, total: await this.total(tx, id) };
    });
  }

  /** What is counted on lines now, as the form that saves it, in the unit it was counted in. */
  private async forms(db: Tx | DrizzleDb, id: string, lineIds: string[]): Promise<RgnLineForm[]> {
    const raw = await db.execute<Raw>(sql`
      SELECT l.id, l.position + 1 AS no, l.product_id, l.description, l.unit, l.unit_size::text AS unit_size, l.quantity::text AS ordered, l.received_quantity::text AS received, l.cancelled_quantity::text AS cancelled,
        NULL::text AS sku, NULL::text AS tracking, NULL::int AS shelf, r.id AS r_id, r.delivered::text AS delivered, r.rejected::text AS rejected, r.reject_reason, r.held_quantity::text AS held, r.accepted::text AS accepted,
        r.in_bond, r.bin_id::text AS bin_id, r.lot_code, r.lot_made_on::text AS made_on, r.lot_expires_on::text AS expires_on, r.supplier_lot, r.unit_id::text AS r_unit_id, r.unit_size::text AS r_unit_size, r.disposition, NULL::text AS base_code, NULL::text AS base_name, NULL::text AS base_symbol
      FROM rgn_lines r JOIN purchase_order_lines l ON l.id = r.po_line_id WHERE r.rgn_id = ${id}::uuid AND l.id IN (${list(lineIds)})`);
    const stamps = await db.select({ line: rgnLines.poLineId, prefix: exciseStampRanges.prefix, from: exciseStampRanges.fromSerial, to: exciseStampRanges.toSerial }).from(exciseStampRanges).innerJoin(rgnLines, eq(rgnLines.id, exciseStampRanges.rgnLineId)).where(and(eq(rgnLines.rgnId, id), inArray(rgnLines.poLineId, lineIds)));
    return [...raw].map((r) => {
      const per = Number(r.unit_size);
      const size = r.r_unit_size === null ? per : Number(r.r_unit_size);
      const shown = (v: string | null): string => (v === null || Number(v) === 0 ? '' : shownIn(v, size, per));
      return { poLineId: r.id, delivered: shown(r.delivered), rejected: shown(r.rejected), rejectReason: r.reject_reason ?? '', held: shown(r.held), lotCode: r.lot_code ?? '', madeOn: r.made_on ?? '', expiresOn: r.expires_on ?? '', supplierLot: r.supplier_lot ?? '', unitId: r.r_unit_id ?? '', binId: r.bin_id ?? '', inBond: r.in_bond ?? false, stamps: stamps.filter((s) => s.line === r.id).map((s) => ({ prefix: s.prefix, from: String(s.from), to: String(s.to) })) };
    });
  }

  /** Counts many lines at once: all of what is still to come on each, or nothing. Lines that need a batch or an expiry are left for the person to count. */
  async change(ctx: FinanceContext, id: string, s: RgnSelector, patch: { mode: 'as_ordered' | 'clear' }): Promise<{ changed: number; skipped: number; total: string }> {
    return await this.db.transaction(async (tx) => {
      const note = await this.draft(tx, ctx, id);
      const settings = await this.rgnService.settings(ctx.companyId, tx);
      if (patch.mode === 'as_ordered' && settings.blindReceiving) throw new FinanceError('INVALID', 'This company counts blind: the quantities are typed in from what is on the dock, not filled in from the order.');
      const ids = await this.reach(tx, note, s);
      let changed = 0;
      let skipped = 0;
      for (let at = 0; at < ids.length; at += RGN_CALL_MAX) {
        const chunk = ids.slice(at, at + RGN_CALL_MAX);
        if (patch.mode === 'clear') {
          const gone = await tx.delete(rgnLines).where(and(eq(rgnLines.rgnId, id), inArray(rgnLines.poLineId, chunk))).returning({ id: rgnLines.id });
          changed += gone.length;
          continue;
        }
        const raw = await tx.execute<{ id: string; to_come: string; tracking: string | null; stock: boolean }>(sql`
          SELECT l.id, GREATEST(l.quantity - l.cancelled_quantity - l.received_quantity, 0)::text AS to_come, p.tracking, (p.id IS NOT NULL) AS stock
          FROM purchase_order_lines l LEFT JOIN products p ON p.id = l.product_id WHERE l.id IN (${list(chunk)})`);
        const ready = [...raw].filter((r) => Number(r.to_come) > 0 && (r.tracking === null || r.tracking === 'none'));
        skipped += chunk.length - ready.length;
        if (ready.length === 0) continue;
        const current = await this.forms(tx, id, ready.map((r) => r.id));
        const forms = ready.map((r) => {
          const mine = current.find((c) => c.poLineId === r.id);
          const base: RgnLineForm = mine ?? { poLineId: r.id, delivered: '', rejected: '', rejectReason: '' };
          // Counted again in the order line's own unit, what is still to come.
          return { ...base, delivered: r.to_come, rejected: '', rejectReason: '', held: '', unitId: '' };
        });
        const done = await this.write(tx, ctx, note, forms);
        changed += done.written;
        skipped += done.problems.length;
      }
      return { changed, skipped, total: await this.total(tx, id) };
    });
  }

  /** A scan adds what the code stands for to the one order line of that item. */
  async addScanned(ctx: FinanceContext, id: string, productId: string, perBase: number): Promise<string | null> {
    return await this.db.transaction(async (tx) => {
      const note = await this.draft(tx, ctx, id);
      const hits = await tx.execute<{ id: string; unit_size: string; description: string }>(sql`SELECT l.id, l.unit_size::text AS unit_size, l.description FROM purchase_order_lines l WHERE l.po_id = ${note.poId}::uuid AND l.product_id = ${productId}`);
      const lines = [...hits];
      if (lines.length === 0) return 'That item is not on this order.';
      if (lines.length > 1) return `That item is on ${String(lines.length)} lines of this order. Count it on the line you mean.`;
      const line = lines[0];
      if (line === undefined) return null;
      const [mine] = await this.forms(tx, id, [line.id]);
      if (mine !== undefined && mine.unitId !== '') return 'This line is counted in another unit. Change the count on the line itself.';
      const per = Number(line.unit_size);
      const had = Number(mine === undefined || mine.delivered === '' ? '0' : mine.delivered);
      const form: RgnLineForm = { ...(mine ?? { poLineId: line.id, delivered: '', rejected: '', rejectReason: '' }), delivered: String(round3(had + perBase / per)) };
      const done = await this.write(tx, ctx, note, [form]);
      return done.problems[0]?.message ?? null;
    });
  }

  /** The vendor's notice of what is on its way, taken as a first count. It is what the vendor says, so the person still checks it. */
  async fillFromNotice(ctx: FinanceContext, id: string, asnLines: { poLineId: string; quantity: string; lotCode: string | null; expiresOn: string | null }[]): Promise<{ filled: number; problems: { key: string; message: string }[]; total: string }> {
    return await this.db.transaction(async (tx) => {
      const note = await this.draft(tx, ctx, id);
      const settings = await this.rgnService.settings(ctx.companyId, tx);
      if (settings.blindReceiving) throw new FinanceError('INVALID', 'This company counts blind: the notice only gives the delivery note number.');
      let filled = 0;
      const problems: { key: string; message: string }[] = [];
      for (let at = 0; at < asnLines.length; at += RGN_CALL_MAX) {
        const chunk = asnLines.slice(at, at + RGN_CALL_MAX);
        const current = await this.forms(tx, id, chunk.map((c) => c.poLineId));
        const forms = chunk.map((c): RgnLineForm => ({ ...(current.find((x) => x.poLineId === c.poLineId) ?? { poLineId: c.poLineId, delivered: '', rejected: '', rejectReason: '' }), unitId: '', delivered: String(Number(c.quantity)), ...(c.lotCode === null ? {} : { lotCode: c.lotCode }), ...(c.expiresOn === null ? {} : { expiresOn: c.expiresOn }) }));
        const done = await this.write(tx, ctx, note, forms);
        filled += done.written;
        problems.push(...done.problems);
      }
      return { filled, problems, total: await this.total(tx, id) };
    });
  }
}
