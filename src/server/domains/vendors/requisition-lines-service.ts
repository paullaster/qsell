import { and, eq, sql, type SQL } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { purchaseRequisitionLines, purchaseRequisitions } from '@/server/db/drizzle/schema';
import { FinanceError, type FinanceContext } from '@/server/domains/finance/errors';
import { escapeLike } from '@/server/domains/lookups/request';
import { checkRequisitionLine, type RequisitionLineForm } from '@/lib/purchase-requisition';
import type { ImportRow } from '@/lib/line-import';

type Tx = Parameters<Parameters<DrizzleDb['transaction']>[0]>[0];

/** The most lines one requisition holds. A stated safety limit far above any real document, not a design. */
export const REQ_LINES_MAX = 50_000;
/** The most lines one call writes. */
export const REQ_CALL_MAX = 500;
export const REQ_IMPORT_MAX = 2_000;

export interface LineProblem {
  key: string;
  message: string;
}
export type SavedLine = RequisitionLineForm & { id?: string };
export type Selector = { ids: string[] } | { query: string } | { all: true };

export interface LineView {
  id: string;
  no: number;
  productId: string;
  description: string;
  specification: string;
  quantity: string;
  unit: string;
  estimatedUnitPrice: string;
  amount: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const L = purchaseRequisitionLines;
const costText = (cost: string): string => (Number(cost) > 0 ? Number(cost).toFixed(2) : '');

/**
 * The lines of a requisition draft, kept on the server as they are written, so a document of ten thousand lines is never sent whole, never
 * drawn whole and never lost with a closed tab. Every call is checked again here (the draft is the writer's own, every unit is a unit of
 * measure, every stock item exists and counts in a unit of its own) and answers with the lines that need fixing, never one message for all.
 */
export class RequisitionLinesService {
  constructor(private readonly db: DrizzleDb) {}

  /** Locks the requisition and refuses unless it is the writer's own draft. */
  private async draftOf(tx: Tx, ctx: FinanceContext, id: string) {
    const [r] = await tx
      .select({ status: purchaseRequisitions.status, requester: purchaseRequisitions.requesterId })
      .from(purchaseRequisitions)
      .where(
        and(eq(purchaseRequisitions.companyId, ctx.companyId), eq(purchaseRequisitions.id, id)),
      )
      .for('update');
    if (r === undefined) throw new FinanceError('NOT_FOUND', 'That requisition does not exist.');
    if (r.status !== 'draft') throw new FinanceError('NOT_DRAFT', 'Only a draft can be changed.');
    if (r.requester !== null && r.requester !== ctx.actor.id)
      throw new FinanceError(
        'NOT_YOURS',
        'Only the person who wrote a requisition can change its draft.',
      );
  }

  /** The total of the lines, worked out by the database, never by adding up what a screen drew. */
  private async retotal(tx: Tx, id: string): Promise<string> {
    const [row] = await tx.execute<{ total: string }>(
      sql`UPDATE purchase_requisitions SET estimated_total = coalesce((SELECT sum(round(quantity * estimated_unit_price, 2)) FROM purchase_requisition_lines WHERE requisition_id = ${id}::uuid), 0), updated_at = now() WHERE id = ${id}::uuid RETURNING estimated_total::text AS total`,
    );
    return row?.total ?? '0';
  }

  private matching(id: string, query: string): SQL {
    if (query === '') return sql`requisition_id = ${id}::uuid`;
    const like = `%${escapeLike(query)}%`;
    return sql`requisition_id = ${id}::uuid AND (description ILIKE ${like} OR specification ILIKE ${like} OR unit ILIKE ${like} OR product_id IN (SELECT id FROM products WHERE sku ILIKE ${like} OR stock_code ILIKE ${like}))`;
  }

