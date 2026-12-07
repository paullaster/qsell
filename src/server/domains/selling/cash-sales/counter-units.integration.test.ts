import { beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { getContainer } from '@/server/di/container';
import type { drizzleDb } from '@/server/db/drizzle/client';
import type * as schemaModule from '@/server/db/drizzle/schema';

/**
 * The tiles of the till carry the other units an item is sold in, so the till can ring up a carton by tapping, not only by scanning.
 *   TEST_DATABASE_URL=postgres://... pnpm test
 */
const url = process.env.TEST_DATABASE_URL;
if (url !== undefined && url !== '') process.env.DATABASE_URL = url;

describe.skipIf(url === undefined || url === '')('units on the till tiles (database)', () => {
  let c: ReturnType<typeof getContainer>;
  let db: typeof drizzleDb;
  let schema: typeof schemaModule;
  let itemTypeId: string;
  const tag = randomUUID().slice(0, 6).toUpperCase();

  const unit = async (code: string, name: string) => {
    const [row] = await db.insert(schema.unitsOfMeasure).values({ code: `${code}${tag}`, name: `${name} ${tag}`, kind: 'packaging' }).returning({ id: schema.unitsOfMeasure.id });
    return row?.id ?? '';
  };
  const product = async (name: string) => {
    const id = `prod_${randomUUID()}`;
    await db.insert(schema.products).values({ id, sku: `TU-${randomUUID().slice(0, 8)}`.toUpperCase(), stockCode: `TUS-${randomUUID().slice(0, 8)}`.toUpperCase(), name: `${name} ${tag}`, slug: `tu-${randomUUID()}`, itemTypeId, price: '100', costPrice: '10', taxRate: '0', isTaxInclusive: true, stockQuantity: 50, isActive: true });
    return id;
  };
  const tileOf = async (id: string, otherUnits = true) => {
    const found = await c.counterCatalogue.page({ categoryId: null, query: '', after: null, only: id, otherUnits });
    const tile = found.tiles[0];
    if (tile === undefined) throw new Error('the tile is missing');
    return tile;
  };

  beforeAll(async () => {
    process.env.DATA_ENCRYPTION_KEY ??= Buffer.alloc(32, 7).toString('base64');
    const mod = await import('@/server/di/container');
    db = (await import('@/server/db/drizzle/client')).drizzleDb;
    schema = await import('@/server/db/drizzle/schema');
    c = mod.getContainer();
    await c.companySettings.ensureSeeded();
    itemTypeId = `it_tu_${randomUUID().slice(0, 8)}`;
    await db.insert(schema.itemTypes).values({ id: itemTypeId, code: Math.floor(Math.random() * 1e9), name: itemTypeId });
  }, 60_000);

  it('shows no other units when the counter sells pieces only, which is the default', async () => {
    const id = await product('Pieces');
    await db.insert(schema.productUnits).values({ productId: id, unitId: await unit('PO', 'Case'), qtyPerBase: '24' });
    expect((await tileOf(id, false)).units).toEqual([]);
    expect((await tileOf(id)).units).toHaveLength(1);
    const company = (await c.companySettings.ensureSeeded()).id;
    expect((await c.tillSettings.get(company)).sellOtherUnits).toBe(false);
  });

  it('keeps the setting, changes it, and refuses a value that is not a yes or a no', async () => {
    const company = (await c.companySettings.ensureSeeded()).id;
    await c.tillSettings.save(company, 'u1', { sellOtherUnits: true });
    expect((await c.tillSettings.get(company)).sellOtherUnits).toBe(true);
    await c.tillSettings.save(company, 'u1', { tillMode: 'admin' });
    expect((await c.tillSettings.get(company)).sellOtherUnits).toBe(true);
    await expect(c.tillSettings.save(company, 'u1', { sellOtherUnits: 'yes' })).rejects.toThrow('pieces only');
    await c.tillSettings.save(company, 'u1', { sellOtherUnits: false });
    expect((await c.tillSettings.get(company)).sellOtherUnits).toBe(false);
  });

  it('adds nothing for the code of a box when the counter sells pieces only, and a box when it sells other units', async () => {
    const company = (await c.companySettings.ensureSeeded()).id;
    const id = await product('Scanned');
    const box = await unit('SB', 'Crate');
    await db.insert(schema.productUnits).values({ productId: id, unitId: box, qtyPerBase: '10' });
    const code = `BC${randomUUID().replace(/-/g, '').slice(0, 10).toUpperCase()}`;
    await db.insert(schema.itemBarcodes).values({ companyId: company, productId: id, unitId: box, code, createdBy: 'test' });
    const off = await c.counterCatalogue.byCode(company, code, false);
    expect(off?.refusedUnit).toContain('SB');
    expect(off?.unit).toBeUndefined();
    const on = await c.counterCatalogue.byCode(company, code, true);
    expect(on?.refusedUnit).toBeUndefined();
    expect(on?.unit).toMatchObject({ size: 10 });
    expect(on?.tile.units).toHaveLength(1);
  });

  it('gives an item sold only in pieces no other units', async () => {
    expect((await tileOf(await product('Plain'))).units).toEqual([]);
  });

  it('lists the other units smallest first, with their own price when they have one', async () => {
    const id = await product('Tea');
    const box = await unit('BX', 'Box');
    const pack = await unit('PK', 'Pack');
    await db.insert(schema.productUnits).values([
      { productId: id, unitId: box, qtyPerBase: '12', price: '1100' },
      { productId: id, unitId: pack, qtyPerBase: '6' },
    ]);
    const tile = await tileOf(id);
    expect(tile.units.map((u) => [u.name.startsWith('Pack') ? 'pack' : 'box', u.size, u.price])).toEqual([
      ['pack', 6, null],
      ['box', 12, 1100],
    ]);
  });

  it('leaves out a unit that holds exactly one piece, since that is the piece', async () => {
    const id = await product('Single');
    await db.insert(schema.productUnits).values({ productId: id, unitId: await unit('SG', 'Single'), qtyPerBase: '1' });
    expect((await tileOf(id)).units).toEqual([]);
  });

  it('names the base unit of the item', async () => {
    const id = await product('Based');
    const [base] = await db.insert(schema.unitsOfMeasure).values({ code: `BU${tag}`, name: `Base ${tag}`, kind: 'count' }).returning({ id: schema.unitsOfMeasure.id });
    await db.update(schema.products).set({ baseUnitId: base?.id ?? '' }).where(eq(schema.products.id, id));
    expect((await tileOf(id)).baseUnitCode).toBe(`BU${tag}`);
  });
});
