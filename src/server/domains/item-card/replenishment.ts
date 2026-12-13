import { baseUnitCodes } from '@/server/domains/units/product-units';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { itemReplenishment, itemVendors, products, stockLocations, vendors } from '@/server/db/drizzle/schema';
import type { DecisionLog } from '@/server/kernel/decision-log/service';
import { isUniqueViolation, SettingsError } from '@/server/domains/settings/errors';
import { OPEN_PURCHASE_STATUSES, openQuantity, availableAt } from '@/lib/item-card';
import {
  effectiveNumbers,
  NO_NUMBERS,
  numbersProblem,
  parseNumber,
  reorderVerdict,
  vendorCodeProblem,
  type ItemVendorRow,
  type ReorderLine,
  type ReorderNumbers,
  type ReplenishmentView,
} from '@/lib/replenishment';

const NOT_FOUND = 'That item could not be found.';
const MAX_VENDORS_PER_ITEM = 20;
/** How many items one call of the reorder list looks at. A long catalogue is read in steps, never whole. */
const SCAN = 500;

type Row = Record<string, unknown>;
const num = (v: unknown): number => (typeof v === 'number' ? v : Number(v ?? 0));
const numOrNull = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));

/**
 * When items are reordered and from whom. The numbers set on an item or on one place, the vendors an item is bought from (with
 * the vendor's own code), and the list of what needs ordering now. Nothing here writes stock: it only says what to order.
 * Design: docs/architecture/item-card.md §4, slice IC-3.
 */
export class ItemReplenishmentService {
  constructor(
    private readonly db: DrizzleDb,
    private readonly decisionLog: DecisionLog,
  ) {}

  async view(companyId: string, productId: string): Promise<ReplenishmentView> {
    const [product] = await this.db
      .select({ low: products.lowStockThreshold })
      .from(products)
      .where(and(eq(products.id, productId), sql`${products.deletedAt} IS NULL`))
      .limit(1);
    if (product === undefined) throw new SettingsError(NOT_FOUND, 'NOT_FOUND');
    const rows = await this.db
      .select({
        locationId: itemReplenishment.locationId,
        code: stockLocations.code,
        name: stockLocations.name,
        reorderPoint: itemReplenishment.reorderPoint,
        reorderMax: itemReplenishment.reorderMax,
        safetyStock: itemReplenishment.safetyStock,
        leadTimeDays: itemReplenishment.leadTimeDays,
      })
      .from(itemReplenishment)
      .leftJoin(stockLocations, eq(stockLocations.id, itemReplenishment.locationId))
      .where(and(eq(itemReplenishment.companyId, companyId), eq(itemReplenishment.productId, productId)))
      .orderBy(asc(stockLocations.name));
    const numbers = (r: (typeof rows)[number]): ReorderNumbers => ({
      reorderPoint: r.reorderPoint,
      reorderMax: r.reorderMax,
      safetyStock: r.safetyStock,
      leadTimeDays: r.leadTimeDays,
    });
    const own = rows.find((r) => r.locationId === null);
    return {
      item: own === undefined ? NO_NUMBERS : numbers(own),
      oldLowStock: product.low,
      places: rows.flatMap((r) => (r.locationId === null ? [] : [{ locationId: r.locationId, code: r.code ?? '', name: r.name ?? '', numbers: numbers(r) }])),
      vendors: await this.vendorsOf(companyId, productId),
    };
  }

