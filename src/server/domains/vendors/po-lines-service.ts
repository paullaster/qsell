import { and, eq, sql, type SQL } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { purchaseOrderLines, purchaseOrders } from '@/server/db/drizzle/schema';
import { FinanceError, type FinanceContext } from '@/server/domains/finance/errors';
import { escapeLike } from '@/server/domains/lookups/request';
import {
  checkPoLine,
  lineAmounts,
  orderTotals,
  toMoney,
  type PoLineForm,
} from '@/lib/purchase-order';
import type { ImportRow } from '@/lib/line-import';
import { DOCUMENT_LINES_MAX, INSERT_CHUNK, insertInChunks } from './chunks';
import type { PurchaseOrderService } from './po-service';

type Tx = Parameters<Parameters<DrizzleDb['transaction']>[0]>[0];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const PO_CALL_MAX = 500;
export const PO_IMPORT_MAX = 2_000;

export interface PoLineProblem {
  key: string;
  message: string;
}
export type PoSelector = { ids: string[] } | { query: string } | { all: true };
export type PoSavedLine = PoLineForm & { id?: string };

export interface PoLineView {
  id: string;
  no: number;
  productId: string;
  productLabel: string;
  description: string;
  specification: string;
  quantity: string;
  unit: string;
  unitPrice: string;
  discountPercent: string;
  discountAmount: string;
  taxCategoryId: string;
  taxName: string;
  taxRate: string;
  unitSize: string;
  expectedDate: string;
  amount: string;
  received: string;
  invoiced: string;
}

const formOf = (r: {
  productId: string | null;
  description: string;
  specification: string | null;
  quantity: string;
  unit: string;
  unitSize: string;
  unitPrice: string;
  discountPercent: string;
  discountAmount: string | null;
  taxRate: string;
  taxCategoryId: string | null;
  expectedDate: string | null;
}): PoLineForm => ({
  productId: r.productId ?? '',
  description: r.description,
  specification: r.specification ?? '',
  quantity: r.quantity,
  unit: r.unit,
  unitSize: r.unitSize,
  unitPrice: r.unitPrice,
  discountPercent: r.discountPercent,
  discountAmount: r.discountAmount ?? '',
  taxRate: r.taxRate,
  taxCategoryId: r.taxCategoryId ?? '',
  expectedDate: r.expectedDate ?? '',
});

/**
 * The lines of a purchase order draft, kept on the server as they are written and read a page at a time, so an order of ten thousand lines
 * costs no more to open than one of ten. The rules of a line are the order's own (the same unit, tax and discount checks as saving the whole
 * order); the totals are worked out here, in parts, never from what a screen drew.
 */
export class PoLinesService {
  constructor(
    private readonly db: DrizzleDb,
    private readonly orders: PurchaseOrderService,
  ) {}

  private async draftOf(tx: Tx, ctx: FinanceContext, id: string) {
    const po = await this.orders.lock(tx, ctx.companyId, id);
    if (po.status !== 'draft')
      throw new FinanceError(
        'NOT_DRAFT',
        'Only a draft can be edited. Change a released order by an amendment.',
      );
    if (po.contractId !== null)
      throw new FinanceError(
        'FROM_CONTRACT',
        'This order was called off a contract at the contract’s prices, so its lines are not edited.',
      );
    return po;
  }

  /** The order's totals, added up in parts of 2,000 lines with the order's own arithmetic, and written to the order. */
  async retotal(tx: Tx, id: string): Promise<{ subtotal: string; tax: string; total: string }> {
    let subtotal = 0;
    let tax = 0;
    let after = -1;
    for (;;) {
      const part = await tx
        .select({
          position: purchaseOrderLines.position,
          quantity: purchaseOrderLines.quantity,
          unitPrice: purchaseOrderLines.unitPrice,
          discountPercent: purchaseOrderLines.discountPercent,
          discountAmount: purchaseOrderLines.discountAmount,
          taxRate: purchaseOrderLines.taxRate,
        })
        .from(purchaseOrderLines)
        .where(and(eq(purchaseOrderLines.poId, id), sql`${purchaseOrderLines.position} > ${after}`))
        .orderBy(purchaseOrderLines.position)
        .limit(2_000);
      if (part.length === 0) break;
      const t = orderTotals(
        part.map((r) => ({
          quantity: r.quantity,
          unitPrice: r.unitPrice,
          discountPercent: r.discountPercent,
          discountAmount: r.discountAmount ?? '',
          taxRate: r.taxRate,
        })),
      );
      subtotal += t.subtotal;
      tax += t.tax;
      after = part.at(-1)?.position ?? after;
    }
    const totals = {
      subtotal: toMoney(subtotal),
      tax: toMoney(tax),
      total: toMoney(subtotal + tax),
    };
    await tx
      .update(purchaseOrders)
      .set({
        subtotal: totals.subtotal,
        taxTotal: totals.tax,
        total: totals.total,
        updatedAt: new Date(),
      })
      .where(eq(purchaseOrders.id, id));
    return totals;
  }

