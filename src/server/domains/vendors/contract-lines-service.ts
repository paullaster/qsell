import { and, eq, sql, type SQL } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { vendorContractLines, vendorContracts } from '@/server/db/drizzle/schema';
import { FinanceError, type FinanceContext } from '@/server/domains/finance/errors';
import { escapeLike } from '@/server/domains/lookups/request';
import { checkContractLine, type ContractLineForm } from '@/lib/vendor-contract';
import type { ImportRow } from '@/lib/line-import';
import { DOCUMENT_LINES_MAX, insertInChunks } from './chunks';
import { itemUnits, unitCodes } from './lines-units';

type Tx = Parameters<Parameters<DrizzleDb['transaction']>[0]>[0];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PERCENT = /^\d{1,3}(\.\d{1,2})?$/;
const MONEY = /^\d{1,12}(\.\d{1,2})?$/;
export const CONTRACT_CALL_MAX = 500;
export const CONTRACT_IMPORT_MAX = 2_000;

export interface ContractLineProblem {
  key: string;
  message: string;
}
export type ContractSelector = { ids: string[] } | { query: string } | { all: true };
export type ContractSavedLine = ContractLineForm & { id?: string };
export interface ContractLineView {
  id: string;
  no: number;
  productId: string;
  description: string;
  specification: string;
  unit: string;
  unitPrice: string;
  discountPercent: string;
  taxRate: string;
  /** Empty means no limit on the line. */
  maxQuantity: string;
  /** Already on orders called off (not cancelled), in the line's unit. */
  used: string;
  /** What is left of the limit, or empty when there is no limit. */
  left: string;
}
/** What a change on many lines can do: one value for all, or a rise or fall of the agreed price by a percentage. */
export interface ContractLinePatch {
  unit?: string;
  unitPrice?: string;
  /** A percentage to add to (positive) or take off (negative) the agreed price of every line reached. */
  priceChangePercent?: string;
  discountPercent?: string;
  taxRate?: string;
  /** A quantity, or an empty string to remove the limit. */
  maxQuantity?: string;
}

const text = (v: string): string | null => (v.trim() === '' ? null : v.trim());

/**
 * The lines of a vendor contract draft (what is agreed), kept on the server as they are written and read a page at a time, so a contract that covers
 * eleven thousand items costs no more to open than one that covers ten. Every call is checked again here: the contract is still a draft, every unit is a
 * unit of measure, every stock item exists and is counted in a unit of its own, every price and percentage is well formed.
 */
export class ContractLinesService {
  constructor(private readonly db: DrizzleDb) {}

  private async draftOf(tx: Tx, ctx: FinanceContext, id: string): Promise<void> {
    const [c] = await tx.select({ status: vendorContracts.status, createdBy: vendorContracts.createdBy }).from(vendorContracts).where(and(eq(vendorContracts.companyId, ctx.companyId), eq(vendorContracts.id, id))).for('update');
    if (c === undefined) throw new FinanceError('NOT_FOUND', 'That contract does not exist.');
    if (c.status !== 'draft') throw new FinanceError('NOT_DRAFT', 'Only a draft can be changed. An approved contract is replaced by a new one.');
    if (c.createdBy !== ctx.actor.id) throw new FinanceError('NOT_YOURS', 'Only the person who wrote the contract changes its lines.');
  }

  private matching(id: string, query: string): SQL {
    if (query === '') return sql`contract_id = ${id}::uuid`;
    const like = `%${escapeLike(query)}%`;
    return sql`contract_id = ${id}::uuid AND (description ILIKE ${like} OR specification ILIKE ${like} OR unit ILIKE ${like} OR product_id IN (SELECT id FROM products WHERE sku ILIKE ${like} OR stock_code ILIKE ${like}))`;
  }

