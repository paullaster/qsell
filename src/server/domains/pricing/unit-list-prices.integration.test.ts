import { beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { has, required } from '@/lib/values';
import type * as mod_server_di_container from '@/server/di/container';
import type * as mod_server_db_drizzle_client from '@/server/db/drizzle/client';
import type * as mod_server_db_drizzle_schema from '@/server/db/drizzle/schema';
import { priceItemFor } from './service';

/**
 * Carton prices in price lists against a real database: set, change, remove, refuse, and the pricing engine reading them with the
 * customer's list in force. Every list is limited to a customer made by the test, so lists left by other tests never match these sales.
 *   TEST_DATABASE_URL=postgres://... pnpm test
 */
const url = process.env.TEST_DATABASE_URL;
if (has(url)) process.env.DATABASE_URL = url;

describe.skipIf(!has(url))('carton prices in price lists (database)', () => {
  let c: ReturnType<typeof mod_server_di_container.getContainer>;
  let db: typeof mod_server_db_drizzle_client.drizzleDb;
  let schema: typeof mod_server_db_drizzle_schema;
  let companyId: string;
  let itemTypeId: string;
  let piece: string;
  let carton: string;
  const actor = { type: 'user' as const, id: 'unit-list-test' };
  const reason = { code: 'POLICY_CHANGE' };

  const customer = async () =>
    required((await db.insert(schema.customers).values({ companyId, number: `UL-${randomUUID().slice(0, 10)}`, name: 'Carton buyer', email: `ul-${randomUUID()}@pricing.test`, accountType: 'cash' }).returning())[0]);
  const product = async (itemPrice: string | null = null) => {
    const id = `prod_${randomUUID()}`;
    await db.insert(schema.products).values({ id, sku: `UL-${randomUUID().slice(0, 8)}`.toUpperCase(), stockCode: `ULS-${randomUUID().slice(0, 8)}`.toUpperCase(), name: 'List carton item', slug: `ul-${randomUUID()}`, itemTypeId, price: '120', taxRate: '0', isTaxInclusive: true, stockQuantity: 100, baseUnitId: piece });
    await db.insert(schema.productUnits).values({ productId: id, unitId: carton, qtyPerBase: '12', ...(itemPrice === null ? {} : { price: itemPrice }) });
    return id;
  };
  const list = (customerId: string) =>
    c.pricingConfig.createList(companyId, { code: `UL-${randomUUID().slice(0, 8)}`, name: 'Carton list', currency: 'KES', scopes: { customer: { op: 'in', values: [customerId] } } } as never, actor, reason);
  /** What this many cartons come to for this customer, priced as every sale is. */
  const cartons = async (customerId: string, productId: string, count: number, itemPrice: number | null = null) => {
    const unit = { id: carton, code: 'CT', qtyPerBase: 12, price: itemPrice };
    const item = priceItemFor({ id: productId, price: 120, standardPrice: null, taxRate: 0, isTaxInclusive: true }, count * 12, unit);
    return required((await c.pricing.priceLines(companyId, { customerId, channel: 'sales_order' }, [item]))[0]);
  };
  const refusal = async (p: Promise<unknown>) => {
    try {
      await p;
      return 'OK';
    } catch (error) {
      return (error as Error).message;
    }
  };

  beforeAll(async () => {
    const mod = await import('@/server/di/container');
    db = (await import('@/server/db/drizzle/client')).drizzleDb;
    schema = await import('@/server/db/drizzle/schema');
    c = mod.getContainer();
    companyId = (await c.companySettings.ensureSeeded()).id;
    await c.reasonCodes.ensureSystemReasons(companyId);
    itemTypeId = `it_ulp_${randomUUID().slice(0, 8)}`;
    await db.insert(schema.itemTypes).values({ id: itemTypeId, code: Math.floor(Math.random() * 1e9), name: itemTypeId });
    await db.insert(schema.currencies).values({ code: 'KES', name: 'Kenyan Shilling', symbol: 'KSh', isBaseCurrency: true }).onConflictDoNothing();
    const [a] = await db.insert(schema.unitsOfMeasure).values({ code: `PC${randomUUID().slice(0, 4)}`.toUpperCase(), name: `List piece ${randomUUID().slice(0, 6)}`, kind: 'count', symbol: 'pc' } as never).returning({ id: schema.unitsOfMeasure.id });
    const [b] = await db.insert(schema.unitsOfMeasure).values({ code: `CT${randomUUID().slice(0, 4)}`.toUpperCase(), name: `List carton ${randomUUID().slice(0, 6)}`, kind: 'count', symbol: 'ctn' } as never).returning({ id: schema.unitsOfMeasure.id });
    piece = a?.id ?? '';
    carton = b?.id ?? '';
  }, 60_000);

  it('prices a carton at the list\'s carton price once the list is in force, exactly, and not before', async () => {
    const cust = await customer();
    const p = await product();
    const pl = await list(cust.id);
    await c.pricingConfig.setUnitLine(companyId, pl.id, { productId: p, unitId: carton, price: 1100 }, actor, reason);
    expect((await cartons(cust.id, p, 3)).lineTotal).toBe(4320);
    await c.pricingConfig.activate(companyId, pl.id, actor, reason);
    const priced = await cartons(cust.id, p, 3);
    expect(priced.lineTotal).toBe(3300);
    expect(priced.trace.unit).toMatchObject({ how: 'list' });
    expect(priced.trace.winner?.listId).toBe(pl.id);
    // A customer who is not on the list pays the pieces' price.
    expect((await cartons((await customer()).id, p, 3)).lineTotal).toBe(4320);
  });

  it('counts its breaks in cartons, and beats the price set on the item', async () => {
    const cust = await customer();
    const p = await product('1300');
    const pl = await list(cust.id);
    await c.pricingConfig.setUnitLine(companyId, pl.id, { productId: p, unitId: carton, price: 1100, tiers: [{ fromQty: 5, price: 1000 }] }, actor, reason);
    await c.pricingConfig.activate(companyId, pl.id, actor, reason);
    expect((await cartons(cust.id, p, 4, 1300)).lineTotal).toBe(4400);
    expect((await cartons(cust.id, p, 5, 1300)).lineTotal).toBe(5000);
    // Another customer has no list and pays the carton's own price set on the item.
    expect((await cartons((await customer()).id, p, 5, 1300)).lineTotal).toBe(6500);
  });

  it('replaces a price by closing the old one, records it, and leaves a repeat alone', async () => {
    const cust = await customer();
    const p = await product();
    const pl = await list(cust.id);
    expect(await c.pricingConfig.setUnitLine(companyId, pl.id, { productId: p, unitId: carton, price: 1100 }, actor, reason)).toEqual({ changed: true });
    expect(await c.pricingConfig.setUnitLine(companyId, pl.id, { productId: p, unitId: carton, price: 1100 }, actor, reason)).toEqual({ changed: false });
    await c.pricingConfig.setUnitLine(companyId, pl.id, { productId: p, unitId: carton, price: 1050 }, actor, reason);
    const open = await c.pricingConfig.unitLines(companyId, pl.id);
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({ price: 1050, qtyPerBase: 12 });
    const all = await db.select().from(schema.priceListUnitLines).where(eq(schema.priceListUnitLines.priceListId, pl.id));
    expect(all).toHaveLength(2);
    expect(all.filter((r) => r.validTo === null)).toHaveLength(1);
    const log = await db.select().from(schema.decisionLog).where(eq(schema.decisionLog.subjectId, pl.id));
    expect(log.filter((l) => l.action === 'pricing.unit_price_changed')).toHaveLength(2);
  });

  it('removes a carton price, and the carton is priced as its pieces again', async () => {
    const cust = await customer();
    const p = await product();
    const pl = await list(cust.id);
    await c.pricingConfig.setUnitLine(companyId, pl.id, { productId: p, unitId: carton, price: 1000 }, actor, reason);
    await c.pricingConfig.activate(companyId, pl.id, actor, reason);
    expect((await cartons(cust.id, p, 2)).lineTotal).toBe(2000);
    expect(await c.pricingConfig.removeUnitLine(companyId, pl.id, p, carton, actor, reason)).toEqual({ removed: true });
    expect(await c.pricingConfig.removeUnitLine(companyId, pl.id, p, carton, actor, reason)).toEqual({ removed: false });
    expect((await cartons(cust.id, p, 2)).lineTotal).toBe(2880);
  });

  it('goes through the gate on a list in force, and applies at once when no approval is asked for', async () => {
    const cust = await customer();
    const p = await product();
    const pl = await list(cust.id);
    await c.pricingConfig.setUnitLine(companyId, pl.id, { productId: p, unitId: carton, price: 1000 }, actor, reason);
    await c.pricingConfig.activate(companyId, pl.id, actor, reason);
    const done = await c.pricingConfig.setUnitLineGated(companyId, pl.id, { productId: p, unitId: carton, price: 900 }, actor, reason);
    expect(done).toMatchObject({ pending: false, changed: true });
    expect((await cartons(cust.id, p, 1)).lineTotal).toBe(900);
    expect(await c.pricingConfig.removeUnitLineGated(companyId, pl.id, p, carton, actor, reason)).toMatchObject({ pending: false, removed: true });
  });

  it('refuses the base unit, a unit that is not the item\'s, a negative price, bad breaks and a retired list, in words', async () => {
    const cust = await customer();
    const p = await product();
    const pl = await list(cust.id);
    const set = (row: Record<string, unknown>) => refusal(c.pricingConfig.setUnitLine(companyId, pl.id, { productId: p, unitId: carton, price: 100, ...row }, actor, reason));
    expect(await set({ unitId: piece })).toMatch(/not one of this item/);
    expect(await set({ unitId: randomUUID() })).toMatch(/not one of this item/);
    expect(await set({ productId: 'prod_nobody' })).toMatch(/not one of this item/);
    expect(await set({ price: -1 })).toMatch(/price of zero or more/i);
    expect(await set({ tiers: [{ fromQty: 5, price: 90 }, { fromQty: 3, price: 80 }].reverse().concat([{ fromQty: 5, price: 70 }]) })).toMatch(/higher than the one before/);
    await c.pricingConfig.retire(companyId, pl.id, actor, reason);
    expect(await set({})).toMatch(/retired/);
  });

  it('keeps a unit from being taken off an item while a list prices it', async () => {
    const cust = await customer();
    const p = await product();
    const pl = await list(cust.id);
    await c.pricingConfig.setUnitLine(companyId, pl.id, { productId: p, unitId: carton, price: 1000 }, actor, reason);
    const repo = new (await import('@/server/domains/units/repository')).UnitRepository(db);
    expect(await refusal(db.transaction((tx) => repo.replacePackagingIn(tx, p, [])))).toMatch(/has a price for the CT/);
    await c.pricingConfig.removeUnitLine(companyId, pl.id, p, carton, actor, reason);
    await db.transaction((tx) => repo.replacePackagingIn(tx, p, []));
  });

  it('the database refuses a negative carton price and two open prices for one carton in a list', async () => {
    const cust = await customer();
    const p = await product();
    const pl = await list(cust.id);
    await expect(db.insert(schema.priceListUnitLines).values({ priceListId: pl.id, productId: p, unitId: carton, price: '-1', createdBy: 'x' })).rejects.toThrow();
    await db.insert(schema.priceListUnitLines).values({ priceListId: pl.id, productId: p, unitId: carton, price: '10', createdBy: 'x' });
    await expect(db.insert(schema.priceListUnitLines).values({ priceListId: pl.id, productId: p, unitId: carton, price: '11', createdBy: 'x' })).rejects.toThrow();
  });

  it('shows a carton in the price book at its own price, with where the price came from', async () => {
    const cust = await customer();
    const p = await product('1300');
    const [row] = await db.select({ sku: schema.products.sku }).from(schema.products).where(eq(schema.products.id, p));
    const sku = required(row).sku;
    // The item's own price, for a customer on no list.
    const plain = required((await c.priceBook.page(companyId, { customerId: (await customer()).id }, { search: sku })).rows[0]);
    expect(plain.units).toHaveLength(1);
    expect(plain.units[0]).toMatchObject({ code: expect.stringMatching(/^CT/) as unknown, size: 12, effectiveUnit: 1300, source: 'Set on the item' });
    // A list that names the carton wins for its customer, and the book says which list.
    const pl = await list(cust.id);
    await c.pricingConfig.setUnitLine(companyId, pl.id, { productId: p, unitId: carton, price: 1100 }, actor, reason);
    await c.pricingConfig.activate(companyId, pl.id, actor, reason);
    const mine = required((await c.priceBook.page(companyId, { customerId: cust.id }, { search: sku })).rows[0]);
    expect(mine.units[0]).toMatchObject({ effectiveUnit: 1100, source: `List ${pl.code}` });
    // The export carries the carton too.
    const { PriceBookService } = await import('./price-book-service');
    expect(PriceBookService.toCsv([mine])).toMatch(/CT[A-Z0-9]* of 12: 1100\.00/);
  });
});