  private matching(id: string, query: string): SQL {
    if (query === '') return sql`l.po_id = ${id}::uuid`;
    const like = `%${escapeLike(query)}%`;
    return sql`l.po_id = ${id}::uuid AND (l.description ILIKE ${like} OR l.specification ILIKE ${like} OR l.unit ILIKE ${like} OR l.product_id IN (SELECT id FROM products WHERE sku ILIKE ${like} OR stock_code ILIKE ${like}))`;
  }

  async page(
    companyId: string,
    id: string,
    f: { query: string; offset: number; limit: number },
  ): Promise<{
    rows: PoLineView[];
    matching: number;
    count: number;
    total: string;
    subtotal: string;
    tax: string;
  }> {
    const [head] = await this.db
      .select({
        total: purchaseOrders.total,
        subtotal: purchaseOrders.subtotal,
        tax: purchaseOrders.taxTotal,
      })
      .from(purchaseOrders)
      .where(and(eq(purchaseOrders.companyId, companyId), eq(purchaseOrders.id, id)));
    if (head === undefined)
      throw new FinanceError('NOT_FOUND', 'That purchase order does not exist.');
    const limit = Math.min(Math.max(Math.floor(f.limit), 1), 200);
    const offset = Math.max(Math.floor(f.offset), 0);
    interface Raw extends Record<string, unknown> {
      id: string;
      no: number;
      product_id: string | null;
      product_name: string | null;
      description: string;
      specification: string | null;
      quantity: string;
      unit: string;
      unit_size: string;
      unit_price: string;
      discount_percent: string;
      discount_amount: string | null;
      tax_rate: string;
      tax_category_id: string | null;
      tax_name: string | null;
      expected_date: string | null;
      received: string;
      invoiced: string;
    };
    const rows = await this.db.execute<Raw>(sql`
      WITH numbered AS (SELECT l.*, row_number() OVER (ORDER BY l.position, l.id)::int AS no FROM purchase_order_lines l WHERE l.po_id = ${id}::uuid)
      SELECT l.id, l.no, l.product_id, p.name AS product_name, l.description, l.specification, l.quantity::text, l.unit, l.unit_size::text, l.unit_price::text, l.discount_percent::text, l.discount_amount::text, l.tax_rate::text, l.tax_category_id, t.name AS tax_name, l.expected_date::text, l.received_quantity::text AS received, l.invoiced_quantity::text AS invoiced
      FROM numbered l LEFT JOIN products p ON p.id = l.product_id LEFT JOIN tax_categories t ON t.id = l.tax_category_id
      WHERE ${f.query.trim() === '' ? sql`true` : sql`l.id IN (SELECT l.id FROM purchase_order_lines l WHERE ${this.matching(id, f.query.trim())})`}
      ORDER BY l.no LIMIT ${limit} OFFSET ${offset}`);
    const [counts] = await this.db.execute<{ all: number; found: number }>(
      sql`SELECT (SELECT count(*) FROM purchase_order_lines WHERE po_id = ${id}::uuid)::int AS "all", (SELECT count(*) FROM purchase_order_lines l WHERE ${this.matching(id, f.query.trim())})::int AS found`,
    );
    return {
      rows: rows.map((r) => {
        const form = formOf({
          productId: r.product_id,
          description: r.description,
          specification: r.specification,
          quantity: r.quantity,
          unit: r.unit,
          unitSize: r.unit_size,
          unitPrice: r.unit_price,
          discountPercent: r.discount_percent,
          discountAmount: r.discount_amount,
          taxRate: r.tax_rate,
          taxCategoryId: r.tax_category_id,
          expectedDate: r.expected_date,
        });
        return {
          id: r.id,
          no: r.no,
          productId: form.productId,
          productLabel: r.product_name ?? '',
          description: form.description,
          specification: form.specification,
          quantity: form.quantity,
          unit: form.unit,
          unitPrice: form.unitPrice,
          discountPercent: form.discountPercent,
          discountAmount: form.discountAmount ?? '',
          taxCategoryId: form.taxCategoryId ?? '',
          taxName: r.tax_name ?? '',
          taxRate: form.taxRate,
          unitSize: form.unitSize ?? '1',
          expectedDate: form.expectedDate,
          amount: toMoney(lineAmounts(form).total),
          received: r.received,
          invoiced: r.invoiced,
        };
      }),
      matching: counts?.found ?? 0,
      count: counts?.all ?? 0,
      total: head.total,
      subtotal: head.subtotal,
      tax: head.tax,
    };
  }

