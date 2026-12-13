import { and, eq, sql, type SQL } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { rfqLines, rfqs } from '@/server/db/drizzle/schema';
import { FinanceError, type FinanceContext } from '@/server/domains/finance/errors';
import { escapeLike } from '@/server/domains/lookups/request';
import { checkRfqLine, type RfqLineForm } from '@/lib/rfq';
import type { ImportRow } from '@/lib/line-import';
import { DOCUMENT_LINES_MAX, insertInChunks } from './chunks';

type Tx = Parameters<Parameters<DrizzleDb['transaction']>[0]>[0];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const RFQ_CALL_MAX = 500;
export const RFQ_IMPORT_MAX = 2_000;

export interface RfqLineProblem {
  key: string;
  message: string;
}
export type RfqSelector = { ids: string[] } | { query: string } | { all: true };
export type RfqSavedLine = RfqLineForm & { id?: string };
export interface RfqLineView {
  id: string;
  no: number;
  productId: string;
  description: string;
  specification: string;
  quantity: string;
  unit: string;
  requiredDate: string;
}

/**
 * The lines of a request for quotation draft (what is wanted), kept on the server as they are written and read a page at a time, so a request of
 * ten thousand lines costs no more to open than one of ten. Every call is checked again here: the request is still a draft, every unit is a unit of
 * measure, every stock item exists and is counted in a unit of its own.
 */
export class RfqLinesService {
  constructor(private readonly db: DrizzleDb) {}

  private async draftOf(tx: Tx, ctx: FinanceContext, id: string) {
    const [r] = await tx
      .select({ status: rfqs.status })
      .from(rfqs)
      .where(and(eq(rfqs.companyId, ctx.companyId), eq(rfqs.id, id)))
      .for('update');
    if (r === undefined)
      throw new FinanceError('NOT_FOUND', 'That request for quotation does not exist.');
    if (r.status !== 'draft')
      throw new FinanceError(
        'NOT_DRAFT',
        'Only a draft can be edited. Send an addendum to change an issued request.',
      );
  }

  private matching(id: string, query: string): SQL {
    if (query === '') return sql`rfq_id = ${id}::uuid`;
    const like = `%${escapeLike(query)}%`;
    return sql`rfq_id = ${id}::uuid AND (description ILIKE ${like} OR specification ILIKE ${like} OR unit ILIKE ${like} OR product_id IN (SELECT id FROM products WHERE sku ILIKE ${like} OR stock_code ILIKE ${like}))`;
  }

  async page(
    companyId: string,
    id: string,
    f: { query: string; offset: number; limit: number },
  ): Promise<{ rows: RfqLineView[]; matching: number; count: number }> {
    const [head] = await this.db
      .select({ id: rfqs.id })
      .from(rfqs)
      .where(and(eq(rfqs.companyId, companyId), eq(rfqs.id, id)));
    if (head === undefined)
      throw new FinanceError('NOT_FOUND', 'That request for quotation does not exist.');
    const limit = Math.min(Math.max(Math.floor(f.limit), 1), 200);
    const offset = Math.max(Math.floor(f.offset), 0);
    const rows = await this.db.execute<{
      id: string;
      no: number;
      product_id: string | null;
      description: string;
      specification: string | null;
      quantity: string;
      unit: string;
      required_date: string | null;
    }>(sql`
      WITH numbered AS (SELECT id, product_id, description, specification, quantity, unit, required_date, row_number() OVER (ORDER BY position, id)::int AS no FROM rfq_lines WHERE rfq_id = ${id}::uuid)
      SELECT n.id, n.no, n.product_id, n.description, n.specification, n.quantity::text, n.unit, n.required_date::text
      FROM numbered n WHERE ${f.query.trim() === '' ? sql`true` : sql`n.id IN (SELECT id FROM rfq_lines WHERE ${this.matching(id, f.query.trim())})`}
      ORDER BY n.no LIMIT ${limit} OFFSET ${offset}`);
    const [counts] = await this.db.execute<{ all: number; found: number }>(
      sql`SELECT (SELECT count(*) FROM rfq_lines WHERE rfq_id = ${id}::uuid)::int AS "all", (SELECT count(*) FROM rfq_lines WHERE ${this.matching(id, f.query.trim())})::int AS found`,
    );
    return {
      rows: rows.map((r) => ({
        id: r.id,
        no: r.no,
        productId: r.product_id ?? '',
        description: r.description,
        specification: r.specification ?? '',
        quantity: r.quantity,
        unit: r.unit,
        requiredDate: r.required_date ?? '',
      })),
      matching: counts?.found ?? 0,
      count: counts?.all ?? 0,
    };
  }

