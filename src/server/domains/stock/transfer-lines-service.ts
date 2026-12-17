import { and, eq, sql, type SQL } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { stockDocuments } from '@/server/db/drizzle/schema';
import { MAX_TRANSFER_LINES } from '@/lib/stock-documents';
import { escapeLike } from '@/server/domains/lookups/request';
import type { ImportRow } from '@/lib/line-import';
import { loadPositions } from './positions';
import { StockError } from './errors';
import { touch } from './documents';
import { NO_POSITION, type StockPosition } from '@/lib/stock-position';
import { toBaseQuantity } from '@/lib/unit-rules';

type Tx = Parameters<Parameters<DrizzleDb['transaction']>[0]>[0];

/** The most lines one call writes, and the most rows one import call reads. */
export const TRANSFER_CALL_MAX = 500;
export const TRANSFER_IMPORT_MAX = 2_000;

export interface TransferLineProblem {
  key: string;
  message: string;
}
export type TransferSelector = { ids: string[] } | { query: string } | { all: true };

export interface TransferLinePage {
  id: string;
  no: number;
  productId: string;
  name: string;
  sku: string;
  /** The unit the quantity was written in: the product's own, or one of its cases or packs. */
  unit: string;
  /** The quantity as written, in `unit`. */
  quantity: string;
  /** The product's own unit, which every figure of stock is in. */
  baseUnit: string;
  /** The quantity in the product's own unit: what is actually moved. */
  baseQuantity: string;
  /** How many of the product's own unit one of `unit` holds. */
  perBase: string;
  from: StockPosition;
  to: StockPosition;
  /** What has happened to it since the transfer left, for a transfer that has. */
  shipped: string;
  received: string;
  lost: string;
  sentBack: string;
  onItsWay: string;
  /** What has been counted as arrived and not yet recorded; empty when not counted, which is taken as all of what is on its way. */
  arriving: string | null;
}

export interface ArrivalSummary {
  /** Products with something still on their way. */
  waiting: number;
  /** Units still on their way, and units counted as arriving. */
  units: string;
  arriving: string;
  /** Products counted short, and how many units are short in all. */
  short: number;
  shortUnits: string;
}

export interface TransferSummary {
  lines: number;
  units: string;
  /** Lines that ask for more than the sender has free. */
  short: number;
  /** Lines that ask for something the sender has none of. */
  none: number;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
interface UnitOf {
  id: string | null;
  code: string;
  decimals: number;
  perBase: string;
}
interface ProductUnits {
  name: string;
  /** The product's own unit. */
  base: UnitOf;
  /** The cases and packs it is also kept in, by lower-case code. */
  units: Map<string, UnitOf & { id: string }>;
}

const QTY = /^\d{1,11}(\.\d{1,3})?$/;
const list = (xs: readonly string[], cast = ''): SQL => sql.join(xs.map((x) => sql`${x}${sql.raw(cast)}`), sql`, `);

/**
 * The lines of a draft stock transfer, kept on the server as they are written, so a transfer of thousands of products is never sent whole,
 * never drawn whole and never lost with a closed tab. Every call is checked again here: the transfer is a draft of this company, every
 * product exists and is stocked, every quantity fits the product's unit. Problems come back by line, never as one message for all. What
 * the sender has free and what the receiver holds are read for the page shown only, in three statements however many lines there are.
 */
export class TransferLinesService {
  constructor(private readonly db: DrizzleDb) {}

  private async draftOf(tx: Tx, companyId: string, id: string): Promise<{ id: string; fromLocationId: string; toLocationId: string }> {
    const [d] = await tx
      .select({ id: stockDocuments.id, state: stockDocuments.state, from: stockDocuments.fromLocationId, to: stockDocuments.toLocationId })
      .from(stockDocuments)
      .where(and(eq(stockDocuments.id, id), eq(stockDocuments.companyId, companyId), eq(stockDocuments.kind, 'transfer')))
      .for('update');
    if (d === undefined) throw new StockError('That transfer could not be found.', 'NOT_FOUND');
    if (d.state !== 'draft') throw new StockError('Only a draft transfer can have its products changed.', 'NOT_DRAFT');
    return { id: d.id, fromLocationId: d.from ?? '', toLocationId: d.to ?? '' };
  }

  /** Searches that are not words: the lines counted short, and the lines still on their way. */
  private special(id: string, query: string): SQL | null {
    const open = sql`(l.shipped_quantity - l.received_quantity - l.written_off_quantity - l.returned_quantity)`;
    if (query === '@short') return sql`l.document_id = ${id}::uuid AND ${open} > 0 AND coalesce(l.arriving_quantity, ${open}) < ${open}`;
    if (query === '@waiting') return sql`l.document_id = ${id}::uuid AND ${open} > 0`;
    return null;
  }

  private match(id: string, query: string): SQL {
    if (query === '') return sql`l.document_id = ${id}::uuid`;
    const special = this.special(id, query);
    if (special !== null) return special;
    const like = `%${escapeLike(query)}%`;
    return sql`l.document_id = ${id}::uuid AND l.product_id IN (SELECT id FROM products WHERE name ILIKE ${like} OR sku ILIKE ${like} OR stock_code ILIKE ${like})`;
  }