  /** A line's problems on its own, in the words of the order's own checks. */
  private async problemsOf(
    tx: Tx,
    poId: string,
    lines: { key: string; line: PoSavedLine }[],
  ): Promise<{ problems: PoLineProblem[]; resolved: Map<string, PoSavedLine> }> {
    const problems: PoLineProblem[] = [];
    const resolved = new Map<string, PoSavedLine>();
    const clean: { key: string; line: PoSavedLine }[] = [];
    for (const k of lines) {
      const first = Object.values(checkPoLine(k.line))[0];
      if (first !== undefined) problems.push({ key: k.key, message: first });
      else clean.push(k);
    }
    const attempt = async (batch: { key: string; line: PoSavedLine }[]) => {
      await this.orders.checkUnits(
        tx,
        batch.map((b) => b.line),
        poId,
      );
      return await this.orders.resolveLines(
        tx,
        batch.map((b) => b.line),
        poId,
      );
    };
    try {
      const out = await attempt(clean);
      clean.forEach((k, i) => {
        const done = out[i];
        if (done !== undefined) resolved.set(k.key, done);
      });
    } catch (error) {
      if (!(error instanceof FinanceError)) throw error;
      // One line is wrong: find which, so every problem is named by its line.
      for (const k of clean) {
        try {
          const [one] = await attempt([k]);
          if (one !== undefined) resolved.set(k.key, one);
        } catch (e) {
          if (!(e instanceof FinanceError)) throw e;
          problems.push({ key: k.key, message: e.message.replace(/^Line \d+: /, '') });
        }
      }
    }
    return { problems, resolved };
  }

  /** The size of each line's unit is looked up from the item's own units, never taken from what the screen sent: a line in the item's crate holds as many pieces as the item says. */
  private async sized(tx: Tx, lines: PoLineForm[]): Promise<PoLineForm[]> {
    const sizes = await this.orders.unitSizes(tx, lines);
    return lines.map((l, i) => ({ ...l, unitSize: sizes[i] ?? '1' }));
  }

  private async write(tx: Tx, id: string, given: { id: string; line: PoLineForm }[]): Promise<void> {
    const sized = await this.sized(tx, given.map((r) => r.line));
    const rows = given.map((r, i) => ({ id: r.id, line: sized[i] ?? r.line }));
    for (let i = 0; i < rows.length; i += INSERT_CHUNK) {
      const part = rows.slice(i, i + INSERT_CHUNK);
      const values = sql.join(
        part.map(
          ({ id: lineId, line: l }) =>
            sql`(${lineId}::uuid, ${l.productId.trim() === '' ? null : l.productId.trim()}, ${l.description.trim()}, ${l.specification.trim() === '' ? null : l.specification.trim()}, ${l.quantity.trim()}::numeric, ${l.unit.trim()}, ${(l.unitSize ?? '1') === '' ? '1' : (l.unitSize ?? '1')}::numeric, ${l.unitPrice.trim()}::numeric, ${l.discountPercent.trim() === '' ? '0' : l.discountPercent.trim()}::numeric, ${(l.discountAmount ?? '').trim() === '' ? null : (l.discountAmount ?? '').trim()}::numeric, ${l.taxRate.trim() === '' ? '0' : l.taxRate.trim()}::numeric, ${(l.taxCategoryId ?? '') === '' ? null : l.taxCategoryId}, ${toMoney(lineAmounts(l).total)}::numeric, ${l.expectedDate.trim() === '' ? null : l.expectedDate.trim()}::date)`,
        ),
        sql`, `,
      );
      await tx.execute(
        sql`UPDATE purchase_order_lines t SET product_id = v.product_id, description = v.description, specification = v.specification, quantity = v.quantity, unit = v.unit, unit_size = v.unit_size, unit_price = v.unit_price, discount_percent = v.discount_percent, discount_amount = v.discount_amount, tax_rate = v.tax_rate, tax_category_id = v.tax_category_id, line_total = v.line_total, expected_date = v.expected_date FROM (VALUES ${values}) AS v(id, product_id, description, specification, quantity, unit, unit_size, unit_price, discount_percent, discount_amount, tax_rate, tax_category_id, line_total, expected_date) WHERE t.id = v.id AND t.po_id = ${id}::uuid`,
      );
    }
  }