  /**
   * Sets the four numbers of an item (no location) or of one place. Blank means not set; all four blank takes the row away, so the
   * item goes back to its own numbers. The server checks the numbers together; the browser's checks are only a convenience.
   */
  async setNumbers(
    companyId: string,
    productId: string,
    locationId: string | null,
    input: { reorderPoint?: unknown; reorderMax?: unknown; safetyStock?: unknown; leadTimeDays?: unknown },
    actor: string,
  ): Promise<ReplenishmentView> {
    const read = (value: unknown, label: string, whole = false): number | null => {
      const r = parseNumber(value, label, whole);
      if ('error' in r) throw new SettingsError(r.error, 'INVALID');
      return r.value;
    };
    const next: ReorderNumbers = {
      reorderPoint: read(input.reorderPoint, 'The reorder point'),
      reorderMax: read(input.reorderMax, 'The maximum'),
      safetyStock: read(input.safetyStock, 'The safety stock'),
      leadTimeDays: read(input.leadTimeDays, 'The lead time', true),
    };
    const problem = numbersProblem(next);
    if (problem !== null) throw new SettingsError(problem, 'INVALID');

    await this.db.transaction(async (tx) => {
      const [product] = await tx
        .select({ id: products.id })
        .from(products)
        .where(and(eq(products.id, productId), sql`${products.deletedAt} IS NULL`))
        .for('update')
        .limit(1);
      if (product === undefined) throw new SettingsError(NOT_FOUND, 'NOT_FOUND');
      if (locationId !== null) {
        const [place] = await tx
          .select({ id: stockLocations.id })
          .from(stockLocations)
          .where(and(eq(stockLocations.id, locationId), eq(stockLocations.companyId, companyId)))
          .limit(1);
        if (place === undefined) throw new SettingsError('That place could not be found.', 'NOT_FOUND');
      }
      const where = and(
        eq(itemReplenishment.companyId, companyId),
        eq(itemReplenishment.productId, productId),
        locationId === null ? sql`${itemReplenishment.locationId} IS NULL` : eq(itemReplenishment.locationId, locationId),
      );
      const [before] = await tx.select().from(itemReplenishment).where(where).limit(1);
      const allBlank = Object.values(next).every((v) => v === null);
      if (allBlank) {
        await tx.delete(itemReplenishment).where(where);
      } else if (before === undefined) {
        await tx.insert(itemReplenishment).values({ companyId, productId, locationId, ...next, updatedBy: actor });
      } else {
        await tx.update(itemReplenishment).set({ ...next, updatedBy: actor, updatedAt: new Date() }).where(where);
      }
      const was: ReorderNumbers =
        before === undefined
          ? NO_NUMBERS
          : { reorderPoint: numOrNull(before.reorderPoint), reorderMax: numOrNull(before.reorderMax), safetyStock: numOrNull(before.safetyStock), leadTimeDays: before.leadTimeDays };
      if (JSON.stringify(was) !== JSON.stringify(next)) {
        await this.decisionLog.record(
          {
            companyId,
            subject: { type: 'product', id: productId },
            action: 'replenishment.changed',
            actor: { type: 'user', id: actor },
            from: JSON.stringify(was),
            to: JSON.stringify(next),
            inputs: { locationId },
          },
          tx,
        );
      }
    });
    return await this.view(companyId, productId);
  }

  async vendorsOf(companyId: string, productId: string): Promise<ItemVendorRow[]> {
    const rows = await this.db
      .select({
        id: itemVendors.id,
        vendorId: itemVendors.vendorId,
        vendorName: sql<string>`coalesce(${vendors.tradingName}, ${vendors.legalName})`,
        vendorItemCode: itemVendors.vendorItemCode,
        vendorBarcode: itemVendors.vendorBarcode,
        lastCost: itemVendors.lastCost,
        leadTimeDays: itemVendors.leadTimeDays,
        minOrderQuantity: itemVendors.minOrderQuantity,
        isPreferred: itemVendors.isPreferred,
        note: itemVendors.note,
      })
      .from(itemVendors)
      .innerJoin(vendors, eq(vendors.id, itemVendors.vendorId))
      .where(and(eq(itemVendors.companyId, companyId), eq(itemVendors.productId, productId)))
      .orderBy(sql`${itemVendors.isPreferred} DESC`, asc(itemVendors.createdAt));
    return rows.map((r) => ({ ...r, lastCost: numOrNull(r.lastCost), minOrderQuantity: numOrNull(r.minOrderQuantity) }));
  }

  private vendorFields(input: Record<string, unknown>) {
    const text = (v: unknown, label: string, max: number): string => {
      const s = typeof v === 'string' ? v.trim() : '';
      if (s.length > max) throw new SettingsError(`${label} is at most ${String(max)} characters.`, 'INVALID');
      return s;
    };
    const code = text(input.vendorItemCode, 'The vendor item code', 60);
    const problem = vendorCodeProblem(code);
    if (problem !== null) throw new SettingsError(problem, 'INVALID');
    const read = (value: unknown, label: string, whole = false): number | null => {
      const r = parseNumber(value, label, whole);
      if ('error' in r) throw new SettingsError(r.error, 'INVALID');
      return r.value;
    };
    const lead = read(input.leadTimeDays, 'The lead time', true);
    if (lead !== null && lead > 365) throw new SettingsError('Lead time is at most 365 days.', 'INVALID');
    const cost = read(input.lastCost, 'The cost');
    return {
      vendorItemCode: code,
      vendorBarcode: text(input.vendorBarcode, 'The vendor barcode', 48).toUpperCase().replace(/\s+/g, ''),
      lastCost: cost === null ? null : String(cost),
      leadTimeDays: lead,
      minOrderQuantity: read(input.minOrderQuantity, 'The smallest order'),
      note: text(input.note, 'The note', 200),
    };
  }

