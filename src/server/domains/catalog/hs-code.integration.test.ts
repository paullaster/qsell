import { beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { drizzleDb as Db } from '@/server/db/drizzle/client';
import type * as Schema from '@/server/db/drizzle/schema';
import type { CatalogService as CatalogServiceType } from './service';
import type { ProductWrite } from '@/types/index';
import { has } from '@/lib/values';

const url = process.env.TEST_DATABASE_URL;
if (has(url)) process.env.DATABASE_URL = url;

/** The HS code of an item and of a category: stored as digits, refused in words when it is wrong, and cleared when emptied. */
describe.skipIf(!has(url))('HS codes on items and categories (database)', () => {
  let db: typeof Db;
  let schema: typeof Schema;
  let CatalogService: typeof CatalogServiceType;
  let itemTypeId: string;
  const token = randomUUID().slice(0, 8).toUpperCase();
  let n = 0;

  const write = (over: Partial<ProductWrite> = {}): ProductWrite => {
    n += 1;
    const label = `HS${String(n)}`;
    return {
      sku: `${token}-${label}`,
      stockCode: `${token}-S-${label}`,
      name: `${label} ${token}`,
      slug: `${label.toLowerCase()}-${token.toLowerCase()}`,
      description: '',
      category: '',
      itemTypeId,
      itemTypeName: '',
      itemTypeCode: 1,
      isSellable: true,
      price: 20,
      costPrice: 5,
      stockQuantity: 0,
      lowStockThreshold: 0,
      isActive: true,
      imageUrl: '',
      rating: 0,
      reviewCount: 0,
      tags: [],
      ...over,
    };
  };
  const storedHs = async (id: string) => (await db.select({ hs: schema.products.hsCode }).from(schema.products).where(eq(schema.products.id, id)))[0]?.hs;
  const category = async (hsCode?: string) => {
    n += 1;
    return await CatalogService.createCategory({ name: `Cat ${token} ${String(n)}`, slug: '', description: '', isActive: true, displayOrder: n, parentId: null, ...(hsCode === undefined ? {} : { hsCode }) });
  };

  beforeAll(async () => {
    db = (await import('@/server/db/drizzle/client')).drizzleDb;
    schema = await import('@/server/db/drizzle/schema');
    ({ CatalogService } = await import('./service'));
    const type = await CatalogService.createItemType({ name: `HS type ${token}`, code: Math.floor(Math.random() * 1e9), isSellable: true });
    itemTypeId = type.id;
  });

  it('keeps an item’s code as digits however it was typed, and none when left empty', async () => {
    const typed = await CatalogService.createProduct(write({ hsCode: '8517.12.00' }));
    expect(typed.hsCode).toBe('85171200');
    expect(await storedHs(typed.id)).toBe('85171200');
    const empty = await CatalogService.createProduct(write({ hsCode: '  ' }));
    expect(await storedHs(empty.id)).toBeNull();
    const none = await CatalogService.createProduct(write());
    expect(await storedHs(none.id)).toBeNull();
  });

  it('changes and clears the code of an item on a later save, and leaves it alone when not sent', async () => {
    const p = await CatalogService.createProduct(write({ hsCode: '0902' }));
    await CatalogService.updateProduct(p.id, { name: `Renamed ${token}` });
    expect(await storedHs(p.id)).toBe('0902');
    await CatalogService.updateProduct(p.id, { hsCode: '0902.30' });
    expect(await storedHs(p.id)).toBe('090230');
    await CatalogService.updateProduct(p.id, { hsCode: null });
    expect(await storedHs(p.id)).toBeNull();
  });

  it('refuses a code with letters or the wrong length, for an item and for a category, saving nothing', async () => {
    await expect(CatalogService.createProduct(write({ hsCode: '85A7' }))).rejects.toThrow('digits only');
    await expect(CatalogService.createProduct(write({ hsCode: '851' }))).rejects.toThrow('between 4 and 10 digits');
    const p = await CatalogService.createProduct(write({ hsCode: '0902' }));
    await expect(CatalogService.updateProduct(p.id, { hsCode: '12' })).rejects.toThrow('between 4 and 10 digits');
    expect(await storedHs(p.id)).toBe('0902');
    await expect(category('99')).rejects.toThrow('between 4 and 10 digits');
  });

  it('keeps a category’s code, changes it and clears it', async () => {
    const cat = await category('0902.30');
    expect(cat.hsCode).toBe('090230');
    const changed = await CatalogService.updateCategory(cat.id, { hsCode: '2202' });
    expect(changed.hsCode).toBe('2202');
    const same = await CatalogService.updateCategory(cat.id, { description: 'Hot drinks' });
    expect(same.hsCode).toBe('2202');
    const cleared = await CatalogService.updateCategory(cat.id, { hsCode: null });
    expect(cleared.hsCode).toBeNull();
  });
});