  private async unitCodes(tx: Tx): Promise<Map<string, string>> {
    const known = await tx.execute<{ code: string; name: string; symbol: string | null }>(
      sql`SELECT code, name, symbol FROM units_of_measure WHERE is_active`,
    );
    const map = new Map<string, string>();
    for (const u of known)
      for (const w of [u.code, u.name, u.symbol])
        if (typeof w === 'string' && w !== '') map.set(w.toLowerCase(), u.code);
    return map;
  }

  private async itemUnits(
    tx: Tx,
    productIds: readonly string[],
  ): Promise<{ known: Set<string>; units: Map<string, Set<string>> }> {
    const units = new Map<string, Set<string>>();
    if (productIds.length === 0) return { known: new Set(), units };
    const list = sql.join(
      productIds.map((p) => sql`${p}`),
      sql`, `,
    );
    const own = await tx.execute<{ id: string; code: string }>(
      sql`SELECT p.id, u.code FROM products p JOIN units_of_measure u ON u.id = p.base_unit_id WHERE p.id IN (${list})`,
    );
    const more = await tx.execute<{ id: string; code: string }>(
      sql`SELECT pu.product_id AS id, u.code FROM product_units pu JOIN units_of_measure u ON u.id = pu.unit_id WHERE pu.product_id IN (${list})`,
    );
    for (const r of [...own, ...more])
      (units.get(r.id) ?? units.set(r.id, new Set()).get(r.id))?.add(r.code.toLowerCase());
    return { known: new Set(own.map((r) => r.id)), units };
  }

  private async problemsOf(
    tx: Tx,
    lines: { key: string; line: RfqSavedLine }[],
  ): Promise<RfqLineProblem[]> {
    const out: RfqLineProblem[] = [];
    const codes = await this.unitCodes(tx);
    const items = await this.itemUnits(tx, [
      ...new Set(lines.map((x) => x.line.productId.trim()).filter((p) => p !== '')),
    ]);
    for (const { key, line } of lines) {
      const first = Object.values(checkRfqLine(line))[0];
      if (first !== undefined) {
        out.push({ key, message: first });
        continue;
      }
      const code = codes.get(line.unit.trim().toLowerCase());
      if (code === undefined) {
        out.push({
          key,
          message: `Choose the unit from the list. “${line.unit.trim()}” is not one of the units of measure.`,
        });
        continue;
      }
      line.unit = code;
      const p = line.productId.trim();
      if (p === '') continue;
      if (!items.known.has(p)) out.push({ key, message: 'That stock item does not exist.' });
      else if (items.units.get(p)?.has(code.toLowerCase()) !== true)
        out.push({
          key,
          message: `“${code}” is not one of this item's units. Choose one of the units offered for it.`,
        });
    }
    return out;
  }