  /** A page of the lines in the order they were written, numbered from the start of the whole document, optionally only those that match a search. */
  async page(
    companyId: string,
    id: string,
    f: { query: string; offset: number; limit: number },
  ): Promise<{ rows: LineView[]; matching: number; count: number; total: string }> {
    const [head] = await this.db
      .select({ total: purchaseRequisitions.estimatedTotal })
      .from(purchaseRequisitions)
      .where(and(eq(purchaseRequisitions.companyId, companyId), eq(purchaseRequisitions.id, id)));
    if (head === undefined) throw new FinanceError('NOT_FOUND', 'That requisition does not exist.');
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
      estimated_unit_price: string;
      amount: string;
    }>(sql`
      WITH numbered AS (SELECT id, product_id, description, specification, quantity, unit, estimated_unit_price, row_number() OVER (ORDER BY position, id)::int AS no FROM purchase_requisition_lines WHERE requisition_id = ${id}::uuid)
      SELECT n.id, n.no, n.product_id, n.description, n.specification, n.quantity::text, n.unit, n.estimated_unit_price::text, round(n.quantity * n.estimated_unit_price, 2)::text AS amount
      FROM numbered n WHERE ${f.query === '' ? sql`true` : sql`n.id IN (SELECT id FROM purchase_requisition_lines WHERE ${this.matching(id, f.query.trim())})`}
      ORDER BY n.no LIMIT ${limit} OFFSET ${offset}`);
    const [counts] = await this.db.execute<{ all: number; found: number }>(
      sql`SELECT (SELECT count(*) FROM purchase_requisition_lines WHERE requisition_id = ${id}::uuid)::int AS "all", (SELECT count(*) FROM purchase_requisition_lines WHERE ${this.matching(id, f.query.trim())})::int AS found`,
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
        estimatedUnitPrice: r.estimated_unit_price,
        amount: r.amount,
      })),
      matching: counts?.found ?? 0,
      count: counts?.all ?? 0,
      total: head.total,
    };
  }

  /** Units of measure by what a person might write (code, name or symbol), each answered with the code that is stored. */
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

  /** For each stock item: the codes of the units it can be counted in (its own and its cases and packs), read for all items in two statements. */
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

  /** Every problem on these lines, by key; a line with none is not in the answer. Units are put right to their codes in `lines`. */
  private async problemsOf(
    tx: Tx,
    lines: { key: string; line: SavedLine }[],
  ): Promise<LineProblem[]> {
    const out: LineProblem[] = [];
    const codes = await this.unitCodes(tx);
    const items = await this.itemUnits(tx, [
      ...new Set(lines.map((x) => x.line.productId.trim()).filter((p) => p !== '')),
    ]);
    for (const { key, line } of lines) {
      const first = Object.values(checkRequisitionLine(line))[0];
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

  /** Writes up to 500 lines: those with an id are changed, those without are added at the end. Nothing is written if any line has a problem. */
  async upsert(
    ctx: FinanceContext,
    id: string,
    lines: SavedLine[],
  ): Promise<{ ok: true; ids: string[]; total: string } | { ok: false; problems: LineProblem[] }> {
    if (lines.length === 0)
      return {
        ok: true,
        ids: [],
        total: (await this.page(ctx.companyId, id, { query: '', offset: 0, limit: 1 })).total,
      };
    if (lines.length > REQ_CALL_MAX)
      throw new FinanceError('TOO_MANY', `Send at most ${String(REQ_CALL_MAX)} lines at a time.`);
    return await this.db.transaction(async (tx) => {
      await this.draftOf(tx, ctx, id);
      const keyed = lines.map((line, i) => ({
        key: line.id ?? `new-${String(i)}`,
        line: { ...line },
      }));
      const wanted = keyed.map((k) => k.line.id).filter((x): x is string => x !== undefined);
      const problems: LineProblem[] = wanted
        .filter((w) => !UUID.test(w))
        .map((w) => ({ key: w, message: 'That line is not on this requisition.' }));
      const mine = new Set(
        wanted.length === 0
          ? []
          : (
              await tx.execute<{ id: string }>(
                sql`SELECT id FROM purchase_requisition_lines WHERE requisition_id = ${id}::uuid AND id IN (${sql.join(
                  wanted.filter((w) => UUID.test(w)).map((w) => sql`${w}::uuid`),
                  sql`, `,
                )})`,
              )
            ).map((r) => r.id),
      );
      for (const w of wanted)
        if (UUID.test(w) && !mine.has(w))
          problems.push({ key: w, message: 'That line is not on this requisition.' });
      problems.push(...(await this.problemsOf(tx, keyed)));
      if (problems.length > 0) return { ok: false as const, problems };
      const [{ n } = { n: 0 }] = await tx.execute<{ n: number }>(
        sql`SELECT count(*)::int AS n FROM purchase_requisition_lines WHERE requisition_id = ${id}::uuid`,
      );
      if (n + keyed.filter((k) => k.line.id === undefined).length > REQ_LINES_MAX)
        throw new FinanceError(
          'TOO_MANY',
          `A requisition can have at most ${REQ_LINES_MAX.toLocaleString('en-KE')} lines.`,
        );
      const [{ top } = { top: -1 }] = await tx.execute<{ top: number }>(
        sql`SELECT coalesce(max(position), -1)::int AS top FROM purchase_requisition_lines WHERE requisition_id = ${id}::uuid`,
      );
      const created: { key: string; id: string }[] = [];
      const fresh = keyed.filter((k) => k.line.id === undefined);
      if (fresh.length > 0) {
        const made = await tx
          .insert(L)
          .values(
            fresh.map((k, i) => ({
              requisitionId: id,
              position: top + 1 + i,
              productId: k.line.productId.trim() === '' ? null : k.line.productId.trim(),
              description: k.line.description.trim(),
              specification:
                k.line.specification.trim() === '' ? null : k.line.specification.trim(),
              quantity: String(Math.round(Number(k.line.quantity) * 1000) / 1000),
              unit: k.line.unit,
              estimatedUnitPrice:
                k.line.estimatedUnitPrice.trim() === '' ? '0' : k.line.estimatedUnitPrice.trim(),
            })),
          )
          .returning({ id: L.id });
        for (const [i, m] of made.entries()) created.push({ key: fresh[i]?.key ?? '', id: m.id });
      }
      const changed = keyed.filter((k) => k.line.id !== undefined);
      if (changed.length > 0) {
        const values = sql.join(
          changed.map(
            (k) =>
              sql`(${k.line.id}::uuid, ${k.line.productId.trim() === '' ? null : k.line.productId.trim()}, ${k.line.description.trim()}, ${k.line.specification.trim() === '' ? null : k.line.specification.trim()}, ${String(Math.round(Number(k.line.quantity) * 1000) / 1000)}::numeric, ${k.line.unit}, ${k.line.estimatedUnitPrice.trim() === '' ? '0' : k.line.estimatedUnitPrice.trim()}::numeric)`,
          ),
          sql`, `,
        );
        await tx.execute(
          sql`UPDATE purchase_requisition_lines l SET product_id = v.product_id, description = v.description, specification = v.specification, quantity = v.quantity, unit = v.unit, estimated_unit_price = v.price FROM (VALUES ${values}) AS v(id, product_id, description, specification, quantity, unit, price) WHERE l.id = v.id AND l.requisition_id = ${id}::uuid`,
        );
      }
      return {
        ok: true as const,
        ids: created.map((c) => c.id),
        total: await this.retotal(tx, id),
      };
    });
  }

  /** Stock items added to the end: the name, the unit it is usually bought in and a price to start from are read here, never taken from the screen. */
  async addItems(
    ctx: FinanceContext,
    id: string,
    items: { productId: string; quantity: string }[],
  ): Promise<{ ok: true; added: number; total: string } | { ok: false; problems: LineProblem[] }> {
    if (items.length === 0 || items.length > REQ_CALL_MAX)
      throw new FinanceError(
        'INVALID',
        `Add between 1 and ${String(REQ_CALL_MAX)} items at a time.`,
      );
    return await this.db.transaction(async (tx) => {
      await this.draftOf(tx, ctx, id);
      const ids = [...new Set(items.map((i) => i.productId))].filter(
        (p) => p.length > 0 && p.length <= 80,
      );
      const found =
        ids.length === 0
          ? []
          : await tx.execute<{ id: string; name: string; unit: string; cost: string }>(
              sql`SELECT p.id, p.name, u.code AS unit, p.cost_price::text AS cost FROM products p JOIN units_of_measure u ON u.id = p.base_unit_id WHERE p.id IN (${sql.join(
                ids.map((p) => sql`${p}`),
                sql`, `,
              )}) AND p.deleted_at IS NULL`,
            );
      const byId = new Map(found.map((p) => [p.id, p]));
      const problems: LineProblem[] = [];
      const rows = items.flatMap((it, i) => {
        const p = byId.get(it.productId);
        const q = it.quantity.trim();
        if (p === undefined)
          problems.push({ key: `new-${String(i)}`, message: 'That stock item does not exist.' });
        else if (!/^\d{1,11}(\.\d{1,3})?$/.test(q) || Number(q) <= 0)
          problems.push({
            key: `new-${String(i)}`,
            message: 'The quantity is a number above zero, like 12 or 2.5.',
          });
        else
          return [
            {
              line: {
                productId: p.id,
                description: p.name,
                specification: '',
                quantity: q,
                unit: p.unit,
                estimatedUnitPrice: Number(p.cost) > 0 ? Number(p.cost).toFixed(2) : '',
              } satisfies SavedLine,
            },
          ];
        return [];
      });
      if (problems.length > 0) return { ok: false as const, problems };
      const [{ n } = { n: 0 }] = await tx.execute<{ n: number }>(
        sql`SELECT count(*)::int AS n FROM purchase_requisition_lines WHERE requisition_id = ${id}::uuid`,
      );
      if (n + rows.length > REQ_LINES_MAX)
        throw new FinanceError(
          'TOO_MANY',
          `A requisition can have at most ${REQ_LINES_MAX.toLocaleString('en-KE')} lines.`,
        );
      const [{ top } = { top: -1 }] = await tx.execute<{ top: number }>(
        sql`SELECT coalesce(max(position), -1)::int AS top FROM purchase_requisition_lines WHERE requisition_id = ${id}::uuid`,
      );
      await tx
        .insert(L)
        .values(
          rows.map((r, i) => ({
            requisitionId: id,
            position: top + 1 + i,
            productId: r.line.productId,
            description: r.line.description,
            specification: null,
            quantity: String(Math.round(Number(r.line.quantity) * 1000) / 1000),
            unit: r.line.unit,
            estimatedUnitPrice: r.line.estimatedUnitPrice === '' ? '0' : r.line.estimatedUnitPrice,
          })),
        );
      return { ok: true as const, added: rows.length, total: await this.retotal(tx, id) };
    });
  }

  /**
   * A pasted list or a spreadsheet, up to 2,000 rows a call. Each code is looked up as an item code (the SKU or the stock code), all in one
   * statement. What is not found, or does not count in the unit written, is reported by its row in the pasted text; the rest is added.
   */
  async importRows(
    ctx: FinanceContext,
    id: string,
    rows: ImportRow[],
  ): Promise<{
    added: number;
    problems: { row: number; code: string; message: string }[];
    total: string;
  }> {
    if (rows.length === 0 || rows.length > REQ_IMPORT_MAX)
      throw new FinanceError(
        'INVALID',
        `Send between 1 and ${REQ_IMPORT_MAX.toLocaleString('en-KE')} rows at a time.`,
      );
    return await this.db.transaction(async (tx) => {
      await this.draftOf(tx, ctx, id);
      const codes = [
        ...new Set(
          rows.map((r) => r.code.trim().toLowerCase()).filter((c) => c !== '' && c.length <= 80),
        ),
      ];
      const found =
        codes.length === 0
          ? []
          : await tx.execute<{
              id: string;
              name: string;
              unit: string;
              cost: string;
              sku: string;
              stock_code: string;
            }>(
              sql`SELECT p.id, p.name, u.code AS unit, p.cost_price::text AS cost, lower(p.sku) AS sku, lower(p.stock_code) AS stock_code FROM products p JOIN units_of_measure u ON u.id = p.base_unit_id WHERE p.deleted_at IS NULL AND (lower(p.sku) IN (${sql.join(
                codes.map((c) => sql`${c}`),
                sql`, `,
              )}) OR lower(p.stock_code) IN (${sql.join(
                codes.map((c) => sql`${c}`),
                sql`, `,
              )}))`,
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
      const lines: SavedLine[] = [];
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
          estimatedUnitPrice:
            r.price !== '' ? r.price : costText(p.cost),
        });
      }
      if (lines.length > 0) {
        const [{ n } = { n: 0 }] = await tx.execute<{ n: number }>(
          sql`SELECT count(*)::int AS n FROM purchase_requisition_lines WHERE requisition_id = ${id}::uuid`,
        );
        if (n + lines.length > REQ_LINES_MAX)
          throw new FinanceError(
            'TOO_MANY',
            `A requisition can have at most ${REQ_LINES_MAX.toLocaleString('en-KE')} lines.`,
          );
        const [{ top } = { top: -1 }] = await tx.execute<{ top: number }>(
          sql`SELECT coalesce(max(position), -1)::int AS top FROM purchase_requisition_lines WHERE requisition_id = ${id}::uuid`,
        );
        await tx
          .insert(L)
          .values(
            lines.map((l, i) => ({
              requisitionId: id,
              position: top + 1 + i,
              productId: l.productId,
              description: l.description,
              specification: null,
              quantity: String(Math.round(Number(l.quantity) * 1000) / 1000),
              unit: l.unit,
              estimatedUnitPrice: l.estimatedUnitPrice === '' ? '0' : l.estimatedUnitPrice,
            })),
          );
      }
      return { added: lines.length, problems, total: await this.retotal(tx, id) };
    });
  }

  private where(id: string, s: Selector): SQL {
    if ('ids' in s) {
      const ids = s.ids.filter((x) => UUID.test(x));
      if (ids.length === 0) throw new FinanceError('INVALID', 'Choose at least one line.');
      return sql`requisition_id = ${id}::uuid AND id IN (${sql.join(
        ids.map((x) => sql`${x}::uuid`),
        sql`, `,
      )})`;
    }
    if ('query' in s) {
      if (s.query.trim() === '') throw new FinanceError('INVALID', 'Say what to look for first.');
      return this.matching(id, s.query.trim());
    }
    return sql`requisition_id = ${id}::uuid`;
  }

  /** Takes lines out, the chosen ones, all those a search finds, or all of them. */
  async remove(
    ctx: FinanceContext,
    id: string,
    s: Selector,
  ): Promise<{ removed: number; total: string }> {
    if ('ids' in s && s.ids.length > 1_000)
      throw new FinanceError(
        'TOO_MANY',
        'Choose at most 1,000 lines by hand; to take out more, search for them and remove all that are found.',
      );
    return await this.db.transaction(async (tx) => {
      await this.draftOf(tx, ctx, id);
      const gone = await tx.execute<{ id: string }>(
        sql`DELETE FROM purchase_requisition_lines WHERE ${this.where(id, s)} RETURNING id`,
      );
      return { removed: gone.length, total: await this.retotal(tx, id) };
    });
  }

  /**
   * One change on many lines at once, in one statement: a unit (only for lines that can count in it: a line for a stock item takes only that
   * item's own units), a price, or a rise or fall of the price by a percentage.
   */
  async change(
    ctx: FinanceContext,
    id: string,
    s: Selector,
    patch: { unit?: string; estimatedUnitPrice?: string; priceChangePercent?: string },
  ): Promise<{ changed: number; skipped: number; total: string }> {
    return await this.db.transaction(async (tx) => {
      await this.draftOf(tx, ctx, id);
      const where = this.where(id, s);
      const [all] = await tx.execute<{ n: number }>(
        sql`SELECT count(*)::int AS n FROM purchase_requisition_lines WHERE ${where}`,
      );
      let changed = 0;
      if (patch.unit !== undefined) {
        const code = (await this.unitCodes(tx)).get(patch.unit.trim().toLowerCase());
        if (code === undefined) throw new FinanceError('INVALID', 'Choose the unit from the list.');
        const done = await tx.execute<{ id: string }>(
          sql`UPDATE purchase_requisition_lines l SET unit = ${code} WHERE ${where} AND (l.product_id IS NULL OR EXISTS (SELECT 1 FROM products p JOIN units_of_measure u ON u.id = p.base_unit_id WHERE p.id = l.product_id AND u.code = ${code}) OR EXISTS (SELECT 1 FROM product_units pu JOIN units_of_measure u ON u.id = pu.unit_id WHERE pu.product_id = l.product_id AND u.code = ${code})) RETURNING l.id`,
        );
        changed = Math.max(changed, done.length);
      }
      if (patch.estimatedUnitPrice !== undefined) {
        if (!/^\d{1,12}(\.\d{1,2})?$/.test(patch.estimatedUnitPrice.trim()))
          throw new FinanceError('INVALID', 'The price is an amount, like 250 or 99.50.');
        const done = await tx.execute<{ id: string }>(
          sql`UPDATE purchase_requisition_lines SET estimated_unit_price = ${patch.estimatedUnitPrice.trim()}::numeric WHERE ${where} RETURNING id`,
        );
        changed = Math.max(changed, done.length);
      }
      if (patch.priceChangePercent !== undefined) {
        const pct = Number(patch.priceChangePercent);
        if (!Number.isFinite(pct) || pct <= -100 || pct > 1000)
          throw new FinanceError(
            'INVALID',
            'The change is a percentage above -100 and up to 1000.',
          );
        const done = await tx.execute<{ id: string }>(
          sql`UPDATE purchase_requisition_lines SET estimated_unit_price = round(estimated_unit_price * (1 + ${pct}::numeric / 100), 2) WHERE ${where} RETURNING id`,
        );
        changed = Math.max(changed, done.length);
      }
      return {
        changed,
        skipped: Math.max((all?.n ?? 0) - changed, 0),
        total: await this.retotal(tx, id),
      };
    });
  }

  /** How many lines a requisition holds, for the checks before it is sent. */
  async count(companyId: string, id: string): Promise<number> {
    return (await this.page(companyId, id, { query: '', offset: 0, limit: 1 })).count;
  }

  /** Every line checked again before the requisition is sent for approval, set by set; the first lines that fail are named by their number. */
  async checkAll(companyId: string, id: string): Promise<{ no: number; message: string }[]> {
    const out: { no: number; message: string }[] = [];
    for (let offset = 0; out.length < 20; offset += 200) {
      const page = await this.page(companyId, id, { query: '', offset, limit: 200 });
      if (page.rows.length === 0) break;
      const problems = await this.db.transaction(
        async (tx) =>
          await this.problemsOf(
            tx,
            page.rows.map((r) => ({
              key: String(r.no),
              line: {
                productId: r.productId,
                description: r.description,
                specification: r.specification,
                quantity: r.quantity,
                unit: r.unit,
                estimatedUnitPrice:
                  r.estimatedUnitPrice === '0.00' || r.estimatedUnitPrice === '0'
                    ? ''
                    : r.estimatedUnitPrice,
              },
            })),
          ),
      );
      for (const p of problems) out.push({ no: Number(p.key), message: p.message });
    }
    return out.slice(0, 20);
  }
}