  async addVendor(companyId: string, productId: string, input: Record<string, unknown>, actor: string): Promise<ItemVendorRow[]> {
    const vendorId = typeof input.vendorId === 'string' ? input.vendorId : '';
    if (!/^[0-9a-f-]{36}$/i.test(vendorId)) throw new SettingsError('Choose the vendor.', 'INVALID');
    const fields = this.vendorFields(input);
    await this.db.transaction(async (tx) => {
      const [product] = await tx
        .select({ id: products.id })
        .from(products)
        .where(and(eq(products.id, productId), sql`${products.deletedAt} IS NULL`))
        .for('update')
        .limit(1);
      if (product === undefined) throw new SettingsError(NOT_FOUND, 'NOT_FOUND');
      const [vendor] = await tx
        .select({ id: vendors.id })
        .from(vendors)
        .where(and(eq(vendors.id, vendorId), eq(vendors.companyId, companyId)))
        .limit(1);
      if (vendor === undefined) throw new SettingsError('That vendor could not be found.', 'NOT_FOUND');
      const held = await tx.select({ id: itemVendors.id }).from(itemVendors).where(eq(itemVendors.productId, productId));
      if (held.length >= MAX_VENDORS_PER_ITEM) throw new SettingsError(`An item may have at most ${String(MAX_VENDORS_PER_ITEM)} vendors.`, 'INVALID');
      const preferred = input.isPreferred === true || held.length === 0;
      if (preferred && held.length > 0) await tx.update(itemVendors).set({ isPreferred: false }).where(and(eq(itemVendors.productId, productId), eq(itemVendors.isPreferred, true)));
      try {
        await tx.transaction(async (inner) => {
          await inner.insert(itemVendors).values({ companyId, productId, vendorId, ...fields, isPreferred: preferred, createdBy: actor });
        });
      } catch (error) {
        if (!isUniqueViolation(error)) throw error;
        throw new SettingsError(await this.clashWords(tx, productId, vendorId, fields.vendorItemCode), 'CONFLICT');
      }
      await this.decisionLog.record({ companyId, subject: { type: 'product', id: productId }, action: 'item_vendors.added', actor: { type: 'user', id: actor }, to: vendorId, inputs: { preferred, code: fields.vendorItemCode } }, tx);
    });
    return await this.vendorsOf(companyId, productId);
  }

  /** Names which rule a refused insert broke: the vendor is already on the item, or its code is already used for another item. */
  private async clashWords(tx: Pick<DrizzleDb, 'select'>, productId: string, vendorId: string, code: string): Promise<string> {
    const [same] = await tx.select({ id: itemVendors.id }).from(itemVendors).where(and(eq(itemVendors.productId, productId), eq(itemVendors.vendorId, vendorId))).limit(1);
    if (same !== undefined) return 'That vendor is already on this item. Change its line instead.';
    const [other] = await tx
      .select({ name: products.name })
      .from(itemVendors)
      .innerJoin(products, eq(products.id, itemVendors.productId))
      .where(and(eq(itemVendors.vendorId, vendorId), eq(itemVendors.vendorItemCode, code)))
      .limit(1);
    return other === undefined ? 'That vendor item code is already in use.' : `This vendor already uses the code ${code} for ${other.name}.`;
  }

  async updateVendor(companyId: string, id: string, input: Record<string, unknown>, actor: string): Promise<ItemVendorRow[]> {
    const fields = this.vendorFields(input);
    const productId = await this.db.transaction(async (tx) => {
      const [row] = await tx.select().from(itemVendors).where(and(eq(itemVendors.id, id), eq(itemVendors.companyId, companyId))).for('update').limit(1);
      if (row === undefined) throw new SettingsError('That vendor line could not be found.', 'NOT_FOUND');
      try {
        await tx.transaction(async (inner) => {
          await inner.update(itemVendors).set(fields).where(eq(itemVendors.id, id));
        });
      } catch (error) {
        if (!isUniqueViolation(error)) throw error;
        throw new SettingsError(await this.clashWords(tx, row.productId, row.vendorId, fields.vendorItemCode), 'CONFLICT');
      }
      await this.decisionLog.record(
        { companyId, subject: { type: 'product', id: row.productId }, action: 'item_vendors.changed', actor: { type: 'user', id: actor }, from: row.vendorItemCode, to: fields.vendorItemCode, inputs: { vendorId: row.vendorId } },
        tx,
      );
      return row.productId;
    });
    return await this.vendorsOf(companyId, productId);
  }

