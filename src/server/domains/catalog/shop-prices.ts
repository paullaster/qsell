import { auth } from '@/auth';
import { getContainer } from '@/server/di/container';
import { readCompanyRow } from '@/server/domains/storefront/company-read';
import { priceItemFor } from '@/server/domains/pricing/service';
import { limitsOf } from '@/lib/quantity-limits';
import { lineKey } from '@/lib/shop-units';
import { priceOfOneTyped } from '@/lib/unit-prices';
import { drizzleDb } from '@/server/db/drizzle/client';
import { productUnits, unitsOfMeasure } from '@/server/db/drizzle/schema';
import { and, asc, eq, inArray } from 'drizzle-orm';
import type { PublicProduct, ShopUnit } from '@/types/index';

/** The key a cart line in a unit is priced under in the `quantities` map: the product and the unit. A product alone is its base unit. */
export const unitQuantityKey = lineKey;

/** The signed-in shopper's customer record, when they have one: the price lists meant for them apply to what they are shown. */
async function shopperCustomerId(): Promise<string | null> {
  try {
    return (await auth())?.user.customerStoreId ?? null;
  } catch {
    // An unreadable session is simply a visitor.
    return null;
  }
}

/**
 * Puts the pricing engine's price on each product, so the shop shows what it will charge: the same engine, the same standard
 * price, the same lists, for the same customer and channel the order will be priced with. Each product is priced at the quantity
 * given for it, else at the least that can be bought (one, when there is no minimum). Two queries however many products.
 * If the engine cannot be reached the stored price is shown and checkout prices the order itself.
 */
export async function withShopPrices(products: PublicProduct[], quantities: ReadonlyMap<string, number> = new Map()): Promise<PublicProduct[]> {
  if (products.length === 0) return products;
  try {
    const company = await readCompanyRow();
    const results = await getContainer().pricing.priceLines(
      company.id,
      { customerId: await shopperCustomerId(), channel: 'ecommerce', salesType: 'cash' },
      products.map((product) => priceItemFor(product, quantities.get(product.id) ?? limitsOf(product).minQty ?? 1)),
    );
    const priced = products.map((product, index) => {
      const unitPrice = results[index]?.unitPrice ?? null;
      return unitPrice === null ? product : { ...product, price: unitPrice };
    });
    return await withShopUnits(priced, quantities, company.id, await shopperCustomerId());
  } catch (error) {
    console.error('[shop] prices', error);
    return products;
  }
}

/**
 * Adds the units each product is offered in, priced the way an order will price them (the same engine, lists and company setting, the same
 * customer and channel): one batch of reads for the units of every product, one batch of prices for the cartons and the same pieces loose.
 * Each unit is priced at the count the cart holds (`quantities` under `unitQuantityKey`), else at one. A failure leaves the products as they are.
 */
export async function withShopUnits(products: PublicProduct[], quantities: ReadonlyMap<string, number>, companyId: string, customerId: string | null): Promise<PublicProduct[]> {
  if (products.length === 0) return products;
  try {
    const rows = await drizzleDb
      .select({ productId: productUnits.productId, unitId: productUnits.unitId, qty: productUnits.qtyPerBase, price: productUnits.price, weight: productUnits.weightKg, code: unitsOfMeasure.code, name: unitsOfMeasure.name })
      .from(productUnits)
      .innerJoin(unitsOfMeasure, eq(unitsOfMeasure.id, productUnits.unitId))
      .where(and(inArray(productUnits.productId, products.map((p) => p.id)), eq(productUnits.soldOnWebShop, true)))
      .orderBy(asc(productUnits.qtyPerBase));
    const by = new Map(products.map((p) => [p.id, p]));
    const offered = rows.filter((r) => by.get(r.productId)?.baseUnitId !== r.unitId);
    if (offered.length === 0) return products;
    const asks = offered.flatMap((r) => {
      const product = by.get(r.productId);
      if (product === undefined) return [];
      const size = Number(r.qty);
      const count = Math.max(1, Math.floor(quantities.get(unitQuantityKey(r.productId, r.unitId)) ?? 1));
      return [{ r, product, size, count }];
    });
    const sale = { customerId, channel: 'ecommerce', salesType: 'cash' } as const;
    const pricing = getContainer().pricing;
    const cartons = await pricing.priceLines(companyId, sale, asks.map(({ r, product, size, count }) => priceItemFor(product, size * count, { id: r.unitId, code: r.code, qtyPerBase: size, price: r.price === null ? null : Number(r.price) })));
    // The same pieces bought loose, at the same quantity, to say what the carton saves.
    const loose = await pricing.priceLines(companyId, sale, asks.map(({ product, size, count }) => priceItemFor(product, size * count)));
    const units = new Map<string, ShopUnit[]>();
    asks.forEach(({ r, size, count }, i) => {
      const answer = cartons[i];
      const price = answer === undefined || answer.unitPrice === null ? null : priceOfOneTyped({ unitPrice: answer.unitPrice, lineTotal: answer.lineTotal, discounted: answer.trace.discounts !== undefined }, count, size);
      const piece = loose[i]?.unitPrice ?? null;
      const looseTotal = piece === null || price === null ? null : Math.round(piece * size * 100) / 100;
      units.set(r.productId, [...(units.get(r.productId) ?? []), { id: r.unitId, code: r.code, name: r.name, qtyPerBase: size, price, looseTotal: looseTotal !== null && price !== null && looseTotal > price ? looseTotal : null, weightKg: r.weight === null ? null : Number(r.weight) }]);
    });
    return products.map((product) => (units.has(product.id) ? { ...product, shopUnits: units.get(product.id) } : product));
  } catch (error) {
    console.error('[shop] units', error);
    return products;
  }
}