  private async append(tx: Tx, id: string, lines: RfqLineForm[]): Promise<void> {
    const [{ n } = { n: 0 }] = await tx.execute<{ n: number }>(
      sql`SELECT count(*)::int AS n FROM rfq_lines WHERE rfq_id = ${id}::uuid`,
    );
    if (n + lines.length > DOCUMENT_LINES_MAX)
      throw new FinanceError(
        'TOO_MANY',
        `A request can have at most ${DOCUMENT_LINES_MAX.toLocaleString('en-KE')} lines.`,
      );
    const [{ top } = { top: -1 }] = await tx.execute<{ top: number }>(
      sql`SELECT coalesce(max(position), -1)::int AS top FROM rfq_lines WHERE rfq_id = ${id}::uuid`,
    );
    await insertInChunks(
      tx,
      rfqLines,
      lines.map((l, i) => ({
        rfqId: id,
        position: top + 1 + i,
        productId: l.productId.trim() === '' ? null : l.productId.trim(),
        description: l.description.trim(),
        specification: l.specification.trim() === '' ? null : l.specification.trim(),
        quantity: String(Math.round(Number(l.quantity) * 1000) / 1000),
        unit: l.unit,
        requiredDate: l.requiredDate.trim() === '' ? null : l.requiredDate.trim(),
      })),
    );
  }

  /** Writes up to 500 lines: those with an id are changed, those without are added at the end. Nothing is written if any line has a problem. */
  async upsert(
    ctx: FinanceContext,
    id: string,
    lines: RfqSavedLine[],
  ): Promise<{ ok: true } | { ok: false; problems: RfqLineProblem[] }> {
    if (lines.length > RFQ_CALL_MAX)
      throw new FinanceError('TOO_MANY', `Send at most ${String(RFQ_CALL_MAX)} lines at a time.`);
    return await this.db.transaction(async (tx) => {
      await this.draftOf(tx, ctx, id);
      const keyed = lines.map((line, i) => ({
        key: line.id ?? `new-${String(i)}`,
        line: { ...line },
      }));
      const wanted = keyed.flatMap((k) => (k.line.id === undefined ? [] : [k.line.id]));
      const valid = wanted.filter((w) => UUID.test(w));
      const mine = new Set(
        valid.length === 0
          ? []
          : (
              await tx.execute<{ id: string }>(
                sql`SELECT id FROM rfq_lines WHERE rfq_id = ${id}::uuid AND id IN (${sql.join(
                  valid.map((w) => sql`${w}::uuid`),
                  sql`, `,
                )})`,
              )
            ).map((r) => r.id),
      );
      const problems: RfqLineProblem[] = wanted
        .filter((w) => !mine.has(w))
        .map((w) => ({ key: w, message: 'That line is not on this request.' }));
      problems.push(
        ...(await this.problemsOf(
          tx,
          keyed.filter((k) => k.line.id === undefined || mine.has(k.line.id)),
        )),
      );
      if (problems.length > 0) return { ok: false as const, problems };
      const changed = keyed.filter((k) => k.line.id !== undefined);
      if (changed.length > 0) {
        const values = sql.join(
          changed.map(
            (k) =>
              sql`(${k.line.id}::uuid, ${k.line.productId.trim() === '' ? null : k.line.productId.trim()}, ${k.line.description.trim()}, ${k.line.specification.trim() === '' ? null : k.line.specification.trim()}, ${String(Math.round(Number(k.line.quantity) * 1000) / 1000)}::numeric, ${k.line.unit}, ${k.line.requiredDate.trim() === '' ? null : k.line.requiredDate.trim()}::date)`,
          ),
          sql`, `,
        );
        await tx.execute(
          sql`UPDATE rfq_lines l SET product_id = v.product_id, description = v.description, specification = v.specification, quantity = v.quantity, unit = v.unit, required_date = v.required_date FROM (VALUES ${values}) AS v(id, product_id, description, specification, quantity, unit, required_date) WHERE l.id = v.id AND l.rfq_id = ${id}::uuid`,
        );
      }
      const fresh = keyed.filter((k) => k.line.id === undefined).map((k) => k.line);
      if (fresh.length > 0) await this.append(tx, id, fresh);
      return { ok: true as const };
    });
  }