  /** A page of lines, with what each has used. Readable at any stage of the contract. */
  async page(companyId: string, id: string, f: { query: string; offset: number; limit: number }): Promise<{ rows: ContractLineView[]; matching: number; count: number }> {
    const [head] = await this.db.select({ id: vendorContracts.id }).from(vendorContracts).where(and(eq(vendorContracts.companyId, companyId), eq(vendorContracts.id, id)));
    if (head === undefined) throw new FinanceError('NOT_FOUND', 'That contract does not exist.');
    const limit = Math.min(Math.max(Math.floor(f.limit), 1), 200);
    const offset = Math.max(Math.floor(f.offset), 0);
    const query = f.query.trim();
    const rows = await this.db.execute<{ id: string; no: number; product_id: string | null; description: string; specification: string | null; unit: string; unit_price: string; discount_percent: string; tax_rate: string; max_quantity: string | null; used: string }>(sql`
      WITH numbered AS (
        SELECT id, product_id, description, specification, unit, unit_price, discount_percent, tax_rate, max_quantity, row_number() OVER (ORDER BY position, id)::int AS no
        FROM vendor_contract_lines WHERE contract_id = ${id}::uuid)
      SELECT n.id, n.no, n.product_id, n.description, n.specification, n.unit, n.unit_price::text, n.discount_percent::text, n.tax_rate::text, n.max_quantity::text,
        (SELECT COALESCE(SUM(pol.quantity - pol.cancelled_quantity), 0)::text FROM purchase_order_lines pol JOIN purchase_orders po ON po.id = pol.po_id WHERE pol.contract_line_id = n.id AND po.status <> 'cancelled') AS used
      FROM numbered n WHERE ${query === '' ? sql`true` : sql`n.id IN (SELECT id FROM vendor_contract_lines WHERE ${this.matching(id, query)})`}
      ORDER BY n.no LIMIT ${limit} OFFSET ${offset}`);
    const [counts] = await this.db.execute<{ all: number; found: number }>(
      sql`SELECT (SELECT count(*) FROM vendor_contract_lines WHERE contract_id = ${id}::uuid)::int AS "all", (SELECT count(*) FROM vendor_contract_lines WHERE ${this.matching(id, query)})::int AS found`,
    );
    return {
      rows: rows.map((r) => {
        const used = Number(r.used);
        return {
          id: r.id,
          no: r.no,
          productId: r.product_id ?? '',
          description: r.description,
          specification: r.specification ?? '',
          unit: r.unit,
          unitPrice: r.unit_price,
          discountPercent: r.discount_percent,
          taxRate: r.tax_rate,
          maxQuantity: r.max_quantity ?? '',
          used: String(used),
          left: r.max_quantity === null ? '' : String(Math.max(0, Math.round((Number(r.max_quantity) - used) * 1000) / 1000)),
        };
      }),
      matching: counts?.found ?? 0,
      count: counts?.all ?? 0,
    };
  }

  private async problemsOf(tx: Tx, lines: { key: string; line: ContractSavedLine }[]): Promise<ContractLineProblem[]> {
    const out: ContractLineProblem[] = [];
    const codes = await unitCodes(tx);
    const items = await itemUnits(tx, [...new Set(lines.map((x) => x.line.productId.trim()).filter((p) => p !== ''))]);
    for (const { key, line } of lines) {
      const first = Object.values(checkContractLine(line))[0];
      if (first !== undefined) {
        out.push({ key, message: first });
        continue;
      }
      const code = codes.get(line.unit.trim().toLowerCase());
      if (code === undefined) {
        out.push({ key, message: `Choose the unit from the list. “${line.unit.trim()}” is not one of the units of measure.` });
        continue;
      }
      line.unit = code;
      const p = line.productId.trim();
      if (p === '') continue;
      if (!items.known.has(p)) out.push({ key, message: 'That stock item does not exist.' });
      else if (items.units.get(p)?.has(code.toLowerCase()) !== true) out.push({ key, message: `“${code}” is not one of this item's units. Choose one of the units offered for it.` });
    }
    return out;
  }

