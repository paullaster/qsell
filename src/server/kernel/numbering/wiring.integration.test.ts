import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { desc, eq } from 'drizzle-orm';

import { has } from '@/lib/values';
import type * as mod_server_di_container from '@/server/di/container';
import type * as mod_server_db_drizzle_schema from '@/server/db/drizzle/schema';

/**
 * The app's own flows number their documents from the series. Run against a throwaway database:
 *   TEST_DATABASE_URL=postgres://... pnpm test
 * (DATABASE_URL is pointed at it before the container loads.)
 */
const url = process.env.TEST_DATABASE_URL;
if (has(url)) process.env.DATABASE_URL = url;

describe.skipIf(!has(url))('flows use the number series', () => {
  let container: ReturnType<typeof mod_server_di_container.getContainer>;
  let companyId: string;
  let schema: typeof mod_server_db_drizzle_schema;

  beforeAll(async () => {
    const mod = await import('@/server/di/container');
    schema = await import('@/server/db/drizzle/schema');
    container = mod.getContainer();
    companyId = (await container.companySettings.ensureSeeded()).id;
  });

  it('numbers simultaneous customers uniquely', async () => {
    const make = (i: number) =>
      container.customers.saveCustomer(companyId, {
        name: `Wiring Customer ${i}`,
        email: `wiring-${Date.now()}-${i}@example.com`,
        accountType: 'cash',
        creditLimit: 0,
        paymentTermDays: 0,
        transmitInvoicesToKra: true,
      } as never);
    const rows = await Promise.all(Array.from({ length: 12 }, (_, i) => make(i)));
    const numbers = rows.map((r) => r.number);
    expect(new Set(numbers).size).toBe(12);
  });

  it('numbers stock adjustments, one reference per batch', async () => {
    const { InventoryDomainService: InventoryService } =
      await import('@/server/domains/inventory/service');
    const db = (await import('@/server/db/drizzle/client')).drizzleDb;
    // Its own product: the first one in a shared database may be a service, which has no stock to adjust.
    const run = randomUUID().slice(0, 8);
    const itemType = `it_wr_${run}`;
    await db.insert(schema.itemTypes).values({ id: itemType, code: Math.floor(Math.random() * 1e9), name: itemType });
    const [p] = await db
      .insert(schema.products)
      .values({
        id: `prod_wr_${run}`,
        sku: `WR-${run}`.toUpperCase(),
        stockCode: `WRS-${run}`.toUpperCase(),
        name: 'Wiring item',
        slug: `wr-${run}`,
        itemTypeId: itemType,
        price: '1',
        stockQuantity: 0,
      })
      .returning();
    if (p === undefined) throw new Error('the product was not made');
    await InventoryService.adjust(p.id, 5);
    await InventoryService.adjust(p.id, 6);
    // The two references just made: different from each other, and numbered.
    const moves = await db
      .select({ ref: schema.inventoryMovements.referenceId })
      .from(schema.inventoryMovements)
      .where(eq(schema.inventoryMovements.productId, p.id))
      .orderBy(desc(schema.inventoryMovements.createdAt))
      .limit(2);
    const refs = moves.map((m) => m.ref);
    expect(new Set(refs).size).toBe(2);
    expect(refs.every((r) => /^ADJ.*\d{6,}/.test(r))).toBe(true);
  });
});
