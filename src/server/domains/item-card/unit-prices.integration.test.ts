import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, inArray } from 'drizzle-orm';
import { has } from '@/lib/values';
import type * as mod_server_di_container from '@/server/di/container';
import type * as mod_server_db_drizzle_client from '@/server/db/drizzle/client';
import type * as mod_server_db_drizzle_schema from '@/server/db/drizzle/schema';
import type { ItemUnitPriceService as ServiceType } from './unit-prices';
import { priceItemFor } from '@/server/domains/pricing/service';

/**
 * The prices of an item's units against a real database: set, clear, refuse, record; the company's choice about price lists; and the
 * pricing engine reading both, through the same service every sale uses.
 *   TEST_DATABASE_URL=postgres://... pnpm test
 */
const url = process.env.TEST_DATABASE_URL;
if (has(url)) process.env.DATABASE_URL = url;

describe.skipIf(!has(url))('prices of an item\'s units (database)', () => {
  let db: typeof mod_server_db_drizzle_client.drizzleDb;
  let schema: typeof mod_server_db_drizzle_schema;
  let c: ReturnType<typeof mod_server_di_container.getContainer>;
  let service: ServiceType;
  let companyId: string;
  let itemTypeId: string;
  let piece: string;
  let carton: string;
  const products: string[] = [];

  const newProduct = async (extra: Record<string, unknown> = {}) => {
    const id = `prod_up_${randomUUID()}`;
    products.push(id);
    await db.insert(schema.products).values({ id, sku: `UP-${randomUUID().slice(0, 8)}`.toUpperCase(), stockCode: `UPS-${randomUUID().slice(0, 8)}`.toUpperCase(), name: `Unit item ${id.slice(-6)}`, slug: `up-${randomUUID()}`, itemTypeId, price: '120', costPrice: '40', stockQuantity: 0, baseUnitId: piece, ...extra });
    await db.insert(schema.productUnits).values({ productId: id, unitId: carton, qtyPerBase: '12' });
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
  const setBreaks = async (mode: 'none' | 'piece_breaks') => {
    const { PricingSettingsService } = await import('@/server/domains/pricing/pricing-settings-service');
    const s = new PricingSettingsService(db, c.decisionLog, (id) => c.pricing.invalidate(id));
    const now = await s.get(companyId);
    await s.save(companyId, { unitPriceBreaks: mode, version: now.version }, 'u1');
  };
  /** What a sale of this many cartons comes to, priced by the service every sale uses. */
  const cartons = async (productId: string, count: number) => {
    const [p] = await db.select().from(schema.products).where(eq(schema.products.id, productId));
    const [pu] = await db.select().from(schema.productUnits).where(eq(schema.productUnits.productId, productId));
    const unit = { id: carton, code: 'CT', qtyPerBase: Number(pu?.qtyPerBase), price: pu?.price == null ? null : Number(pu.price) };
    const item = priceItemFor({ id: productId, price: Number(p?.price), standardPrice: null, taxRate: 0, isTaxInclusive: true }, count * 12, unit);
    const [r] = await c.pricing.priceLines(companyId, { channel: 'pos_cash_sale', salesType: 'cash' }, [item]);
    return r;
  };

  beforeAll(async () => {
    const mod = await import('@/server/di/container');
    db = (await import('@/server/db/drizzle/client')).drizzleDb;
    schema = await import('@/server/db/drizzle/schema');
    const { ItemUnitPriceService } = await import('./unit-prices');
    c = mod.getContainer();
    service = new ItemUnitPriceService(db, c.decisionLog);
    companyId = (await c.companySettings.ensureSeeded()).id;
    itemTypeId = `it_up_${randomUUID().slice(0, 8)}`;
    await db.insert(schema.itemTypes).values({ id: itemTypeId, code: Math.floor(Math.random() * 1e9), name: itemTypeId });
    const [a] = await db.insert(schema.unitsOfMeasure).values({ code: `PC${randomUUID().slice(0, 4)}`.toUpperCase(), name: `Test piece ${randomUUID().slice(0, 6)}`, kind: 'count', symbol: 'pc' } as never).returning({ id: schema.unitsOfMeasure.id });
    const [b] = await db.insert(schema.unitsOfMeasure).values({ code: `CT${randomUUID().slice(0, 4)}`.toUpperCase(), name: `Test carton ${randomUUID().slice(0, 6)}`, kind: 'count', symbol: 'ctn' } as never).returning({ id: schema.unitsOfMeasure.id });
    piece = a?.id ?? '';
    carton = b?.id ?? '';
  }, 60_000);

  afterAll(async () => {
    await setBreaks('none');
    if (products.length > 0) await db.delete(schema.products).where(inArray(schema.products.id, products));
    await db.delete(schema.unitsOfMeasure).where(inArray(schema.unitsOfMeasure.id, [piece, carton].filter((x) => x !== '')));
  }, 60_000);

  it('shows each unit with the price it would have as pieces, and sets, changes and clears the price of one', async () => {
    const p = await newProduct();
    const first = await service.view(companyId, p);
    expect(first.basePrice).toBe(120);
    expect(first.units).toHaveLength(1);
    expect(first.units[0]).toMatchObject({ qtyPerBase: 12, price: null, derivedPrice: 1440 });
    const set = await service.set(companyId, p, carton, '1,300', 'u1');
    expect(set.units[0]).toMatchObject({ price: 1300, derivedPrice: 1440 });
    expect((await service.set(companyId, p, carton, 1250.5, 'u1')).units[0]?.price).toBe(1250.5);
    expect((await service.set(companyId, p, carton, '', 'u1')).units[0]?.price).toBeNull();
    const log = await db.select().from(schema.decisionLog).where(eq(schema.decisionLog.subjectId, p));
    expect(log.filter((l) => l.action === 'unit_price.changed')).toHaveLength(3);
  });

  it('records nothing when the price is already what was asked', async () => {
    const p = await newProduct();
    await service.set(companyId, p, carton, '900', 'u1');
    await service.set(companyId, p, carton, '900.00', 'u1');
    const log = await db.select().from(schema.decisionLog).where(eq(schema.decisionLog.subjectId, p));
    expect(log.filter((l) => l.action === 'unit_price.changed')).toHaveLength(1);
  });

  it('refuses a price that is not a price, a unit that is not the item\'s, the base unit, and an item that is not there', async () => {
    const p = await newProduct();
    expect(await refusal(service.set(companyId, p, carton, '-5', 'u1'))).toMatch(/zero or more/);
    expect(await refusal(service.set(companyId, p, carton, '10.999', 'u1'))).toMatch(/two decimals/);
    expect(await refusal(service.set(companyId, p, randomUUID(), '10', 'u1'))).toMatch(/not one of this item/);
    expect(await refusal(service.set(companyId, p, piece, '10', 'u1'))).toMatch(/not one of this item/);
    expect(await refusal(service.set(companyId, p, "x'; DROP TABLE products;--", '10', 'u1'))).toMatch(/not one of this item/);
    expect(await refusal(service.set(companyId, 'prod_nobody', carton, '10', 'u1'))).toMatch(/not one of this item|could not be found/);
    expect(await refusal(service.view(companyId, 'prod_nobody'))).toMatch(/could not be found/);
  });

  it('the database refuses a negative unit price too', async () => {
    const p = await newProduct();
    await expect(db.update(schema.productUnits).set({ price: '-1' }).where(eq(schema.productUnits.productId, p))).rejects.toThrow();
  });

  it('prices cartons through the engine: the price set, exactly, and the pieces\' price when none is set', async () => {
    const p = await newProduct();
    expect((await cartons(p, 3))?.lineTotal).toBe(4320);
    await service.set(companyId, p, carton, '1300', 'u1');
    const priced = await cartons(p, 3);
    expect(priced?.lineTotal).toBe(3900);
    expect(priced?.trace.unit).toMatchObject({ how: 'set', code: 'CT', price: 1300 });
    await service.set(companyId, p, carton, '', 'u1');
    expect((await cartons(p, 3))?.lineTotal).toBe(4320);
  });

  it('keeps a carton price whatever a price list says of pieces, unless the company chose to count the pieces', async () => {
    const p = await newProduct();
    await service.set(companyId, p, carton, '1300', 'u1');
    const [list] = await db.insert(schema.priceLists).values({ companyId, code: `UPL${randomUUID().slice(0, 6)}`.toUpperCase(), name: 'Unit test list', kind: 'list', currency: 'KES', status: 'active', taxInclusive: true, quantityMode: 'all_units', validFrom: new Date('2026-01-01T00:00:00Z'), scopes: {}, createdBy: 'test' } as never).returning({ id: schema.priceLists.id });
    await db.insert(schema.priceListLines).values({ priceListId: list?.id ?? '', productId: p, price: '100', tiers: [], validFrom: new Date('2026-01-01T00:00:00Z'), createdBy: 'test' } as never);
    try {
      c.pricing.invalidate(companyId);
      await setBreaks('none');
      // The list sells pieces at 100, but the carton has its own price.
      expect((await cartons(p, 5))?.lineTotal).toBe(6500);
      await setBreaks('piece_breaks');
      // Pieces at 100 against a standard 120 is five sixths: each carton is 1,083.33.
      const scaled = await cartons(p, 5);
      expect(scaled?.lineTotal).toBe(5416.67);
      expect(scaled?.trace.unit).toMatchObject({ how: 'scaled' });
    } finally {
      await setBreaks('none');
      await db.update(schema.priceLists).set({ status: 'retired' }).where(eq(schema.priceLists.id, list?.id ?? ''));
      c.pricing.invalidate(companyId);
    }
  });

  it('keeps the company\'s choice with its version, refuses an out-of-date save, and records the change', async () => {
    const { PricingSettingsService } = await import('@/server/domains/pricing/pricing-settings-service');
    const s = new PricingSettingsService(db, c.decisionLog, (id) => c.pricing.invalidate(id));
    const before = await s.get(companyId);
    const saved = await s.save(companyId, { unitPriceBreaks: 'piece_breaks', version: before.version }, 'u1');
    expect(saved).toMatchObject({ unitPriceBreaks: 'piece_breaks', version: before.version + 1 });
    expect(await refusal(s.save(companyId, { unitPriceBreaks: 'none', version: before.version }, 'u2'))).toMatch(/Someone else has changed this/);
    expect(await refusal(s.save(companyId, { unitPriceBreaks: 'sometimes', version: saved.version }, 'u1'))).toMatch(/Choose how carton prices work/);
    expect(await refusal(s.save(companyId, { unitPriceBreaks: 'none', version: 'x' }, 'u1'))).toMatch(/out of date/);
    await s.save(companyId, { unitPriceBreaks: 'none', version: saved.version }, 'u1');
    const log = await db.select().from(schema.decisionLog).where(eq(schema.decisionLog.subjectId, companyId));
    expect(log.filter((l) => l.action === 'pricing.unit_price_breaks_changed').length).toBeGreaterThanOrEqual(2);
  });

  it('tells the quote the unit and the price set for it, and leaves a typed price alone', async () => {
    const p = await newProduct();
    const { CatalogService } = await import('@/server/domains/catalog/service');
    const byId = new Map((await CatalogService.getProductsByIds([p])).map((x) => [x.id, x]));
    const line = (unitPrice?: number) => ({ productId: p, quantity: 3, unitId: carton, ...(unitPrice === undefined ? {} : { unitPrice }) });
    const none = (await c.unitWriter.convertLines(byId, [line()]))[0];
    expect(none).toMatchObject({ quantity: 36, unitPrice: undefined, enteredUnitPrice: null, unit: { qtyPerBase: 12, price: null } });
    await service.set(companyId, p, carton, '1300', 'u1');
    const set = (await c.unitWriter.convertLines(byId, [line()]))[0];
    expect(set).toMatchObject({ quantity: 36, enteredQuantity: 3, enteredUnitPrice: null, unit: { qtyPerBase: 12, price: 1300 } });
    // A price typed on the line is still the line's price.
    expect((await c.unitWriter.convertLines(byId, [line(1200)]))[0]).toMatchObject({ enteredUnitPrice: 1200 });
    // A line of the base unit has no unit to tell.
    const [base] = await c.unitWriter.convertLines(byId, [{ productId: p, quantity: 5 }]);
    expect(base?.unit).toBeUndefined();
  });

  it('keeps a unit\'s price when the item is saved with its units again, and refuses to take away a unit that has one', async () => {
    const p = await newProduct();
    await service.set(companyId, p, carton, '1300', 'u1');
    const repo = new (await import('@/server/domains/units/repository')).UnitRepository(db);
    const same = { unitId: carton, qtyPerBase: '12' };
    await db.transaction((tx) => repo.replacePackagingIn(tx, p, [same]));
    expect((await service.view(companyId, p)).units[0]?.price).toBe(1300);
    expect(await refusal(db.transaction((tx) => repo.replacePackagingIn(tx, p, [])))).toMatch(/has a price set \(1300\.00\)/);
    expect((await service.view(companyId, p)).units).toHaveLength(1);
    await service.set(companyId, p, carton, '', 'u1');
    await db.transaction((tx) => repo.replacePackagingIn(tx, p, []));
    expect((await service.view(companyId, p)).units).toHaveLength(0);
  });
});