  /** A page of the lines in the order they were added, numbered from the start of the whole transfer, with how each product stands at both places. */
  async page(companyId: string, id: string, f: { query: string; offset: number; limit: number }): Promise<{ rows: TransferLinePage[]; matching: number; count: number; total: string }> {
    const [doc] = await this.db
      .select({ from: stockDocuments.fromLocationId, to: stockDocuments.toLocationId })
      .from(stockDocuments)
      .where(and(eq(stockDocuments.id, id), eq(stockDocuments.companyId, companyId), eq(stockDocuments.kind, 'transfer')));
    if (doc === undefined) throw new StockError('That transfer could not be found.', 'NOT_FOUND');
    const limit = Math.min(Math.max(Math.floor(f.limit), 1), 200);
    const offset = Math.max(Math.floor(f.offset), 0);
    const query = f.query.trim();
    // The products a search finds are read once and kept (a plan that asks again for every line is minutes on ten thousand lines).
    const special = this.special(id, query);
    const hits = query === '' || special !== null ? sql`` : sql`, hits AS MATERIALIZED (SELECT id FROM products WHERE name ILIKE ${`%${escapeLike(query)}%`} OR sku ILIKE ${`%${escapeLike(query)}%`} OR stock_code ILIKE ${`%${escapeLike(query)}%`})`;
    let narrow = sql`true`;
    if (special !== null) narrow = sql`n.id IN (SELECT l.id FROM stock_document_lines l WHERE ${special})`;
    else if (query !== '') narrow = sql`n.product_id IN (SELECT id FROM hits)`;
    const rows = await this.db.execute<{ id: string; no: number; product_id: string; name: string | null; sku: string | null; base_unit: string | null; unit: string | null; per_base: string | null; quantity: string; entered: string | null; arriving: string | null; shipped: string; received: string; lost: string; back: string }>(sql`
      WITH numbered AS MATERIALIZED (SELECT l.id, l.product_id, l.quantity, l.entered_quantity, l.entered_unit_id, l.arriving_quantity, l.shipped_quantity, l.received_quantity, l.written_off_quantity, l.returned_quantity, row_number() OVER (ORDER BY l.line_no)::int AS no FROM stock_document_lines l WHERE l.document_id = ${id}::uuid)${hits}
      SELECT n.id, n.no, n.product_id, p.name, p.sku, bu.code AS base_unit, eu.code AS unit, pu.qty_per_base::text AS per_base, n.quantity::text AS quantity, n.entered_quantity::text AS entered, n.arriving_quantity::text AS arriving,
             n.shipped_quantity::text AS shipped, n.received_quantity::text AS received, n.written_off_quantity::text AS lost, n.returned_quantity::text AS back
        FROM numbered n
        LEFT JOIN products p ON p.id = n.product_id
        LEFT JOIN units_of_measure bu ON bu.id = p.base_unit_id
        LEFT JOIN units_of_measure eu ON eu.id = n.entered_unit_id
        LEFT JOIN product_units pu ON pu.product_id = n.product_id AND pu.unit_id = n.entered_unit_id
       WHERE ${narrow}
       ORDER BY n.no LIMIT ${limit} OFFSET ${offset}`);
    const [counts] = await this.db.execute<{ all: number; found: number; total: string }>(sql`
      SELECT (SELECT count(*) FROM stock_document_lines l WHERE l.document_id = ${id}::uuid)::int AS "all",
             (SELECT count(*) FROM stock_document_lines l WHERE ${this.match(id, query)})::int AS found,
             (SELECT coalesce(sum(quantity), 0) FROM stock_document_lines l WHERE l.document_id = ${id}::uuid)::text AS total`);
    const places = [doc.from, doc.to].filter((x): x is string => x !== null);
    const positions = await loadPositions(this.db, companyId, places, rows.map((r) => r.product_id));
    const at = (place: string | null, productId: string): StockPosition => (place === null ? { ...NO_POSITION } : (positions.get(`${place}:${productId}`) ?? { ...NO_POSITION }));
    return {
      rows: rows.map((r) => ({ id: r.id, no: r.no, productId: r.product_id, name: r.name ?? r.product_id, sku: r.sku ?? '', unit: r.unit ?? r.base_unit ?? '', quantity: r.unit === null || r.entered === null ? r.quantity : r.entered, baseUnit: r.base_unit ?? '', baseQuantity: r.quantity, perBase: r.per_base ?? '1', from: at(doc.from, r.product_id), to: at(doc.to, r.product_id), shipped: r.shipped, received: r.received, lost: r.lost, sentBack: r.back, arriving: r.arriving, onItsWay: String(Math.round((Number(r.shipped) - Number(r.received) - Number(r.lost) - Number(r.back)) * 1000) / 1000) })),
      matching: counts?.found ?? 0,
      count: counts?.all ?? 0,
      total: counts?.total ?? '0',
    };
  }

