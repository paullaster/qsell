import { and, eq, inArray } from 'drizzle-orm';
import { COMPANY_CURRENCY_MISSING } from '@/server/domains/currencies/base';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { financeSettings, itemVendors, products, purchaseOrderLines, purchaseOrders, unitsOfMeasure } from '@/server/db/drizzle/schema';
import { FinanceError, type FinanceContext } from '@/server/domains/finance/errors';
import { emptyPoHeader, emptyPoLine, type PoHeaderForm, type PoLineForm } from '@/lib/purchase-order';
import { arrivesBy, groupByVendor, orderQuantity, type DraftItem, type DraftsResult } from '@/lib/replenishment';
import { businessDate } from '@/server/kernel/numbering/business-date';
import type { ItemReplenishmentService } from './replenishment';

const MAX_ITEMS = 100;
const REASON = 'Reordered: stock reached the reorder point.';

export type SaveDraft = (ctx: FinanceContext, header: PoHeaderForm, lines: PoLineForm[]) => Promise<{ id: string }>;

/**
 * Turns items that need reordering into draft purchase orders, one for each preferred vendor. The server works out what and how much
 * from the reorder list itself (nothing from the browser decides a quantity or a price), prices each line at the vendor's last cost
 * (or the item's cost), orders at least the vendor's smallest order, and leaves out, with the reason, anything that cannot be ordered:
 * no vendor, no price, or already on a draft order to that vendor. The drafts are ordinary drafts: a person looks them over and sends
 * them through the usual approval.
 */
export class ReorderOrderService {
  constructor(
    private readonly db: DrizzleDb,
    private readonly replenishment: ItemReplenishmentService,
    private readonly saveDraft: SaveDraft,
  ) {}

