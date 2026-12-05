import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { has } from '@/lib/values';
import { settleFinanceBacklog } from '@/server/domains/stock/test-support';
import type * as mod_server_di_container from '@/server/di/container';
import type * as mod_server_db_drizzle_client from '@/server/db/drizzle/client';
import type * as mod_server_db_drizzle_schema from '@/server/db/drizzle/schema';
import type { ItemReplenishmentService as ServiceType } from './replenishment';

/**
 * Reordering and vendors against a real database: the numbers of an item and of a place, the vendors with their own codes, the one
 * preferred vendor, and the list of what needs ordering (available plus on order against the reorder point).
 *   TEST_DATABASE_URL=postgres://... pnpm test
 */
const url = process.env.TEST_DATABASE_URL;
if (has(url)) process.env.DATABASE_URL = url;

describe.skipIf(!has(url))('item replenishment (database)', () => {
  let db: typeof mod_server_db_drizzle_client.drizzleDb;
  let schema: typeof mod_server_db_drizzle_schema;
  let c: ReturnType<typeof mod_server_di_container.getContainer>;
  let service: ServiceType;
  let companyId: string;
  let itemTypeId: string;
  let main: string;
  let shed: string;
  let vendorA: string;
  let vendorB: string;
  let categoryId: string;

  const newProduct = async (extra: Record<string, unknown> = {}) => {
    const id = `prod_rp_${randomUUID()}`;
    await db.insert(schema.products).values({
      id,
      sku: `RP-${randomUUID().slice(0, 8)}`.toUpperCase(),
      stockCode: `RPS-${randomUUID().slice(0, 8)}`.toUpperCase(),
      name: `Reorder item ${id.slice(-6)}`,
      slug: `rp-${randomUUID()}`,
      itemTypeId,
      price: '100',
      stockQuantity: 0,
      ...extra,
    });
    return id;
  };
  const post = (productId: string, quantity: number, locationId: string) =>
    db.transaction((tx) =>
      c.stockLedger.post(tx, { companyId, productId, locationId, type: 'receipt', quantity, actor: { type: 'job' }, documentType: 'test', documentId: randomUUID(), documentLineId: randomUUID() }),
    );
  const refusal = async (p: Promise<unknown>) => {
    try {
      await p;
      return 'OK';
    } catch (error) {
      return (error as Error).message;
    }
  };
  const newVendor = async () => {
    const [v] = await db
      .insert(schema.vendors)
      .values({ companyId, legalName: `Reorder vendor ${randomUUID().slice(0, 6)}`, email: `v-${randomUUID().slice(0, 6)}@example.test` } as never)
      .returning({ id: schema.vendors.id });
    return v?.id ?? '';
  };
  const orderOpen = async (productId: string, vendorId: string, quantity: number) => {
    const [po] = await db
      .insert(schema.purchaseOrders)
      .values({ companyId, vendorId, categoryId, orderDate: '2026-12-01', expectedDate: '2026-12-20', currency: 'KES', status: 'draft' as never, number: `PO-RP-${randomUUID().slice(0, 6)}` } as never)
      .returning({ id: schema.purchaseOrders.id });
    const id = po?.id ?? '';
    await db.insert(schema.purchaseOrderLines).values({ poId: id, position: 1, productId, description: 'Reorder item', quantity: String(quantity), unitPrice: '10' } as never);
    await db.update(schema.purchaseOrders).set({ status: 'sent' as never }).where(eq(schema.purchaseOrders.id, id));
  };

  beforeAll(async () => {
    const mod = await import('@/server/di/container');
    db = (await import('@/server/db/drizzle/client')).drizzleDb;
    schema = await import('@/server/db/drizzle/schema');
    const { ItemReplenishmentService } = await import('./replenishment');
    c = mod.getContainer();
    service = new ItemReplenishmentService(db, c.decisionLog);
    companyId = (await c.companySettings.ensureSeeded()).id;
    await db.insert(schema.currencies).values({ code: 'KES', name: 'Kenyan Shilling', symbol: 'KSh', isBaseCurrency: true }).onConflictDoNothing();
    await c.organizations.ensureDefaultOrgAndBranch(companyId, 'Reorder Co');
    itemTypeId = `it_rp_${randomUUID().slice(0, 8)}`;
    await db.insert(schema.itemTypes).values({ id: itemTypeId, code: Math.floor(Math.random() * 1e9), name: itemTypeId });
    main = (await c.stockLocations.ensureDefault(companyId)).id;
    shed = (await c.stockLocations.create(companyId, { code: `RS${randomUUID().slice(0, 4).toUpperCase()}`, name: 'Reorder shed', kind: 'warehouse' })).id;
    vendorA = await newVendor();
    vendorB = await newVendor();
    const [cat] = await db
      .insert(schema.procurementCategories)
      .values({ companyId, code: `RP${randomUUID().slice(0, 6)}`.toUpperCase(), name: 'Reorder goods' } as never)
      .returning({ id: schema.procurementCategories.id });
    categoryId = cat?.id ?? '';
  }, 60_000);

  afterAll(async () => {
    await settleFinanceBacklog(c.finance);
  }, 60_000);

  it('keeps the numbers of an item, reads them back, and clears them when all are blank', async () => {
    const p = await newProduct();
    const saved = await service.setNumbers(companyId, p, null, { reorderPoint: '10', reorderMax: '40', safetyStock: '3', leadTimeDays: '7' }, 'u1');
    expect(saved.item).toEqual({ reorderPoint: 10, reorderMax: 40, safetyStock: 3, leadTimeDays: 7 });
    const cleared = await service.setNumbers(companyId, p, null, { reorderPoint: '', reorderMax: '', safetyStock: '', leadTimeDays: '' }, 'u1');
    expect(cleared.item).toEqual({ reorderPoint: null, reorderMax: null, safetyStock: null, leadTimeDays: null });
    const rows = await db.select().from(schema.itemReplenishment).where(eq(schema.itemReplenishment.productId, p));
    expect(rows).toHaveLength(0);
  });

  it('refuses numbers that make no sense, in words', async () => {
    const p = await newProduct();
    expect(await refusal(service.setNumbers(companyId, p, null, { reorderPoint: '10', reorderMax: '5' }, 'u1'))).toMatch(/maximum cannot be below/i);
    expect(await refusal(service.setNumbers(companyId, p, null, { reorderPoint: '-2' }, 'u1'))).toMatch(/zero or more/i);
    expect(await refusal(service.setNumbers(companyId, p, null, { leadTimeDays: '400' }, 'u1'))).toMatch(/at most 365/);
    expect(await refusal(service.setNumbers(companyId, p, null, { leadTimeDays: '2.5' }, 'u1'))).toMatch(/whole number/);
    expect(await refusal(service.setNumbers(companyId, 'prod_nobody', null, { reorderPoint: '1' }, 'u1'))).toMatch(/could not be found/);
    expect(await refusal(service.setNumbers(companyId, p, randomUUID(), { reorderPoint: '1' }, 'u1'))).toMatch(/place could not be found/);
  });

  it('keeps numbers for a place apart from the item, and records each change', async () => {
    const p = await newProduct();
    await service.setNumbers(companyId, p, null, { reorderPoint: '10' }, 'u1');
    const view = await service.setNumbers(companyId, p, shed, { reorderPoint: '2', reorderMax: '8' }, 'u1');
    expect(view.item.reorderPoint).toBe(10);
    expect(view.places).toHaveLength(1);
    expect(view.places[0]).toMatchObject({ locationId: shed, numbers: { reorderPoint: 2, reorderMax: 8 } });
    const log = await db.select().from(schema.decisionLog).where(eq(schema.decisionLog.subjectId, p));
    expect(log.filter((l) => l.action === 'replenishment.changed')).toHaveLength(2);
  });

  it('falls back on the old low-stock figure until a reorder point is set', async () => {
    const p = await newProduct({ lowStockThreshold: 6 });
    await post(p, 4, main);
    const found = (await service.needsReordering(companyId, null)).lines.find((l) => l.productId === p);
    expect(found).toMatchObject({ reorderPoint: 6, available: 4, suggested: 2 });
    await service.setNumbers(companyId, p, null, { reorderPoint: '3' }, 'u1');
    expect((await service.needsReordering(companyId, null)).lines.some((l) => l.productId === p)).toBe(false);
  });

  it('counts what is already on order, and orders up to the maximum', async () => {
    const p = await newProduct();
    await service.setNumbers(companyId, p, null, { reorderPoint: '10', reorderMax: '40' }, 'u1');
    await post(p, 6, main);
    let line = (await service.needsReordering(companyId, null)).lines.find((l) => l.productId === p);
    expect(line).toMatchObject({ available: 6, onOrder: 0, suggested: 34 });
    await orderOpen(p, vendorA, 20);
    line = (await service.needsReordering(companyId, null)).lines.find((l) => l.productId === p);
    expect(line).toBeUndefined();
  });

  it('takes promised stock off what is available', async () => {
    const p = await newProduct();
    await service.setNumbers(companyId, p, null, { reorderPoint: '10' }, 'u1');
    await post(p, 12, main);
    expect((await service.needsReordering(companyId, null)).lines.some((l) => l.productId === p)).toBe(false);
    await db.update(schema.stockBalances).set({ reserved: 5 }).where(eq(schema.stockBalances.productId, p));
    expect((await service.needsReordering(companyId, null)).lines.find((l) => l.productId === p)?.available).toBe(7);
  });

  it('judges a place with numbers of its own by what sits there', async () => {
    const p = await newProduct();
    await service.setNumbers(companyId, p, null, { reorderPoint: '5' }, 'u1');
    await service.setNumbers(companyId, p, shed, { reorderPoint: '20' }, 'u1');
    await post(p, 30, main);
    await post(p, 8, shed);
    const lines = (await service.needsReordering(companyId, null)).lines.filter((l) => l.productId === p);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ locationId: shed, locationName: 'Reorder shed', available: 8, reorderPoint: 20 });
  });

  it('leaves out items that are not stock items, not active, or deleted', async () => {
    const service_ = await newProduct({ inventoryKind: 'service', lowStockThreshold: 0 });
    const off = await newProduct({ isActive: false });
    const gone = await newProduct();
    for (const p of [off, gone]) await service.setNumbers(companyId, p, null, { reorderPoint: '5' }, 'u1');
    await db.update(schema.products).set({ deletedAt: new Date() }).where(eq(schema.products.id, gone));
    const ids = (await service.needsReordering(companyId, null)).lines.map((l) => l.productId);
    expect(ids).not.toContain(service_);
    expect(ids).not.toContain(off);
    expect(ids).not.toContain(gone);
  });

  it('keeps one preferred vendor, and a vendor appears once on an item', async () => {
    const p = await newProduct();
    const first = await service.addVendor(companyId, p, { vendorId: vendorA, vendorItemCode: 'A-100', lastCost: '55', leadTimeDays: '5' }, 'u1');
    expect(first).toHaveLength(1);
    expect(first[0]).toMatchObject({ isPreferred: true, vendorItemCode: 'A-100', lastCost: 55, leadTimeDays: 5 });
    const both = await service.addVendor(companyId, p, { vendorId: vendorB, isPreferred: true }, 'u1');
    expect(both.filter((v) => v.isPreferred)).toHaveLength(1);
    expect(both[0]?.vendorId).toBe(vendorB);
    expect(await refusal(service.addVendor(companyId, p, { vendorId: vendorA }, 'u1'))).toMatch(/already on this item/);
  });

  it("refuses a vendor's code that already names another item, saying which", async () => {
    const one = await newProduct();
    const two = await newProduct();
    await service.addVendor(companyId, one, { vendorId: vendorA, vendorItemCode: `X-${one.slice(-6)}` }, 'u1');
    const message = await refusal(service.addVendor(companyId, two, { vendorId: vendorA, vendorItemCode: `X-${one.slice(-6)}` }, 'u1'));
    expect(message).toMatch(/already uses the code/);
    expect(message).toContain('Reorder item');
    // The same code at another vendor is another code.
    expect(await refusal(service.addVendor(companyId, two, { vendorId: vendorB, vendorItemCode: `X-${one.slice(-6)}` }, 'u1'))).toBe('OK');
  });

  it('promotes another vendor when the preferred one is removed, and changes a line', async () => {
    const p = await newProduct();
    await service.addVendor(companyId, p, { vendorId: vendorA }, 'u1');
    const two = await service.addVendor(companyId, p, { vendorId: vendorB }, 'u1');
    const a = two.find((v) => v.vendorId === vendorA);
    const changed = await service.updateVendor(companyId, a?.id ?? '', { vendorItemCode: 'NEW-1', lastCost: '70' }, 'u1');
    expect(changed.find((v) => v.vendorId === vendorA)).toMatchObject({ vendorItemCode: 'NEW-1', lastCost: 70 });
    const left = await service.removeVendor(companyId, a?.id ?? '', 'u1');
    expect(left).toHaveLength(1);
    expect(left[0]?.isPreferred).toBe(true);
    const log = await db.select().from(schema.decisionLog).where(eq(schema.decisionLog.subjectId, p));
    expect(log.map((l) => l.action)).toEqual(expect.arrayContaining(['item_vendors.added', 'item_vendors.changed', 'item_vendors.removed']));
  });

  it('refuses bad vendor input and a vendor of another company', async () => {
    const p = await newProduct();
    expect(await refusal(service.addVendor(companyId, p, { vendorId: 'nope' }, 'u1'))).toMatch(/Choose the vendor/);
    expect(await refusal(service.addVendor(companyId, p, { vendorId: randomUUID() }, 'u1'))).toMatch(/vendor could not be found/);
    expect(await refusal(service.addVendor(companyId, p, { vendorId: vendorA, vendorItemCode: 'a;b' }, 'u1'))).toMatch(/letters, digits/);
    expect(await refusal(service.addVendor(companyId, p, { vendorId: vendorA, lastCost: '-1' }, 'u1'))).toMatch(/zero or more/);
    expect(await refusal(service.removeVendor(companyId, randomUUID(), 'u1'))).toMatch(/could not be found/);
    const other = randomUUID();
    expect(await service.vendorsOf(other, p)).toEqual([]);
    // Another company's reorder list carries none of this company's numbers or vendors.
    await service.setNumbers(companyId, p, null, { reorderPoint: '50' }, 'u1');
    await service.addVendor(companyId, p, { vendorId: vendorA, vendorItemCode: `O-${p.slice(-6)}` }, 'u1');
    const theirs = (await service.needsReordering(other, null)).lines.find((l) => l.productId === p);
    expect(theirs).toBeUndefined();
  });

  it("names the preferred vendor on the reorder list, with its code and lead time", async () => {
    const p = await newProduct();
    await service.setNumbers(companyId, p, null, { reorderPoint: '10', leadTimeDays: '9' }, 'u1');
    await service.addVendor(companyId, p, { vendorId: vendorA, vendorItemCode: `L-${p.slice(-6)}`, leadTimeDays: '4' }, 'u1');
    const line = (await service.needsReordering(companyId, null)).lines.find((l) => l.productId === p);
    expect(line).toMatchObject({ vendorId: vendorA, vendorItemCode: `L-${p.slice(-6)}`, leadTimeDays: 4 });
  });

  it('the database refuses what the service already refuses', async () => {
    const p = await newProduct();
    await expect(db.insert(schema.itemReplenishment).values({ companyId, productId: p, reorderPoint: 10, reorderMax: 5, updatedBy: 'x' })).rejects.toThrow();
    await expect(db.insert(schema.itemReplenishment).values({ companyId, productId: p, leadTimeDays: 999, updatedBy: 'x' })).rejects.toThrow();
  });
});