  async removeVendor(companyId: string, id: string, actor: string): Promise<ItemVendorRow[]> {
    const productId = await this.db.transaction(async (tx) => {
      const [row] = await tx.select().from(itemVendors).where(and(eq(itemVendors.id, id), eq(itemVendors.companyId, companyId))).for('update').limit(1);
      if (row === undefined) throw new SettingsError('That vendor line could not be found.', 'NOT_FOUND');
      await tx.delete(itemVendors).where(eq(itemVendors.id, id));
      if (row.isPreferred) {
        const [next] = await tx.select({ id: itemVendors.id }).from(itemVendors).where(eq(itemVendors.productId, row.productId)).orderBy(asc(itemVendors.createdAt)).limit(1);
        if (next !== undefined) await tx.update(itemVendors).set({ isPreferred: true }).where(eq(itemVendors.id, next.id));
      }
      await this.decisionLog.record({ companyId, subject: { type: 'product', id: row.productId }, action: 'item_vendors.removed', actor: { type: 'user', id: actor }, from: row.vendorId }, tx);
      return row.productId;
    });
    return await this.vendorsOf(companyId, productId);
  }

  async makePreferred(companyId: string, id: string, actor: string): Promise<ItemVendorRow[]> {
    const productId = await this.db.transaction(async (tx) => {
      const [row] = await tx.select().from(itemVendors).where(and(eq(itemVendors.id, id), eq(itemVendors.companyId, companyId))).for('update').limit(1);
      if (row === undefined) throw new SettingsError('That vendor line could not be found.', 'NOT_FOUND');
      if (!row.isPreferred) {
        await tx.update(itemVendors).set({ isPreferred: false }).where(and(eq(itemVendors.productId, row.productId), eq(itemVendors.isPreferred, true)));
        await tx.update(itemVendors).set({ isPreferred: true }).where(eq(itemVendors.id, id));
        await this.decisionLog.record({ companyId, subject: { type: 'product', id: row.productId }, action: 'item_vendors.made_preferred', actor: { type: 'user', id: actor }, to: row.vendorId }, tx);
      }
      return row.productId;
    });
    return await this.vendorsOf(companyId, productId);
  }

