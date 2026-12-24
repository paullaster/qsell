import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { categories, rgnAttachments, vendorFiles, currencies, exciseStampRanges, landedCostEvents, landedCosts, rgnCharges, productUnits, products, purchaseOrderEvents, purchaseOrderLines, purchaseOrders, receivingReasons, receivingRules, receivingSettings, rgnLines, rgns, stockBins, stockLocations, unitsOfMeasure, vendorSettings, vendors, type PurchaseOrderStatus, type RgnRow } from '@/server/db/drizzle/schema';
import { has, trimToNull } from '@/lib/values';
import { figuresOf } from '@/lib/vendor-performance';
import { quantityProblem } from '@/lib/unit-rules';
import { needsApproval, reviewDelivery, reviewLine, type Finding, type OverDeliveryAction } from '@/lib/rgn-review';
import { DISPOSITION_WORDS, isDisposition, resolveRule, STARTER_REJECT_REASONS, type RefusedDisposition, acceptedOf, baseOfCounted, batchProblem, checkRgnHeader, checkRgnLine, lotInputOf, mostAcceptable, receiptStatus, sameUnit, type RgnHeaderForm, type RgnLineForm } from '@/lib/rgn';
import { AsnService } from '@/server/domains/vendors/asn-service';
import { FileRejected, type VendorFileStore } from '@/server/domains/vendors/file-store';
import type { PurchaseOrderService } from '@/server/domains/vendors/po-service';
import { emptyPoLine } from '@/lib/purchase-order';
import type { NumberSeriesService } from '@/server/kernel/numbering/service';
import { businessDate } from '@/server/kernel/numbering/business-date';
import type { FxService } from '@/server/domains/finance/fx-service';
import { checkRange, countProblem, overlaps, rangeSize, rangeWords, type CheckedRange } from '@/lib/excise-stamps';
import { checkLandedCost, type LandedCostForm, type LandedMethod } from '@/lib/landed-cost';
import { isUniqueViolation } from '@/server/domains/settings/errors';
import { FinanceError, type FinanceContext } from '@/server/domains/finance/errors';
import type { applyStockDelta as applyStockDeltaFn } from '@/server/domains/inventory/service';

type Tx = Parameters<Parameters<DrizzleDb['transaction']>[0]>[0];
type ApplyStockDelta = typeof applyStockDeltaFn;
interface DeliveryNotice {
  vendorId: string;
  number: string;
  order: string;
  deliveryNote: string;
  lines: string[];
}

/** The order statuses in which goods may be received against it. */
const RECEIVABLE: PurchaseOrderStatus[] = ['sent', 'confirmed', 'partially_received'];

/**
 * Received goods notes (design doc §10): what arrived against one order, with the vendor's own delivery note number. Posting one
 * puts the accepted stock into inventory at the order's cost through the existing stock movement (so the existing finance job
 * posts Dr Inventory / Cr Stock received not invoiced), raises the order's received quantities, and moves the order along. A
 * posted note never changes; a mistake is reversed, which takes the stock out again and posts the mirror entry.
 */
export class RgnService {
  constructor(
    private readonly db: DrizzleDb,
    private readonly numbering: NumberSeriesService,
    private readonly fx: FxService,
    private readonly notify?: { deliveryNotice(vendorId: string, number: string, order: string, deliveryNote: string, lines: string[]): Promise<void> },
    private readonly files?: VendorFileStore,
  ) {}

  async lock(tx: Tx, companyId: string, id: string): Promise<RgnRow> {
    const [r] = await tx.select().from(rgns).where(and(eq(rgns.companyId, companyId), eq(rgns.id, id))).for('update');
    if (r === undefined) throw new FinanceError('NOT_FOUND', 'That received goods note does not exist.');
    return r;
  }

  private async toleranceOf(db: Tx | DrizzleDb, companyId: string): Promise<number> {
    const [s] = await db.select({ t: vendorSettings.receiptTolerancePercent }).from(vendorSettings).where(eq(vendorSettings.companyId, companyId));
    return Number(s?.t ?? '0');
  }

  /** How the company receives goods: where they go, who must agree, and what is allowed. */
  async settings(companyId: string, db: Tx | DrizzleDb = this.db) {
    const [r] = await db.select().from(receivingSettings).where(eq(receivingSettings.companyId, companyId));
    return {
      locationId: r?.locationId ?? null,
      blindReceiving: r?.blindReceiving ?? false,
      otherUnits: r?.otherUnits ?? true,
      quarantineLocationId: r?.quarantineLocationId ?? null,
      minShelfLifeDays: r?.minShelfLifeDays ?? 0,
      overDeliveryAction: (r?.overDeliveryAction ?? 'refuse') as OverDeliveryAction,
      approvalValue: Number(r?.approvalValue ?? '0'),
      approverMustDiffer: r?.approverMustDiffer ?? true,
      allowNoOrder: r?.allowNoOrder ?? false,
      noOrderMaxValue: Number(r?.noOrderMaxValue ?? '0'),
      bondedLocationId: r?.bondedLocationId ?? null,
      containerCategoryId: r?.containerCategoryId ?? null,
      notifyVendor: r?.notifyVendor ?? true,
      photoForRefusals: r?.photoForRefusals ?? false,
      temperatureLimitC: r?.temperatureLimitC == null ? null : Number(r.temperatureLimitC),
    };
  }

  async saveSettings(ctx: FinanceContext, input: { locationId: string; blindReceiving: boolean; otherUnits: boolean; quarantineLocationId?: string; minShelfLifeDays?: number; overDeliveryAction?: string; approvalValue?: number; approverMustDiffer?: boolean; allowNoOrder?: boolean; noOrderMaxValue?: number; bondedLocationId?: string; containerCategoryId?: string; notifyVendor?: boolean; photoForRefusals?: boolean; temperatureLimitC?: number | null }): Promise<void> {
    const locationId = has(input.locationId) ? input.locationId : null;
    const quarantine = has(input.quarantineLocationId) ? input.quarantineLocationId : null;
    const bonded = has(input.bondedLocationId) ? input.bondedLocationId : null;
    for (const place of [locationId, quarantine, bonded]) if (place !== null) await this.checkLocation(this.db, ctx.companyId, place);
    const days = input.minShelfLifeDays ?? 0;
    if (!Number.isInteger(days) || days < 0 || days > 3650) throw new FinanceError('INVALID', 'The minimum days of life left is a whole number of days, 0 for none.');
    const limit = input.temperatureLimitC ?? null;
    if (limit !== null && (!Number.isFinite(limit) || limit < -60 || limit > 60)) throw new FinanceError('INVALID', 'The warmest a delivery may arrive is a temperature in degrees, like 5 or -15.');
    const temperatureLimit = limit === null ? null : limit.toFixed(1);
    const action = input.overDeliveryAction ?? 'refuse';
    if (action !== 'refuse' && action !== 'approval') throw new FinanceError('INVALID', 'Say whether goods beyond the order are refused or need a second person.');
    const money = (v: number | undefined, what: string): string => {
      const n = v ?? 0;
      if (!Number.isFinite(n) || n < 0 || n > 999_999_999_999) throw new FinanceError('INVALID', `${what} is an amount from 0 up, 0 for no limit.`);
      return n.toFixed(2);
    };
    const values = { locationId, blindReceiving: input.blindReceiving, otherUnits: input.otherUnits, quarantineLocationId: quarantine, bondedLocationId: bonded, containerCategoryId: has(input.containerCategoryId) ? input.containerCategoryId : null, notifyVendor: input.notifyVendor ?? true, photoForRefusals: input.photoForRefusals ?? false, temperatureLimitC: temperatureLimit, minShelfLifeDays: days, overDeliveryAction: action, approvalValue: money(input.approvalValue, 'The value above which a note needs a second person'), approverMustDiffer: input.approverMustDiffer ?? true, allowNoOrder: input.allowNoOrder ?? false, noOrderMaxValue: money(input.noOrderMaxValue, 'The most a delivery without an order may be worth'), updatedBy: ctx.actor.id ?? '', updatedAt: new Date() };
    await this.db.insert(receivingSettings).values({ companyId: ctx.companyId, ...values }).onConflictDoUpdate({ target: receivingSettings.companyId, set: values });
  }

  /** The reasons for refusing goods. A company that has none yet gets the starting list. Stopped reasons are left out unless asked for. */
  async reasons(companyId: string, options: { stopped?: boolean } = {}) {
    const read = () => this.db.select().from(receivingReasons).where(options.stopped === true ? eq(receivingReasons.companyId, companyId) : and(eq(receivingReasons.companyId, companyId), eq(receivingReasons.isActive, true))).orderBy(asc(receivingReasons.sortOrder), asc(receivingReasons.name));
    const [any] = await this.db.select({ id: receivingReasons.id }).from(receivingReasons).where(eq(receivingReasons.companyId, companyId)).limit(1);
    if (any === undefined) await this.db.insert(receivingReasons).values(STARTER_REJECT_REASONS.map((r, i) => ({ companyId, code: r.code, name: r.name, disposition: r.disposition, sortOrder: (i + 1) * 10 }))).onConflictDoNothing();
    return (await read()).map((r) => ({ code: r.code, name: r.name, disposition: r.disposition as RefusedDisposition, isActive: r.isActive }));
  }

  async saveReason(companyId: string, raw: { code: unknown; name: unknown; disposition: unknown }) {
    const code = typeof raw.code === 'string' ? raw.code.trim().toLowerCase() : '';
    const name = typeof raw.name === 'string' ? raw.name.trim().slice(0, 60) : '';
    if (name === '') throw new FinanceError('INVALID', 'Give the reason a name the receivers will recognise.');
    if (!isDisposition(raw.disposition)) throw new FinanceError('INVALID', 'Say what happens to goods refused for this reason.');
    await this.reasons(companyId, { stopped: true });
    const [found] = await this.db.select().from(receivingReasons).where(and(eq(receivingReasons.companyId, companyId), eq(receivingReasons.code, code))).limit(1);
    if (found !== undefined) {
      await this.db.update(receivingReasons).set({ name, disposition: raw.disposition, updatedAt: new Date() }).where(eq(receivingReasons.id, found.id));
      return;
    }
    if (!/^[a-z][a-z0-9_]{1,29}$/.test(code)) throw new FinanceError('INVALID', 'The code is 2 to 30 lower-case letters, digits or underscores, starting with a letter.');
    const [last] = await this.db.select({ n: sql<number>`COALESCE(max(${receivingReasons.sortOrder}), 0)::int` }).from(receivingReasons).where(eq(receivingReasons.companyId, companyId));
    await this.db.insert(receivingReasons).values({ companyId, code, name, disposition: raw.disposition, sortOrder: (last?.n ?? 0) + 10 });
  }

  async setReasonActive(companyId: string, code: string, active: boolean): Promise<void> {
    const done = await this.db.update(receivingReasons).set({ isActive: active, updatedAt: new Date() }).where(and(eq(receivingReasons.companyId, companyId), eq(receivingReasons.code, code))).returning({ id: receivingReasons.id });
    if (done.length === 0) throw new FinanceError('NOT_FOUND', 'That reason does not exist.');
  }