  private async append(tx: Tx, id: string, given: PoLineForm[]): Promise<void> {
    const lines = await this.sized(tx, given);
    const [{ n } = { n: 0 }] = await tx.execute<{ n: number }>(
      sql`SELECT count(*)::int AS n FROM purchase_order_lines WHERE po_id = ${id}::uuid`,
    );
    if (n + lines.length > DOCUMENT_LINES_MAX)
      throw new FinanceError(
        'TOO_MANY',
        `An order can have at most ${DOCUMENT_LINES_MAX.toLocaleString('en-KE')} lines.`,
      );
    const [{ top } = { top: -1 }] = await tx.execute<{ top: number }>(
      sql`SELECT coalesce(max(position), -1)::int AS top FROM purchase_order_lines WHERE po_id = ${id}::uuid`,
    );
    const rows = this.orders.lineRows(id, lines).map((r, i) => ({ ...r, position: top + 1 + i }));
    await insertInChunks(tx, purchaseOrderLines, rows);
  }

  /** Writes up to 500 lines: those with an id are changed, those without are added at the end. Nothing is written if any line has a problem. */
  async upsert(
    ctx: FinanceContext,
    id: string,
    lines: PoSavedLine[],
  ): Promise<{ ok: true; total: string } | { ok: false; problems: PoLineProblem[] }> {
    if (lines.length > PO_CALL_MAX)
      throw new FinanceError('TOO_MANY', `Send at most ${String(PO_CALL_MAX)} lines at a time.`);
    return await this.db.transaction(async (tx) => {
      await this.draftOf(tx, ctx, id);
      const keyed = lines.map((line, i) => ({ key: line.id ?? `new-${String(i)}`, line }));
      const wanted = keyed.flatMap((k) => (k.line.id === undefined ? [] : [k.line.id]));
      const bad = wanted.filter((w) => !UUID.test(w));
      const mine = new Set(
        wanted.length === bad.length
          ? []
          : (
              await tx.execute<{ id: string }>(
                sql`SELECT id FROM purchase_order_lines WHERE po_id = ${id}::uuid AND id IN (${sql.join(
                  wanted.filter((w) => UUID.test(w)).map((w) => sql`${w}::uuid`),
                  sql`, `,
                )})`,
              )
            ).map((r) => r.id),
      );
      const outside: PoLineProblem[] = wanted
        .filter((w) => !mine.has(w))
        .map((w) => ({ key: w, message: 'That line is not on this order.' }));
      const { problems, resolved } = await this.problemsOf(
        tx,
        id,
        keyed.filter((k) => k.line.id === undefined || mine.has(k.line.id)),
      );
      const all = [...outside, ...problems];
      if (all.length > 0) return { ok: false as const, problems: all };
      const changed = keyed.flatMap((k) => {
        const done = resolved.get(k.key);
        return k.line.id === undefined || done === undefined ? [] : [{ id: k.line.id, line: done }];
      });
      await this.write(tx, id, changed);
      const fresh = keyed.flatMap((k) => {
        const done = resolved.get(k.key);
        return k.line.id !== undefined || done === undefined ? [] : [done];
      });
      if (fresh.length > 0) await this.append(tx, id, fresh);
      return { ok: true as const, total: (await this.retotal(tx, id)).total };
    });
  }

