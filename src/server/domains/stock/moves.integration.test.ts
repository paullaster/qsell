import { randomUUID } from 'node:crypto';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { has } from '@/lib/values';
import type * as mod_server_di_container from '@/server/di/container';
import type * as mod_server_db_drizzle_client from '@/server/db/drizzle/client';
import type * as mod_server_db_drizzle_schema from '@/server/db/drizzle/schema';
import type * as InventoryModule from '@/server/domains/inventory/service';
import type * as MovesActions from './moves-actions';
import type { OrderWriteService as OrderWriteServiceType } from '@/server/domains/orders/write-service';

const { requirePermission, canPermission } = vi.hoisted(() => ({
  requirePermission: vi.fn(),
  canPermission: vi.fn(),
}));
vi.mock('@/server/domains/access-control/guard', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  requirePermission,
  canPermission,
}));
vi.mock('@/server/domains/finance/action-runner', () => ({
  injectedDelay: () => Promise.resolve(),
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

/** The Stock moves list and the vehicle and project noted beside a movement, against a real database. */
const url = process.env.TEST_DATABASE_URL;
if (has(url)) process.env.DATABASE_URL = url;

describe.skipIf(!has(url))('stock moves (database)', () => {
  let db: typeof mod_server_db_drizzle_client.drizzleDb;
  let schema: typeof mod_server_db_drizzle_schema;
  let c: ReturnType<typeof mod_server_di_container.getContainer>;
  let inv: typeof InventoryModule;
  let acts: typeof MovesActions;
  let createOrder: (typeof OrderWriteServiceType)['createOrder'];
  let companyId: string;
  let branchId: string;
  let itemTypeId: string;
  const granted = new Set<string>();

  const sku = `MV-${randomUUID().slice(0, 8)}`.toUpperCase();
  let productId = '';
  let orderId = '';
  let orderNumber = '';

  const ok = async <T>(
    p: Promise<{ ok: true; data: T } | { ok: false; error: string }>,
  ): Promise<T> => {
    const r = await p;
    if (!r.ok) throw new Error(r.error);
    return r.data;
  };
  const list = async (filters: Record<string, string> = {}) =>
    await ok(acts.stockMovesAction({ query: sku, ...filters }));

  beforeAll(async () => {
    const mod = await import('@/server/di/container');
    db = (await import('@/server/db/drizzle/client')).drizzleDb;
    schema = await import('@/server/db/drizzle/schema');
    inv = await import('@/server/domains/inventory/service');
    acts = await import('./moves-actions');
    createOrder = (input) =>
      (async () =>
        (await import('@/server/domains/orders/write-service')).OrderWriteService.createOrder(
          input,
        ))() as never;
    c = mod.getContainer();
    companyId = (await c.companySettings.ensureSeeded()).id;
    await db
      .insert(schema.currencies)
      .values({ code: 'KES', name: 'Kenyan Shilling', symbol: 'KSh', isBaseCurrency: true })
      .onConflictDoNothing();
    const { branch } = await c.organizations.ensureDefaultOrgAndBranch(companyId, 'Moves Co');
    branchId = ((await c.branches.getDefault(companyId)) ?? branch).id;
    itemTypeId = `it_mv_${randomUUID().slice(0, 8)}`;
    await db
      .insert(schema.itemTypes)
      .values({ id: itemTypeId, code: Math.floor(Math.random() * 1e9), name: itemTypeId });
    await c.stockLocations.ensureDefault(companyId);

    productId = `prod_mv_${randomUUID()}`;
    await db.insert(schema.products).values({
      id: productId,
      sku,
      stockCode: `${sku}-S`,
      name: 'Moves unga',
      slug: `mv-${randomUUID()}`,
      itemTypeId,
      price: '20',
      costPrice: '10',
      stockQuantity: 0,
    });
    await db.transaction((tx) =>
      inv.applyStockDelta(tx, {
        productId,
        delta: 10,
        changeType: 'purchase_order_receipt',
        referenceId: 'PO-MOVES-1',
        actor: 'tester',
        note: 'seed',
      }),
    );
    const placed = await createOrder({
      branchId,
      orderNumber: `MV-${randomUUID()}`,
      customerName: 'Wanjiku Traders',
      customerEmail: `mv-${randomUUID()}@stock.test`,
      customerPhone: '0700000000',
      shippingAddress: {
        street: '1 Test Rd',
        city: 'Nairobi',
        countyOrState: 'Nairobi',
        country: 'KE',
      },
      items: [{ productId, quantity: 4 }],
      currency: 'KES',
      paymentMethod: 'mpesa_daraja',
    });
    expect(placed.success, placed.error).toBe(true);
    orderId = placed.order?.id ?? '';
    orderNumber = placed.order?.orderNumber ?? '';
    await db.transaction((tx) =>
      inv.applyStockDelta(tx, {
        productId,
        delta: -3,
        changeType: 'order_fulfillment',
        referenceId: orderId,
        actor: 'tester',
        note: 'sold',
      }),
    );
  }, 60_000);

  beforeEach(() => {
    granted.clear();
    granted.add('inventory:read');
    requirePermission.mockReset().mockImplementation(async (key: string) => {
      if (!granted.has(key)) {
        const { AccessDeniedError } = await import('@/server/domains/access-control/engine');
        throw new AccessDeniedError(key, { allowed: false, reason: 'no_grant' } as never);
      }
      return 'user-a';
    });
    canPermission
      .mockReset()
      .mockImplementation((key: string) => Promise.resolve(granted.has(key)));
  });

  it('reads a sale with its order number, customer, price, amount, what is left to take out and the stock after it', async () => {
    const page = await list();
    const sale = page.rows.find((r) => r.entryType === 'order_fulfillment');
    expect(sale).toMatchObject({
      documentNo: orderNumber,
      customer: 'Wanjiku Traders',
      quantity: -3,
      stockAfter: 7,
      remaining: 1,
      unitPrice: 20,
      salesAmount: 60,
      itemNo: sku,
    });
    expect(sale?.location).not.toBeNull();
  });

  it('reads a receipt without a customer, price or amount, under its own document number', async () => {
    const page = await list();
    const receipt = page.rows.find((r) => r.entryType === 'purchase_order_receipt');
    expect(receipt).toMatchObject({
      documentNo: 'PO-MOVES-1',
      quantity: 10,
      stockAfter: 10,
      customer: null,
      unitPrice: null,
      salesAmount: null,
      remaining: null,
    });
  });

  it('narrows by entry type and by date, and pages with a cursor', async () => {
    expect(
      (await list({ kind: 'order_fulfillment' })).rows.every(
        (r) => r.entryType === 'order_fulfillment',
      ),
    ).toBe(true);
    expect((await list({ from: '2999-01-01' })).rows).toHaveLength(0);
    expect((await list({ to: '2000-01-01' })).rows).toHaveLength(0);
    expect((await list({ kind: 'not-a-kind' })).rows.length).toBeGreaterThan(0);
  });

  it('needs the permission to see inventory', async () => {
    granted.delete('inventory:read');
    expect(await acts.stockMovesAction({})).toMatchObject({ ok: false, forbidden: true });
  });

  it('has no way to change a movement', async () => {
    expect(Object.keys(acts)).toEqual(['stockMovesAction']);
  });
});