  /** Rules that differ for a vendor, an item category, or both. */
  async rules(companyId: string) {
    const rows = await this.db
      .select({ r: receivingRules, vendor: vendors.legalName, category: categories.name })
      .from(receivingRules)
      .leftJoin(vendors, eq(vendors.id, receivingRules.vendorId))
      .leftJoin(categories, eq(categories.id, receivingRules.categoryId))
      .where(eq(receivingRules.companyId, companyId))
      .orderBy(asc(vendors.legalName), asc(categories.name));
    return rows.map((x) => ({ id: x.r.id, vendorId: x.r.vendorId, vendorName: x.vendor, categoryId: x.r.categoryId, categoryName: x.category, overPercent: x.r.overPercent === null ? null : Number(x.r.overPercent), minShelfLifeDays: x.r.minShelfLifeDays }));
  }

  async saveRule(companyId: string, raw: { vendorId: string; categoryId: string; overPercent: string; minShelfLifeDays: string }): Promise<void> {
    const vendorId = has(raw.vendorId) ? raw.vendorId : null;
    const categoryId = has(raw.categoryId) ? raw.categoryId : null;
    if (vendorId === null && categoryId === null) throw new FinanceError('INVALID', 'Choose a vendor, an item category, or both.');
    const over = raw.overPercent.trim() === '' ? null : Number(raw.overPercent);
    const days = raw.minShelfLifeDays.trim() === '' ? null : Number(raw.minShelfLifeDays);
    if (over === null && days === null) throw new FinanceError('INVALID', 'Give at least one figure that differs from the company’s.');
    if (over !== null && (!Number.isFinite(over) || over < 0 || over > 100)) throw new FinanceError('INVALID', 'The extra allowed is a percentage from 0 to 100.');
    if (days !== null && (!Number.isInteger(days) || days < 0 || days > 3650)) throw new FinanceError('INVALID', 'The minimum days of life left is a whole number of days.');
    if (vendorId !== null) {
      const [v] = await this.db.select({ id: vendors.id }).from(vendors).where(and(eq(vendors.id, vendorId), eq(vendors.companyId, companyId)));
      if (v === undefined) throw new FinanceError('NOT_FOUND', 'That vendor does not exist.');
    }
    if (categoryId !== null) {
      const [c] = await this.db.select({ id: categories.id }).from(categories).where(eq(categories.id, categoryId));
      if (c === undefined) throw new FinanceError('NOT_FOUND', 'That category does not exist.');
    }
    const values = { overPercent: over === null ? null : over.toFixed(2), minShelfLifeDays: days, updatedAt: new Date() };
    const [found] = await this.db.select({ id: receivingRules.id }).from(receivingRules).where(and(eq(receivingRules.companyId, companyId), vendorId === null ? sql`${receivingRules.vendorId} IS NULL` : eq(receivingRules.vendorId, vendorId), categoryId === null ? sql`${receivingRules.categoryId} IS NULL` : eq(receivingRules.categoryId, categoryId))).limit(1);
    if (found === undefined) await this.db.insert(receivingRules).values({ companyId, vendorId, categoryId, ...values });
    else await this.db.update(receivingRules).set(values).where(eq(receivingRules.id, found.id));
  }

  async deleteRule(companyId: string, id: string): Promise<void> {
    const done = await this.db.delete(receivingRules).where(and(eq(receivingRules.companyId, companyId), eq(receivingRules.id, id))).returning({ id: receivingRules.id });
    if (done.length === 0) throw new FinanceError('NOT_FOUND', 'That rule does not exist.');
  }

  /** A place goods can be received into: the company's own, in use, and not a transit place. */
  async checkLocation(db: Tx | DrizzleDb, companyId: string, locationId: string): Promise<void> {
    const [l] = await db.select({ id: stockLocations.id }).from(stockLocations).where(and(eq(stockLocations.id, locationId), eq(stockLocations.companyId, companyId), eq(stockLocations.isActive, true), sql`${stockLocations.kind} <> 'transit'`));
    if (l === undefined) throw new FinanceError('INVALID', 'Choose a place that is in use to receive the goods into.');
  }

  /**
   * Where the goods of a note go, as the per-location ledger needs it: the place on the note, else the company's receiving place, else
   * the default location. Null when the per-location ledger is not on, because then goods are counted for the item as a whole.
   */
  async placeOf(db: Tx | DrizzleDb, companyId: string, given: string | null): Promise<{ id: string; binMode: string } | null> {
    const [r] = [
      ...(await db.execute<{ ledger: boolean; id: string | null; bin_mode: string | null }>(sql`
        WITH pick AS (
          SELECT coalesce(${given}::uuid, (SELECT location_id FROM receiving_settings WHERE company_id = ${companyId}::uuid),
                          (SELECT id FROM stock_locations WHERE company_id = ${companyId}::uuid AND is_default LIMIT 1)) AS id)
        SELECT coalesce((SELECT ledger_mode FROM stock_settings WHERE company_id = ${companyId}::uuid), false) AS ledger,
               pick.id, (SELECT bin_mode FROM stock_locations WHERE id = pick.id AND company_id = ${companyId}::uuid) AS bin_mode FROM pick`)),
    ];
    return r?.ledger === true && r.id !== null ? { id: r.id, binMode: r.bin_mode ?? 'off' } : null;
  }