  /** The whole transfer in four figures, read in one statement: how many lines, how many units, and how many ask for more than is free. */
  async summary(companyId: string, id: string): Promise<TransferSummary> {
    const [row] = await this.db.execute<{ lines: number; units: string; short: number; none: number }>(sql`
      WITH d AS (SELECT from_location_id FROM stock_documents WHERE id = ${id}::uuid AND company_id = ${companyId}::uuid AND kind = 'transfer'),
      free AS (
        SELECT b.product_id, greatest(sum(b.on_hand) - sum(b.reserved) - sum(b.unavailable), 0) AS free
          FROM stock_balances b, d
         WHERE b.company_id = ${companyId}::uuid AND b.location_id = d.from_location_id
           AND b.product_id IN (SELECT product_id FROM stock_document_lines WHERE document_id = ${id}::uuid)
         GROUP BY b.product_id)
      SELECT count(*)::int AS lines, coalesce(sum(l.quantity), 0)::text AS units,
             count(*) FILTER (WHERE l.quantity > coalesce(f.free, 0))::int AS short,
             count(*) FILTER (WHERE coalesce(f.free, 0) = 0)::int AS none
        FROM stock_document_lines l LEFT JOIN free f ON f.product_id = l.product_id
       WHERE l.document_id = ${id}::uuid`);
    return { lines: row?.lines ?? 0, units: row?.units ?? '0', short: row?.short ?? 0, none: row?.none ?? 0 };
  }