  /**
   * What a new line takes from a stock item, for many items in a few statements: its name, the unit it is usually bought in, the price last paid
   * to this order's vendor (else its cost) for one of that unit, and its own tax (else the company's usual one).
   */
  private async defaults(
    tx: Tx,
    poId: string,
    productIds: readonly string[],
  ): Promise<Map<string, PoLineForm>> {
    const out = new Map<string, PoLineForm>();
    if (productIds.length === 0) return out;
    const list = sql.join(
      productIds.map((p) => sql`${p}`),
      sql`, `,
    );
    const found = await tx.execute<{
      id: string;
      name: string;
      base_unit: string;
      cost: string;
      tax_id: string | null;
      usual_unit: string | null;
      usual_size: string | null;
      last_cost: string | null;
    }>(sql`
      SELECT p.id, p.name, bu.code AS base_unit, p.cost_price::text AS cost, p.tax_category_id AS tax_id, uu.code AS usual_unit, pd.qty_per_base::text AS usual_size, iv.last_cost::text AS last_cost
      FROM products p
      JOIN units_of_measure bu ON bu.id = p.base_unit_id
      LEFT JOIN product_units pd ON pd.product_id = p.id AND pd.is_purchase_default
      LEFT JOIN units_of_measure uu ON uu.id = pd.unit_id
      LEFT JOIN purchase_orders po ON po.id = ${poId}::uuid
      LEFT JOIN item_vendors iv ON iv.product_id = p.id AND iv.vendor_id = po.vendor_id AND iv.company_id = po.company_id
      WHERE p.id IN (${list}) AND p.deleted_at IS NULL`);
    const [usual] = await tx.execute<{ id: string; rate: string }>(
      sql`SELECT id, rate::text FROM tax_categories WHERE is_default AND is_active AND NOT is_inclusive LIMIT 1`,
    );
    const own = await tx.execute<{ id: string; rate: string }>(
      sql`SELECT id, rate::text FROM tax_categories WHERE is_active AND NOT is_inclusive AND id IN (SELECT tax_category_id FROM products WHERE id IN (${list}) AND tax_category_id IS NOT NULL)`,
    );
    const ownBy = new Map(own.map((t) => [t.id, t]));
    for (const p of found) {
      const size = p.usual_unit === null ? 1 : Number(p.usual_size ?? '1');
      const perOwn = Number(p.last_cost ?? p.cost);
      const price = perOwn * size;
      const tax = (p.tax_id === null ? undefined : ownBy.get(p.tax_id)) ?? usual;
      out.set(p.id, {
        productId: p.id,
        description: p.name,
        specification: '',
        quantity: '1',
        unit: p.usual_unit ?? p.base_unit,
        unitSize: String(size),
        unitPrice: price > 0 ? price.toFixed(2) : '',
        discountPercent: '0',
        discountAmount: '',
        taxRate: tax === undefined ? '0' : String(Number(tax.rate)),
        taxCategoryId: tax?.id ?? '',
        expectedDate: '',
      });
    }
    return out;
  }

  /** Stock items added to the end with everything a line takes from its item; the quantity is the person's, the rest is read here. */
  async addItems(
    ctx: FinanceContext,
    id: string,
    items: { productId: string; quantity: string }[],
  ): Promise<
    { ok: true; added: number; total: string } | { ok: false; problems: PoLineProblem[] }
  > {
    if (items.length === 0 || items.length > PO_CALL_MAX)
      throw new FinanceError(
        'INVALID',
        `Add between 1 and ${String(PO_CALL_MAX)} items at a time.`,
      );
    return await this.db.transaction(async (tx) => {
      await this.draftOf(tx, ctx, id);
      const defaults = await this.defaults(tx, id, [
        ...new Set(items.map((i) => i.productId).filter((p) => p !== '' && p.length <= 80)),
      ]);
      const problems: PoLineProblem[] = [];
      const lines: PoLineForm[] = [];
      items.forEach((it, i) => {
        const d = defaults.get(it.productId);
        const q = it.quantity.trim();
        if (d === undefined)
          problems.push({ key: `new-${String(i)}`, message: 'That stock item does not exist.' });
        else if (!/^\d{1,11}(\.\d{1,3})?$/.test(q) || Number(q) <= 0)
          problems.push({
            key: `new-${String(i)}`,
            message: 'The quantity is a number above zero, with up to three decimals.',
          });
        else if (d.unitPrice === '')
          problems.push({
            key: `new-${String(i)}`,
            message: `${d.description} has no cost on record: add it with a price typed on its line.`,
          });
        else lines.push({ ...d, quantity: q });
      });
      if (problems.length > 0) return { ok: false as const, problems };
      await this.append(tx, id, lines);
      return { ok: true as const, added: lines.length, total: (await this.retotal(tx, id)).total };
    });
  }