  async addItems(
    ctx: FinanceContext,
    id: string,
    items: { productId: string; quantity: string }[],
  ): Promise<{ ok: true; added: number } | { ok: false; problems: RfqLineProblem[] }> {
    if (items.length === 0 || items.length > RFQ_CALL_MAX)
      throw new FinanceError(
        'INVALID',
        `Add between 1 and ${String(RFQ_CALL_MAX)} items at a time.`,
      );
    return await this.db.transaction(async (tx) => {
      await this.draftOf(tx, ctx, id);
      const ids = [...new Set(items.map((i) => i.productId))].filter(
        (p) => p.length > 0 && p.length <= 80,
      );
      const found =
        ids.length === 0
          ? []
          : await tx.execute<{ id: string; name: string; unit: string }>(
              sql`SELECT p.id, p.name, u.code AS unit FROM products p JOIN units_of_measure u ON u.id = p.base_unit_id WHERE p.id IN (${sql.join(
                ids.map((p) => sql`${p}`),
                sql`, `,
              )}) AND p.deleted_at IS NULL`,
            );
      const byId = new Map(found.map((p) => [p.id, p]));
      const problems: RfqLineProblem[] = [];
      const lines: RfqLineForm[] = [];
      items.forEach((it, i) => {
        const p = byId.get(it.productId);
        const q = it.quantity.trim();
        if (p === undefined)
          problems.push({ key: `new-${String(i)}`, message: 'That stock item does not exist.' });
        else if (!/^\d{1,11}(\.\d{1,3})?$/.test(q) || Number(q) <= 0)
          problems.push({
            key: `new-${String(i)}`,
            message: 'The quantity is a number above zero, with up to three decimals.',
          });
        else
          lines.push({
            productId: p.id,
            description: p.name,
            specification: '',
            quantity: q,
            unit: p.unit,
            requiredDate: '',
          });
      });
      if (problems.length > 0) return { ok: false as const, problems };
      await this.append(tx, id, lines);
      return { ok: true as const, added: lines.length };
    });
  }

  /** A pasted list or a spreadsheet, up to 2,000 rows a call (price is not asked for here): code, quantity and optionally the unit. What cannot be taken is reported by its row. */
  async importRows(
    ctx: FinanceContext,
    id: string,
    rows: ImportRow[],
  ): Promise<{ added: number; problems: { row: number; code: string; message: string }[] }> {
    if (rows.length === 0 || rows.length > RFQ_IMPORT_MAX)
      throw new FinanceError(
        'INVALID',
        `Send between 1 and ${RFQ_IMPORT_MAX.toLocaleString('en-KE')} rows at a time.`,
      );
    return await this.db.transaction(async (tx) => {
      await this.draftOf(tx, ctx, id);
      const codes = [
        ...new Set(
          rows.map((r) => r.code.trim().toLowerCase()).filter((c) => c !== '' && c.length <= 80),
        ),
      ];
      const list = sql.join(
        codes.map((c) => sql`${c}`),
        sql`, `,
      );
      const found =
        codes.length === 0
          ? []
          : await tx.execute<{
              id: string;
              name: string;
              unit: string;
              sku: string;
              stock_code: string;
            }>(
              sql`SELECT p.id, p.name, u.code AS unit, lower(p.sku) AS sku, lower(p.stock_code) AS stock_code FROM products p JOIN units_of_measure u ON u.id = p.base_unit_id WHERE p.deleted_at IS NULL AND (lower(p.sku) IN (${list}) OR lower(p.stock_code) IN (${list}))`,
            );
      const byCode = new Map<string, (typeof found)[number]>();
      for (const p of found) {
        byCode.set(p.stock_code, p);
        if (!byCode.has(p.sku)) byCode.set(p.sku, p);
      }
      const unitMap = await this.unitCodes(tx);
      const items = await this.itemUnits(
        tx,
        found.map((p) => p.id),
      );
      const problems: { row: number; code: string; message: string }[] = [];
      const lines: RfqLineForm[] = [];
      for (const r of rows) {
        const p = byCode.get(r.code.trim().toLowerCase());
        if (p === undefined) {
          problems.push({ row: r.row, code: r.code, message: 'No item has this code.' });
          continue;
        }
        let unit = p.unit;
        if (r.unit.trim() !== '') {
          const code = unitMap.get(r.unit.trim().toLowerCase());
          if (code === undefined || items.units.get(p.id)?.has(code.toLowerCase()) !== true) {
            problems.push({
              row: r.row,
              code: r.code,
              message: `“${r.unit.trim()}” is not one of this item's units.`,
            });
            continue;
          }
          unit = code;
        }
        lines.push({
          productId: p.id,
          description: p.name,
          specification: '',
          quantity: r.quantity,
          unit,
          requiredDate: '',
        });
      }
      if (lines.length > 0) await this.append(tx, id, lines);
      return { added: lines.length, problems };
    });
  }