  private async append(tx: Tx, id: string, lines: ContractLineForm[]): Promise<void> {
    const [{ n } = { n: 0 }] = await tx.execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM vendor_contract_lines WHERE contract_id = ${id}::uuid`);
    if (n + lines.length > DOCUMENT_LINES_MAX) throw new FinanceError('TOO_MANY', `A contract can have at most ${DOCUMENT_LINES_MAX.toLocaleString('en')} lines.`);
    const [{ top } = { top: -1 }] = await tx.execute<{ top: number }>(sql`SELECT coalesce(max(position), -1)::int AS top FROM vendor_contract_lines WHERE contract_id = ${id}::uuid`);
    await insertInChunks(
      tx,
      vendorContractLines,
      lines.map((l, i) => ({
        contractId: id,
        position: top + 1 + i,
        productId: text(l.productId),
        description: l.description.trim(),
        specification: text(l.specification),
        unit: l.unit,
        unitPrice: l.unitPrice.trim(),
        discountPercent: l.discountPercent.trim() === '' ? '0' : l.discountPercent.trim(),
        taxRate: l.taxRate.trim() === '' ? '0' : l.taxRate.trim(),
        maxQuantity: text(l.maxQuantity),
      })),
    );
  }

  /** Writes up to 500 lines: those with an id are changed, those without are added at the end. Nothing is written if any line has a problem. */
  async upsert(ctx: FinanceContext, id: string, lines: ContractSavedLine[]): Promise<{ ok: true } | { ok: false; problems: ContractLineProblem[] }> {
    if (lines.length > CONTRACT_CALL_MAX) throw new FinanceError('TOO_MANY', `Send at most ${String(CONTRACT_CALL_MAX)} lines at a time.`);
    return await this.db.transaction(async (tx) => {
      await this.draftOf(tx, ctx, id);
      const keyed = lines.map((line, i) => ({ key: line.id ?? `new-${String(i)}`, line: { ...line } }));
      const wanted = keyed.flatMap((k) => (k.line.id === undefined ? [] : [k.line.id]));
      const valid = wanted.filter((w) => UUID.test(w));
      const mine = new Set(valid.length === 0 ? [] : (await tx.execute<{ id: string }>(sql`SELECT id FROM vendor_contract_lines WHERE contract_id = ${id}::uuid AND id IN (${sql.join(valid.map((w) => sql`${w}::uuid`), sql`, `)})`)).map((r) => r.id));
      const problems: ContractLineProblem[] = wanted.filter((w) => !mine.has(w)).map((w) => ({ key: w, message: 'That line is not on this contract.' }));
      problems.push(...(await this.problemsOf(tx, keyed.filter((k) => k.line.id === undefined || mine.has(k.line.id)))));
      if (problems.length > 0) return { ok: false as const, problems };
      const changed = keyed.filter((k) => k.line.id !== undefined);
      if (changed.length > 0) {
        const values = sql.join(
          changed.map((k) => sql`(${k.line.id}::uuid, ${text(k.line.productId)}, ${k.line.description.trim()}, ${text(k.line.specification)}, ${k.line.unit}, ${k.line.unitPrice.trim()}::numeric, ${k.line.discountPercent.trim() === '' ? '0' : k.line.discountPercent.trim()}::numeric, ${k.line.taxRate.trim() === '' ? '0' : k.line.taxRate.trim()}::numeric, ${text(k.line.maxQuantity)}::numeric)`),
          sql`, `,
        );
        await tx.execute(
          sql`UPDATE vendor_contract_lines l SET product_id = v.product_id, description = v.description, specification = v.specification, unit = v.unit, unit_price = v.unit_price, discount_percent = v.discount_percent, tax_rate = v.tax_rate, max_quantity = v.max_quantity FROM (VALUES ${values}) AS v(id, product_id, description, specification, unit, unit_price, discount_percent, tax_rate, max_quantity) WHERE l.id = v.id AND l.contract_id = ${id}::uuid`,
        );
      }
      const fresh = keyed.filter((k) => k.line.id === undefined).map((k) => k.line);
      if (fresh.length > 0) await this.append(tx, id, fresh);
      return { ok: true as const };
    });
  }

  /** Stock items added with the price agreed for each; the unit is the item's own, the description its name. */
  async addItems(ctx: FinanceContext, id: string, items: { productId: string; unitPrice: string; maxQuantity: string }[]): Promise<{ ok: true; added: number } | { ok: false; problems: ContractLineProblem[] }> {
    if (items.length === 0 || items.length > CONTRACT_CALL_MAX) throw new FinanceError('INVALID', `Add between 1 and ${String(CONTRACT_CALL_MAX)} items at a time.`);
    return await this.db.transaction(async (tx) => {
      await this.draftOf(tx, ctx, id);
      const ids = [...new Set(items.map((i) => i.productId))].filter((p) => p.length > 0 && p.length <= 80);
      const found = ids.length === 0 ? [] : await tx.execute<{ id: string; name: string; unit: string }>(sql`SELECT p.id, p.name, u.code AS unit FROM products p JOIN units_of_measure u ON u.id = p.base_unit_id WHERE p.id IN (${sql.join(ids.map((p) => sql`${p}`), sql`, `)}) AND p.deleted_at IS NULL`);
      const byId = new Map(found.map((p) => [p.id, p]));
      const problems: ContractLineProblem[] = [];
      const lines: ContractLineForm[] = [];
      items.forEach((it, i) => {
        const p = byId.get(it.productId);
        const line: ContractLineForm = { productId: p?.id ?? '', description: p?.name ?? '', specification: '', unit: p?.unit ?? '', unitPrice: it.unitPrice.trim(), discountPercent: '0', taxRate: '0', maxQuantity: it.maxQuantity.trim() };
        const key = `new-${String(i)}`;
        const first = p === undefined ? 'That stock item does not exist.' : Object.values(checkContractLine(line))[0];
        if (first !== undefined) problems.push({ key, message: first });
        else lines.push(line);
      });
      if (problems.length > 0) return { ok: false as const, problems };
      await this.append(tx, id, lines);
      return { ok: true as const, added: lines.length };
    });
  }

  /** A pasted list or a spreadsheet, up to 2,000 rows a call: code, the most to order (may be empty), the agreed price and optionally the unit. What cannot be taken is reported by its row. */
  async importRows(ctx: FinanceContext, id: string, rows: ImportRow[]): Promise<{ added: number; problems: { row: number; code: string; message: string }[] }> {
    if (rows.length === 0 || rows.length > CONTRACT_IMPORT_MAX) throw new FinanceError('INVALID', `Send between 1 and ${CONTRACT_IMPORT_MAX.toLocaleString('en')} rows at a time.`);
    return await this.db.transaction(async (tx) => {
      await this.draftOf(tx, ctx, id);
      const codes = [...new Set(rows.map((r) => r.code.trim().toLowerCase()).filter((c) => c !== '' && c.length <= 80))];
      const found = codes.length === 0 ? [] : await tx.execute<{ id: string; name: string; unit: string; sku: string; stock_code: string }>(sql`SELECT p.id, p.name, u.code AS unit, lower(p.sku) AS sku, lower(p.stock_code) AS stock_code FROM products p JOIN units_of_measure u ON u.id = p.base_unit_id WHERE p.deleted_at IS NULL AND (lower(p.sku) IN (${sql.join(codes.map((c) => sql`${c}`), sql`, `)}) OR lower(p.stock_code) IN (${sql.join(codes.map((c) => sql`${c}`), sql`, `)}))`);
      const byCode = new Map<string, (typeof found)[number]>();
      for (const p of found) {
        byCode.set(p.stock_code, p);
        if (!byCode.has(p.sku)) byCode.set(p.sku, p);
      }
      const unitMap = await unitCodes(tx);
      const items = await itemUnits(tx, found.map((p) => p.id));
      const problems: { row: number; code: string; message: string }[] = [];
      const lines: ContractLineForm[] = [];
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
            problems.push({ row: r.row, code: r.code, message: `“${r.unit.trim()}” is not one of this item's units.` });
            continue;
          }
          unit = code;
        }
        const line: ContractLineForm = { productId: p.id, description: p.name, specification: '', unit, unitPrice: r.price.trim(), discountPercent: '0', taxRate: '0', maxQuantity: r.quantity.trim() };
        const first = Object.values(checkContractLine(line))[0];
        if (first !== undefined) problems.push({ row: r.row, code: r.code, message: first });
        else lines.push(line);
      }
      if (lines.length > 0) await this.append(tx, id, lines);
      return { added: lines.length, problems };
    });
  }

  private where(id: string, s: ContractSelector): SQL {
    if ('ids' in s) {
      const ids = s.ids.filter((x) => UUID.test(x));
      if (ids.length === 0) throw new FinanceError('INVALID', 'Choose at least one line.');
      return sql`contract_id = ${id}::uuid AND id IN (${sql.join(ids.map((x) => sql`${x}::uuid`), sql`, `)})`;
    }
    if ('query' in s) {
      if (s.query.trim() === '') throw new FinanceError('INVALID', 'Say what to look for first.');
      return this.matching(id, s.query.trim());
    }
    return sql`contract_id = ${id}::uuid`;
  }

  async remove(ctx: FinanceContext, id: string, s: ContractSelector): Promise<{ removed: number }> {
    if ('ids' in s && s.ids.length > 1_000) throw new FinanceError('TOO_MANY', 'Choose at most 1,000 lines by hand; to take out more, search for them and remove all that are found.');
    return await this.db.transaction(async (tx) => {
      await this.draftOf(tx, ctx, id);
      const gone = await tx.execute<{ id: string }>(sql`DELETE FROM vendor_contract_lines WHERE ${this.where(id, s)} RETURNING id`);
      return { removed: gone.length };
    });
  }

  /**
   * One change on many lines at once, in one statement: a unit (only for lines that can count in it), one agreed price, a rise or fall of the agreed
   * price by a percentage, a discount, a tax rate, or the most to order (empty removes the limit).
   */
  async change(ctx: FinanceContext, id: string, s: ContractSelector, patch: ContractLinePatch): Promise<{ changed: number; skipped: number }> {
    const asked = Object.entries(patch).filter(([, v]) => v !== undefined);
    if (asked.length !== 1) throw new FinanceError('INVALID', 'Change one thing at a time.');
    return await this.db.transaction(async (tx) => {
      await this.draftOf(tx, ctx, id);
      const where = this.where(id, s);
      const [all] = await tx.execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM vendor_contract_lines WHERE ${where}`);
      let changed = 0;
      const done = (rows: readonly unknown[]) => {
        changed = rows.length;
      };
      if (patch.unit !== undefined) {
        const code = (await unitCodes(tx)).get(patch.unit.trim().toLowerCase());
        if (code === undefined) throw new FinanceError('INVALID', 'Choose the unit from the list.');
        done(await tx.execute(sql`UPDATE vendor_contract_lines l SET unit = ${code} WHERE ${where} AND (l.product_id IS NULL OR EXISTS (SELECT 1 FROM products p JOIN units_of_measure u ON u.id = p.base_unit_id WHERE p.id = l.product_id AND u.code = ${code}) OR EXISTS (SELECT 1 FROM product_units pu JOIN units_of_measure u ON u.id = pu.unit_id WHERE pu.product_id = l.product_id AND u.code = ${code})) RETURNING l.id`));
      } else if (patch.unitPrice !== undefined) {
        if (!MONEY.test(patch.unitPrice.trim())) throw new FinanceError('INVALID', 'The agreed price is an amount, like 250 or 99.50.');
        done(await tx.execute(sql`UPDATE vendor_contract_lines SET unit_price = ${patch.unitPrice.trim()}::numeric WHERE ${where} RETURNING id`));
      } else if (patch.priceChangePercent !== undefined) {
        const pct = patch.priceChangePercent.trim();
        if (!/^-?\d{1,3}(\.\d{1,2})?$/.test(pct) || Number(pct) <= -100 || Number(pct) > 1000) throw new FinanceError('INVALID', 'Give the change in the price as a percentage, like 5 for a rise or -5 for a fall.');
        done(await tx.execute(sql`UPDATE vendor_contract_lines SET unit_price = round(unit_price * (1 + ${pct}::numeric / 100), 2) WHERE ${where} RETURNING id`));
      } else if (patch.discountPercent !== undefined || patch.taxRate !== undefined) {
        const value = (patch.discountPercent ?? patch.taxRate ?? '').trim();
        if (!PERCENT.test(value) || Number(value) > 100) throw new FinanceError('INVALID', 'Give a percentage from 0 to 100.');
        done(await tx.execute(patch.discountPercent !== undefined ? sql`UPDATE vendor_contract_lines SET discount_percent = ${value}::numeric WHERE ${where} RETURNING id` : sql`UPDATE vendor_contract_lines SET tax_rate = ${value}::numeric WHERE ${where} RETURNING id`));
      } else if (patch.maxQuantity !== undefined) {
        const q = patch.maxQuantity.trim();
        if (q !== '' && (!/^\d{1,11}(\.\d{1,3})?$/.test(q) || Number(q) <= 0)) throw new FinanceError('INVALID', 'The most to order is a quantity above zero, or empty for no limit.');
        done(await tx.execute(sql`UPDATE vendor_contract_lines SET max_quantity = ${q === '' ? null : q}::numeric WHERE ${where} RETURNING id`));
      }
      return { changed, skipped: Math.max((all?.n ?? 0) - changed, 0) };
    });
  }

  async count(companyId: string, id: string): Promise<number> {
    return (await this.page(companyId, id, { query: '', offset: 0, limit: 1 })).count;
  }
}