  /** A pasted list or a spreadsheet, up to 2,000 rows a call: the item is found by its SKU or stock code; a row with a price keeps it. What cannot be taken is reported by its row. */
  async importRows(
    ctx: FinanceContext,
    id: string,
    rows: ImportRow[],
  ): Promise<{
    added: number;
    problems: { row: number; code: string; message: string }[];
    total: string;
  }> {
    if (rows.length === 0 || rows.length > PO_IMPORT_MAX)
      throw new FinanceError(
        'INVALID',
        `Send between 1 and ${PO_IMPORT_MAX.toLocaleString('en-KE')} rows at a time.`,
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
          : await tx.execute<{ id: string; sku: string; stock_code: string }>(
              sql`SELECT id, lower(sku) AS sku, lower(stock_code) AS stock_code FROM products WHERE deleted_at IS NULL AND (lower(sku) IN (${sql.join(
                codes.map((c) => sql`${c}`),
                sql`, `,
              )}) OR lower(stock_code) IN (${sql.join(
                codes.map((c) => sql`${c}`),
                sql`, `,
              )}))`,
            );
      const byCode = new Map<string, string>();
      for (const p of found) {
        byCode.set(p.stock_code, p.id);
        if (!byCode.has(p.sku)) byCode.set(p.sku, p.id);
      }
      const defaults = await this.defaults(tx, id, [...new Set(byCode.values())]);
      const problems: { row: number; code: string; message: string }[] = [];
      const lines: PoSavedLine[] = [];
      const rowOf: ImportRow[] = [];
      for (const r of rows) {
        const d = defaults.get(byCode.get(r.code.trim().toLowerCase()) ?? '');
        if (d === undefined) {
          problems.push({ row: r.row, code: r.code, message: 'No item has this code.' });
          continue;
        }
        const price = r.price !== '' ? r.price : d.unitPrice;
        if (price === '') {
          problems.push({
            row: r.row,
            code: r.code,
            message: 'This item has no cost on record: give a price on the row.',
          });
          continue;
        }
        lines.push({
          ...d,
          quantity: r.quantity,
          unitPrice: price,
          ...(r.unit.trim() === '' ? {} : { unit: r.unit.trim() }),
        });
        rowOf.push(r);
      }
      const checked = await this.problemsOf(
        tx,
        id,
        lines.map((line, i) => ({ key: String(i), line })),
      );
      const bad = new Set(checked.problems.map((p) => Number(p.key)));
      for (const p of checked.problems)
        problems.push({
          row: rowOf[Number(p.key)]?.row ?? 0,
          code: rowOf[Number(p.key)]?.code ?? '',
          message: p.message,
        });
      const good = lines.flatMap((_, i) =>
        bad.has(i) ? [] : [checked.resolved.get(String(i)) as PoLineForm],
      );
      if (good.length > 0) await this.append(tx, id, good);
      return {
        added: good.length,
        problems: problems.sort((a, b) => a.row - b.row),
        total: (await this.retotal(tx, id)).total,
      };
    });
  }

  private where(id: string, s: PoSelector): SQL {
    if ('ids' in s) {
      const ids = s.ids.filter((x) => UUID.test(x));
      if (ids.length === 0) throw new FinanceError('INVALID', 'Choose at least one line.');
      return sql`l.po_id = ${id}::uuid AND l.id IN (${sql.join(
        ids.map((x) => sql`${x}::uuid`),
        sql`, `,
      )})`;
    }
    if ('query' in s) {
      if (s.query.trim() === '') throw new FinanceError('INVALID', 'Say what to look for first.');
      return this.matching(id, s.query.trim());
    }
    return sql`l.po_id = ${id}::uuid`;
  }

  async remove(
    ctx: FinanceContext,
    id: string,
    s: PoSelector,
  ): Promise<{ removed: number; total: string }> {
    if ('ids' in s && s.ids.length > 1_000)
      throw new FinanceError(
        'TOO_MANY',
        'Choose at most 1,000 lines by hand; to take out more, search for them and remove all that are found.',
      );
    return await this.db.transaction(async (tx) => {
      await this.draftOf(tx, ctx, id);
      const gone = await tx.execute<{ id: string }>(
        sql`DELETE FROM purchase_order_lines WHERE id IN (SELECT l.id FROM purchase_order_lines l WHERE ${this.where(id, s)}) RETURNING id`,
      );
      return { removed: gone.length, total: (await this.retotal(tx, id)).total };
    });
  }

  /**
   * One change on many lines at once, worked in parts of 1,000 with the order's own rules: the tax (one of the company's taxes, whose rate is
   * read here), a discount percentage, a unit (only for lines that can count in it), a price, a rise or fall of the price by a percentage, or the
   * day the goods are wanted.
   */
  async change(
    ctx: FinanceContext,
    id: string,
    s: PoSelector,
    patch: {
      taxCategoryId?: string;
      discountPercent?: string;
      unit?: string;
      unitPrice?: string;
      priceChangePercent?: string;
      expectedDate?: string;
    },
  ): Promise<{ changed: number; skipped: number; total: string }> {
    return await this.db.transaction(async (tx) => {
      await this.draftOf(tx, ctx, id);
      const ids = (
        await tx.execute<{ id: string }>(
          sql`SELECT l.id FROM purchase_order_lines l WHERE ${this.where(id, s)} ORDER BY l.position`,
        )
      ).map((r) => r.id);
      let changed = 0;
      for (let i = 0; i < ids.length; i += 1_000) {
        const part = ids.slice(i, i + 1_000);
        const rows = await tx
          .select()
          .from(purchaseOrderLines)
          .where(
            and(
              eq(purchaseOrderLines.poId, id),
              sql`${purchaseOrderLines.id} IN (${sql.join(
                part.map((x) => sql`${x}::uuid`),
                sql`, `,
              )})`,
            ),
          );
        const forms = rows.map((r) => ({
          id: r.id,
          line: { ...formOf(r), discountAmount: r.discountAmount ?? '' },
        }));
        const edited: { key: string; line: PoSavedLine }[] = [];
        for (const f of forms) {
          const line: PoSavedLine = { ...f.line, id: f.id };
          if (patch.taxCategoryId !== undefined) line.taxCategoryId = patch.taxCategoryId;
          if (patch.discountPercent !== undefined) {
            line.discountPercent = patch.discountPercent;
            line.discountAmount = '';
          }
          if (patch.unit !== undefined) line.unit = patch.unit;
          if (patch.unitPrice !== undefined) line.unitPrice = patch.unitPrice;
          if (patch.priceChangePercent !== undefined) {
            const pct = Number(patch.priceChangePercent);
            if (!Number.isFinite(pct) || pct <= -100 || pct > 1000)
              throw new FinanceError(
                'INVALID',
                'The change is a percentage above -100 and up to 1000.',
              );
            line.unitPrice = (
              Math.round(Number(line.unitPrice) * (1 + pct / 100) * 100) / 100
            ).toFixed(2);
          }
          if (patch.expectedDate !== undefined) line.expectedDate = patch.expectedDate;
          edited.push({ key: f.id, line });
        }
        // Lines that cannot take the change (a unit the item is not counted in) are left as they were, the rest are changed.
        const { problems, resolved } = await this.problemsOf(tx, id, edited);
        const bad = new Set(problems.map((p) => p.key));
        const firstBad = problems[0];
        if (firstBad !== undefined && patch.unit === undefined && edited.length === problems.length)
          throw new FinanceError('INVALID', firstBad.message);
        const good = edited
          .filter((e) => !bad.has(e.key))
          .map((e) => ({ id: e.key, line: resolved.get(e.key) as PoLineForm }));
        await this.write(tx, id, good);
        changed += good.length;
      }
      return { changed, skipped: ids.length - changed, total: (await this.retotal(tx, id)).total };
    });
  }

  async count(companyId: string, id: string): Promise<number> {
    return (await this.page(companyId, id, { query: '', offset: 0, limit: 1 })).count;
  }
}
