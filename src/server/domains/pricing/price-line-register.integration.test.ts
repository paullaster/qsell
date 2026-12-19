import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { has } from '@/lib/values';
import type * as mod_server_di_container from '@/server/di/container';
import type * as mod_server_db_drizzle_client from '@/server/db/drizzle/client';
import type * as mod_server_db_drizzle_schema from '@/server/db/drizzle/schema';
import { EMPTY_PRICE_LINE_FILTER, type PriceLineFilter } from '@/lib/price-line-register';
import { exportPriceLines, listPriceLines, priceLineTotals } from './price-line-register';

/**
 * The prices of one price list against a real database: piece prices and carton prices as one list, every filter, every order, paging by
 * keyset, and figures that count what the list holds.
 *   TEST_DATABASE_URL=postgres://... pnpm test
 */
const url = process.env.TEST_DATABASE_URL;
if (has(url)) process.env.DATABASE_URL = url;

describe.skipIf(!has(url))('prices in a price list (database)', () => {
  let db: typeof mod_server_db_drizzle_client.drizzleDb;
  let schema: typeof mod_server_db_drizzle_schema;
  let c: ReturnType<typeof mod_server_di_container.getContainer>;
  let companyId: string;
  let listId: string;
  let boxId: string;
  const tag = randomUUID().slice(0, 6).toUpperCase();
  const names: string[] = [];

  const product = async (name: string, price: string) => {
    const id = `prod_pl_${randomUUID()}`;
    const itemTypeId = `it_pl_${tag}`;
    await db.insert(schema.products).values({ id, sku: `PL-${tag}-${randomUUID().slice(0, 6)}`.toUpperCase(), stockCode: `PLS-${randomUUID().slice(0, 8)}`.toUpperCase(), name, slug: `pl-${randomUUID()}`, itemTypeId, price, costPrice: '10', stockQuantity: 0 });
    return id;
  };
  const rows = async (over: Partial<PriceLineFilter>, cursor: string | null = null) => await listPriceLines(db, listId, { ...EMPTY_PRICE_LINE_FILTER, ...over }, cursor);

  beforeAll(async () => {
    const mod = await import('@/server/di/container');
    db = (await import('@/server/db/drizzle/client')).drizzleDb;
    schema = await import('@/server/db/drizzle/schema');
    c = mod.getContainer();
    companyId = (await c.companySettings.ensureSeeded()).id;
    await db.insert(schema.itemTypes).values({ id: `it_pl_${tag}`, code: Math.floor(Math.random() * 1e9), name: `it_pl_${tag}` });
    const [box] = await db.select({ id: schema.unitsOfMeasure.id }).from(schema.unitsOfMeasure).where(eq(schema.unitsOfMeasure.code, 'BOX'));
    boxId = box?.id ?? '';
    const [l] = await db.insert(schema.priceLists).values({ companyId, code: `PLR${tag}`, name: `Register ${tag}`, currency: 'KES', scopes: {}, status: 'active', createdBy: 'test' }).returning({ id: schema.priceLists.id });
    listId = l?.id ?? '';
    // Thirty items at 100 each; the first has a floor, the second a break, the third is fixed, the fourth is under its standard price.
    for (let i = 0; i < 30; i++) {
      const name = `Alpha ${tag} ${String(i).padStart(2, '0')}`;
      names.push(name);
      const p = await product(name, '120');
      await db.insert(schema.priceListLines).values({
        priceListId: listId,
        productId: p,
        price: i === 3 ? '90' : '120',
        tiers: (i === 1 ? [{ fromQty: 10, price: 110 }] : []) as never,
        floorPrice: i === 0 ? '80' : null,
        lockedUntil: i === 2 ? new Date(Date.now() + 5 * 86_400_000) : null,
        createdBy: 'test',
      });
      if (i < 2) {
        await db.insert(schema.productUnits).values({ productId: p, unitId: boxId, qtyPerBase: '12' });
        await db.insert(schema.priceListUnitLines).values({ priceListId: listId, productId: p, unitId: boxId, price: i === 0 ? '1300' : '1500', tiers: [] as never, createdBy: 'test' } as never);
      }
    }
  }, 120_000);

  it('lists piece prices and carton prices as one list, each with its unit and what its standard price comes to', async () => {
    const all = await rows({ query: `Alpha ${tag} 00` });
    expect(all.rows.map((r) => [r.kind, r.unitCode])).toEqual([['own', 'PCS'], ['unit', 'BOX']]);
    const box = all.rows.find((r) => r.kind === 'unit');
    expect(box).toMatchObject({ price: 1300, perBase: 12, standard: 1440 });
    expect(new Set(all.rows.map((r) => r.key)).size).toBe(2);
  });

  it('pages by keyset in the chosen order, with no row twice and none missed', async () => {
    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const page = await rows({ sort: 'name' }, cursor);
      seen.push(...page.rows.map((r) => r.key));
      cursor = page.next;
      pages += 1;
    } while (cursor !== null && pages < 10);
    expect(new Set(seen).size).toBe(seen.length);
    expect(seen).toHaveLength(32);
    expect(pages).toBe(2);
    const dear = await rows({ sort: 'dearest' });
    expect(dear.rows[0]?.price).toBe(1500);
    const cheap = await rows({ sort: 'cheapest' });
    expect(cheap.rows[0]?.price).toBe(90);
    const below = await rows({ sort: 'below' });
    expect(below.rows[0]).toMatchObject({ price: 90 });
  });

  it('narrows by unit, breaks, floor, below standard and fixed, and the figures count the same', async () => {
    const count = async (over: Partial<PriceLineFilter>) => (await priceLineTotals(db, listId, { ...EMPTY_PRICE_LINE_FILTER, ...over })).count;
    expect(await count({})).toBe(32);
    expect(await count({ unit: 'own' })).toBe(30);
    expect(await count({ unit: 'other' })).toBe(2);
    expect(await count({ breaksOnly: true })).toBe(1);
    expect(await count({ floorOnly: true })).toBe(1);
    // The piece price of the fourth item, and the carton price of the first (1,300 against 1,440).
    expect(await count({ belowOnly: true })).toBe(2);
    expect(await count({ fixedOnly: true })).toBe(1);
    expect(await count({ query: 'box' })).toBe(2);
    expect(await priceLineTotals(db, listId, EMPTY_PRICE_LINE_FILTER)).toEqual({ count: 32, own: 30, other: 2, below: 2, withBreaks: 1, fixed: 1 });
    expect((await rows({ belowOnly: true })).rows.map((r) => r.name)).toEqual([names[0], names[3]]);
  });

  it('gives a file the whole of what the request matches, and refuses nothing from another list', async () => {
    expect(await exportPriceLines(db, listId, EMPTY_PRICE_LINE_FILTER)).toHaveLength(32);
    expect(await exportPriceLines(db, randomUUID(), EMPTY_PRICE_LINE_FILTER)).toEqual([]);
  });
});
