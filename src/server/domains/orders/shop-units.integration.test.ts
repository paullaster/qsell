import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { has, required } from '@/lib/values';
import type * as mod_server_di_container from '@/server/di/container';
import type * as mod_server_db_drizzle_client from '@/server/db/drizzle/client';
import type * as mod_server_db_drizzle_schema from '@/server/db/drizzle/schema';

/**
 * Buying by the carton in the web shop against a real database: which units are offered and at what price, what the server accepts
 * from a basket, what the basket and the order come to, and the weight a delivery is charged on.
 *   TEST_DATABASE_URL=postgres://... pnpm test
 * Design: docs/architecture/unit-pricing-shop.md.
 */
const url = process.env.TEST_DATABASE_URL;
if (has(url)) process.env.DATABASE_URL = url;

describe.skipIf(!has(url))('buying by the carton in the web shop (database)', () => {
  let db: typeof mod_server_db_drizzle_client.drizzleDb;
  let schema: typeof mod_server_db_drizzle_schema;
  let c: ReturnType<typeof mod_server_di_container.getContainer>;
  let companyId: string;
  let branchId: string;
  let itemTypeId: string;
  let piece: string;
  let carton: string;
  const made: string[] = [];

  /** An item of 120 a piece with a carton of 12 (priced 1300 unless said otherwise), stocked with 100 pieces. */
  const newItem = async (over: { unitPrice?: string | null; shop?: boolean; onWeb?: boolean; pieceWeight?: string; cartonWeight?: string | null; stock?: number } = {}) => {
    const id = `prod_shu_${randomUUID()}`;
    made.push(id);
    await db.insert(schema.products).values({ id, sku: `SHU-${randomUUID().slice(0, 8)}`.toUpperCase(), stockCode: `SHUS-${randomUUID().slice(0, 8)}`.toUpperCase(), name: `Shop unit item ${id.slice(-6)}`, slug: `shu-${randomUUID()}`, itemTypeId, price: '120', costPrice: '40', taxRate: '0', isTaxInclusive: true, stockQuantity: over.stock ?? 100, baseUnitId: piece, showOnWebShop: over.onWeb ?? true, weight: over.pieceWeight ?? '0.4' });
    await db.insert(schema.productUnits).values({ productId: id, unitId: carton, qtyPerBase: '12', price: over.unitPrice === undefined ? '1300' : over.unitPrice, soldOnWebShop: over.shop ?? true, weightKg: over.cartonWeight === undefined ? '5.2' : over.cartonWeight });
    return id;
  };
  const refusal = async (p: Promise<unknown>) => {
    try {
      await p;
      return 'OK';
    } catch (error) {
      return (error as Error).message;
    }
  };
  const shown = async (id: string, count = 1) => {
    const { CatalogService } = await import('@/server/domains/catalog/service');
    const { withShopUnits } = await import('@/server/domains/catalog/shop-prices');
    const { lineKey } = await import('@/lib/shop-units');
    const products = (await CatalogService.getProductsByIds([id])).map((p) => ({ ...p }));
    return (await withShopUnits(products, new Map([[lineKey(id, carton), count]]), companyId, null))[0];
  };
  const setWeightWay = async (way: 'own' | 'pieces') => {
    const { PricingSettingsService } = await import('@/server/domains/pricing/pricing-settings-service');
    const s = new PricingSettingsService(db, c.decisionLog, (id) => c.pricing.invalidate(id));
    const now = await s.get(companyId);
    return await s.save(companyId, { unitPriceBreaks: now.unitPriceBreaks, cartonWeight: way, version: now.version }, 'u1');
  };

  beforeAll(async () => {
    const mod = await import('@/server/di/container');
    db = (await import('@/server/db/drizzle/client')).drizzleDb;
    schema = await import('@/server/db/drizzle/schema');
    c = mod.getContainer();
    companyId = (await c.companySettings.ensureSeeded()).id;
    const { organizations, branches, companySettings } = c;
    const company = await companySettings.ensureSeeded();
    const { branch } = await organizations.ensureDefaultOrgAndBranch(company.id, 'Shop unit test');
    branchId = ((await branches.getDefault(company.id)) ?? branch).id;
    itemTypeId = `it_shu_${randomUUID().slice(0, 8)}`;
    await db.insert(schema.itemTypes).values({ id: itemTypeId, code: Math.floor(Math.random() * 1e9), name: itemTypeId });
    const [a] = await db.insert(schema.unitsOfMeasure).values({ code: `PC${randomUUID().slice(0, 4)}`.toUpperCase(), name: `Test piece ${randomUUID().slice(0, 6)}`, kind: 'count', symbol: 'pc' } as never).returning({ id: schema.unitsOfMeasure.id });
    const [b] = await db.insert(schema.unitsOfMeasure).values({ code: `CT${randomUUID().slice(0, 4)}`.toUpperCase(), name: `Test carton ${randomUUID().slice(0, 6)}`, kind: 'count', symbol: 'ctn' } as never).returning({ id: schema.unitsOfMeasure.id });
    piece = a?.id ?? '';
    carton = b?.id ?? '';
  }, 60_000);

  afterAll(async () => {
    await setWeightWay('own');
    // The units stay: the orders this test placed keep their lines.
  });

  describe('what the shop shows', () => {
    it('offers a unit that was switched on, at its price, and says what the pieces would cost loose', async () => {
      const item = await shown(await newItem());
      expect(item?.shopUnits).toHaveLength(1);
      expect(item?.shopUnits?.[0]).toMatchObject({ id: carton, qtyPerBase: 12, price: 1300, looseTotal: 1440, weightKg: 5.2 });
    });

    it('says nothing about a saving when the carton is not cheaper than its pieces', async () => {
      const item = await shown(await newItem({ unitPrice: '1500' }));
      expect(item?.shopUnits?.[0]).toMatchObject({ price: 1500, looseTotal: null });
    });

    it('prices a carton with no price of its own as its pieces, and shows nothing for a unit that is not switched on', async () => {
      expect((await shown(await newItem({ unitPrice: null })))?.shopUnits?.[0]).toMatchObject({ price: 1440, looseTotal: null });
      expect((await shown(await newItem({ shop: false })))?.shopUnits).toBeUndefined();
    });
  });

  describe('what the server accepts from a basket', () => {
    it('turns cartons into pieces from what it reads, never from the browser', async () => {
      const { resolveShopUnits } = await import('./shop-units');
      const id = await newItem();
      const out = await resolveShopUnits([{ productId: id, unitId: carton, quantity: 3 }, { productId: id, quantity: 2 }]);
      expect(out.ok).toBe(true);
      if (!out.ok) return;
      expect(out.items).toEqual([{ productId: id, quantity: 36, unit: { id: carton, count: 3 } }, { productId: id, quantity: 2 }]);
      expect(out.units.get(0)).toMatchObject({ qtyPerBase: 12, price: 1300, count: 3 });
    });

    it('refuses a unit that is not switched on, one of another item, the base unit, and an item not shown on the shop', async () => {
      const { resolveShopUnits } = await import('./shop-units');
      const off = await newItem({ shop: false });
      const hidden = await newItem({ onWeb: false });
      const other = await newItem();
      for (const line of [
        { productId: off, unitId: carton, quantity: 1 },
        { productId: hidden, unitId: carton, quantity: 1 },
        { productId: other, unitId: randomUUID(), quantity: 1 },
        { productId: other, unitId: piece, quantity: 1 },
      ]) {
        const out = await resolveShopUnits([line]);
        expect(out).toMatchObject({ ok: false });
      }
    });
  });

  describe('what the basket and the order come to', () => {
    const place = async (id: string, count: number) => {
      const { resolveShopUnits } = await import('./shop-units');
      const { OrderWriteService } = await import('./write-service');
      const resolved = await resolveShopUnits([{ productId: id, unitId: carton, quantity: count }]);
      if (!resolved.ok) throw new Error(resolved.error);
      return await OrderWriteService.createOrder({
        branchId,
        orderNumber: `SHU-${randomUUID()}`,
        customerName: 'Shop Buyer',
        customerEmail: `shu-${randomUUID()}@shop.test`,
        customerPhone: '0700000000',
        shippingAddress: { street: '1 Rd', city: 'Nairobi', countyOrState: 'Nairobi', country: 'KE' },
        items: resolved.items,
        currency: 'KES',
        paymentMethod: 'mpesa_daraja',
        salesModule: 'ecommerce',
      });
    };

    it('three cartons come to exactly 3,900, the basket says the same, and the order keeps the carton and moves pieces', async () => {
      const { previewShopBasket } = await import('./basket-preview');
      const id = await newItem();
      const preview = await previewShopBasket([{ productId: id, unitId: carton, quantity: 3 }], null);
      expect(preview).toMatchObject({ ok: true, subtotal: 3900, tax: 0, stockLines: [{ productId: id, quantity: 36 }] });
      const res = await place(id, 3);
      expect(res.success).toBe(true);
      expect(res.order?.subtotal).toBe(3900);
      expect(res.order?.items[0]).toMatchObject({ quantity: 36, totalPrice: 3900, enteredQuantity: 3, enteredUnitPrice: 1300 });
      expect(res.order?.items[0]?.unitId).toBe(carton);
      const [row] = await db.select().from(schema.products).where(eq(schema.products.id, id));
      expect(row?.reservedQuantity).toBe(36);
    });

    it('takes the pieces out of stock when the order is fulfilled, and puts the cartons back by the same pieces when it is released', async () => {
      const { InventoryReservationService } = await import('@/server/domains/inventory/reservation-service');
      const id = await newItem();
      const kept = await place(id, 3);
      expect(kept.success).toBe(true);
      await InventoryReservationService.fulfilOrder(required(kept.order).id);
      const [sold] = await db.select().from(schema.products).where(eq(schema.products.id, id));
      expect(sold?.stockQuantity).toBe(64);
      expect(sold?.reservedQuantity).toBe(0);
      // A second order of 2 cartons that is not paid: its 24 pieces are held, then given back.
      const lapsed = await place(id, 2);
      const [held] = await db.select().from(schema.products).where(eq(schema.products.id, id));
      expect(held?.reservedQuantity).toBe(24);
      await InventoryReservationService.releaseOrder(required(lapsed.order).id, 'Not paid in time');
      const [back] = await db.select().from(schema.products).where(eq(schema.products.id, id));
      expect(back).toMatchObject({ stockQuantity: 64, reservedQuantity: 0 });
    });

    it('refuses more cartons than the stock can fill, and leaves the stock as it was', async () => {
      const id = await newItem({ stock: 30 });
      const res = await place(id, 3);
      expect(res.success).toBe(false);
      const [row] = await db.select().from(schema.products).where(eq(schema.products.id, id));
      expect(row?.reservedQuantity).toBe(0);
    });

    it('weighs a carton by its own weight, or by its pieces, as the company chose', async () => {
      const { previewShopBasket } = await import('./basket-preview');
      const id = await newItem();
      const line = [{ productId: id, unitId: carton, quantity: 3 }];
      await setWeightWay('own');
      const own = await previewShopBasket(line, null);
      expect(own.ok && Math.round(own.weightKg * 1000) / 1000).toBe(15.6);
      await setWeightWay('pieces');
      const pieces = await previewShopBasket(line, null);
      expect(pieces.ok && Math.round(pieces.weightKg * 1000) / 1000).toBe(14.4);
      // A carton with no weight written is its pieces either way.
      const bare = await newItem({ cartonWeight: null });
      await setWeightWay('own');
      const fallback = await previewShopBasket([{ productId: bare, unitId: carton, quantity: 3 }], null);
      expect(fallback.ok && Math.round(fallback.weightKg * 1000) / 1000).toBe(14.4);
    });
  });

  describe('the item card switch and the weight setting', () => {
    it('offers and withdraws a unit, refuses the base unit and an item that is not shown, and records each change', async () => {
      const { ItemUnitPriceService } = await import('@/server/domains/item-card/unit-prices');
      const service = new ItemUnitPriceService(db, c.decisionLog);
      const id = await newItem({ shop: false });
      expect((await service.setShopOffer(companyId, id, carton, true, 'u1')).units[0]?.onWebShop).toBe(true);
      expect((await service.setShopOffer(companyId, id, carton, true, 'u1')).units[0]?.onWebShop).toBe(true);
      expect((await service.setShopOffer(companyId, id, carton, false, 'u1')).units[0]?.onWebShop).toBe(false);
      const log = await db.select().from(schema.decisionLog).where(eq(schema.decisionLog.subjectId, id));
      expect(log.filter((l) => l.action === 'unit.shop_offer_changed')).toHaveLength(2);
      expect(await refusal(service.setShopOffer(companyId, id, piece, true, 'u1'))).toMatch(/not one of this item's units/);
      const hidden = await newItem({ onWeb: false, shop: false });
      expect(await refusal(service.setShopOffer(companyId, hidden, carton, true, 'u1'))).toMatch(/Show the item on the web shop first/);
      expect(await refusal(service.setShopOffer(companyId, id, carton, 'yes', 'u1'))).toMatch(/not one of this item's units/);
    });

    it('keeps the switch when the item is saved in its edit window', async () => {
      const id = await newItem();
      await db.transaction(async (tx) => {
        await c.units.replacePackagingIn(tx, id, [{ unitId: carton, qtyPerBase: '12', weightKg: null, isSalesDefault: false, isPurchaseDefault: false, price: null }]);
      });
      const [row] = await db.select().from(schema.productUnits).where(eq(schema.productUnits.productId, id));
      expect(row).toMatchObject({ soldOnWebShop: true, price: '1300.00' });
    });

    it('saves the weight setting with the version check, refuses a word it does not know, and records the change', async () => {
      const first = await setWeightWay('pieces');
      expect(first.cartonWeight).toBe('pieces');
      const { PricingSettingsService } = await import('@/server/domains/pricing/pricing-settings-service');
      const s = new PricingSettingsService(db, c.decisionLog, (cid) => c.pricing.invalidate(cid));
      expect(await refusal(s.save(companyId, { unitPriceBreaks: first.unitPriceBreaks, cartonWeight: 'heavy', version: first.version }, 'u1'))).toMatch(/Choose how the weight/);
      expect(await refusal(s.save(companyId, { unitPriceBreaks: first.unitPriceBreaks, cartonWeight: 'own', version: first.version - 1 }, 'u1'))).toMatch(/Someone else|out of date/);
      const log = await db.select().from(schema.decisionLog).where(eq(schema.decisionLog.subjectId, companyId));
      expect(log.some((l) => l.action === 'pricing.carton_weight_changed')).toBe(true);
    });
  });
});