  /**
   * Orders with goods still to come, soonest due first, a page at a time: where a delivery starts. Narrowed by a search on the order
   * number or the vendor, by one item (then each order shows what is still to come of that item) and by one vendor.
   */
  async openOrders(companyId: string, f: { query?: string; productId?: string; vendorId?: string; after?: { k: string; id: string } | null; limit?: number; today?: string } = {}) {
    const limit = Math.min(Math.max(f.limit ?? 20, 1), 50);
    const today = f.today ?? businessDate();
    const like = has(f.query) ? `%${f.query.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null;
    const statuses = sql.join(RECEIVABLE.map((x) => sql`${x}`), sql`, `);
    const toCome = sql`(l.quantity - l.cancelled_quantity - l.received_quantity)`;
    const rows = [
      ...(await this.db.execute<{ id: string; number: string | null; status: string; vendor_id: string; vendor: string; due: string | null; sort: string; overdue: number | null; open_lines: number; to_come: string; item_to_come: string | null; currency: string }>(sql`
        SELECT p.id, p.number, p.status, p.vendor_id, v.legal_name AS vendor, p.currency, p.expected_date::text AS due,
               coalesce(p.expected_date, '9999-12-31'::date)::text AS sort,
               CASE WHEN p.expected_date IS NOT NULL AND p.expected_date < ${today}::date THEN (${today}::date - p.expected_date)::int END AS overdue,
               (SELECT count(*)::int FROM purchase_order_lines l WHERE l.po_id = p.id AND ${toCome} > 0) AS open_lines,
               (SELECT coalesce(sum(${toCome}), 0)::text FROM purchase_order_lines l WHERE l.po_id = p.id AND ${toCome} > 0) AS to_come,
               ${has(f.productId) ? sql`(SELECT coalesce(sum(${toCome}), 0)::text FROM purchase_order_lines l WHERE l.po_id = p.id AND l.product_id = ${f.productId} AND ${toCome} > 0)` : sql`NULL`} AS item_to_come
        FROM purchase_orders p JOIN vendors v ON v.id = p.vendor_id
        WHERE p.company_id = ${companyId}::uuid AND p.status IN (${statuses})
          AND EXISTS (SELECT 1 FROM purchase_order_lines l WHERE l.po_id = p.id AND ${toCome} > 0 ${has(f.productId) ? sql`AND l.product_id = ${f.productId}` : sql``})
          ${has(f.vendorId) ? sql`AND p.vendor_id = ${f.vendorId}::uuid` : sql``}
          ${like === null ? sql`` : sql`AND (p.number ILIKE ${like} OR v.legal_name ILIKE ${like})`}
          ${f.after == null ? sql`` : sql`AND (coalesce(p.expected_date, '9999-12-31'::date), p.id) > (${f.after.k}::date, ${f.after.id}::uuid)`}
        ORDER BY coalesce(p.expected_date, '9999-12-31'::date), p.id
        LIMIT ${limit + 1}`)),
    ];
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    return {
      rows: page.map((r) => ({ id: r.id, number: r.number, status: r.status, vendorId: r.vendor_id, vendorName: r.vendor, currency: r.currency, dueDate: r.due, overdueDays: r.overdue, openLines: r.open_lines, toCome: r.to_come, itemToCome: r.item_to_come })),
      next: rows.length > limit && last !== undefined ? { k: last.sort, id: last.id } : null,
    };
  }

  /** The order a note is written against, its receiving rules and the usual place: everything a note needs except its lines, which are read a page at a time. */
  async orderHead(companyId: string, poId: string) {
    const [po] = await this.db.select().from(purchaseOrders).where(and(eq(purchaseOrders.companyId, companyId), eq(purchaseOrders.id, poId)));
    if (po === undefined) throw new FinanceError('NOT_FOUND', 'That purchase order does not exist.');
    const settings = await this.settings(companyId);
    const place = await this.placeOf(this.db, companyId, null);
    const [open] = await this.db.execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM purchase_order_lines WHERE po_id = ${poId}::uuid AND (quantity - cancelled_quantity - received_quantity) > 0`);
    return { po, settings, place: place === null ? null : { id: place.id, binMode: place.binMode }, openLines: open?.n ?? 0 };
  }

  /** What is still to come on an order, line by line: the starting point of a new note. */
  async outstanding(companyId: string, poId: string) {
    const [po] = await this.db.select().from(purchaseOrders).where(and(eq(purchaseOrders.companyId, companyId), eq(purchaseOrders.id, poId)));
    if (po === undefined) throw new FinanceError('NOT_FOUND', 'That purchase order does not exist.');
    const lines = await this.db.select().from(purchaseOrderLines).where(eq(purchaseOrderLines.poId, poId)).orderBy(asc(purchaseOrderLines.position));
    const productIds = [...new Set(lines.flatMap((l) => (l.productId === null ? [] : [l.productId])))];
    const tracked = productIds.length === 0 ? [] : await this.db.select({ id: products.id, tracking: products.tracking, shelfLifeDays: products.shelfLifeDays }).from(products).where(inArray(products.id, productIds));
    const { of: figuresOf, settings } = await this.figuresFor(this.db, companyId, po.vendorId, productIds);
    const place = await this.placeOf(this.db, companyId, null);
    const units = await this.unitsOf(productIds, settings.otherUnits);
    return {
      po,
      settings,
      place: place === null ? null : { id: place.id, binMode: place.binMode },
      lines: lines.map((l) => ({
        tracking: tracked.find((p) => p.id === l.productId)?.tracking ?? 'none',
        shelfLifeDays: tracked.find((p) => p.id === l.productId)?.shelfLifeDays ?? null,
        units: l.productId === null ? [] : (units.get(l.productId) ?? []),
        id: l.id,
        description: l.description,
        unit: l.unit,
        unitSize: l.unitSize,
        productId: l.productId,
        ordered: l.quantity,
        received: l.receivedQuantity,
        toCome: String(Math.max(0, Math.round((Number(l.quantity) - Number(l.cancelledQuantity) - Number(l.receivedQuantity)) * 1000) / 1000)),
        mostAcceptable: String(mostAcceptable(Number(l.quantity), Number(l.receivedQuantity), Number(l.cancelledQuantity), figuresOf(l.productId).overPercent)),
        figures: figuresOf(l.productId),
      })),
    };
  }

  /**
   * What each line comes to in the item's own unit, once the unit it was counted in is looked up (never taken from the screen), and
   * whether the quantity fits that unit. Also checks the bin: it must be a bin of the place the goods go into.
   */
  async countedLines(tx: Tx, companyId: string, kept: RgnLineForm[], orderLines: { id: string; productId: string | null; description: string; unitSize: string }[], given: string | null) {
    const settings = await this.settings(companyId, tx);
    const productIds = [...new Set(orderLines.flatMap((o) => (o.productId === null ? [] : [o.productId])))];
    const items = productIds.length === 0 ? [] : await tx.select({ id: products.id, baseUnitId: products.baseUnitId, unit: unitsOfMeasure.name, decimals: unitsOfMeasure.decimals }).from(products).innerJoin(unitsOfMeasure, eq(unitsOfMeasure.id, products.baseUnitId)).where(inArray(products.id, productIds));
    const wanted = [...new Set(kept.flatMap((l) => (has(l.unitId) ? [l.unitId] : [])))];
    const others = wanted.length === 0 ? [] : await tx.select({ productId: productUnits.productId, unitId: productUnits.unitId, size: productUnits.qtyPerBase }).from(productUnits).where(and(inArray(productUnits.productId, productIds), inArray(productUnits.unitId, wanted)));
    const place = kept.some((l) => has(l.binId)) ? await this.placeOf(tx, companyId, given) : null;
    const binIds = [...new Set(kept.flatMap((l) => (has(l.binId) ? [l.binId] : [])))];
    if (binIds.length > 0 && (place === null || place.binMode === 'off')) throw new FinanceError('INVALID', 'The place the goods go into does not use bins.');
    const bins = binIds.length === 0 || place === null ? [] : await tx.select({ id: stockBins.id }).from(stockBins).where(and(inArray(stockBins.id, binIds), eq(stockBins.companyId, companyId), eq(stockBins.locationId, place.id), eq(stockBins.isActive, true), eq(stockBins.isLeaf, true)));
    const reasons = new Map((await this.reasons(companyId)).map((r) => [r.code, r.disposition]));
    const out = new Map<string, { delivered: string; rejected: string; held: string; disposition: RefusedDisposition | null; unitId: string | null; unitSize: string | null; binId: string | null; inBond: boolean }>();
    for (const l of kept) {
      const pl = orderLines.find((o) => o.id === l.poLineId);
      const item = pl?.productId === null || pl === undefined ? undefined : items.find((i) => i.id === pl.productId);
      let unitId: string | null = null;
      let unitSize: string | null = null;
      // What was counted is turned into the line's own unit. With no unit named, it was counted in the line's unit.
      const lineSize = pl === undefined ? 1 : Number(pl.unitSize);
      let size = lineSize;
      if (has(l.unitId) && item?.baseUnitId === l.unitId) {
        size = 1;
        // Counted in the item's own unit on a line that is in a case or pack: that is kept, so it is shown as chosen.
        if (lineSize !== 1) {
          unitId = l.unitId ?? null;
          unitSize = '1';
        }
      }
      if (has(l.unitId) && item?.baseUnitId !== l.unitId) {
        if (!settings.otherUnits) throw new FinanceError('INVALID', 'Goods are counted in the item’s own unit.');
        const u = item === undefined ? undefined : others.find((o) => o.productId === item.id && o.unitId === l.unitId);
        if (u === undefined) throw new FinanceError('INVALID', `“${pl?.description ?? 'A line'}”: that is not one of the units this item is kept in.`);
        unitId = l.unitId ?? null;
        unitSize = u.size;
        size = Number(u.size);
      }
      const rejectedText = l.rejected.trim() === '' ? '0' : l.rejected.trim();
      const delivered = baseOfCounted(l.delivered.trim(), size / lineSize);
      const rejected = baseOfCounted(rejectedText, size / lineSize);
      if (item !== undefined) {
        const what = `“${pl?.description ?? 'A line'}”`;
        const problem = quantityProblem(Number(delivered) * lineSize, item.decimals, item.unit, `What arrived of ${what}`) ?? quantityProblem(Number(rejected) * lineSize, item.decimals, item.unit, `What was refused of ${what}`);
        if (problem !== null) throw new FinanceError('INVALID', problem);
      }
      if (has(l.binId) && !bins.some((b) => b.id === l.binId)) throw new FinanceError('INVALID', `“${pl?.description ?? 'A line'}”: that bin is not in the place the goods go into.`);
      let disposition: RefusedDisposition | null = null;
      if (Number(rejected) > 0) {
        disposition = reasons.get(l.rejectReason) ?? null;
        if (disposition === null) throw new FinanceError('INVALID', `“${pl?.description ?? 'A line'}”: choose one of the reasons in the list for the goods refused.`);
      }
      const held = has(l.held) ? baseOfCounted(l.held.trim(), size / lineSize) : '0';
      if (Number(held) > 0) {
        if (settings.quarantineLocationId === null || (await this.placeOf(tx, companyId, null)) === null) throw new FinanceError('INVALID', 'Goods are held for inspection in a place set aside for it. Set it under Settings, Inventory, Receiving goods, once stock is kept by location.');
        if (Number(held) > Number(delivered) - Number(rejected) + 1e-9) throw new FinanceError('INVALID', `“${pl?.description ?? 'A line'}”: you cannot hold more than you accept.`);
      }
      if (l.inBond === true) {
        if (settings.bondedLocationId === null || (await this.placeOf(tx, companyId, null)) === null) throw new FinanceError('INVALID', 'Goods under duty suspension go into a bonded place. Set it under Settings, Inventory, Receiving goods, once stock is kept by location.');
        if (has(l.binId)) throw new FinanceError('INVALID', `“${pl?.description ?? 'A line'}”: goods in bond are put away when they are released, so no bin is chosen now.`);
      }
      out.set(l.poLineId, { delivered, rejected, held, disposition, unitId, unitSize, binId: has(l.binId) ? l.binId : null, inBond: l.inBond === true });
    }
    return out;
  }

  /** The units each item may be counted in at the dock: its own unit first, then the others it is kept in. Empty when other units are off. */
  async unitsOf(productIds: string[], otherUnits: boolean): Promise<Map<string, { id: string; name: string; size: string }[]>> {
    const out = new Map<string, { id: string; name: string; size: string }[]>();
    if (!otherUnits || productIds.length === 0) return out;
    const own = await this.db.select({ productId: products.id, id: unitsOfMeasure.id, name: unitsOfMeasure.name }).from(products).innerJoin(unitsOfMeasure, eq(unitsOfMeasure.id, products.baseUnitId)).where(inArray(products.id, productIds));
    const more = await this.db.select({ productId: productUnits.productId, id: unitsOfMeasure.id, name: unitsOfMeasure.name, size: productUnits.qtyPerBase }).from(productUnits).innerJoin(unitsOfMeasure, eq(unitsOfMeasure.id, productUnits.unitId)).where(inArray(productUnits.productId, productIds)).orderBy(asc(productUnits.qtyPerBase));
    for (const o of own) out.set(o.productId, [{ id: o.id, name: o.name, size: '1' }]);
    for (const m of more) {
      const list = out.get(m.productId);
      if (list !== undefined && !list.some((x) => x.id === m.id)) list.push({ id: m.id, name: m.name, size: m.size });
    }
    return out;
  }

  /** Writes (id null) or rewrites a draft note. Lines with nothing delivered are left out. */
  async saveDraft(ctx: FinanceContext, id: string | null, poId: string, header: RgnHeaderForm, lines: RgnLineForm[], groupId: string | null = null, charges: LandedCostForm[] = []): Promise<{ id: string }> {
    const first = Object.values(checkRgnHeader(header))[0];
    if (has(first)) throw new FinanceError('INVALID', first);
    const kept = lines.filter((l) => l.delivered.trim() !== '' && Number(l.delivered) > 0);
    if (kept.length === 0) throw new FinanceError('INVALID', 'Enter what arrived on at least one line.');
    for (const l of kept) {
      const problem = Object.values(checkRgnLine(l))[0];
      if (has(problem)) throw new FinanceError('INVALID', problem);
    }
    if (charges.length > 20) throw new FinanceError('INVALID', 'A delivery can list at most 20 charges.');
    for (const [n, ch] of charges.entries()) {
      const bad = Object.values(checkLandedCost(ch))[0];
      if (has(bad)) throw new FinanceError('INVALID', `Charge ${String(n + 1)}: ${bad}`);
    }
    if (new Set(charges.map((ch) => `${ch.kind}|${ch.reference.trim().toLowerCase()}`)).size !== charges.length) throw new FinanceError('INVALID', 'The same charge, with the same reference, is listed twice.');
    if (new Set(kept.map((l) => l.poLineId)).size !== kept.length) throw new FinanceError('INVALID', 'A line can be received only once on a note.');
    return await this.db.transaction(async (tx) => {
      const [po] = await tx.select().from(purchaseOrders).where(and(eq(purchaseOrders.companyId, ctx.companyId), eq(purchaseOrders.id, poId)));
      if (po === undefined) throw new FinanceError('NOT_FOUND', 'That purchase order does not exist.');
      if (!RECEIVABLE.includes(po.status)) throw new FinanceError('NOT_RECEIVABLE', 'Goods are received against an order that has been sent to the vendor and is not finished or cancelled.');
      const orderLines = await tx.select({ id: purchaseOrderLines.id, productId: purchaseOrderLines.productId, description: purchaseOrderLines.description, unitSize: purchaseOrderLines.unitSize }).from(purchaseOrderLines).where(eq(purchaseOrderLines.poId, poId));
      if (kept.some((l) => !orderLines.some((o) => o.id === l.poLineId))) throw new FinanceError('NOT_FOUND', 'One of those lines is not on this order.');
      const given = has(header.locationId) ? header.locationId : null;
      if (given !== null) await this.checkLocation(tx, ctx.companyId, given);
      const counted = await this.countedLines(tx, ctx.companyId, kept, orderLines, given);
      const { quarantineLocationId: quarantine, bondedLocationId: bonded } = await this.settings(ctx.companyId, tx);
      let rgnId: string;
      const values = { receivedDate: header.receivedDate, deliveryNoteNo: header.deliveryNoteNo.trim(), vehicle: trimToNull(header.vehicle), notes: trimToNull(header.notes), temperatureC: trimToNull(header.temperatureC) === null ? null : Number(header.temperatureC).toFixed(1), sealNo: trimToNull(header.sealNo), locationId: given, updatedAt: new Date() };
      let group: string | null = null;
      if (groupId !== null && id === null) {
        // Another order on a delivery already written: the notes share a group, which is the first note's id.
        const [root] = await tx.select({ id: rgns.id, vendorId: rgns.vendorId, groupId: rgns.groupId }).from(rgns).where(and(eq(rgns.companyId, ctx.companyId), eq(rgns.id, groupId)));
        if (root?.vendorId !== po.vendorId) throw new FinanceError('INVALID', 'That delivery is not from this order’s vendor.');
        group = root.groupId ?? root.id;
        if (root.groupId === null) await tx.update(rgns).set({ groupId: root.id }).where(eq(rgns.id, root.id));
      }
      if (id === null) {
        const [made] = await tx.insert(rgns).values({ companyId: ctx.companyId, poId, vendorId: po.vendorId, groupId: group, receivedBy: ctx.actor.id, createdBy: ctx.actor.id, ...values }).returning({ id: rgns.id });
        if (made === undefined) throw new FinanceError('NOT_SAVED', 'The note could not be saved.');
        rgnId = made.id;
      } else {
        const r = await this.lock(tx, ctx.companyId, id);
        if (r.status !== 'draft') throw new FinanceError('NOT_DRAFT', 'Only a draft can be edited. A posted note is reversed.');
        if (r.poId !== poId) throw new FinanceError('INVALID', 'A note stays with its order.');
        await tx.update(rgns).set(values).where(eq(rgns.id, id));
        await tx.delete(rgnLines).where(eq(rgnLines.rgnId, id));
        rgnId = id;
      }
      const stampsOf = await this.checkStamps(tx, ctx.companyId, kept, counted);
      const madeLines = await tx.insert(rgnLines).values(kept.map((l) => {
        const c = counted.get(l.poLineId);
        if (c === undefined) throw new FinanceError('INVALID', 'A line could not be read.');
        const clean = (v: string | undefined): string | null => (v === undefined || v.trim() === '' ? null : v.trim());
        return { rgnId, poLineId: l.poLineId, delivered: c.delivered, accepted: String(acceptedOf(c)), rejected: c.rejected, rejectReason: Number(c.rejected) > 0 ? l.rejectReason : null, disposition: c.disposition, heldQuantity: c.held, heldLocationId: Number(c.held) > 0 ? quarantine : null, inBond: c.inBond, bondedLocationId: c.inBond ? bonded : null, lotCode: clean(l.lotCode), lotMadeOn: clean(l.madeOn), lotExpiresOn: clean(l.expiresOn), supplierLot: clean(l.supplierLot), unitId: c.unitId, unitSize: c.unitSize, binId: acceptedOf(c) > 0 ? c.binId : null };
      })).returning({ id: rgnLines.id, poLineId: rgnLines.poLineId });
      const stampRows = madeLines.flatMap((m) => (stampsOf.get(m.poLineId) ?? []).map((r) => ({ companyId: ctx.companyId, rgnLineId: m.id, prefix: r.prefix, fromSerial: r.from, toSerial: r.to })));
      if (stampRows.length > 0) await tx.insert(exciseStampRanges).values(stampRows);
      await tx.delete(rgnCharges).where(eq(rgnCharges.rgnId, rgnId));
      if (charges.length > 0) await tx.insert(rgnCharges).values(charges.map((ch, n) => ({ rgnId, kind: ch.kind, description: ch.description.trim(), reference: ch.reference.trim(), amount: Number(ch.amount).toFixed(2), method: ch.method, position: n })));
      return { id: rgnId };
    });
  }

  /** Writes (id null) or rewrites a draft note's header and charges, never its lines: those are counted and saved a page at a time by the lines service. */
  async saveHeader(ctx: FinanceContext, id: string | null, poId: string, header: RgnHeaderForm, groupId: string | null = null, charges: LandedCostForm[] = []): Promise<{ id: string }> {
    const first = Object.values(checkRgnHeader(header))[0];
    if (has(first)) throw new FinanceError('INVALID', first);
    if (charges.length > 20) throw new FinanceError('INVALID', 'A delivery can list at most 20 charges.');
    for (const [n, ch] of charges.entries()) {
      const bad = Object.values(checkLandedCost(ch))[0];
      if (has(bad)) throw new FinanceError('INVALID', `Charge ${String(n + 1)}: ${bad}`);
    }
    if (new Set(charges.map((ch) => `${ch.kind}|${ch.reference.trim().toLowerCase()}`)).size !== charges.length) throw new FinanceError('INVALID', 'The same charge, with the same reference, is listed twice.');
    return await this.db.transaction(async (tx) => {
      const [po] = await tx.select().from(purchaseOrders).where(and(eq(purchaseOrders.companyId, ctx.companyId), eq(purchaseOrders.id, poId)));
      if (po === undefined) throw new FinanceError('NOT_FOUND', 'That purchase order does not exist.');
      if (!RECEIVABLE.includes(po.status)) throw new FinanceError('NOT_RECEIVABLE', 'Goods are received against an order that has been sent to the vendor and is not finished or cancelled.');
      const given = has(header.locationId) ? header.locationId : null;
      if (given !== null) await this.checkLocation(tx, ctx.companyId, given);
      const values = { receivedDate: header.receivedDate, deliveryNoteNo: header.deliveryNoteNo.trim(), vehicle: trimToNull(header.vehicle), notes: trimToNull(header.notes), temperatureC: trimToNull(header.temperatureC) === null ? null : Number(header.temperatureC).toFixed(1), sealNo: trimToNull(header.sealNo), locationId: given, updatedAt: new Date() };
      let rgnId: string;
      if (id === null) {
        let group: string | null = null;
        if (groupId !== null) {
          const [root] = await tx.select({ id: rgns.id, vendorId: rgns.vendorId, groupId: rgns.groupId }).from(rgns).where(and(eq(rgns.companyId, ctx.companyId), eq(rgns.id, groupId)));
          if (root?.vendorId !== po.vendorId) throw new FinanceError('INVALID', 'That delivery is not from this order’s vendor.');
          group = root.groupId ?? root.id;
          if (root.groupId === null) await tx.update(rgns).set({ groupId: root.id }).where(eq(rgns.id, root.id));
        }
        const [made] = await tx.insert(rgns).values({ companyId: ctx.companyId, poId, vendorId: po.vendorId, groupId: group, receivedBy: ctx.actor.id, createdBy: ctx.actor.id, ...values }).returning({ id: rgns.id });
        if (made === undefined) throw new FinanceError('NOT_SAVED', 'The note could not be saved.');
        rgnId = made.id;
      } else {
        const r = await this.lock(tx, ctx.companyId, id);
        if (r.status !== 'draft') throw new FinanceError('NOT_DRAFT', 'Only a draft can be edited. A posted note is reversed.');
        if (r.poId !== poId) throw new FinanceError('INVALID', 'A note stays with its order.');
        await tx.update(rgns).set(values).where(eq(rgns.id, id));
        // Bins belong to a place: goods going into another place have none chosen yet.
        if ((r.locationId ?? null) !== given) await tx.update(rgnLines).set({ binId: null }).where(eq(rgnLines.rgnId, id));
        rgnId = id;
      }
      await tx.delete(rgnCharges).where(eq(rgnCharges.rgnId, rgnId));
      if (charges.length > 0) await tx.insert(rgnCharges).values(charges.map((ch, n) => ({ rgnId, kind: ch.kind, description: ch.description.trim(), reference: ch.reference.trim(), amount: Number(ch.amount).toFixed(2), method: ch.method, position: n })));
      return { id: rgnId };
    });
  }

  /**
   * The stamp ranges written on lines, checked: each is a real range, together they are no more than the goods accepted, none
   * shares a serial number with another, and none is already on another note. Serialised for the company so two receivers cannot
   * both take the same range.
   */
  async checkStamps(tx: Tx, companyId: string, kept: RgnLineForm[], counted: Map<string, { delivered: string; rejected: string }>): Promise<Map<string, CheckedRange[]>> {
    const out = new Map<string, CheckedRange[]>();
    const all: { poLineId: string; range: CheckedRange }[] = [];
    for (const l of kept) {
      const given = (l.stamps ?? []).filter((x) => x.from.trim() !== '' || x.to.trim() !== '' || x.prefix.trim() !== '');
      if (given.length === 0) continue;
      const ranges: CheckedRange[] = [];
      for (const g of given) {
        const checked = checkRange(g);
        if (!checked.ok) throw new FinanceError('INVALID', checked.error);
        ranges.push(checked.range);
        all.push({ poLineId: l.poLineId, range: checked.range });
      }
      const c = counted.get(l.poLineId);
      const accepted = c === undefined ? 0 : acceptedOf(c);
      const stamps = ranges.reduce((n, r) => n + rangeSize(r), 0);
      if (stamps > accepted + 1e-9) throw new FinanceError('INVALID', `${String(stamps)} stamps are listed for ${String(accepted)} accepted. A stamp goes on each one.`);
      out.set(l.poLineId, ranges);
    }
    if (all.length === 0) return out;
    for (const [i, a] of all.entries()) {
      const clash = all.find((b, j) => j > i && overlaps(a.range, b.range));
      if (clash !== undefined) throw new FinanceError('INVALID', `${rangeWords(a.range)} and ${rangeWords(clash.range)} share a serial number.`);
    }
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`stamps:${companyId}`}))`);
    for (const { range } of all) {
      const [hit] = [...(await tx.execute<{ prefix: string; from_serial: string; to_serial: string }>(sql`
        SELECT s.prefix, s.from_serial::text, s.to_serial::text FROM excise_stamp_ranges s JOIN rgn_lines l ON l.id = s.rgn_line_id JOIN rgns r ON r.id = l.rgn_id
        WHERE s.company_id = ${companyId}::uuid AND r.status IN ('draft','awaiting_approval','posted') AND s.prefix = ${range.prefix} AND s.from_serial <= ${range.to} AND s.to_serial >= ${range.from} LIMIT 1`))];
      if (hit !== undefined) throw new FinanceError('INVALID', `${rangeWords(range)} overlaps stamps already received (${rangeWords({ prefix: hit.prefix, from: Number(hit.from_serial), to: Number(hit.to_serial) })}).`);
    }
    return out;
  }

  /** The stamp ranges written on a note's lines, by order line. */
  async stampsOf(rgnId: string): Promise<Map<string, { id: string; prefix: string; from: number; to: number; used: number; destroyed: number }[]>> {
    const rows = await this.db.select({ poLineId: rgnLines.poLineId, s: exciseStampRanges }).from(exciseStampRanges).innerJoin(rgnLines, eq(rgnLines.id, exciseStampRanges.rgnLineId)).where(eq(rgnLines.rgnId, rgnId)).orderBy(asc(exciseStampRanges.fromSerial));
    const out = new Map<string, { id: string; prefix: string; from: number; to: number; used: number; destroyed: number }[]>();
    for (const r of rows) out.set(r.poLineId, [...(out.get(r.poLineId) ?? []), { id: r.s.id, prefix: r.s.prefix, from: r.s.fromSerial, to: r.s.toSerial, used: r.s.usedCount, destroyed: r.s.destroyedCount }]);
    return out;
  }

  /** The register: every range received on a posted note, with what is used, destroyed and left. Newest first, a page at a time. */
  async stampRegister(companyId: string, f: { query?: string; after?: { k: string; id: string } | null; limit?: number } = {}) {
    const limit = Math.min(Math.max(f.limit ?? 20, 1), 50);
    const like = has(f.query) ? `%${f.query.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%` : null;
    const rows = [...(await this.db.execute<{ id: string; prefix: string; from_serial: string; to_serial: string; used: number; destroyed: number; rgn: string | null; rgn_id: string; item: string | null; stamp: string; last_note: string | null }>(sql`
      SELECT s.id, s.prefix, s.from_serial::text, s.to_serial::text, s.used_count AS used, s.destroyed_count AS destroyed, r.number AS rgn, r.id AS rgn_id, pl.description AS item, s.created_at::text AS stamp, s.last_note
      FROM excise_stamp_ranges s JOIN rgn_lines l ON l.id = s.rgn_line_id JOIN rgns r ON r.id = l.rgn_id JOIN purchase_order_lines pl ON pl.id = l.po_line_id
      WHERE s.company_id = ${companyId}::uuid AND r.status = 'posted'
        ${like === null ? sql`` : sql`AND (s.prefix ILIKE ${like} OR r.number ILIKE ${like} OR pl.description ILIKE ${like} OR s.from_serial::text ILIKE ${like})`}
        ${f.after == null ? sql`` : sql`AND (s.created_at::text, s.id::text) < (${f.after.k}, ${f.after.id})`}
      ORDER BY s.created_at DESC, s.id DESC LIMIT ${limit + 1}`))];
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    return {
      rows: page.map((r) => {
        const size = rangeSize({ from: Number(r.from_serial), to: Number(r.to_serial) });
        return { id: r.id, words: rangeWords({ prefix: r.prefix, from: Number(r.from_serial), to: Number(r.to_serial) }), size, used: r.used, destroyed: r.destroyed, left: size - r.used - r.destroyed, rgn: r.rgn, rgnId: r.rgn_id, item: r.item, lastNote: r.last_note };
      }),
      next: rows.length > limit && last !== undefined ? { k: last.stamp, id: last.id } : null,
    };
  }

  /**
   * How each vendor's deliveries went in a period (by the day they arrived): lines refused, notes that came after the date the order
   * was wanted, and order lines closed with less than was ordered. One query for all vendors, a page at a time by vendor name.
   */
  async performance(companyId: string, f: { from: string; to: string; after?: { k: string; id: string } | null; limit?: number }) {
    const limit = Math.min(Math.max(f.limit ?? 25, 1), 50);
    const rows = [...(await this.db.execute<{ id: string; name: string; number: string | null; notes: number; lines: number; refused: number; dated: number; late: number; most: number; short: number; closed: number }>(sql`
      WITH n AS (
        SELECT r.id, r.vendor_id, (r.received_date - po.expected_date) AS days_late, po.expected_date IS NOT NULL AS dated
        FROM rgns r JOIN purchase_orders po ON po.id = r.po_id
        WHERE r.company_id = ${companyId}::uuid AND r.status = 'posted' AND r.received_date BETWEEN ${f.from}::date AND ${f.to}::date
      ), l AS (
        SELECT n.vendor_id, count(*)::int AS lines, count(*) FILTER (WHERE rl.rejected > 0)::int AS refused
        FROM n JOIN rgn_lines rl ON rl.rgn_id = n.id GROUP BY n.vendor_id
      ), o AS (
        SELECT n.vendor_id, count(*)::int AS notes, count(*) FILTER (WHERE n.dated)::int AS dated, count(*) FILTER (WHERE n.dated AND n.days_late > 0)::int AS late, COALESCE(max(n.days_late) FILTER (WHERE n.dated AND n.days_late > 0), 0)::int AS most
        FROM n GROUP BY n.vendor_id
      ), s AS (
        SELECT po.vendor_id, count(*) FILTER (WHERE pl.received_quantity < pl.quantity - pl.cancelled_quantity)::int AS short, count(*)::int AS closed
        FROM purchase_orders po JOIN purchase_order_lines pl ON pl.po_id = po.id
        WHERE po.company_id = ${companyId}::uuid AND po.status = 'closed' AND po.id IN (SELECT r.po_id FROM rgns r WHERE r.id IN (SELECT id FROM n))
        GROUP BY po.vendor_id
      )
      SELECT v.id, v.legal_name AS name, v.number, o.notes, l.lines, l.refused, o.dated, o.late, o.most, COALESCE(s.short, 0)::int AS short, COALESCE(s.closed, 0)::int AS closed
      FROM o JOIN l ON l.vendor_id = o.vendor_id JOIN vendors v ON v.id = o.vendor_id LEFT JOIN s ON s.vendor_id = o.vendor_id
      ${f.after == null ? sql`` : sql`WHERE (v.legal_name, v.id::text) > (${f.after.k}, ${f.after.id})`}
      ORDER BY v.legal_name, v.id LIMIT ${limit + 1}`))];
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    return {
      rows: page.map((r) => ({ vendorId: r.id, vendor: r.name, number: r.number, ...figuresOf({ notes: r.notes, lines: r.lines, refusedLines: r.refused, datedNotes: r.dated, lateNotes: r.late, mostDaysLate: r.most, shortLines: r.short, closedLines: r.closed }) })),
      next: rows.length > limit && last !== undefined ? { k: last.name, id: last.id } : null,
    };
  }

  /** Counts stamps off a range: used on bottles, or destroyed with a reason. */
  async recordStamps(ctx: FinanceContext, id: string, input: { used: number; destroyed: number; note: string }): Promise<void> {
    const note = trimToNull(input.note);
    if (input.destroyed > 0 && !has(note)) throw new FinanceError('NOTE_REQUIRED', 'Say why the stamps were destroyed.');
    await this.db.transaction(async (tx) => {
      const [r] = await tx.select({ s: exciseStampRanges, status: rgns.status }).from(exciseStampRanges).innerJoin(rgnLines, eq(rgnLines.id, exciseStampRanges.rgnLineId)).innerJoin(rgns, eq(rgns.id, rgnLines.rgnId)).where(and(eq(exciseStampRanges.companyId, ctx.companyId), eq(exciseStampRanges.id, id))).for('update', { of: exciseStampRanges });
      if (r === undefined) throw new FinanceError('NOT_FOUND', 'That range does not exist.');
      if (r.status !== 'posted') throw new FinanceError('NOT_POSTED', 'Stamps are counted off once the note they came on is posted.');
      const problem = countProblem(rangeSize({ from: r.s.fromSerial, to: r.s.toSerial }), r.s.usedCount, r.s.destroyedCount, input.used, input.destroyed);
      if (problem !== null) throw new FinanceError('INVALID', problem);
      await tx.update(exciseStampRanges).set({ usedCount: r.s.usedCount + input.used, destroyedCount: r.s.destroyedCount + input.destroyed, lastNote: note === null ? r.s.lastNote : note.slice(0, 300) }).where(eq(exciseStampRanges.id, id));
    });
  }

  /** Returnable containers: what each vendor still holds of ours, or we of theirs, by item. Received on posted notes less what was sent back. */
  async containers(companyId: string) {
    const s = await this.settings(companyId);
    if (s.containerCategoryId === null) return { configured: false as const, rows: [] };
    const rows = [...(await this.db.execute<{ vendor_id: string; vendor: string; item: string; unit: string; qty: string; value: string }>(sql`
      SELECT r.vendor_id, v.legal_name AS vendor, pl.description AS item, pl.unit,
             sum(l.accepted - l.returned_quantity)::text AS qty,
             round(sum((l.accepted - l.returned_quantity) * coalesce(l.unit_cost, 0)), 2)::text AS value
      FROM rgn_lines l JOIN rgns r ON r.id = l.rgn_id JOIN vendors v ON v.id = r.vendor_id JOIN purchase_order_lines pl ON pl.id = l.po_line_id JOIN products p ON p.id = pl.product_id
      WHERE r.company_id = ${companyId}::uuid AND r.status = 'posted' AND p.category_id = ${s.containerCategoryId}
      GROUP BY r.vendor_id, v.legal_name, pl.product_id, pl.description, pl.unit
      HAVING sum(l.accepted - l.returned_quantity) <> 0
      ORDER BY v.legal_name, pl.description LIMIT 500`))];
    return { configured: true as const, rows: rows.map((x) => ({ vendorId: x.vendor_id, vendor: x.vendor, item: x.item, unit: x.unit, quantity: x.qty, value: x.value })) };
  }

  /** Keeps a photograph or paper with a note. Allowed until the note is cancelled; what is attached is seen by the vendor's file rules, never public. */
  async attach(ctx: FinanceContext, id: string, input: { kind: string; note: string; originalName: string; data: Buffer }): Promise<{ id: string }> {
    if (this.files === undefined) throw new FinanceError('NOT_ALLOWED', 'Files cannot be kept here.');
    if (!['delivery_note', 'damage', 'temperature', 'other'].includes(input.kind)) throw new FinanceError('INVALID', 'Say what the file shows.');
    const [r] = await this.db.select({ status: rgns.status, vendorId: rgns.vendorId }).from(rgns).where(and(eq(rgns.companyId, ctx.companyId), eq(rgns.id, id)));
    if (r === undefined) throw new FinanceError('NOT_FOUND', 'That received goods note does not exist.');
    if (r.status === 'cancelled') throw new FinanceError('NOT_DRAFT', 'This note was cancelled.');
    const [count] = await this.db.select({ n: sql<number>`count(*)::int` }).from(rgnAttachments).where(eq(rgnAttachments.rgnId, id));
    if ((count?.n ?? 0) >= 20) throw new FinanceError('TOO_MANY', 'A note can keep at most 20 files.');
    let stored: Awaited<ReturnType<VendorFileStore['put']>>;
    try {
      stored = await this.files.put({ companyId: ctx.companyId, vendorId: r.vendorId, originalName: input.originalName, data: input.data, createdBy: ctx.actor.id });
    } catch (error) {
      if (error instanceof FileRejected) throw new FinanceError('INVALID', error.message);
      throw error;
    }
    const [made] = await this.db.insert(rgnAttachments).values({ companyId: ctx.companyId, rgnId: id, fileId: stored.id, kind: input.kind, note: trimToNull(input.note)?.slice(0, 200) ?? null, createdBy: ctx.actor.id }).returning({ id: rgnAttachments.id });
    if (made === undefined) throw new FinanceError('NOT_SAVED', 'The file could not be saved.');
    return { id: made.id };
  }

  async attachments(rgnId: string) {
    const rows = await this.db.select({ a: rgnAttachments, name: vendorFiles.fileName, mime: vendorFiles.mime, size: vendorFiles.sizeBytes }).from(rgnAttachments).innerJoin(vendorFiles, eq(vendorFiles.id, rgnAttachments.fileId)).where(eq(rgnAttachments.rgnId, rgnId)).orderBy(asc(rgnAttachments.createdAt));
    return rows.map((x) => ({ id: x.a.id, fileId: x.a.fileId, kind: x.a.kind, note: x.a.note, name: x.name, mime: x.mime, size: x.size }));
  }

  /** Takes a file off a draft note. A posted note keeps what was attached to it. */
  async detach(ctx: FinanceContext, id: string, attachmentId: string): Promise<void> {
    const [r] = await this.db.select({ status: rgns.status }).from(rgns).where(and(eq(rgns.companyId, ctx.companyId), eq(rgns.id, id)));
    if (r === undefined) throw new FinanceError('NOT_FOUND', 'That received goods note does not exist.');
    if (r.status !== 'draft') throw new FinanceError('NOT_DRAFT', 'Files are taken off a draft only. A note that was handed in or posted keeps them.');
    const gone = await this.db.delete(rgnAttachments).where(and(eq(rgnAttachments.companyId, ctx.companyId), eq(rgnAttachments.rgnId, id), eq(rgnAttachments.id, attachmentId))).returning({ id: rgnAttachments.id });
    if (gone.length === 0) throw new FinanceError('NOT_FOUND', 'That file is not on this note.');
  }

  /** One file of a note, for someone who may read notes: it must belong to this note. */
  async readAttachment(companyId: string, id: string, fileId: string) {
    const [hit] = await this.db.select({ fileId: rgnAttachments.fileId }).from(rgnAttachments).where(and(eq(rgnAttachments.companyId, companyId), eq(rgnAttachments.rgnId, id), eq(rgnAttachments.fileId, fileId)));
    if (hit === undefined || this.files === undefined) return null;
    return await this.files.read(companyId, fileId, null);
  }

  /** The charges listed on a note, and any landed cost made from them once it was posted. */
  async charges(companyId: string, id: string) {
    const listed = await this.db.select().from(rgnCharges).where(eq(rgnCharges.rgnId, id)).orderBy(asc(rgnCharges.position));
    const made = await this.db.select({ id: landedCosts.id, number: landedCosts.number, status: landedCosts.status, kind: landedCosts.kind, reference: landedCosts.reference, amount: landedCosts.amount }).from(landedCosts).where(and(eq(landedCosts.companyId, companyId), eq(landedCosts.rgnId, id))).orderBy(asc(landedCosts.createdAt));
    return { listed: listed.map((c) => ({ kind: c.kind, description: c.description, reference: c.reference, amount: c.amount, method: c.method as LandedMethod })), made };
  }

  /**
   * Goods that arrived with no order, where the company allows it: an order is made at the dock from what is listed, and a draft
   * note is written against it. If the note cannot be written, the order made for it is cancelled again.
   */
  async receiveWithoutOrder(ctx: FinanceContext, po: PurchaseOrderService, input: { vendorId: string; categoryId: string; header: RgnHeaderForm; items: { productId: string; quantity: string; unitPrice: string }[] }): Promise<{ id: string }> {
    const settings = await this.settings(ctx.companyId);
    if (!settings.allowNoOrder) throw new FinanceError('NOT_ALLOWED', 'This company does not receive goods without an order. Make the order first.');
    if (input.items.length === 0) throw new FinanceError('INVALID', 'List what arrived.');
    const ids = input.items.map((i) => i.productId);
    if (new Set(ids).size !== ids.length) throw new FinanceError('INVALID', 'An item can be listed once.');
    const found = await this.db.select({ id: products.id, name: products.name, kind: products.inventoryKind, unit: unitsOfMeasure.code }).from(products).innerJoin(unitsOfMeasure, eq(unitsOfMeasure.id, products.baseUnitId)).where(and(inArray(products.id, ids), isNull(products.deletedAt)));
    const [{ base } = { base: 'KES' }] = await this.db.select({ base: currencies.code }).from(currencies).where(eq(currencies.isBaseCurrency, true)).limit(1);
    const lines = input.items.map((i) => {
      const p = found.find((x) => x.id === i.productId);
      if (p?.kind !== 'inventory') throw new FinanceError('INVALID', 'Only items kept in stock can be received without an order.');
      return { ...emptyPoLine(), productId: p.id, description: p.name, quantity: i.quantity.trim(), unit: p.unit, unitPrice: i.unitPrice.trim() };
    });
    const worth = lines.reduce((sum, l) => sum + Number(l.quantity) * Number(l.unitPrice), 0);
    if (settings.noOrderMaxValue > 0 && worth > settings.noOrderMaxValue) throw new FinanceError('TOO_MUCH', `Goods without an order may be worth at most ${settings.noOrderMaxValue.toFixed(2)}. This delivery is worth ${worth.toFixed(2)}; make an order for it.`);
    const made = await po.createWalkIn(ctx, { vendorId: input.vendorId, categoryId: input.categoryId, orderDate: input.header.receivedDate, currency: base, lines });
    try {
      return await this.saveDraft(ctx, null, made.id, input.header, input.items.map((i, n) => ({ poLineId: made.lineIds[n] ?? '', delivered: i.quantity.trim(), rejected: '', rejectReason: '' })));
    } catch (error) {
      await po.cancel(ctx, made.id, 'The note for these goods could not be written.');
      throw error;
    }
  }

  /**
   * Posts the note: stock in, the order's counters up, the order moved along, all in one transaction. A note that needs a second
   * person (more than the order allows, short life left, worth more than the company's limit) is handed in for approval instead,
   * unless the person may approve their own and the company allows it.
   */
  async post(ctx: FinanceContext, id: string, options: { mayApprove?: boolean } = {}, now: Date = new Date()): Promise<{ number: string; waiting?: undefined } | { number: null; waiting: true; reasons: string[] }> {
    const { applyStockDelta } = await import('@/server/domains/inventory/service');
    try {
      const done = await this.postIn(ctx, id, now, applyStockDelta, false, options.mayApprove === true);
      if (done.waiting === true) return done;
      await this.tell(done.notice);
      return { number: done.number };
    } catch (error) {
      if (isUniqueViolation(error)) throw new FinanceError('DUPLICATE_NOTE', 'A note with this delivery note number was already posted for this vendor and order. A delivery is received once.');
      throw error;
    }
  }

  /**
   * Posts every draft note of one delivery together, or none of them. When one note stops (a rule, a batch missing, an order that no
   * longer takes goods) nothing is posted and the error names the order. When one needs a second person, nothing is posted either:
   * that note alone is handed in, with its reasons, and the rest stay drafts, so the delivery goes in whole once it is agreed.
   */
  async postDelivery(ctx: FinanceContext, groupId: string, options: { mayApprove?: boolean } = {}, now: Date = new Date()): Promise<{ posted: { id: string; number: string }[]; waiting: { id: string; reasons: string[] } | null }> {
    const { applyStockDelta } = await import('@/server/domains/inventory/service');
    const notes = await this.db.select({ id: rgns.id, status: rgns.status, poNumber: purchaseOrders.number }).from(rgns).innerJoin(purchaseOrders, eq(purchaseOrders.id, rgns.poId)).where(and(eq(rgns.companyId, ctx.companyId), eq(rgns.groupId, groupId), sql`${rgns.status} <> 'cancelled'`)).orderBy(asc(rgns.createdAt));
    if (notes.length === 0) throw new FinanceError('NOT_FOUND', 'That delivery could not be found.');
    if (notes.some((n) => n.status !== 'draft')) throw new FinanceError('NOT_DRAFT', 'Some notes of this delivery were already posted or handed in. Open them one by one.');
    class Stop extends Error {
      constructor(readonly id: string, readonly reasons: string[]) {
        super('stop');
      }
    }
    const notices: DeliveryNotice[] = [];
    try {
      const posted = await this.db.transaction(async (tx) => {
        const out: { id: string; number: string }[] = [];
        for (const n of notes) {
          const order = has(n.poNumber) ? `Order ${n.poNumber}: ` : '';
          try {
            const done = await this.postIn(ctx, n.id, now, applyStockDelta, false, options.mayApprove === true, tx);
            if (done.waiting === true) throw new Stop(n.id, done.reasons);
            if (done.notice !== null) notices.push(done.notice);
            out.push({ id: n.id, number: done.number });
          } catch (error) {
            if (error instanceof Stop) throw error;
            if (isUniqueViolation(error)) throw new FinanceError('DUPLICATE_NOTE', `${order}a note with this delivery note number was already posted for this vendor and order. Nothing in this delivery was posted.`);
            if (error instanceof FinanceError) throw new FinanceError(error.code, `${order}${error.message} Nothing in this delivery was posted.`);
            throw error;
          }
        }
        return out;
      });
      for (const notice of notices) await this.tell(notice);
      return { posted, waiting: null };
    } catch (error) {
      if (!(error instanceof Stop)) throw error;
      await this.postIn(ctx, error.id, now, applyStockDelta, false, false);
      return { posted: [], waiting: { id: error.id, reasons: error.reasons } };
    }
  }

  /** A second person agrees to a note that was handed in, and it is posted. */
  async approve(ctx: FinanceContext, id: string, now: Date = new Date()): Promise<{ number: string }> {
    const { applyStockDelta } = await import('@/server/domains/inventory/service');
    try {
      const done = await this.postIn(ctx, id, now, applyStockDelta, true, true);
      if (done.waiting === true) throw new FinanceError('NOT_SAVED', 'The note could not be posted.');
      await this.tell(done.notice);
      return { number: done.number };
    } catch (error) {
      if (isUniqueViolation(error)) throw new FinanceError('DUPLICATE_NOTE', 'A note with this delivery note number was already posted for this vendor and order. A delivery is received once.');
      throw error;
    }
  }

  /** The second person declines: the note goes back to its writer as a draft, with what was said. */
  async sendBack(ctx: FinanceContext, id: string, reason: string): Promise<void> {
    const text = trimToNull(reason);
    if (!has(text)) throw new FinanceError('NOTE_REQUIRED', 'Say what has to change.');
    await this.db.transaction(async (tx) => {
      const r = await this.lock(tx, ctx.companyId, id);
      if (r.status !== 'awaiting_approval') throw new FinanceError('NOT_WAITING', 'This note is not waiting for a second person.');
      await tx.update(rgns).set({ status: 'draft', submittedBy: null, approvalReasons: `Sent back: ${text.slice(0, 500)}`, updatedAt: new Date() }).where(eq(rgns.id, id));
    });
  }

  /** What each product's rules come to for one vendor: the extra allowed over the order, and the days of life it must have left. */
  async figuresFor(db: Tx | DrizzleDb, companyId: string, vendorId: string, productIds: string[]) {
    const settings = await this.settings(companyId, db);
    const company = { overPercent: await this.toleranceOf(db, companyId), minShelfLifeDays: settings.minShelfLifeDays };
    const rules = (await db.select().from(receivingRules).where(eq(receivingRules.companyId, companyId))).map((r) => ({ vendorId: r.vendorId, categoryId: r.categoryId, overPercent: r.overPercent === null ? null : Number(r.overPercent), minShelfLifeDays: r.minShelfLifeDays }));
    const cats = productIds.length === 0 ? [] : await db.select({ id: products.id, categoryId: products.categoryId }).from(products).where(inArray(products.id, productIds));
    const of = (productId: string | null) => resolveRule(rules, vendorId, productId === null ? null : (cats.find((c) => c.id === productId)?.categoryId ?? null), company);
    return { of, settings };
  }

  private async postIn(ctx: FinanceContext, id: string, now: Date, applyStockDelta: ApplyStockDelta, approving: boolean, mayApprove: boolean, outer?: Tx): Promise<{ number: string; notice: DeliveryNotice | null; waiting?: undefined } | { number: null; waiting: true; reasons: string[] }> {
    return await (outer ?? this.db).transaction(async (tx) => {
      const r = await this.lock(tx, ctx.companyId, id);
      if (approving ? r.status !== 'awaiting_approval' : r.status !== 'draft') throw new FinanceError('NOT_DRAFT', approving ? 'This note is not waiting for a second person.' : 'This note was already posted, cancelled or handed in.');
      const [po] = await tx.select().from(purchaseOrders).where(eq(purchaseOrders.id, r.poId)).for('update');
      if (po === undefined || !RECEIVABLE.includes(po.status)) throw new FinanceError('NOT_RECEIVABLE', 'The order no longer takes goods.');
      const [v] = await tx.select({ block: vendors.block, status: vendors.status }).from(vendors).where(eq(vendors.id, r.vendorId));
      if (v?.block === 'all') throw new FinanceError('VENDOR_BLOCKED', 'This vendor is blocked from everything, so goods cannot be received from it.');
      const lines = await tx.select().from(rgnLines).where(eq(rgnLines.rgnId, id));
      if (lines.length === 0) throw new FinanceError('NOTHING_COUNTED', 'Nothing has been counted on this note. Count what arrived before posting it.');
      const poLines = await tx.select().from(purchaseOrderLines).where(eq(purchaseOrderLines.poId, r.poId)).for('update');
      const { of: figuresOf, settings } = await this.figuresFor(tx, ctx.companyId, r.vendorId, [...new Set(poLines.flatMap((x) => (x.productId === null ? [] : [x.productId])))]);
      if (approving && settings.approverMustDiffer && r.submittedBy !== null && r.submittedBy === ctx.actor.id) throw new FinanceError('SAME_PERSON', 'A second person has to agree to this note, not the one who handed it in.');
      const [{ base } = { base: 'KES' }] = await tx.select({ base: currencies.code }).from(currencies).where(eq(currencies.isBaseCurrency, true)).limit(1);
      const place = await this.placeOf(tx, ctx.companyId, r.locationId);
      const rate = po.currency === base ? '1' : await this.fx.requireRate(tx, ctx.companyId, po.currency, r.receivedDate);
      const today = businessDate(now);
      const findings: Finding[] = [];
      let value = 0;
      for (const l of lines) {
        const pl = poLines.find((x) => x.id === l.poLineId);
        if (pl === undefined) throw new FinanceError('NOT_FOUND', 'A line of this note is no longer on the order.');
        const f = figuresOf(pl.productId);
        value += Number(l.accepted) * Number(pl.unitPrice) * (1 - Number(pl.discountPercent) / 100) * Number(rate);
        findings.push(...reviewLine({ description: pl.description, unit: pl.unit, ordered: Number(pl.quantity), received: Number(pl.receivedQuantity), cancelled: Number(pl.cancelledQuantity), delivered: Number(l.delivered), rejected: Number(l.rejected), held: Number(l.heldQuantity), refusedGoes: DISPOSITION_WORDS[l.disposition === 'dispose' ? 'dispose' : 'return'].goes, tolerancePercent: f.overPercent, overAction: settings.overDeliveryAction, expiresOn: l.lotExpiresOn, minShelfLifeDays: f.minShelfLifeDays, today }));
      }
      const attached = await tx.select({ n: sql<number>`count(*)::int` }).from(rgnAttachments).where(eq(rgnAttachments.rgnId, id));
      findings.push(...reviewDelivery({ temperatureC: r.temperatureC === null ? null : Number(r.temperatureC), temperatureLimitC: settings.temperatureLimitC, anyRefused: lines.some((l) => Number(l.rejected) > 0), photoRequired: settings.photoForRefusals, attachments: attached[0]?.n ?? 0 }));
      const stop = findings.find((f) => f.level === 'blocked' && f.kind !== 'over');
      if (stop !== undefined) throw new FinanceError('REFUSED_BY_RULE', stop.text);
      const need = needsApproval(findings, Math.round(value * 100) / 100, settings.approvalValue);
      if (need.needed && !approving && !(mayApprove && !settings.approverMustDiffer)) {
        await tx.update(rgns).set({ status: 'awaiting_approval', submittedBy: ctx.actor.id, approvalReasons: need.reasons.join('\n'), updatedAt: now }).where(eq(rgns.id, id));
        return { number: null, waiting: true as const, reasons: need.reasons };
      }
      const { number } = await this.numbering.assign('rgn', { companyId: ctx.companyId, branchId: null, date: businessDate(now), document: { kind: 'rgn', id } }, tx);
      for (const l of lines) {
        const pl = poLines.find((x) => x.id === l.poLineId);
        if (pl === undefined) throw new FinanceError('NOT_FOUND', 'A line of this note is no longer on the order.');
        const tolerance = figuresOf(pl.productId).overPercent;
        const room = mostAcceptable(Number(pl.quantity), Number(pl.receivedQuantity), Number(pl.cancelledQuantity), tolerance);
        // More than the order allows is taken only when the company lets a second person agree to it, and one has.
        if (Number(l.accepted) > room + 1e-9 && !(settings.overDeliveryAction === 'approval' && (approving || (mayApprove && !settings.approverMustDiffer)))) throw new FinanceError('OVER_RECEIPT', `“${pl.description}”: ${l.accepted} accepted, but only ${String(room)} more is allowed on the order${tolerance > 0 ? ` (with ${String(tolerance)}% tolerance)` : ''}. Refuse the extra, or amend the order first.`);
        let unitCost: string | null = null;
        if (pl.productId !== null && Number(l.accepted) > 0) {
          const [p] = await tx.select({ unitId: products.baseUnitId, name: products.name, inventoryKind: products.inventoryKind, tracking: products.tracking, shelfLifeDays: products.shelfLifeDays }).from(products).where(eq(products.id, pl.productId));
          const [u] = p === undefined ? [] : await tx.select({ code: unitsOfMeasure.code, name: unitsOfMeasure.name, symbol: unitsOfMeasure.symbol }).from(unitsOfMeasure).where(eq(unitsOfMeasure.id, p.unitId));
          // A line in one of the item's other units (a case, a pack) was matched to the item's units when the order was saved: it carries its size.
          if (u !== undefined && Number(pl.unitSize) === 1 && !sameUnit(pl.unit, u)) throw new FinanceError('UNIT_MISMATCH', `“${pl.description}” is ordered in ${pl.unit}, but ${p?.name ?? 'the product'} is counted in ${u.name}. Amend the order line to the same unit first.`);
          // Stock from an order in another currency costs what it is worth in the books' currency on the day it arrived.
          const net = Number(pl.unitPrice) * (1 - Number(pl.discountPercent) / 100) * Number(rate);
          if (p?.inventoryKind === 'inventory') {
            unitCost = net.toFixed(4);
            // A product followed by batch that goes into a location with bins arrives with its batch, or the note is not posted.
            const target = l.inBond && l.bondedLocationId !== null ? await this.placeOf(tx, ctx.companyId, l.bondedLocationId) : place;
            const targetBins = target !== null && target.binMode !== 'off';
            const batched = targetBins && p.tracking !== 'none';
            const batch = { lotCode: l.lotCode ?? '', madeOn: l.lotMadeOn ?? '', expiresOn: l.lotExpiresOn ?? '', supplierLot: l.supplierLot ?? '' };
            if (batched) {
              const why = batchProblem(batch, p);
              if (why !== null) throw new FinanceError('BATCH_NEEDED', `“${pl.description}”: ${why}`);
            }
            // Everything on the note is in the line's unit; stock is kept in the item's own unit.
            const per = Number(pl.unitSize);
            const held = Math.round(Number(l.heldQuantity) * per * 1000) / 1000;
            const shelf = Math.round((Number(l.accepted) - Number(l.heldQuantity)) * per * 1000) / 1000;
            const note = `Received on ${number} against ${po.number ?? 'an order'}; vendor delivery note ${r.deliveryNoteNo}`;
            const common = { productId: pl.productId, costPrice: Number(unitCost) / per, ...(batched ? { lot: lotInputOf(batch) } : {}), changeType: 'purchase_order_receipt', referenceId: number, actor: ctx.actor.id ?? 'system' };
            if (shelf > 0) await applyStockDelta(tx, { ...common, delta: shelf, ...(target === null ? {} : { locationId: target.id }), ...(targetBins && l.binId !== null && !l.inBond ? { bins: [{ binId: l.binId, quantity: shelf }] } : {}), note });
            if (held > 0 && l.heldLocationId !== null) await applyStockDelta(tx, { ...common, delta: held, locationId: l.heldLocationId, note: `${note}; held for inspection` });
          }
        }
        await tx.update(rgnLines).set({ unitCost }).where(eq(rgnLines.id, l.id));
        await tx.update(purchaseOrderLines).set({ receivedQuantity: String(Math.round((Number(pl.receivedQuantity) + Number(l.accepted)) * 1000) / 1000) }).where(eq(purchaseOrderLines.id, pl.id));
      }
      // Charges listed on the note become landed costs to post, by another person as the rule for them says.
      for (const ch of await tx.select().from(rgnCharges).where(eq(rgnCharges.rgnId, id)).orderBy(asc(rgnCharges.position))) {
        const [made] = await tx.insert(landedCosts).values({ companyId: ctx.companyId, rgnId: id, vendorId: r.vendorId, kind: ch.kind, description: ch.description, reference: ch.reference, amount: ch.amount, method: ch.method as LandedMethod, createdBy: r.submittedBy ?? r.createdBy ?? ctx.actor.id }).returning({ id: landedCosts.id });
        if (made !== undefined) await tx.insert(landedCostEvents).values({ landedCostId: made.id, event: 'created', reasonText: null, data: { amount: ch.amount, kind: ch.kind, onReceipt: number }, actorType: ctx.actor.type, actorId: ctx.actor.id });
      }
      await tx.update(rgns).set({ status: 'posted', number, ...(place === null ? {} : { locationId: place.id }), ...(approving ? { approvedBy: ctx.actor.id, approvedAt: now } : {}), postedAt: now, postedBy: ctx.actor.id, updatedAt: now }).where(eq(rgns.id, id));
      await new AsnService(this.db).markReceived(tx, po.id, r.deliveryNoteNo);
      const status = await this.advance(tx, po.id, po.status, now);
      await tx.insert(purchaseOrderEvents).values({ poId: po.id, event: 'goods_received', fromStatus: po.status, toStatus: status, data: { rgn: number, deliveryNote: r.deliveryNoteNo }, actorType: ctx.actor.type, actorId: ctx.actor.id });
      const differences = findings.filter((f) => f.kind === 'under' || f.kind === 'over' || f.kind === 'refused').map((f) => f.text);
      return { number, notice: settings.notifyVendor && differences.length > 0 ? { vendorId: r.vendorId, number, order: po.number ?? '', deliveryNote: r.deliveryNoteNo, lines: differences } : null };
    });
  }

  /** The vendor is told what differed, once the note is safely posted. A message that cannot be sent does not undo the receipt. */
  private async tell(notice: DeliveryNotice | null): Promise<void> {
    if (notice === null || this.notify === undefined) return;
    try {
      await this.notify.deliveryNotice(notice.vendorId, notice.number, notice.order, notice.deliveryNote, notice.lines);
    } catch {
      // The receipt stands; the vendor sees the same on its own order page.
    }
  }

  /** Moves the order to received / partly received from what is on its lines; back to confirmed or sent when nothing is. */
  private async advance(tx: Tx, poId: string, was: PurchaseOrderStatus, now: Date): Promise<PurchaseOrderStatus> {
    const lines = await tx.select().from(purchaseOrderLines).where(eq(purchaseOrderLines.poId, poId));
    const s = receiptStatus(lines.map((l) => ({ quantity: Number(l.quantity), received: Number(l.receivedQuantity), cancelled: Number(l.cancelledQuantity) })));
    const [po] = await tx.select({ confirmedAt: purchaseOrders.confirmedAt }).from(purchaseOrders).where(eq(purchaseOrders.id, poId));
    const idle: PurchaseOrderStatus = po?.confirmedAt == null ? 'sent' : 'confirmed';
    const next: PurchaseOrderStatus = s === 'none' ? idle : s;
    if (next !== was) await tx.update(purchaseOrders).set({ status: next, updatedAt: now }).where(eq(purchaseOrders.id, poId));
    return next;
  }

  async cancelDraft(ctx: FinanceContext, id: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      const r = await this.lock(tx, ctx.companyId, id);
      if (r.status !== 'draft' && r.status !== 'awaiting_approval') throw new FinanceError('NOT_DRAFT', 'Only a draft can be cancelled. A posted note is reversed.');
      await tx.update(rgns).set({ status: 'cancelled', updatedAt: new Date() }).where(eq(rgns.id, id));
    });
  }

  /**
   * Undoes a posted note. Refused once any of it was invoiced (use a purchase return instead) or when the stock is no longer
   * there to take out. Takes the stock out, reopens the order's lines, and posts the mirror of what the receipt posted.
   */
  async reverse(ctx: FinanceContext, id: string, reason: string, now: Date = new Date()): Promise<void> {
    const text = trimToNull(reason);
    if (!has(text)) throw new FinanceError('NOTE_REQUIRED', 'Say why the note is reversed.');
    const { applyStockDelta } = await import('@/server/domains/inventory/service');
    await this.db.transaction(async (tx) => {
      const r = await this.lock(tx, ctx.companyId, id);
      if (r.status !== 'posted') throw new FinanceError('NOT_POSTED', 'Only a posted note can be reversed.');
      const [po] = await tx.select().from(purchaseOrders).where(eq(purchaseOrders.id, r.poId)).for('update');
      const lines = await tx.select().from(rgnLines).where(eq(rgnLines.rgnId, id));
      if (lines.some((l) => Number(l.returnedQuantity) > 0)) throw new FinanceError('ALREADY_RETURNED', 'Part of this note was sent back to the vendor, so it can no longer be reversed.');
      const [spent] = await tx.select({ n: sql<number>`count(*)::int` }).from(exciseStampRanges).innerJoin(rgnLines, eq(rgnLines.id, exciseStampRanges.rgnLineId)).where(and(eq(rgnLines.rgnId, id), sql`${exciseStampRanges.usedCount} + ${exciseStampRanges.destroyedCount} > 0`));
      if ((spent?.n ?? 0) > 0) throw new FinanceError('STAMPS_USED', 'Some of the stamps that came on this note are already used or destroyed, so it can no longer be reversed.');
      if (lines.some((l) => Number(l.invoicedQuantity) > 0)) throw new FinanceError('ALREADY_INVOICED', 'Part of this note was invoiced. Reverse it by a purchase return and a credit memo instead.');
      const poLines = await tx.select().from(purchaseOrderLines).where(eq(purchaseOrderLines.poId, r.poId)).for('update');
      for (const l of lines) {
        const pl = poLines.find((x) => x.id === l.poLineId);
        if (pl === undefined) continue;
        if (pl.productId !== null && Number(l.accepted) > 0) {
          const [p] = await tx.select({ stock: products.stockQuantity, name: products.name, inventoryKind: products.inventoryKind }).from(products).where(eq(products.id, pl.productId)).for('update');
          if (p?.inventoryKind === 'inventory') {
            const per = Number(pl.unitSize);
            const takeOut = Math.round(Number(l.accepted) * per * 1000) / 1000;
            if (p.stock < takeOut) throw new FinanceError('STOCK_GONE', `Only ${String(p.stock)} of ${p.name} is in stock, so ${String(takeOut)} cannot be taken out: some was sold. Use a purchase return.`);
            const held = Math.round(Number(l.heldQuantity) * per * 1000) / 1000;
            const shelf = Math.round((Number(l.accepted) - Number(l.heldQuantity)) * per * 1000) / 1000;
            const back = { productId: pl.productId, ...(l.lotCode === null ? {} : { fromLot: l.lotCode }), changeType: 'purchase_receipt_reversal', referenceId: r.number ?? id, actor: ctx.actor.id ?? 'system', note: `Reversal of ${r.number ?? 'a note'}: ${text.slice(0, 200)}` };
            const shelfPlace = l.inBond ? l.bondedLocationId : r.locationId;
            if (shelf > 0) await applyStockDelta(tx, { ...back, delta: -shelf, ...(shelfPlace === null ? {} : { locationId: shelfPlace }) });
            if (held > 0 && l.heldLocationId !== null) await applyStockDelta(tx, { ...back, delta: -held, locationId: l.heldLocationId });
          }
        }
        await tx.update(purchaseOrderLines).set({ receivedQuantity: String(Math.max(0, Math.round((Number(pl.receivedQuantity) - Number(l.accepted)) * 1000) / 1000)) }).where(eq(purchaseOrderLines.id, pl.id));
      }
      await tx.update(rgns).set({ status: 'reversed', reversedAt: now, reversedBy: ctx.actor.id, reverseReason: text.slice(0, 500), updatedAt: now }).where(eq(rgns.id, id));
      const status = po === undefined ? 'sent' : await this.advance(tx, po.id, po.status, now);
      await tx.insert(purchaseOrderEvents).values({ poId: r.poId, event: 'goods_receipt_reversed', fromStatus: po?.status ?? null, toStatus: status, reasonText: text.slice(0, 500), data: { rgn: r.number }, actorType: ctx.actor.type, actorId: ctx.actor.id });
    });
  }

  async list(companyId: string, f: { status?: string; poId?: string; before?: { createdAt: string; id: string } | null; limit?: number } = {}) {
    const limit = Math.min(Math.max(f.limit ?? 50, 1), 100);
    const conds = [eq(rgns.companyId, companyId)];
    if (has(f.status)) conds.push(eq(rgns.status, f.status as RgnRow['status']));
    if (has(f.poId)) conds.push(eq(rgns.poId, f.poId));
    if (f.before) conds.push(sql`(${rgns.createdAt}::text, ${rgns.id}::text) < (${f.before.createdAt}, ${f.before.id})`);
    const found = await this.db
      .select({ r: rgns, vendor: vendors.legalName, poNumber: purchaseOrders.number, stamp: sql<string>`${rgns.createdAt}::text` })
      .from(rgns)
      .innerJoin(vendors, eq(vendors.id, rgns.vendorId))
      .innerJoin(purchaseOrders, eq(purchaseOrders.id, rgns.poId))
      .where(and(...conds))
      .orderBy(desc(rgns.createdAt), desc(rgns.id))
      .limit(limit + 1);
    const page = found.slice(0, limit);
    const last = page.at(-1);
    return { rows: page.map((x) => ({ ...x.r, vendorName: x.vendor, poNumber: x.poNumber })), next: found.length > limit && last !== undefined ? { createdAt: last.stamp, id: last.r.id } : null };
  }

  async get(companyId: string, id: string) {
    const [head] = await this.db
      .select({ r: rgns, vendor: vendors.legalName, poNumber: purchaseOrders.number, poStatus: purchaseOrders.status })
      .from(rgns)
      .innerJoin(vendors, eq(vendors.id, rgns.vendorId))
      .innerJoin(purchaseOrders, eq(purchaseOrders.id, rgns.poId))
      .where(and(eq(rgns.companyId, companyId), eq(rgns.id, id)));
    if (head === undefined) return null;
    const lines = await this.db
      .select({ l: rgnLines, description: purchaseOrderLines.description, unit: purchaseOrderLines.unit, ordered: purchaseOrderLines.quantity })
      .from(rgnLines)
      .innerJoin(purchaseOrderLines, eq(purchaseOrderLines.id, rgnLines.poLineId))
      .where(eq(rgnLines.rgnId, id))
      .orderBy(asc(purchaseOrderLines.position));
    return { rgn: head.r, vendorName: head.vendor, poNumber: head.poNumber, poStatus: head.poStatus, lines };
  }

  /** The other notes of the same vendor delivery, when one delivery carried goods for several orders. */
  async sameDelivery(companyId: string, id: string) {
    const [me] = await this.db.select({ groupId: rgns.groupId }).from(rgns).where(and(eq(rgns.companyId, companyId), eq(rgns.id, id)));
    if (me?.groupId == null) return [];
    const rows = await this.db.select({ id: rgns.id, number: rgns.number, status: rgns.status, poNumber: purchaseOrders.number }).from(rgns).innerJoin(purchaseOrders, eq(purchaseOrders.id, rgns.poId)).where(and(eq(rgns.companyId, companyId), eq(rgns.groupId, me.groupId), sql`${rgns.status} <> 'cancelled'`)).orderBy(asc(rgns.createdAt));
    return rows.filter((r) => r.id !== id);
  }

  /** The note a delivery began with: where another order's note takes its delivery note number, date and vehicle from. */
  async root(companyId: string, id: string) {
    const [r] = await this.db.select({ id: rgns.id, number: rgns.number, vendorId: rgns.vendorId, vendorName: vendors.legalName, deliveryNoteNo: rgns.deliveryNoteNo, receivedDate: rgns.receivedDate, vehicle: rgns.vehicle, groupId: rgns.groupId }).from(rgns).innerJoin(vendors, eq(vendors.id, rgns.vendorId)).where(and(eq(rgns.companyId, companyId), eq(rgns.id, id)));
    return r ?? null;
  }

  /** Posted notes of one order, as the vendor may see them: what was accepted and refused, and why. */
  async deliveries(poId: string) {
    const notes = await this.db.select().from(rgns).where(and(eq(rgns.poId, poId), inArray(rgns.status, ['posted', 'reversed']))).orderBy(desc(rgns.receivedDate));
    if (notes.length === 0) return [];
    const lines = await this.db
      .select({ l: rgnLines, description: purchaseOrderLines.description, unit: purchaseOrderLines.unit })
      .from(rgnLines)
      .innerJoin(purchaseOrderLines, eq(purchaseOrderLines.id, rgnLines.poLineId))
      .where(inArray(rgnLines.rgnId, notes.map((n) => n.id)));
    return notes.map((n) => ({ number: n.number, receivedDate: n.receivedDate, deliveryNoteNo: n.deliveryNoteNo, status: n.status, lines: lines.filter((x) => x.l.rgnId === n.id).map((x) => ({ description: x.description, unit: x.unit, delivered: x.l.delivered, accepted: x.l.accepted, rejected: x.l.rejected, rejectReason: x.l.rejectReason })) }));
  }

  /**
   * Received, not yet invoiced: every posted line with accepted goods nobody has invoiced, with what it is worth and how old it is.
   * Business Central's "uninvoiced receipts". It should equal what sits in the stock-received-not-invoiced account.
   */
  async notInvoiced(companyId: string, today: string = businessDate()) {
    const rows = await this.db.execute<{ rgn: string; po: string | null; vendor: string; description: string; unit: string; open_qty: string; unit_cost: string | null; value: string; received_date: string; age_days: number }>(sql`
      SELECT r.number AS rgn, p.number AS po, v.legal_name AS vendor, pl.description, pl.unit,
        (l.accepted - l.returned_quantity - l.invoiced_quantity)::text AS open_qty, l.unit_cost::text AS unit_cost,
        ROUND((l.accepted - l.returned_quantity - l.invoiced_quantity) * COALESCE(l.unit_cost, pl.unit_price * (1 - pl.discount_percent / 100)), 2)::text AS value,
        r.received_date::text AS received_date, (${today}::date - r.received_date)::int AS age_days
      FROM rgn_lines l JOIN rgns r ON r.id = l.rgn_id JOIN purchase_orders p ON p.id = r.po_id JOIN vendors v ON v.id = r.vendor_id
      JOIN purchase_order_lines pl ON pl.id = l.po_line_id
      WHERE r.company_id = ${companyId}::uuid AND r.status = 'posted' AND l.accepted - l.returned_quantity > l.invoiced_quantity
      ORDER BY r.received_date, r.number LIMIT 500`);
    const list = [...rows].map((x) => ({ rgn: x.rgn, po: x.po, vendor: x.vendor, description: x.description, unit: x.unit, openQuantity: x.open_qty, unitCost: x.unit_cost, value: x.value, receivedDate: x.received_date, ageDays: x.age_days }));
    return { rows: list, totalValue: list.reduce((s, x) => s + Math.round(Number(x.value) * 100), 0) / 100 };
  }
}
