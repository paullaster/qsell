import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { has } from '@/lib/values';
import { settleFinanceBacklog } from '@/server/domains/stock/test-support';
import type * as mod_server_di_container from '@/server/di/container';
import type * as mod_server_db_drizzle_client from '@/server/db/drizzle/client';
import type * as mod_server_db_drizzle_schema from '@/server/db/drizzle/schema';
import type { ReorderOrderService as ServiceType } from './reorder-orders';
import type { ItemReplenishmentService } from './replenishment';
import type { FinanceContext } from '@/server/domains/finance/errors';

/**
 * Draft purchase orders from the reorder list against a real database: one draft for each preferred vendor, priced and sized by the
 * server, and what cannot be ordered left out with the reason.
 *   TEST_DATABASE_URL=postgres://... pnpm test
 */
const url = process.env.TEST_DATABASE_URL;
if (has(url)) process.env.DATABASE_URL = url;

describe.skipIf(!has(url))('draft orders from the reorder list (database)', () => {
  let db: typeof mod_server_db_drizzle_client.drizzleDb;
  let schema: typeof mod_server_db_drizzle_schema;
  let c: ReturnType<typeof mod_server_di_container.getContainer>;
  let service: ServiceType;
  let replenishment: ItemReplenishmentService;
  let ctx: FinanceContext;
  let companyId: string;
  let itemTypeId: string;
  let main: string;
  let categoryId: string;
  let vendorA: string;
  let vendorB: string;

  const newProduct = async (extra: Record<string, unknown> = {}) => {
    const id = `prod_ro_${randomUUID()}`;
    await db.insert(schema.products).values({ id, sku: `RO-${randomUUID().slice(0, 8)}`.toUpperCase(), stockCode: `ROS-${randomUUID().slice(0, 8)}`.toUpperCase(), name: `Order item ${id.slice(-6)}`, slug: `ro-${randomUUID()}`, itemTypeId, price: '100', costPrice: '40', taxRate: '16', stockQuantity: 0, ...extra });
    return id;
  };
  const newVendor = async () => {
    const [v] = await db.insert(schema.vendors).values({ companyId, legalName: `Order vendor ${randomUUID().slice(0, 6)}`, email: `v-${randomUUID().slice(0, 6)}@example.test` } as never).returning({ id: schema.vendors.id });
    return v?.id ?? '';
  };
  const post = (productId: string, quantity: number) =>
    db.transaction((tx) => c.stockLedger.post(tx, { companyId, productId, locationId: main, type: 'receipt', quantity, actor: { type: 'job' }, documentType: 'test', documentId: randomUUID(), documentLineId: randomUUID() }));
  /** An item that needs ordering: a reorder point of 10 with 4 on the shelf, ordered up to 30. */
  const needing = async (vendor: string | null, over: { lastCost?: string; minOrder?: string; lead?: string; cost?: string } = {}) => {
    const p = await newProduct(over.cost === undefined ? {} : { costPrice: over.cost });
    await replenishment.setNumbers(companyId, p, null, { reorderPoint: '10', reorderMax: '30' }, 'u1');
    await post(p, 4);
    if (vendor !== null) await replenishment.addVendor(companyId, p, { vendorId: vendor, lastCost: over.lastCost ?? '55', minOrderQuantity: over.minOrder ?? '', leadTimeDays: over.lead ?? '' }, 'u1');
    return p;
  };
  const linesOf = async (poId: string) => await db.select().from(schema.purchaseOrderLines).where(eq(schema.purchaseOrderLines.poId, poId));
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
    const { ReorderOrderService } = await import('./reorder-orders');
    const { ItemReplenishmentService } = await import('./replenishment');
    c = mod.getContainer();
    replenishment = new ItemReplenishmentService(db, c.decisionLog);
    companyId = (await c.companySettings.ensureSeeded()).id;
    ctx = { companyId, actor: { type: 'user', id: 'buyer-1' }, origin: { surface: 'test', action: 'run' } };
    service = new ReorderOrderService(db, replenishment, async (fctx, header, lines) => await c.purchaseOrders.saveDraft(fctx, null, header, lines, false));
    await db.insert(schema.currencies).values({ code: 'KES', name: 'Kenyan Shilling', symbol: 'KSh', isBaseCurrency: true }).onConflictDoNothing();
    await c.organizations.ensureDefaultOrgAndBranch(companyId, 'Reorder Orders Co');
    itemTypeId = `it_ro_${randomUUID().slice(0, 8)}`;
    await db.insert(schema.itemTypes).values({ id: itemTypeId, code: Math.floor(Math.random() * 1e9), name: itemTypeId });
    main = (await c.stockLocations.ensureDefault(companyId)).id;
    vendorA = await newVendor();
    vendorB = await newVendor();
    const [cat] = await db.insert(schema.procurementCategories).values({ companyId, code: `RO${randomUUID().slice(0, 6)}`.toUpperCase(), name: 'Reorder goods' } as never).returning({ id: schema.procurementCategories.id });
    categoryId = cat?.id ?? '';
  }, 60_000);

  afterAll(async () => {
    await settleFinanceBacklog(c.finance);
  }, 60_000);

  it('makes one draft order for each preferred vendor, sized by the server and priced at the vendor\'s last cost', async () => {
    const a1 = await needing(vendorA, { lastCost: '55', lead: '4' });
    const a2 = await needing(vendorA, { lastCost: '12.5', minOrder: '40' });
    const b1 = await needing(vendorB, { lastCost: '8' });
    const out = await service.makeDrafts(ctx, { productIds: [a1, b1, a2], categoryId });
    expect(out.left).toEqual([]);
    expect(out.made).toHaveLength(2);
    const forA = out.made.find((m) => m.lines === 2);
    expect(forA).toBeDefined();
    const lines = await linesOf(forA?.poId ?? '');
    const byProduct = new Map(lines.map((l) => [l.productId, l]));
    // 4 on the shelf, ordered up to 30: 26. The vendor's smallest order of 40 is more, so 40.
    expect(Number(byProduct.get(a1)?.quantity)).toBe(26);
    expect(Number(byProduct.get(a1)?.unitPrice)).toBe(55);
    expect(Number(byProduct.get(a2)?.quantity)).toBe(40);
    expect(Number(byProduct.get(a2)?.unitPrice)).toBe(12.5);
    const [po] = await db.select().from(schema.purchaseOrders).where(eq(schema.purchaseOrders.id, forA?.poId ?? ''));
    expect(po).toMatchObject({ vendorId: vendorA, status: 'draft', categoryId });
    expect(po?.expectedDate).not.toBeNull();
  });

  it('leaves out an item with no vendor, no price, or already on a draft order to that vendor, saying why, and orders the rest', async () => {
    const noVendor = await needing(null);
    const noPrice = await needing(vendorA, { lastCost: '0', cost: '0' });
    const fine = await needing(vendorA, { lastCost: '20' });
    const first = await service.makeDrafts(ctx, { productIds: [fine], categoryId });
    expect(first.made).toHaveLength(1);
    const again = await service.makeDrafts(ctx, { productIds: [noVendor, noPrice, fine], categoryId });
    expect(again.made).toEqual([]);
    const reasons = Object.fromEntries(again.left.map((l) => [l.name.slice(-6), l.reason]));
    expect(reasons[noVendor.slice(-6)]).toMatch(/No preferred vendor/);
    expect(reasons[noPrice.slice(-6)]).toMatch(/no price/);
    expect(reasons[fine.slice(-6)]).toMatch(/Already on a draft order/);
  });

  it('does not order what does not need ordering', async () => {
    const p = await newProduct();
    await replenishment.setNumbers(companyId, p, null, { reorderPoint: '2' }, 'u1');
    await post(p, 50);
    const out = await service.makeDrafts(ctx, { productIds: [p], categoryId });
    expect(out.made).toEqual([]);
    expect(out.left[0]?.reason).toMatch(/does not need ordering/);
  });

  it('refuses nothing chosen, no category, and too many items, in words', async () => {
    expect(await refusal(service.makeDrafts(ctx, { productIds: [], categoryId }))).toMatch(/at least one item/);
    expect(await refusal(service.makeDrafts(ctx, { productIds: 'x', categoryId }))).toMatch(/at least one item/);
    expect(await refusal(service.makeDrafts(ctx, { productIds: ['p'], categoryId: '' }))).toMatch(/category/);
    expect(await refusal(service.makeDrafts(ctx, { productIds: Array.from({ length: 101 }, (_, i) => `p${String(i)}`), categoryId }))).toMatch(/at most 100/);
  });

  it('leaves the items of a vendor out with the reason when its order is refused', async () => {
    const p = await needing(vendorB, { lastCost: '9' });
    await db.update(schema.vendors).set({ status: 'archived' }).where(eq(schema.vendors.id, vendorB));
    try {
      const out = await service.makeDrafts(ctx, { productIds: [p], categoryId });
      expect(out.made).toEqual([]);
      expect(out.left[0]?.reason).toMatch(/archived vendor/);
    } finally {
      await db.update(schema.vendors).set({ status: 'registered' }).where(eq(schema.vendors.id, vendorB));
    }
  });
});