  /**
   * What needs ordering now. Looks at up to 500 items that have a reorder point (their own, or the old low-stock figure), in item
   * order, and says where to carry on from. An item with numbers for particular places is judged place by place, from what sits at
   * that place; what is on order is not kept by place, so it counts only against the item as a whole.
   */
  async needsReordering(companyId: string, cursor: string | null, only: readonly string[] | null = null): Promise<{ lines: ReorderLine[]; nextCursor: string | null }> {
    const candidates = [
      ...(await this.db.execute<Row>(sql`
        SELECT p.id, p.name, p.sku, p.low_stock_threshold AS low
        FROM products p
        WHERE p.deleted_at IS NULL AND p.is_active AND p.inventory_kind = 'inventory'
          AND (${cursor}::text IS NULL OR p.id > ${cursor})
          ${only === null ? sql`` : sql`AND p.id IN (${sql.join(only.map((i) => sql`${i}`), sql`, `)})`}
          AND (p.low_stock_threshold > 0 OR EXISTS (
            SELECT 1 FROM item_replenishment r WHERE r.product_id = p.id AND r.company_id = ${companyId}::uuid AND r.reorder_point IS NOT NULL))
        ORDER BY p.id
        LIMIT ${SCAN + 1}`)),
    ];
    const more = candidates.length > SCAN;
    const page = candidates.slice(0, SCAN);
    if (page.length === 0) return { lines: [], nextCursor: null };
    const ids = page.map((p) => String(p.id));
    const idList = sql.join(ids.map((i) => sql`${i}`), sql`, `);

    const [settings, stock, coming, preferred] = await Promise.all([
      this.db.select().from(itemReplenishment).where(and(eq(itemReplenishment.companyId, companyId), inArray(itemReplenishment.productId, ids))),
      this.db.execute<Row>(sql`
        SELECT b.product_id, b.location_id, l.name AS location_name, l.is_active, l.is_sellable,
               sum(b.on_hand) AS on_hand, sum(b.reserved) AS reserved, sum(b.unavailable) AS unavailable
        FROM stock_balances b JOIN stock_locations l ON l.id = b.location_id AND l.company_id = b.company_id
        WHERE b.company_id = ${companyId}::uuid AND b.product_id IN (${idList})
        GROUP BY b.product_id, b.location_id, l.name, l.is_active, l.is_sellable`),
      this.db.execute<Row>(sql`
        SELECT pl.product_id, sum(pl.quantity * pl.unit_size) AS ordered, sum(coalesce(pl.received_quantity, 0) * pl.unit_size) AS received, sum(coalesce(pl.cancelled_quantity, 0) * pl.unit_size) AS cancelled
        FROM purchase_order_lines pl JOIN purchase_orders po ON po.id = pl.po_id
        WHERE po.company_id = ${companyId}::uuid AND pl.product_id IN (${idList}) AND po.status IN (${sql.join(OPEN_PURCHASE_STATUSES.map((s) => sql`${s}`), sql`, `)})
        GROUP BY pl.product_id, pl.id`),
      this.db
        .select({
          productId: itemVendors.productId,
          vendorId: itemVendors.vendorId,
          vendorName: sql<string>`coalesce(${vendors.tradingName}, ${vendors.legalName})`,
          code: itemVendors.vendorItemCode,
          lead: itemVendors.leadTimeDays,
        })
        .from(itemVendors)
        .innerJoin(vendors, eq(vendors.id, itemVendors.vendorId))
        .where(and(eq(itemVendors.companyId, companyId), eq(itemVendors.isPreferred, true), inArray(itemVendors.productId, ids))),
    ]);

    const placeNames = new Map(
      (await this.db.select({ id: stockLocations.id, name: stockLocations.name }).from(stockLocations).where(eq(stockLocations.companyId, companyId))).map((l) => [l.id, l.name]),
    );
    const onOrderOf = new Map<string, number>();
    for (const r of coming) {
      const key = String(r.product_id);
      onOrderOf.set(key, (onOrderOf.get(key) ?? 0) + openQuantity(num(r.ordered), num(r.received), num(r.cancelled)));
    }
    const vendorOf = new Map(preferred.map((v) => [v.productId, v]));
    const unitOf = await baseUnitCodes(this.db, ids);
    const lines: ReorderLine[] = [];
    for (const p of page) {
      const productId = String(p.id);
      const own = settings.find((s) => s.productId === productId && s.locationId === null);
      const asNumbers = (s: (typeof settings)[number] | undefined): ReorderNumbers | null =>
        s === undefined ? null : { reorderPoint: numOrNull(s.reorderPoint), reorderMax: numOrNull(s.reorderMax), safetyStock: numOrNull(s.safetyStock), leadTimeDays: s.leadTimeDays };
      const itemNumbers = asNumbers(own);
      const places = settings.filter((s) => s.productId === productId && s.locationId !== null);
      const mine = [...stock].filter((r) => String(r.product_id) === productId && r.is_active === true);
      const v = vendorOf.get(productId);
      const push = (numbers: ReorderNumbers, available: number, onOrder: number, where: { id: string; name: string } | null) => {
        const verdict = reorderVerdict(numbers, available, onOrder);
        if (!verdict.needed || numbers.reorderPoint === null) return;
        lines.push({
          productId,
          name: String(p.name),
          sku: String(p.sku),
          locationId: where?.id ?? null,
          locationName: where?.name ?? null,
          available,
          onOrder,
          reorderPoint: numbers.reorderPoint,
          reorderMax: numbers.reorderMax,
          suggested: verdict.suggested,
          leadTimeDays: v?.lead ?? numbers.leadTimeDays,
          vendorId: v?.vendorId ?? null,
          vendorName: v?.vendorName ?? null,
          vendorItemCode: v === undefined || v.code === '' ? null : v.code,
          unit: unitOf.get(productId) ?? '',
        });
      };
      const placeIds = new Set(places.map((s) => s.locationId));
      // The item as a whole: every selling place that has no numbers of its own.
      const rest = mine.filter((r) => r.is_sellable === true && !placeIds.has(String(r.location_id)));
      const restAvailable = rest.reduce((sum, r) => sum + availableAt(num(r.on_hand), num(r.reserved), num(r.unavailable)), 0);
      push(effectiveNumbers(null, itemNumbers, num(p.low)), restAvailable, onOrderOf.get(productId) ?? 0, null);
      for (const s of places) {
        const here = mine.find((r) => String(r.location_id) === s.locationId);
        const numbers = effectiveNumbers(asNumbers(s), itemNumbers, num(p.low));
        push(numbers, here === undefined ? 0 : availableAt(num(here.on_hand), num(here.reserved), num(here.unavailable)), 0, { id: String(s.locationId), name: placeNames.get(String(s.locationId)) ?? '' });
      }
    }
    const last = page[page.length - 1];
    return { lines, nextCursor: more && last !== undefined ? String(last.id) : null };
  }
}
