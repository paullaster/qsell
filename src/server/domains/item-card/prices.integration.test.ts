import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { has } from '@/lib/values';
import type * as mod_server_di_container from '@/server/di/container';
import type * as mod_server_db_drizzle_client from '@/server/db/drizzle/client';
import type * as mod_server_db_drizzle_schema from '@/server/db/drizzle/schema';
import type { Scopes } from '@/server/domains/pricing/domain/types';
import type { ItemFacts as ItemFactsType } from './facts';

/**
 * The prices box of the item card against a real database: the item's own prices, cost only when asked for, and the price lists
 * that give the item a price at particular branches or on particular routes.
 *   TEST_DATABASE_URL=postgres://... pnpm test
 */
const url = process.env.TEST_DATABASE_URL;
if (has(url)) process.env.DATABASE_URL = url;

describe.skipIf(!has(url))('item card prices (database)', () => {
  let db: typeof mod_server_db_drizzle_client.drizzleDb;
  let schema: typeof mod_server_db_drizzle_schema;
  let c: ReturnType<typeof mod_server_di_container.getContainer>;
  let facts: ItemFactsType;
  let companyId: string;
  let itemTypeId: string;
  let branchId: string;
  let branchName: string;
  let routeCode: string;
  let groupId: string;

  const newProduct = async (extra: Record<string, unknown> = {}) => {
    const id = `prod_pr_${randomUUID()}`;
    await db.insert(schema.products).values({
      id,
      sku: `PR-${randomUUID().slice(0, 8)}`.toUpperCase(),
      stockCode: `PRS-${randomUUID().slice(0, 8)}`.toUpperCase(),
      name: `Price item ${id.slice(-6)}`,
      slug: `pr-${randomUUID()}`,
      itemTypeId,
      price: '116',
      costPrice: '50',
      taxRate: '16',
      stockQuantity: 0,
      ...extra,
    });
    return id;
  };

  const list = async (productId: string, scopes: Scopes, over: { status?: 'active' | 'draft' | 'retired'; price?: string; closed?: boolean; tiers?: unknown[]; company?: string } = {}) => {
    const code = `PL${randomUUID().slice(0, 8)}`.toUpperCase();
    const [l] = await db
      .insert(schema.priceLists)
      .values({ companyId: over.company ?? companyId, code, name: `List ${code}`, currency: 'KES', scopes, status: over.status ?? 'active', createdBy: 'test' })
      .returning({ id: schema.priceLists.id });
    await db.insert(schema.priceListLines).values({
      priceListId: l?.id ?? '',
      productId,
      price: over.price ?? '120',
      tiers: (over.tiers ?? []) as never,
      validTo: over.closed === true ? new Date() : null,
      createdBy: 'test',
    });
    return code;
  };

  beforeAll(async () => {
    const mod = await import('@/server/di/container');
    db = (await import('@/server/db/drizzle/client')).drizzleDb;
    schema = await import('@/server/db/drizzle/schema');
    const { ItemFacts } = await import('./facts');
    facts = new ItemFacts(db);
    c = mod.getContainer();
    companyId = (await c.companySettings.ensureSeeded()).id;
    await db.insert(schema.currencies).values({ code: 'KES', name: 'Kenyan Shilling', symbol: 'KSh', isBaseCurrency: true }).onConflictDoNothing();
    await c.organizations.ensureDefaultOrgAndBranch(companyId, 'Item Prices Co');
    itemTypeId = `it_pr_${randomUUID().slice(0, 8)}`;
    await db.insert(schema.itemTypes).values({ id: itemTypeId, code: Math.floor(Math.random() * 1e9), name: itemTypeId });
    const [b] = await db.select({ id: schema.branches.id, name: schema.branches.name }).from(schema.branches).where(eq(schema.branches.companyId, companyId)).limit(1);
    branchId = b?.id ?? '';
    branchName = b?.name ?? '';
    routeCode = `RT${randomUUID().slice(0, 6)}`.toUpperCase();
    await db.insert(schema.salesRoutes).values({ companyId, code: routeCode, name: `Route ${routeCode}`, branchId, mode: 'both', createdBy: 'test' });
    const [g] = await db
      .insert(schema.customerGroups)
      .values({ companyId, code: `CG${randomUUID().slice(0, 6)}`.toUpperCase(), name: `Wholesale ${randomUUID().slice(0, 4)}` } as never)
      .returning({ id: schema.customerGroups.id });
    groupId = g?.id ?? '';
  }, 60_000);

  it('gives the selling price, a standard price that follows it, and no cost unless asked', async () => {
    const p = await newProduct();
    const withCost = await facts.prices(companyId, p, true);
    expect(withCost).toMatchObject({ selling: 116, standard: 116, ownStandard: false, cost: 50, taxRate: 16, taxInclusive: true, places: [] });
    const without = await facts.prices(companyId, p, false);
    expect(without?.cost).toBeNull();
  });

  it('shows a standard price that was set on its own, apart from the selling price', async () => {
    const p = await newProduct({ standardPrice: '90' });
    expect(await facts.prices(companyId, p, true)).toMatchObject({ selling: 116, standard: 90, ownStandard: true });
  });

  it('lists a price list limited to a branch, with the branch named', async () => {
    const p = await newProduct();
    const code = await list(p, { branch: { op: 'in', values: [branchId] } }, { price: '130' });
    const found = (await facts.prices(companyId, p, false))?.places ?? [];
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ listCode: code, price: 130, branches: [branchName], routes: [], status: 'active', hasQuantityPrices: false });
  });

  it('lists a price list limited to a route, found by its code whatever the case, with the route named', async () => {
    const p = await newProduct();
    await list(p, { route: { op: 'in', values: [routeCode.toLowerCase()] } }, { price: '125', tiers: [{ fromQty: 10, price: 120 }] });
    const found = (await facts.prices(companyId, p, false))?.places ?? [];
    expect(found[0]).toMatchObject({ routes: [`Route ${routeCode}`], branches: [], hasQuantityPrices: true });
  });

  it('keeps other limits of the list in words, and a route nobody has as the code written', async () => {
    const p = await newProduct();
    await list(p, { branch: { op: 'in', values: [branchId] }, customer_group: { op: 'in', values: [groupId] }, route: { op: 'in', values: ['NOWHERE'] } });
    const found = (await facts.prices(companyId, p, false))?.places ?? [];
    expect(found[0]?.routes).toEqual(['NOWHERE']);
    expect(found[0]?.otherLimits[0]).toMatch(/^Customer group Wholesale/);
  });

  it('leaves out a list with no branch or route, a retired list, a closed price and another company', async () => {
    const p = await newProduct();
    await list(p, { customer_group: { op: 'in', values: [groupId] } });
    await list(p, { branch: { op: 'in', values: [branchId] } }, { status: 'retired' });
    await list(p, { branch: { op: 'in', values: [branchId] } }, { closed: true });
    await list(p, { branch: { op: 'not_in', values: [branchId] } });
    expect((await facts.prices(companyId, p, false))?.places).toEqual([]);
    expect((await facts.prices(randomUUID(), p, false))?.places).toEqual([]);
  });

  it('says a draft list is a draft', async () => {
    const p = await newProduct();
    await list(p, { branch: { op: 'in', values: [branchId] } }, { status: 'draft' });
    expect((await facts.prices(companyId, p, false))?.places[0]?.status).toBe('draft');
  });

  it('finds nothing for an item that does not exist or is deleted', async () => {
    expect(await facts.prices(companyId, 'prod_missing', true)).toBeNull();
    const p = await newProduct({ deletedAt: new Date() });
    expect(await facts.prices(companyId, p, true)).toBeNull();
  });
});
