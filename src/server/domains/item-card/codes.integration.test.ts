import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { has } from '@/lib/values';
import type * as mod_server_di_container from '@/server/di/container';
import type * as mod_server_db_drizzle_client from '@/server/db/drizzle/client';
import type * as mod_server_db_drizzle_schema from '@/server/db/drizzle/schema';
import type { ItemFacts as ItemFactsType } from './facts';

/**
 * The customs and tax codes box of the item card against a real database: the HS code of the item or of the category it is filed
 * under, and the item codes KRA eTIMS gave it.
 *   TEST_DATABASE_URL=postgres://... pnpm test
 */
const url = process.env.TEST_DATABASE_URL;
if (has(url)) process.env.DATABASE_URL = url;

describe.skipIf(!has(url))('item card codes (database)', () => {
  let db: typeof mod_server_db_drizzle_client.drizzleDb;
  let schema: typeof mod_server_db_drizzle_schema;
  let c: ReturnType<typeof mod_server_di_container.getContainer>;
  let facts: ItemFactsType;
  let companyId: string;
  let itemTypeId: string;
  let branchId: string;

  const newProduct = async (extra: Record<string, unknown> = {}) => {
    const id = `prod_pr_${randomUUID()}`;
    await db.insert(schema.products).values({
      id,
      sku: `PR-${randomUUID().slice(0, 8)}`.toUpperCase(),
      stockCode: `PRS-${randomUUID().slice(0, 8)}`.toUpperCase(),
      name: `Codes item ${id.slice(-6)}`,
      slug: `cd-${randomUUID()}`,
      itemTypeId,
      price: '116',
      costPrice: '50',
      stockQuantity: 0,
      ...extra,
    });
    return id;
  };

  const category = async (name: string, hsCode: string | null, parentId: string | null = null) => {
    const id = `cat_cd_${randomUUID()}`;
    await db.insert(schema.categories).values({ id, name: `${name} ${id.slice(-6)}`, slug: `cd-${randomUUID()}`, hsCode, parentId });
    return { id, name: `${name} ${id.slice(-6)}` };
  };

  const registration = async (productId: string, over: { code: string | null; status: 'pending' | 'registered' | 'unconfirmed' | 'failed' | 'deleted'; branch?: boolean; problem?: string }) => {
    await db.insert(schema.etimsItems).values({
      productId,
      companyId,
      scope: over.branch === true ? 'branch' : 'company',
      branchId: over.branch === true ? branchId : null,
      kraItemCode: over.code,
      status: over.status,
      errorMessage: over.problem ?? null,
      name: 'Registered item',
      itemTypeCode: '2',
      taxCode: 'B',
      qtyUnitCode: 'U',
      pkgUnitCode: 'CT',
      itemClassCode: '99000000',
    } as never);
  };

  beforeAll(async () => {
    const mod = await import('@/server/di/container');
    db = (await import('@/server/db/drizzle/client')).drizzleDb;
    schema = await import('@/server/db/drizzle/schema');
    const { ItemFacts } = await import('./facts');
    facts = new ItemFacts(db);
    c = mod.getContainer();
    companyId = (await c.companySettings.ensureSeeded()).id;
    await c.organizations.ensureDefaultOrgAndBranch(companyId, 'Item Codes Co');
    itemTypeId = `it_cd_${randomUUID().slice(0, 8)}`;
    await db.insert(schema.itemTypes).values({ id: itemTypeId, code: Math.floor(Math.random() * 1e9), name: itemTypeId });
    const [b] = await db.select({ id: schema.branches.id }).from(schema.branches).where(eq(schema.branches.companyId, companyId)).limit(1);
    branchId = b?.id ?? '';
  }, 60_000);

  it('uses the code of the item itself first', async () => {
    const cat = await category('Tea', '0902');
    const p = await newProduct({ hsCode: '09023000', categoryId: cat.id });
    expect((await facts.codes(companyId, p))?.hs).toEqual({ code: '09023000', from: 'item', categoryName: null });
  });

  it('falls back to the category, then to the category above it', async () => {
    const top = await category('Beverages', '2202');
    const mid = await category('Hot drinks', null, top.id);
    const leaf = await category('Black tea', null, mid.id);
    const p = await newProduct({ categoryId: leaf.id });
    expect((await facts.codes(companyId, p))?.hs).toEqual({ code: '2202', from: 'category', categoryName: top.name });
    const own = await category('Loose leaf', '090240', mid.id);
    const q = await newProduct({ categoryId: own.id });
    expect((await facts.codes(companyId, q))?.hs).toEqual({ code: '090240', from: 'category', categoryName: own.name });
  });

  it('has no HS code when neither the item nor its categories have one', async () => {
    const cat = await category('Plain', null);
    expect((await facts.codes(companyId, await newProduct({ categoryId: cat.id })))?.hs).toBeNull();
    expect((await facts.codes(companyId, await newProduct()))?.hs).toBeNull();
  });

  it('lists the KRA codes, the company one first, and leaves out a registration KRA deleted', async () => {
    const tag = randomUUID().slice(0, 8).toUpperCase();
    const p = await newProduct();
    expect((await facts.codes(companyId, p))?.registrations).toEqual([]);
    await registration(p, { code: `KE1${tag}`, status: 'registered' });
    await registration(p, { code: `KE2${tag}`, status: 'registered', branch: true });
    await registration(p, { code: `KEGONE${tag}`, status: 'deleted' });
    const found = (await facts.codes(companyId, p))?.registrations ?? [];
    expect(found.map((r) => [r.scope, r.code, r.status])).toEqual([
      ['company', `KE1${tag}`, 'registered'],
      ['branch', `KE2${tag}`, 'registered'],
    ]);
    expect(found[1]?.branchName).not.toBeNull();
  });

  it('says where a registration stands when KRA has not given a code', async () => {
    const waiting = await newProduct();
    await registration(waiting, { code: null, status: 'pending' });
    expect((await facts.codes(companyId, waiting))?.registrations[0]).toMatchObject({ code: null, status: 'pending', problem: null });
    const refused = await newProduct();
    await registration(refused, { code: null, status: 'failed', problem: 'Item class not valid' });
    expect((await facts.codes(companyId, refused))?.registrations[0]).toMatchObject({ code: null, status: 'failed', problem: 'Item class not valid' });
  });

  it('is empty for an item that does not exist, and the database refuses a malformed code', async () => {
    expect(await facts.codes(companyId, 'prod_nothing')).toBeNull();
    await expect(newProduct({ hsCode: '85A7' })).rejects.toThrow();
    await expect(category('Bad', '12')).rejects.toThrow();
  });
});