  private where(id: string, s: RfqSelector): SQL {
    if ('ids' in s) {
      const ids = s.ids.filter((x) => UUID.test(x));
      if (ids.length === 0) throw new FinanceError('INVALID', 'Choose at least one line.');
      return sql`rfq_id = ${id}::uuid AND id IN (${sql.join(
        ids.map((x) => sql`${x}::uuid`),
        sql`, `,
      )})`;
    }
    if ('query' in s) {
      if (s.query.trim() === '') throw new FinanceError('INVALID', 'Say what to look for first.');
      return this.matching(id, s.query.trim());
    }
    return sql`rfq_id = ${id}::uuid`;
  }

  async remove(ctx: FinanceContext, id: string, s: RfqSelector): Promise<{ removed: number }> {
    if ('ids' in s && s.ids.length > 1_000)
      throw new FinanceError(
        'TOO_MANY',
        'Choose at most 1,000 lines by hand; to take out more, search for them and remove all that are found.',
      );
    return await this.db.transaction(async (tx) => {
      await this.draftOf(tx, ctx, id);
      const gone = await tx.execute<{ id: string }>(
        sql`DELETE FROM rfq_lines WHERE ${this.where(id, s)} RETURNING id`,
      );
      return { removed: gone.length };
    });
  }

  /** One change on many lines at once: the unit (only for lines that can count in it) or the day the goods are needed. */
  async change(
    ctx: FinanceContext,
    id: string,
    s: RfqSelector,
    patch: { unit?: string; requiredDate?: string },
  ): Promise<{ changed: number; skipped: number }> {
    return await this.db.transaction(async (tx) => {
      await this.draftOf(tx, ctx, id);
      const where = this.where(id, s);
      const [all] = await tx.execute<{ n: number }>(
        sql`SELECT count(*)::int AS n FROM rfq_lines WHERE ${where}`,
      );
      let changed = 0;
      if (patch.unit !== undefined) {
        const code = (await this.unitCodes(tx)).get(patch.unit.trim().toLowerCase());
        if (code === undefined) throw new FinanceError('INVALID', 'Choose the unit from the list.');
        const done = await tx.execute<{ id: string }>(
          sql`UPDATE rfq_lines l SET unit = ${code} WHERE ${where} AND (l.product_id IS NULL OR EXISTS (SELECT 1 FROM products p JOIN units_of_measure u ON u.id = p.base_unit_id WHERE p.id = l.product_id AND u.code = ${code}) OR EXISTS (SELECT 1 FROM product_units pu JOIN units_of_measure u ON u.id = pu.unit_id WHERE pu.product_id = l.product_id AND u.code = ${code})) RETURNING l.id`,
        );
        changed = Math.max(changed, done.length);
      }
      if (patch.requiredDate !== undefined) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(patch.requiredDate))
          throw new FinanceError('INVALID', 'Use a date like 2026-12-31.');
        const done = await tx.execute<{ id: string }>(
          sql`UPDATE rfq_lines SET required_date = ${patch.requiredDate}::date WHERE ${where} RETURNING id`,
        );
        changed = Math.max(changed, done.length);
      }
      return { changed, skipped: Math.max((all?.n ?? 0) - changed, 0) };
    });
  }

  async count(companyId: string, id: string): Promise<number> {
    return (await this.page(companyId, id, { query: '', offset: 0, limit: 1 })).count;
  }
}
