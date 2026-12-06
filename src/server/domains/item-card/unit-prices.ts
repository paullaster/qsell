import { and, asc, eq, sql } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { pricingSettings, productUnits, products, unitsOfMeasure } from '@/server/db/drizzle/schema';
import type { DecisionLog } from '@/server/kernel/decision-log/service';
import { SettingsError } from '@/server/domains/settings/errors';
import { effectiveStandardPrice } from '@/lib/standard-price';
import { derivedUnitPrice, parseUnitPrice, type UnitPriceRow, type UnitPricesView } from '@/lib/unit-prices';

const NOT_FOUND = 'That item could not be found.';
const num = (v: string | null): number | null => (v === null ? null : Number(v));

/**
 * The prices of an item's units. A unit with no price of its own is priced as the base price times how many it holds; setting one makes
 * it the unit's price. Setting needs the permission to set a standard price, and every change is in the decision log.
 * Design: docs/architecture/unit-pricing.md.
 */
export class ItemUnitPriceService {
  constructor(
    private readonly db: DrizzleDb,
    private readonly decisionLog: DecisionLog,
  ) {}

  async view(companyId: string, productId: string): Promise<UnitPricesView> {
    const [product] = await this.db
      .select({
        price: products.price,
        standardPrice: products.standardPrice,
        cost: products.costPrice,
        unitCode: unitsOfMeasure.code,
        unitName: unitsOfMeasure.name,
      })
      .from(products)
      .leftJoin(unitsOfMeasure, eq(unitsOfMeasure.id, products.baseUnitId))
      .where(and(eq(products.id, productId), sql`${products.deletedAt} IS NULL`))
      .limit(1);
    if (product === undefined) throw new SettingsError(NOT_FOUND, 'NOT_FOUND');
    const basePrice = effectiveStandardPrice({ price: num(product.price), standardPrice: num(product.standardPrice) });
    const rows = await this.db
      .select({ unitId: productUnits.unitId, code: unitsOfMeasure.code, name: unitsOfMeasure.name, qty: productUnits.qtyPerBase, price: productUnits.price, onWebShop: productUnits.soldOnWebShop })
      .from(productUnits)
      .innerJoin(unitsOfMeasure, eq(unitsOfMeasure.id, productUnits.unitId))
      .where(eq(productUnits.productId, productId))
      .orderBy(asc(productUnits.qtyPerBase), asc(unitsOfMeasure.code));
    const [settings] = await this.db.select({ breaks: pricingSettings.unitPriceBreaks }).from(pricingSettings).where(eq(pricingSettings.companyId, companyId));
    return {
      baseUnit: { code: product.unitCode ?? 'each', name: product.unitName ?? 'Each' },
      basePrice,
      baseCost: Number(product.cost),
      units: rows.map((r): UnitPriceRow => ({ unitId: r.unitId, code: r.code, name: r.name, qtyPerBase: Number(r.qty), price: num(r.price), derivedPrice: derivedUnitPrice(basePrice, Number(r.qty)), onWebShop: r.onWebShop })),
      breaks: settings?.breaks === 'piece_breaks' ? 'piece_breaks' : 'none',
    };
  }

  /** Sets the price of one unit of the item, or clears it (blank) so the unit is priced as the pieces are. */
  async set(companyId: string, productId: string, unitId: unknown, price: unknown, actor: string): Promise<UnitPricesView> {
    if (typeof unitId !== 'string' || !/^[0-9a-f-]{36}$/i.test(unitId)) throw new SettingsError("That unit is not one of this item's units.", 'NOT_FOUND');
    const parsed = parseUnitPrice(price);
    if ('error' in parsed) throw new SettingsError(parsed.error, 'INVALID');
    await this.db.transaction(async (tx) => {
      const [row] = await tx
        .select({ id: productUnits.id, price: productUnits.price, code: unitsOfMeasure.code })
        .from(productUnits)
        .innerJoin(products, eq(products.id, productUnits.productId))
        .innerJoin(unitsOfMeasure, eq(unitsOfMeasure.id, productUnits.unitId))
        .where(and(eq(productUnits.productId, productId), eq(productUnits.unitId, unitId), sql`${products.deletedAt} IS NULL`))
        .for('update', { of: productUnits })
        .limit(1);
      if (row === undefined) throw new SettingsError("That unit is not one of this item's units. The base unit is priced by the item's own price.", 'NOT_FOUND');
      const next = parsed.price === null ? null : parsed.price.toFixed(2);
      if (num(row.price) === parsed.price) return;
      await tx.update(productUnits).set({ price: next, updatedAt: new Date() }).where(eq(productUnits.id, row.id));
      await this.decisionLog.record(
        {
          companyId,
          subject: { type: 'product', id: productId },
          action: 'unit_price.changed',
          actor: { type: 'user', id: actor },
          from: row.price ?? '',
          to: next ?? '',
          inputs: { unit: row.code },
        },
        tx,
      );
    });
    return await this.view(companyId, productId);
  }

  /**
   * Offers one unit of the item to shoppers on the web shop, or stops offering it. The base unit is always offered and has no switch, and
   * a unit can only be offered when the item itself is shown on the web shop. Needs the permission to change the item.
   */
  async setShopOffer(companyId: string, productId: string, unitId: unknown, on: unknown, actor: string): Promise<UnitPricesView> {
    if (typeof unitId !== 'string' || !/^[0-9a-f-]{36}$/i.test(unitId) || typeof on !== 'boolean') throw new SettingsError("That unit is not one of this item's units.", 'NOT_FOUND');
    await this.db.transaction(async (tx) => {
      const [row] = await tx
        .select({ id: productUnits.id, was: productUnits.soldOnWebShop, code: unitsOfMeasure.code, base: products.baseUnitId, shown: products.showOnWebShop })
        .from(productUnits)
        .innerJoin(products, eq(products.id, productUnits.productId))
        .innerJoin(unitsOfMeasure, eq(unitsOfMeasure.id, productUnits.unitId))
        .where(and(eq(productUnits.productId, productId), eq(productUnits.unitId, unitId), sql`${products.deletedAt} IS NULL`))
        .for('update', { of: productUnits })
        .limit(1);
      if (row === undefined || row.base === unitId) throw new SettingsError("That unit is not one of this item's units. The base unit is always sold online.", 'NOT_FOUND');
      if (on && !row.shown) throw new SettingsError('Show the item on the web shop first. A unit can only be sold online when the item is.', 'INVALID');
      if (row.was === on) return;
      await tx.update(productUnits).set({ soldOnWebShop: on, updatedAt: new Date() }).where(eq(productUnits.id, row.id));
      await this.decisionLog.record({ companyId, subject: { type: 'product', id: productId }, action: 'unit.shop_offer_changed', actor: { type: 'user', id: actor }, from: row.was ? 'offered' : 'not offered', to: on ? 'offered' : 'not offered', inputs: { unit: row.code } }, tx);
    });
    return await this.view(companyId, productId);
  }
}