  private async count(tx: Tx, id: string): Promise<number> {
    const [r] = await tx.execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM stock_document_lines WHERE document_id = ${id}::uuid`);
    return r?.n ?? 0;
  }

  /** The stocked products among these ids, with their own unit and the other units they are kept in, read in two statements. */
  private async facts(tx: Tx, ids: readonly string[]): Promise<Map<string, ProductUnits>> {
    const out = new Map<string, ProductUnits>();
    if (ids.length === 0) return out;
    const rows = await tx.execute<{ id: string; name: string; unit_id: string | null; code: string | null; decimals: number | null }>(
      sql`SELECT p.id, p.name, u.id AS unit_id, u.code, u.decimals FROM products p LEFT JOIN units_of_measure u ON u.id = p.base_unit_id WHERE p.deleted_at IS NULL AND p.inventory_kind = 'inventory' AND p.id IN (${list(ids)})`,
    );
    for (const r of rows) out.set(r.id, { name: r.name, base: { id: r.unit_id, code: r.code ?? 'unit', decimals: r.decimals ?? 3, perBase: '1' }, units: new Map() });
    const more = out.size === 0 ? [] : await tx.execute<{ product_id: string; id: string; code: string; decimals: number; per: string }>(
      sql`SELECT pu.product_id, u.id, u.code, u.decimals, pu.qty_per_base::text AS per FROM product_units pu JOIN units_of_measure u ON u.id = pu.unit_id WHERE pu.product_id IN (${list([...out.keys()])})`,
    );
    for (const m of more) out.get(m.product_id)?.units.set(m.code.toLowerCase(), { id: m.id, code: m.code, decimals: m.decimals, perBase: m.per });
    return out;
  }

  /**
   * What was written, in the unit it was written in, as the quantity of the product's own unit that is moved, or what is wrong with it.
   * A unit the product is not kept in is refused; so is a quantity with more decimals than its unit allows, or one that does not come to
   * a whole count of the product's own unit.
   */
  private resolve(f: ProductUnits, typed: string, unit: string): { ok: true; unitId: string | null; entered: string; base: number } | { ok: false; message: string } {
    const text = typed.trim();
    if (!QTY.test(text) || Number(text) <= 0) return { ok: false, message: 'The quantity is a number above zero, like 12 or 2.5.' };
    const code = unit.trim().toLowerCase();
    const chosen = code === '' || code === f.base.code.toLowerCase() ? f.base : f.units.get(code);
    if (chosen === undefined) return { ok: false, message: `${f.name} is not kept in “${unit.trim()}”. Choose one of its units.` };
    const places = text.includes('.') ? (text.split('.')[1] ?? '').replace(/0+$/, '').length : 0;
    if (places > chosen.decimals) return { ok: false, message: chosen.decimals === 0 ? `${f.name} is counted in whole ${chosen.code}, so the quantity cannot have a decimal part.` : `${f.name} can be moved to ${String(chosen.decimals)} decimal places in ${chosen.code} at most.` };
    // Worked out to nine places, then the base unit's own decimals are demanded: nothing is rounded away.
    const wide = toBaseQuantity(text, chosen.perBase, 9);
    if (wide === null) return { ok: false, message: 'That quantity could not be worked out.' };
    const [whole = '0', frac = ''] = wide.split('.');
    if (frac.slice(f.base.decimals).replace(/0/g, '') !== '') return { ok: false, message: `${text} ${chosen.code} does not come to a whole number of ${f.base.code}. Use a quantity that does.` };
    const base = Number(`${whole}${f.base.decimals === 0 ? '' : `.${frac.slice(0, f.base.decimals)}`}`);
    if (base <= 0) return { ok: false, message: 'The quantity is a number above zero, like 12 or 2.5.' };
    return { ok: true, unitId: chosen === f.base ? null : chosen.id, entered: text, base };
  }

  /** Changes the quantity and unit of up to 500 lines of the draft. Nothing is written if any line has a problem. */
  async save(companyId: string, actorId: string, id: string, lines: { id: string; quantity: string; unit: string }[]): Promise<{ ok: true; total: string } | { ok: false; problems: TransferLineProblem[] }> {
    if (lines.length > TRANSFER_CALL_MAX) throw new StockError(`Send at most ${String(TRANSFER_CALL_MAX)} lines at a time.`, 'TOO_MANY');
    return await this.db.transaction(async (tx) => {
      await this.draftOf(tx, companyId, id);
      const wanted = lines.filter((l) => UUID.test(l.id));
      const mine = wanted.length === 0 ? [] : await tx.execute<{ id: string; product_id: string }>(sql`SELECT id, product_id FROM stock_document_lines WHERE document_id = ${id}::uuid AND id IN (${list(wanted.map((l) => l.id), '::uuid')})`);
      const productOf = new Map(mine.map((m) => [m.id, m.product_id]));
      const facts = await this.facts(tx, [...new Set(productOf.values())]);
      const problems: TransferLineProblem[] = [];
      const good: { id: string; unitId: string | null; entered: string; base: number }[] = [];
      for (const l of lines) {
        const product = productOf.get(l.id);
        const f = product === undefined ? undefined : facts.get(product);
        if (product === undefined) problems.push({ key: l.id, message: 'That line is not on this transfer.' });
        else if (f === undefined) problems.push({ key: l.id, message: 'This product is no longer stocked, so it cannot be moved. Remove the line.' });
        else {
          const r = this.resolve(f, l.quantity, l.unit);
          if (r.ok) good.push({ id: l.id, unitId: r.unitId, entered: r.entered, base: r.base });
          else problems.push({ key: l.id, message: r.message });
        }
      }
      if (problems.length > 0) return { ok: false as const, problems };
      if (good.length > 0) {
        const values = sql.join(good.map((l) => sql`(${l.id}::uuid, ${String(l.base)}::numeric, ${l.entered}::numeric, ${l.unitId}::uuid)`), sql`, `);
        await tx.execute(sql`UPDATE stock_document_lines l SET quantity = v.q, entered_quantity = v.eq, entered_unit_id = v.uid FROM (VALUES ${values}) AS v(id, q, eq, uid) WHERE l.id = v.id AND l.document_id = ${id}::uuid`);
        await touch(tx, id, {});
      }
      return { ok: true as const, total: await this.total(tx, id) };
    });
  }

  private async total(tx: Tx, id: string): Promise<string> {
    const [r] = await tx.execute<{ total: string }>(sql`SELECT coalesce(sum(quantity), 0)::text AS total FROM stock_document_lines WHERE document_id = ${id}::uuid`);
    return r?.total ?? '0';
  }

  /**
   * Adds products with quantities. A product already on the transfer has the quantity added to its line (a product is on a transfer once);
   * if both were written in the same unit the line keeps that unit, otherwise it is kept in the product's own unit.
   * All set-based: one read for the lines the products already have, one insert, one update.
   */
  private async merge(tx: Tx, id: string, items: { productId: string; unitId: string | null; entered: string; base: number }[]): Promise<void> {
    const grouped = new Map<string, { unitId: string | null; entered: number; base: number; sameUnit: boolean }>();
    for (const i of items) {
      const g = grouped.get(i.productId);
      if (g === undefined) grouped.set(i.productId, { unitId: i.unitId, entered: Number(i.entered), base: i.base, sameUnit: true });
      else grouped.set(i.productId, { unitId: g.unitId, entered: g.entered + Number(i.entered), base: g.base + i.base, sameUnit: g.sameUnit && g.unitId === i.unitId });
    }
    const ids = [...grouped.keys()];
    if (ids.length === 0) return;
    const have = await tx.execute<{ id: string; product_id: string; quantity: string; entered: string | null; unit_id: string | null }>(sql`SELECT id, product_id, quantity::text, entered_quantity::text AS entered, entered_unit_id AS unit_id FROM stock_document_lines WHERE document_id = ${id}::uuid AND product_id IN (${list(ids)}) AND bin_id IS NULL AND lot_code IS NULL`);
    const onIt = new Map(have.map((h) => [h.product_id, h]));
    const fresh = ids.filter((p) => !onIt.has(p));
    if (this.limitBreaks(await this.count(tx, id), fresh.length)) throw new StockError(`A transfer can have at most ${MAX_TRANSFER_LINES.toLocaleString('en-KE')} lines.`, 'TOO_MANY');
    const round = (n: number): number => Math.round(n * 1000) / 1000;
    const changed = have.map((h) => {
      const g = grouped.get(h.product_id);
      if (g === undefined) return null;
      const base = round(Number(h.quantity) + g.base);
      const same = g.sameUnit && (h.unit_id ?? null) === (g.unitId ?? null) && (h.unit_id === null || h.entered !== null);
      return { id: h.id, base, entered: same && h.unit_id !== null ? round(Number(h.entered) + g.entered) : null, unitId: same ? h.unit_id : null };
    }).filter((x): x is { id: string; base: number; entered: number | null; unitId: string | null } => x !== null);
    if (changed.length > 0) {
      const values = sql.join(changed.map((c) => sql`(${c.id}::uuid, ${String(c.base)}::numeric, ${c.entered === null ? null : String(c.entered)}::numeric, ${c.unitId}::uuid)`), sql`, `);
      await tx.execute(sql`UPDATE stock_document_lines l SET quantity = v.q, entered_quantity = v.eq, entered_unit_id = v.uid FROM (VALUES ${values}) AS v(id, q, eq, uid) WHERE l.id = v.id`);
    }
    if (fresh.length > 0) {
      const [top] = await tx.execute<{ top: number }>(sql`SELECT coalesce(max(line_no), 0)::int AS top FROM stock_document_lines WHERE document_id = ${id}::uuid`);
      const values = sql.join(
        fresh.map((p, i) => {
          const g = grouped.get(p);
          return sql`(${id}::uuid, ${(top?.top ?? 0) + 1 + i}, ${p}, ${String(round(g?.base ?? 0))}::numeric, ${g?.sameUnit === true && g.unitId !== null ? String(round(g.entered)) : null}::numeric, ${g?.sameUnit === true ? g.unitId : null}::uuid)`;
        }),
        sql`, `,
      );
      await tx.execute(sql`INSERT INTO stock_document_lines (document_id, line_no, product_id, quantity, entered_quantity, entered_unit_id) VALUES ${values}`);
    }
    await touch(tx, id, {});
  }

  private limitBreaks(have: number, adding: number): boolean {
    return have + adding > MAX_TRANSFER_LINES;
  }

  /** Stocked products chosen by search or from a list, added with a quantity each, in the unit given (the product's own when none is). */
  async addItems(companyId: string, actorId: string, id: string, items: { productId: string; quantity: string; unit?: string }[]): Promise<{ ok: true; added: number; total: string } | { ok: false; problems: TransferLineProblem[] }> {
    if (items.length === 0 || items.length > TRANSFER_CALL_MAX) throw new StockError(`Add between 1 and ${String(TRANSFER_CALL_MAX)} products at a time.`, 'INVALID');
    return await this.db.transaction(async (tx) => {
      await this.draftOf(tx, companyId, id);
      const facts = await this.facts(tx, [...new Set(items.map((i) => i.productId))].filter((p) => p !== '' && p.length <= 100));
      const problems: TransferLineProblem[] = [];
      const good: { productId: string; unitId: string | null; entered: string; base: number }[] = [];
      for (const [i, it] of items.entries()) {
        const f = facts.get(it.productId);
        if (f === undefined) {
          problems.push({ key: `new-${String(i)}`, message: 'That product is not stocked, or does not exist.' });
          continue;
        }
        const r = this.resolve(f, it.quantity, it.unit ?? '');
        if (r.ok) good.push({ productId: it.productId, unitId: r.unitId, entered: r.entered, base: r.base });
        else problems.push({ key: `new-${String(i)}`, message: r.message });
      }
      if (problems.length > 0) return { ok: false as const, problems };
      await this.merge(tx, id, good);
      return { ok: true as const, added: good.length, total: await this.total(tx, id) };
    });
  }

  /** A pasted list or a spreadsheet, up to 2,000 rows a call, each looked up by SKU or stock code in one statement; a fourth column may name the unit. */
  async importRows(companyId: string, actorId: string, id: string, rows: ImportRow[]): Promise<{ added: number; problems: { row: number; code: string; message: string }[]; total: string }> {
    if (rows.length === 0 || rows.length > TRANSFER_IMPORT_MAX) throw new StockError(`Send between 1 and ${TRANSFER_IMPORT_MAX.toLocaleString('en-KE')} rows at a time.`, 'INVALID');
    return await this.db.transaction(async (tx) => {
      await this.draftOf(tx, companyId, id);
      const codes = [...new Set(rows.map((r) => r.code.trim().toLowerCase()).filter((c) => c !== '' && c.length <= 80))];
      const found = codes.length === 0 ? [] : await tx.execute<{ id: string; sku: string; stock_code: string }>(
        sql`SELECT p.id, lower(p.sku) AS sku, lower(p.stock_code) AS stock_code FROM products p WHERE p.deleted_at IS NULL AND p.inventory_kind = 'inventory' AND (lower(p.sku) IN (${list(codes)}) OR lower(p.stock_code) IN (${list(codes)}))`,
      );
      const byCode = new Map<string, string>();
      for (const p of found) {
        byCode.set(p.stock_code, p.id);
        if (!byCode.has(p.sku)) byCode.set(p.sku, p.id);
      }
      const facts = await this.facts(tx, [...new Set(byCode.values())]);
      const problems: { row: number; code: string; message: string }[] = [];
      const good: { productId: string; unitId: string | null; entered: string; base: number }[] = [];
      for (const r of rows) {
        const productId = byCode.get(r.code.trim().toLowerCase());
        const f = productId === undefined ? undefined : facts.get(productId);
        if (productId === undefined || f === undefined) {
          problems.push({ row: r.row, code: r.code, message: 'No stocked item has this code.' });
          continue;
        }
        const res = this.resolve(f, r.quantity, r.unit);
        if (res.ok) good.push({ productId, unitId: res.unitId, entered: res.entered, base: res.base });
        else problems.push({ row: r.row, code: r.code, message: res.message });
      }
      await this.merge(tx, id, good);
      return { added: good.length, problems, total: await this.total(tx, id) };
    });
  }

  private where(id: string, s: TransferSelector): SQL {
    if ('ids' in s) {
      const ids = s.ids.filter((x) => UUID.test(x));
      if (ids.length === 0) throw new StockError('Choose at least one line.', 'INVALID');
      return sql`l.document_id = ${id}::uuid AND l.id IN (${list(ids, '::uuid')})`;
    }
    if ('query' in s) {
      if (s.query.trim() === '') throw new StockError('Say what to look for first.', 'INVALID');
      return this.match(id, s.query.trim());
    }
    return sql`l.document_id = ${id}::uuid`;
  }

  /** Takes lines out: the ticked ones, all that a search finds, or all of them. */
  async remove(companyId: string, actorId: string, id: string, s: TransferSelector): Promise<{ removed: number; total: string }> {
    if ('ids' in s && s.ids.length > 1_000) throw new StockError('Choose at most 1,000 lines by hand; to take out more, search for them and remove all that are found.', 'TOO_MANY');
    return await this.db.transaction(async (tx) => {
      await this.draftOf(tx, companyId, id);
      const gone = await tx.execute<{ id: string }>(sql`DELETE FROM stock_document_lines l WHERE ${this.where(id, s)} RETURNING l.id`);
      if (gone.length > 0) await touch(tx, id, {});
      return { removed: gone.length, total: await this.total(tx, id) };
    });
  }

  /**
   * One change on many lines in one statement. A quantity is written in each line's own unit (5 on a line in cases is 5 cases); a unit is
   * taken only by lines whose product is kept in it and whose quantity comes to a whole count of it; "everything free" sets the product's
   * own unit and the whole of what the sender has free. Lines a change cannot be made on are left alone and counted as skipped.
   */
  async change(companyId: string, actorId: string, id: string, s: TransferSelector, patch: { quantity?: string; allFree?: boolean; unit?: string }): Promise<{ changed: number; skipped: number; total: string }> {
    return await this.db.transaction(async (tx) => {
      const doc = await this.draftOf(tx, companyId, id);
      const where = this.where(id, s);
      const [all] = await tx.execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM stock_document_lines l WHERE ${where}`);
      let changed = 0;
      if (patch.quantity !== undefined) {
        const q = patch.quantity.trim();
        if (!QTY.test(q) || Number(q) <= 0) throw new StockError('The quantity is a number above zero, like 12 or 2.5.', 'INVALID');
        const done = await tx.execute<{ id: string }>(sql`
          UPDATE stock_document_lines t SET quantity = x.base, entered_quantity = CASE WHEN t.entered_unit_id IS NULL THEN NULL ELSE ${q}::numeric END
            FROM (SELECT l.id, ${q}::numeric * coalesce(pu.qty_per_base, 1) AS base, coalesce(eu.decimals, bu.decimals, 3) AS ed, coalesce(bu.decimals, 3) AS bd
                    FROM stock_document_lines l
                    LEFT JOIN products p ON p.id = l.product_id
                    LEFT JOIN units_of_measure bu ON bu.id = p.base_unit_id
                    LEFT JOIN units_of_measure eu ON eu.id = l.entered_unit_id
                    LEFT JOIN product_units pu ON pu.product_id = l.product_id AND pu.unit_id = l.entered_unit_id
                   WHERE ${where}) x
           WHERE t.id = x.id AND trunc(${q}::numeric * power(10::numeric, x.ed)) = ${q}::numeric * power(10::numeric, x.ed) AND trunc(x.base * power(10::numeric, x.bd)) = x.base * power(10::numeric, x.bd)
          RETURNING t.id`);
        changed = done.length;
      }
      if (patch.allFree === true) {
        const done = await tx.execute<{ id: string }>(sql`
          UPDATE stock_document_lines l SET quantity = round(f.free, 3), entered_quantity = NULL, entered_unit_id = NULL
            FROM (SELECT b.product_id, greatest(sum(b.on_hand) - sum(b.reserved) - sum(b.unavailable), 0) AS free FROM stock_balances b WHERE b.company_id = ${companyId}::uuid AND b.location_id = ${doc.fromLocationId}::uuid GROUP BY b.product_id) f
           WHERE ${where} AND f.product_id = l.product_id AND f.free > 0 RETURNING l.id`);
        changed = done.length;
      }
      if (patch.unit !== undefined) {
        const code = patch.unit.trim();
        const [u] = await tx.execute<{ id: string }>(sql`SELECT id FROM units_of_measure WHERE lower(code) = lower(${code}) AND is_active LIMIT 1`);
        if (u === undefined) throw new StockError('Choose the unit from the list.', 'INVALID');
        const toBase = await tx.execute<{ id: string }>(sql`
          UPDATE stock_document_lines t SET entered_unit_id = NULL, entered_quantity = NULL
            FROM (SELECT l.id FROM stock_document_lines l JOIN products p ON p.id = l.product_id WHERE ${where} AND p.base_unit_id = ${u.id}::uuid) x
           WHERE t.id = x.id RETURNING t.id`);
        const toPack = await tx.execute<{ id: string }>(sql`
          UPDATE stock_document_lines t SET entered_unit_id = ${u.id}::uuid, entered_quantity = x.eq
            FROM (SELECT l.id, l.quantity / pu.qty_per_base AS eq, un.decimals AS ed
                    FROM stock_document_lines l JOIN product_units pu ON pu.product_id = l.product_id AND pu.unit_id = ${u.id}::uuid JOIN units_of_measure un ON un.id = pu.unit_id
                   WHERE ${where}) x
           WHERE t.id = x.id AND trunc(x.eq * power(10::numeric, x.ed)) = x.eq * power(10::numeric, x.ed) RETURNING t.id`);
        changed = toBase.length + toPack.length;
      }
      if (changed > 0) await touch(tx, id, {});
      return { changed, skipped: Math.max((all?.n ?? 0) - changed, 0), total: await this.total(tx, id) };
    });
  }

  // ── Counting what arrived ────────────────────────────────────────────────

  /** Locks the transfer and refuses unless it is on its way. */
  private async movingOf(tx: Tx, companyId: string, id: string): Promise<void> {
    const [d] = await tx.select({ state: stockDocuments.state }).from(stockDocuments).where(and(eq(stockDocuments.id, id), eq(stockDocuments.companyId, companyId), eq(stockDocuments.kind, 'transfer'))).for('update');
    if (d === undefined) throw new StockError('That transfer could not be found.', 'NOT_FOUND');
    if (d.state !== 'shipped' && d.state !== 'partly_received') throw new StockError('Arrivals can be counted only while the transfer is on its way.', 'NOT_ON_ITS_WAY');
  }

  private static readonly OPEN = sql`(l.shipped_quantity - l.received_quantity - l.written_off_quantity - l.returned_quantity)`;

  /** The figures over the whole count, in one statement. */
  async arrivalSummary(companyId: string, id: string): Promise<ArrivalSummary> {
    const open = TransferLinesService.OPEN;
    const [row] = await this.db.execute<{ waiting: number; units: string; arriving: string; short: number; short_units: string }>(sql`
      SELECT count(*) FILTER (WHERE ${open} > 0)::int AS waiting,
             coalesce(sum(${open}) FILTER (WHERE ${open} > 0), 0)::text AS units,
             coalesce(sum(coalesce(l.arriving_quantity, ${open})) FILTER (WHERE ${open} > 0), 0)::text AS arriving,
             count(*) FILTER (WHERE ${open} > 0 AND coalesce(l.arriving_quantity, ${open}) < ${open})::int AS short,
             coalesce(sum(${open} - coalesce(l.arriving_quantity, ${open})) FILTER (WHERE ${open} > 0), 0)::text AS short_units
        FROM stock_document_lines l JOIN stock_documents d ON d.id = l.document_id
       WHERE l.document_id = ${id}::uuid AND d.company_id = ${companyId}::uuid AND d.kind = 'transfer'`);
    return { waiting: row?.waiting ?? 0, units: row?.units ?? '0', arriving: row?.arriving ?? '0', short: row?.short ?? 0, shortUnits: row?.short_units ?? '0' };
  }

  /** Keeps the arrived figure of up to 500 lines. A figure equal to what is on its way is the same as none given. */
  async saveArrivals(companyId: string, actorId: string, id: string, lines: { id: string; quantity: string }[]): Promise<{ ok: true } | { ok: false; problems: TransferLineProblem[] }> {
    if (lines.length > TRANSFER_CALL_MAX) throw new StockError(`Send at most ${String(TRANSFER_CALL_MAX)} lines at a time.`, 'TOO_MANY');
    return await this.db.transaction(async (tx) => {
      await this.movingOf(tx, companyId, id);
      const wanted = lines.filter((l) => UUID.test(l.id));
      const mine = wanted.length === 0 ? [] : await tx.execute<{ id: string; product_id: string; open: string }>(sql`SELECT l.id, l.product_id, ${TransferLinesService.OPEN}::text AS open FROM stock_document_lines l WHERE l.document_id = ${id}::uuid AND l.id IN (${list(wanted.map((l) => l.id), '::uuid')})`);
      const byId = new Map(mine.map((m) => [m.id, m]));
      const facts = await this.facts(tx, [...new Set(mine.map((m) => m.product_id))]);
      const problems: TransferLineProblem[] = [];
      const good: { id: string; q: number | null }[] = [];
      for (const l of lines) {
        const m = byId.get(l.id);
        const f = m === undefined ? undefined : facts.get(m.product_id);
        const text = l.quantity.trim();
        if (m === undefined) problems.push({ key: l.id, message: 'That line is not on this transfer.' });
        else if (!QTY.test(text)) problems.push({ key: l.id, message: 'The quantity is a number, like 12 or 2.5. Use 0 if none came.' });
        else if (Number(text) > Number(m.open)) problems.push({ key: l.id, message: `Only ${String(Number(m.open))} is on its way, and ${text} was entered.` });
        else if (f !== undefined && (text.includes('.') ? (text.split('.')[1] ?? '').replace(/0+$/, '').length : 0) > f.base.decimals) problems.push({ key: l.id, message: `${f.name} is counted in whole ${f.base.code}, so the quantity cannot have a decimal part.` });
        else good.push({ id: l.id, q: Number(text) === Number(m.open) ? null : Number(text) });
      }
      if (problems.length > 0) return { ok: false as const, problems };
      if (good.length > 0) {
        const values = sql.join(good.map((g) => sql`(${g.id}::uuid, ${g.q === null ? null : String(g.q)}::numeric)`), sql`, `);
        await tx.execute(sql`UPDATE stock_document_lines l SET arriving_quantity = v.q FROM (VALUES ${values}) AS v(id, q) WHERE l.id = v.id AND l.document_id = ${id}::uuid`);
      }
      return { ok: true as const };
    });
  }

  /** A pasted list or a scan of what arrived, by item code and quantity. What does not match a product on the transfer is reported by its row. */
  async importArrivals(companyId: string, actorId: string, id: string, rows: ImportRow[]): Promise<{ counted: number; problems: { row: number; code: string; message: string }[] }> {
    if (rows.length === 0 || rows.length > TRANSFER_IMPORT_MAX) throw new StockError(`Send between 1 and ${TRANSFER_IMPORT_MAX.toLocaleString('en-KE')} rows at a time.`, 'INVALID');
    return await this.db.transaction(async (tx) => {
      await this.movingOf(tx, companyId, id);
      const codes = [...new Set(rows.map((r) => r.code.trim().toLowerCase()).filter((c) => c !== '' && c.length <= 80))];
      const found = codes.length === 0 ? [] : await tx.execute<{ line_id: string; sku: string; stock_code: string; open: string }>(
        sql`SELECT l.id AS line_id, lower(p.sku) AS sku, lower(p.stock_code) AS stock_code, ${TransferLinesService.OPEN}::text AS open FROM stock_document_lines l JOIN products p ON p.id = l.product_id WHERE l.document_id = ${id}::uuid AND (lower(p.sku) IN (${list(codes)}) OR lower(p.stock_code) IN (${list(codes)}))`,
      );
      const byCode = new Map<string, (typeof found)[number]>();
      for (const f of found) {
        byCode.set(f.stock_code, f);
        if (!byCode.has(f.sku)) byCode.set(f.sku, f);
      }
      const problems: { row: number; code: string; message: string }[] = [];
      const sums = new Map<string, { open: number; q: number }>();
      for (const r of rows) {
        const hit = byCode.get(r.code.trim().toLowerCase());
        if (hit === undefined) {
          problems.push({ row: r.row, code: r.code, message: 'This item is not on the transfer.' });
          continue;
        }
        const cur = sums.get(hit.line_id) ?? { open: Number(hit.open), q: 0 };
        sums.set(hit.line_id, { open: cur.open, q: Math.round((cur.q + Number(r.quantity)) * 1000) / 1000 });
      }
      const good: { id: string; q: number | null }[] = [];
      for (const [lineId, v] of sums) {
        if (v.q > v.open) problems.push({ row: 0, code: lineId, message: `More than the ${String(v.open)} on its way was counted.` });
        else good.push({ id: lineId, q: v.q === v.open ? null : v.q });
      }
      if (good.length > 0) {
        const values = sql.join(good.map((g) => sql`(${g.id}::uuid, ${g.q === null ? null : String(g.q)}::numeric)`), sql`, `);
        await tx.execute(sql`UPDATE stock_document_lines l SET arriving_quantity = v.q FROM (VALUES ${values}) AS v(id, q) WHERE l.id = v.id AND l.document_id = ${id}::uuid`);
      }
      return { counted: good.length, problems };
    });
  }

  /** One change to the counts of many lines: all of it arrived, none of it, or a quantity (for the lines it does not exceed). */
  async changeArrivals(companyId: string, actorId: string, id: string, s: TransferSelector, patch: { mode: 'all' | 'none' | 'set'; quantity?: string }): Promise<{ changed: number; skipped: number }> {
    return await this.db.transaction(async (tx) => {
      await this.movingOf(tx, companyId, id);
      const where = this.where(id, s);
      const open = TransferLinesService.OPEN;
      const [all] = await tx.execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM stock_document_lines l WHERE ${where} AND ${open} > 0`);
      let done: { id: string }[];
      if (patch.mode === 'all') done = await tx.execute<{ id: string }>(sql`UPDATE stock_document_lines l SET arriving_quantity = NULL WHERE ${where} AND ${open} > 0 RETURNING l.id`);
      else if (patch.mode === 'none') done = await tx.execute<{ id: string }>(sql`UPDATE stock_document_lines l SET arriving_quantity = 0 WHERE ${where} AND ${open} > 0 RETURNING l.id`);
      else {
        const q = (patch.quantity ?? '').trim();
        if (!QTY.test(q)) throw new StockError('The quantity is a number, like 12 or 2.5.', 'INVALID');
        done = await tx.execute<{ id: string }>(sql`UPDATE stock_document_lines l SET arriving_quantity = CASE WHEN ${q}::numeric = ${open} THEN NULL ELSE ${q}::numeric END WHERE ${where} AND ${open} > 0 AND ${q}::numeric <= ${open} RETURNING l.id`);
      }
      return { changed: done.length, skipped: Math.max((all?.n ?? 0) - done.length, 0) };
    });
  }
}
