import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, inArray } from 'drizzle-orm';
import { has } from '@/lib/values';
import type * as mod_server_di_container from '@/server/di/container';
import type * as mod_server_db_drizzle_client from '@/server/db/drizzle/client';
import type * as mod_server_db_drizzle_schema from '@/server/db/drizzle/schema';
import type { ItemBarcodeService as ServiceType } from './barcodes';

/**
 * The barcodes of items against a real database: a code belongs to one item, the main one is always one, a unit must be the item's
 * own, a deleted item is not found by its code, and a list of products finds an item by a scanned code.
 *   TEST_DATABASE_URL=postgres://... pnpm test
 */
const url = process.env.TEST_DATABASE_URL;
if (has(url)) process.env.DATABASE_URL = url;

describe.skipIf(!has(url))('item barcodes (database)', () => {
  let db: typeof mod_server_db_drizzle_client.drizzleDb;
  let schema: typeof mod_server_db_drizzle_schema;
  let c: ReturnType<typeof mod_server_di_container.getContainer>;
  let service: ServiceType;
  let companyId: string;
  let itemTypeId: string;
  let carton: string;
  let kilogram: string;

  const products: string[] = [];
  const newProduct = async (extra: Record<string, unknown> = {}) => {
    const id = `prod_bc_${randomUUID()}`;
    products.push(id);
    await db.insert(schema.products).values({
      id,
      sku: `BC-${randomUUID().slice(0, 8)}`.toUpperCase(),
      stockCode: `BCS-${randomUUID().slice(0, 8)}`.toUpperCase(),
      name: `Barcode item ${id.slice(-6)}`,
      slug: `bc-${randomUUID()}`,
      itemTypeId,
      price: '100',
      stockQuantity: 0,
      ...extra,
    });
    return id;
  };
  const code = () => `${Date.now().toString().slice(-6)}${Math.floor(Math.random() * 1e6)}`.slice(0, 11).padStart(11, '7');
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
    const { ItemBarcodeService } = await import('./barcodes');
    c = mod.getContainer();
    service = new ItemBarcodeService(db, c.decisionLog);
    companyId = (await c.companySettings.ensureSeeded()).id;
    itemTypeId = `it_bc_${randomUUID().slice(0, 8)}`;
    await db.insert(schema.itemTypes).values({ id: itemTypeId, code: Math.floor(Math.random() * 1e9), name: itemTypeId });
    const [k] = await db.insert(schema.unitsOfMeasure).values({ code: `KG${randomUUID().slice(0, 4)}`.toUpperCase(), name: `Test kilogram ${randomUUID().slice(0, 6)}`, kind: 'mass', symbol: 'kg' } as never).returning({ id: schema.unitsOfMeasure.id });
    const [ct] = await db.insert(schema.unitsOfMeasure).values({ code: `CT${randomUUID().slice(0, 4)}`.toUpperCase(), name: `Test carton ${randomUUID().slice(0, 6)}`, kind: 'count', symbol: 'ctn' } as never).returning({ id: schema.unitsOfMeasure.id });
    kilogram = k?.id ?? '';
    carton = ct?.id ?? '';
  }, 60_000);

  afterAll(async () => {
    if (products.length > 0) await db.delete(schema.products).where(inArray(schema.products.id, products));
    const units = [kilogram, carton].filter((u) => u !== '');
    if (units.length > 0) await db.delete(schema.unitsOfMeasure).where(inArray(schema.unitsOfMeasure.id, units));
  }, 60_000);

  it('adds a code, makes the first one the main one, and works out its kind', async () => {
    const p = await newProduct();
    const rows = await service.add(companyId, p, { code: ' 4006 3813 3393 1 ' }, 'tester');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ code: '4006381333931', kind: 'ean13', isPrimary: true, unitId: null });
    const second = await service.add(companyId, p, { code: 'tea-250g', note: ' loose ' }, 'tester');
    expect(second.map((r) => [r.code, r.kind, r.isPrimary, r.note])).toEqual([
      ['4006381333931', 'ean13', true, ''],
      ['TEA-250G', 'other', false, 'loose'],
    ]);
  });

  it('keeps leading zeros', async () => {
    const p = await newProduct();
    const rows = await service.add(companyId, p, { code: '00012345678905' }, 'tester');
    expect(rows[0]?.code).toBe('00012345678905');
    expect((await service.find(companyId, '00012345678905'))?.productId).toBe(p);
    expect(await service.find(companyId, '12345678905')).toBeNull();
  });

  it('refuses a code that another item holds, and says which', async () => {
    const a = await newProduct({ name: 'Holder of the code' });
    const b = await newProduct();
    const same = code();
    await service.add(companyId, a, { code: same }, 'tester');
    expect(await refusal(service.add(companyId, b, { code: same }, 'tester'))).toMatch(/already on Holder of the code/);
    expect(await refusal(service.add(companyId, a, { code: same }, 'tester'))).toMatch(/already has that barcode/);
    expect(await refusal(service.add(companyId, b, { code: same.toLowerCase() }, 'tester'))).toMatch(/already on Holder of the code/);
  });

  it('refuses a mistyped trade code, an empty one, and one with odd characters', async () => {
    const p = await newProduct();
    expect(await refusal(service.add(companyId, p, { code: '4006381333932' }, 'tester'))).toMatch(/should be 1/);
    expect(await refusal(service.add(companyId, p, { code: '  ' }, 'tester'))).toMatch(/Enter the barcode/);
    expect(await refusal(service.add(companyId, p, { code: "1';--" }, 'tester'))).toMatch(/letters, digits/);
    expect(await refusal(service.add(companyId, p, { code: 12345 }, 'tester'))).toMatch(/Enter the barcode/);
    expect(await service.list(companyId, p)).toEqual([]);
  });

  it('keeps one main code, moves it on request, and promotes another when the main one is removed', async () => {
    const p = await newProduct();
    const [c1, c2, c3] = [`MAIN-${code()}`, `TWO-${code()}`, `THREE-${code()}`];
    await service.add(companyId, p, { code: c1 }, 'tester');
    await service.add(companyId, p, { code: c2 }, 'tester');
    const rows = await service.add(companyId, p, { code: c3, makePrimary: true }, 'tester');
    expect(rows.filter((r) => r.isPrimary).map((r) => r.code)).toEqual([c3]);
    const two = rows.find((r) => r.code === c2);
    const moved = await service.setPrimary(companyId, two?.id ?? '', 'tester');
    expect(moved.filter((r) => r.isPrimary).map((r) => r.code)).toEqual([c2]);
    const left = await service.remove(companyId, two?.id ?? '', 'tester');
    expect(left).toHaveLength(2);
    expect(left.filter((r) => r.isPrimary)).toHaveLength(1);
    expect(left[0]?.isPrimary).toBe(true);
  });

  it('lets a code stand for the item\'s own unit, and refuses one it does not have', async () => {
    const p = await newProduct({ baseUnitId: kilogram });
    await db.insert(schema.productUnits).values({ productId: p, unitId: carton, qtyPerBase: '12' });
    const cartonCode = `CTN-${code()}`;
    await service.add(companyId, p, { code: cartonCode, unitId: carton }, 'tester');
    const hit = await service.find(companyId, cartonCode);
    expect(hit).toMatchObject({ productId: p, unitId: carton, qtyPerBase: 12 });
    const units = await service.units(p);
    expect(units.map((u) => [u.isBase, u.perBase])).toEqual([[true, 1], [false, 12]]);
    const other = await newProduct({ baseUnitId: kilogram });
    expect(await refusal(service.add(companyId, other, { code: `X-${code()}`, unitId: carton }, 'tester'))).toMatch(/not one of this item's units/);
  });

  it('does not find a deleted item by its code, and keeps the code held', async () => {
    const a = await newProduct({ name: 'Gone item' });
    const b = await newProduct();
    const c1 = `GONE-${code()}`;
    await service.add(companyId, a, { code: c1 }, 'tester');
    await db.update(schema.products).set({ deletedAt: new Date() }).where(eq(schema.products.id, a));
    expect(await service.find(companyId, c1)).toBeNull();
    expect(await refusal(service.add(companyId, b, { code: c1 }, 'tester'))).toMatch(/Gone item, which is in the trash/);
    expect(await refusal(service.add(companyId, a, { code: `NEW-${code()}` }, 'tester'))).toMatch(/could not be found/);
  });

  it('allows an item at most twenty codes', async () => {
    const p = await newProduct();
    for (let i = 0; i < 20; i += 1) await service.add(companyId, p, { code: `MANY-${code()}-${String(i)}` }, 'tester');
    expect(await refusal(service.add(companyId, p, { code: `MANY-${code()}-X` }, 'tester'))).toMatch(/at most 20/);
  });

  it('records each change in the decision log', async () => {
    const p = await newProduct();
    const c1 = `LOG-${code()}`;
    const rows = await service.add(companyId, p, { code: c1 }, 'tester');
    await service.remove(companyId, rows[0]?.id ?? '', 'tester');
    const log = await db.select().from(schema.decisionLog).where(eq(schema.decisionLog.subjectId, p));
    expect(log.map((l) => l.action).sort()).toEqual(['barcodes.added', 'barcodes.removed']);
  });

  it('shows another company nothing of this one, and the database itself refuses a bad code', async () => {
    const p = await newProduct();
    const c1 = `OWN-${code()}`;
    await service.add(companyId, p, { code: c1 }, 'tester');
    expect(await service.find(randomUUID(), c1)).toBeNull();
    expect(await service.list(randomUUID(), p)).toEqual([]);
    const bad = db.insert(schema.itemBarcodes).values({ companyId, productId: p, code: 'lower case', createdBy: 'x' });
    await expect(bad).rejects.toThrow();
  });

  it('is found by a list of products and by the till when its code is typed or scanned', async () => {
    const p = await newProduct({ name: 'Nothing like its code' });
    const c1 = `SCAN-${code()}`;
    await service.add(companyId, p, { code: c1 }, 'tester');
    const tiles = await c.counterCatalogue.page({ categoryId: null, query: c1.toLowerCase(), after: null, companyId });
    // The till sells only what it may sell; this item is sellable by default, so it is found by its code and nothing else.
    expect(tiles.tiles.map((t) => t.id)).toEqual([p]);
    expect((await c.counterCatalogue.page({ categoryId: null, query: c1.slice(0, 8), after: null, companyId })).tiles.map((t) => t.id)).not.toContain(p);
  });

  it('is sold at the till as the unit it stands for: a carton code adds one carton, a piece code adds one piece', async () => {
    const p = await newProduct({ baseUnitId: kilogram, name: 'Tea by the carton' });
    await db.insert(schema.productUnits).values({ productId: p, unitId: carton, qtyPerBase: '12' });
    const pieceCode = `PC-${code()}`;
    const cartonCode = `CT-${code()}`;
    await service.add(companyId, p, { code: pieceCode }, 'tester');
    await service.add(companyId, p, { code: cartonCode, unitId: carton }, 'tester');
    // The counter sells other units only when the company has chosen that; with it off, a carton code is refused and nothing is added.
    expect((await c.counterCatalogue.byCode(companyId, cartonCode))?.refusedUnit).toMatch(/^CT/);
    const whole = await c.counterCatalogue.byCode(companyId, cartonCode.toLowerCase(), true);
    // One carton, as a carton: its size and (when set) its price travel with it, and the till prices the sale.
    expect(whole).toMatchObject({ quantity: 1, unit: { size: 12, price: null } });
    expect(whole?.tile.id).toBe(p);
    expect(whole?.unitCode).toMatch(/^CT/);
    expect(await c.counterCatalogue.byCode(companyId, pieceCode, true)).toMatchObject({ quantity: 1, unitCode: null });
  });

  it('is not sold at the till when the counter may not sell the item, and another company has no such code', async () => {
    const p = await newProduct({ isSellable: false });
    const c1 = `NO-${code()}`;
    await service.add(companyId, p, { code: c1 }, 'tester');
    expect(await c.counterCatalogue.byCode(companyId, c1)).toBeNull();
    const q = await newProduct();
    const c2 = `YES-${code()}`;
    await service.add(companyId, q, { code: c2 }, 'tester');
    expect(await c.counterCatalogue.byCode(randomUUID(), c2)).toBeNull();
    expect((await c.counterCatalogue.byCode(companyId, c2))?.tile.id).toBe(q);
  });

  it('makes a code of the shop\'s own for an item that has none, which passes every rule and finds the item', async () => {
    const p = await newProduct();
    const rows = await service.generate(companyId, p, {}, 'u1');
    expect(rows).toHaveLength(1);
    const made = rows[0];
    expect(made?.code).toMatch(/^20\d{11}$/);
    expect(made).toMatchObject({ kind: 'ean13', isPrimary: true });
    expect(await service.find(companyId, made?.code ?? '')).toMatchObject({ productId: p });
    // A second one is another code, and the item keeps the first as its main one.
    const two = await service.generate(companyId, p, {}, 'u1');
    expect(two).toHaveLength(2);
    expect(new Set(two.map((r) => r.code)).size).toBe(2);
    expect(two.filter((r) => r.isPrimary)).toHaveLength(1);
  });

  it('stops at the limit and for a unit that is not the item\'s, as adding does', async () => {
    const p = await newProduct();
    for (let i = 0; i < 20; i += 1) await service.generate(companyId, p, {}, 'u1');
    expect(await refusal(service.generate(companyId, p, {}, 'u1'))).toMatch(/at most 20/);
    const q = await newProduct();
    expect(await refusal(service.generate(companyId, q, { unitId: randomUUID() }, 'u1'))).toMatch(/not one of this item/);
  });
});