  async makeDrafts(ctx: FinanceContext, input: { productIds: unknown; categoryId: unknown }): Promise<DraftsResult> {
    const ids = Array.isArray(input.productIds) ? [...new Set(input.productIds.filter((x): x is string => typeof x === 'string' && x.length > 0 && x.length <= 100))] : [];
    if (ids.length === 0) throw new FinanceError('INVALID', 'Choose at least one item.');
    if (ids.length > MAX_ITEMS) throw new FinanceError('INVALID', `Choose at most ${String(MAX_ITEMS)} items at a time.`);
    if (typeof input.categoryId !== 'string' || input.categoryId === '') throw new FinanceError('INVALID', 'Choose the category of the order.');
    const categoryId = input.categoryId;

    const { lines } = await this.replenishment.needsReordering(ctx.companyId, null, ids);
    const left: DraftsResult['left'] = [];
    const named = new Map(lines.map((l) => [l.productId, l.name]));
    // An item judged place by place has a line for each place: the order is the sum, since an order is not for one place.
    const wanted = new Map<string, { suggested: number; vendorId: string | null; vendorName: string | null; lead: number | null }>();
    for (const l of lines) {
      const have = wanted.get(l.productId);
      if (have === undefined) wanted.set(l.productId, { suggested: l.suggested, vendorId: l.vendorId, vendorName: l.vendorName, lead: l.leadTimeDays });
      else have.suggested += l.suggested;
    }
    for (const id of ids) if (!wanted.has(id)) left.push({ name: named.get(id) ?? id, reason: 'It does not need ordering now.' });
    if (wanted.size === 0) return { made: [], left };

    const productIds = [...wanted.keys()];
    const [facts, terms, drafts, settings] = await Promise.all([
      this.db
        .select({ id: products.id, name: products.name, cost: products.costPrice, taxRate: products.taxRate, unit: unitsOfMeasure.code })
        .from(products)
        .leftJoin(unitsOfMeasure, eq(unitsOfMeasure.id, products.baseUnitId))
        .where(inArray(products.id, productIds)),
      this.db
        .select({ productId: itemVendors.productId, lastCost: itemVendors.lastCost, minOrder: itemVendors.minOrderQuantity })
        .from(itemVendors)
        .where(and(eq(itemVendors.companyId, ctx.companyId), eq(itemVendors.isPreferred, true), inArray(itemVendors.productId, productIds))),
      this.db
        .select({ productId: purchaseOrderLines.productId, vendorId: purchaseOrders.vendorId })
        .from(purchaseOrderLines)
        .innerJoin(purchaseOrders, eq(purchaseOrders.id, purchaseOrderLines.poId))
        .where(and(eq(purchaseOrders.companyId, ctx.companyId), eq(purchaseOrders.status, 'draft'), inArray(purchaseOrderLines.productId, productIds))),
      this.db.select({ base: financeSettings.baseCurrency }).from(financeSettings).where(eq(financeSettings.companyId, ctx.companyId)),
    ]);
    const fact = new Map(facts.map((f) => [f.id, f]));
    const term = new Map(terms.map((t) => [t.productId, t]));
    const onDraft = new Set(drafts.flatMap((d) => (d.productId === null ? [] : [`${d.productId}:${d.vendorId}`])));

    const items: (DraftItem & { price: number; leadTimeDays: number | null })[] = [];
    for (const [productId, w] of wanted) {
      const f = fact.get(productId);
      const name = f?.name ?? named.get(productId) ?? productId;
      if (f === undefined) continue;
      if (w.vendorId === null || w.vendorName === null) {
        left.push({ name, reason: 'No preferred vendor is set. Choose one on the item card.' });
        continue;
      }
      if (onDraft.has(`${productId}:${w.vendorId}`)) {
        left.push({ name, reason: `Already on a draft order to ${w.vendorName}.` });
        continue;
      }
      const t = term.get(productId);
      const price = t?.lastCost === null || t?.lastCost === undefined ? Number(f.cost) : Number(t.lastCost);
      if (!(price > 0)) {
        left.push({ name, reason: 'It has no price yet. Set the vendor’s last cost on the item card.' });
        continue;
      }
      items.push({ productId, vendorId: w.vendorId, vendorName: w.vendorName, quantity: orderQuantity(w.suggested, t?.minOrder ?? null), price, leadTimeDays: w.lead });
    }

    const today = businessDate();
    const currency = settings[0]?.base;
    if (currency === undefined) throw new FinanceError('CURRENCY_NOT_SET_UP', COMPANY_CURRENCY_MISSING);
    const made: DraftsResult['made'] = [];
    for (const draft of groupByVendor(items)) {
      const lead = draft.items.reduce<number | null>((n, it) => {
        const l = (items.find((x) => x.productId === it.productId)?.leadTimeDays) ?? null;
        return l === null ? n : Math.max(n ?? 0, l);
      }, null);
      const header: PoHeaderForm = { ...emptyPoHeader(today), vendorId: draft.vendorId, categoryId, currency, expectedDate: arrivesBy(today, lead) ?? '', noRfqReason: REASON };
      const poLines: PoLineForm[] = draft.items.map((it) => {
        const f = required(fact.get(it.productId));
        const priced = items.find((x) => x.productId === it.productId);
        return {
          ...emptyPoLine(),
          productId: it.productId,
          description: f.name,
          quantity: String(it.quantity),
          unit: f.unit ?? 'each',
          unitPrice: (priced?.price ?? 0).toFixed(2),
          taxRate: Number(f.taxRate).toFixed(2),
        };
      });
      try {
        const po = await this.saveDraft(ctx, header, poLines);
        made.push({ poId: po.id, vendorName: draft.vendorName, lines: poLines.length });
      } catch (error) {
        if (!(error instanceof FinanceError)) throw error;
        for (const it of draft.items) left.push({ name: fact.get(it.productId)?.name ?? it.productId, reason: error.message });
      }
    }
    return { made, left };
  }
}

function required<T>(value: T | undefined): T {
  if (value === undefined) throw new FinanceError('NOT_FOUND', 'An item could not be found.');
  return value;
}

