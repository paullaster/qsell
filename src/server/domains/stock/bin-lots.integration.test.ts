import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq, inArray, sql } from 'drizzle-orm';
import { has } from '@/lib/values';
import type { LotInput } from '@/lib/lots';
import { businessDate } from '@/server/kernel/numbering/business-date';
import type * as mod_server_di_container from '@/server/di/container';
import type * as mod_server_db_drizzle_client from '@/server/db/drizzle/client';
import type * as mod_server_db_drizzle_schema from '@/server/db/drizzle/schema';
import type * as BinActions from './bin-actions';
import { settleFinanceBacklog } from './test-support';

const { requirePermission } = vi.hoisted(() => ({ requirePermission: vi.fn() }));
vi.mock('@/server/domains/access-control/guard', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  requirePermission,
}));
vi.mock('@/server/domains/finance/action-runner', () => ({
  injectedDelay: () => Promise.resolve(),
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

/**
 * Batches and expiry dates (slice B-2) against a real database: receiving by batch, taking the soonest expiry first, holding and
 * recalling a batch, batches passing their date, and following a product by batch.
 *   TEST_DATABASE_URL=postgres://... pnpm test
 */
const url = process.env.TEST_DATABASE_URL;
if (has(url)) process.env.DATABASE_URL = url;

const day = (offset: number): string =>
  new Date(Date.parse(`${businessDate()}T00:00:00Z`) + offset * 86_400_000)
    .toISOString()
    .slice(0, 10);

describe.skipIf(!has(url))('batches and expiry (database)', () => {
  let db: typeof mod_server_db_drizzle_client.drizzleDb;
  let schema: typeof mod_server_db_drizzle_schema;
  let c: ReturnType<typeof mod_server_di_container.getContainer>;
  let actions: typeof BinActions;
  let companyId: string;
  let itemType: string;
  const madeProducts: string[] = [];
  const code = () => `LT${randomUUID().slice(0, 8)}`.toUpperCase();

  const fail = async (p: Promise<{ ok: boolean; error?: string }>) => {
    const r = await p;
    return r.ok ? 'OK' : (r.error ?? '');
  };
  const ok = <T extends { ok: boolean }>(r: T): Extract<T, { ok: true }> => {
    if (!r.ok) throw new Error(JSON.stringify(r));
    return r as Extract<T, { ok: true }>;
  };
  const product = async (tracking: 'none' | 'lot' | 'lot_expiry' = 'lot_expiry') => {
    const id = `prod_lt_${randomUUID()}`;
    madeProducts.push(id);
    await db
      .insert(schema.products)
      .values({
        id,
        sku: `LT-${randomUUID().slice(0, 8)}`.toUpperCase(),
        stockCode: `LTS-${randomUUID().slice(0, 8)}`.toUpperCase(),
        name: 'Milk 1L',
        slug: `lt-${randomUUID()}`,
        itemTypeId: itemType,
        price: '1',
        stockQuantity: 0,
        tracking,
      });
    return id;
  };
  const post = async (
    loc: string,
    productId: string,
    type: 'receipt' | 'sale_issue' | 'write_off',
    quantity: number,
    lot?: LotInput,
  ) => {
    const line = randomUUID();
    return await db.transaction((tx) =>
      c.stockLedger.post(tx, {
        companyId,
        productId,
        locationId: loc,
        type,
        quantity,
        documentType: 'test',
        documentId: line,
        documentLineId: line,
        actor: { type: 'job' },
        ...(lot === undefined ? {} : { lot }),
      }),
    );
  };
  /** A location already switched on for bins, with one bin A-1 and a quarantine bin Q-1. */
  const place = async () => {
    const l = await c.stockLocations.create(companyId, {
      code: code(),
      name: 'Batch test place',
      kind: 'warehouse',
    });
    ok(await actions.saveBinSetupAction(l.id, { levels: ['Zone', 'Shelf'] }));
    const types = ok(await actions.binTypesAction()).data.types;
    ok(
      await actions.createBinLayoutAction(l.id, {
        patterns: ['A', '1'],
        binTypeId: types.find((t) => t.isSystem && t.role === 'storage')?.id,
      }),
    );
    ok(
      await actions.createBinLayoutAction(l.id, {
        patterns: ['Q', '1'],
        binTypeId: types.find((t) => t.isSystem && t.role === 'quarantine')?.id,
      }),
    );
    ok(await actions.binGoLiveAction(l.id));
    return l.id;
  };
  const lots = async (query: string, band = 'all') =>
    ok(await actions.lotsPageAction({ query, band })).data.rows;
  const inBins = async (loc: string, productId: string) => {
    const rows = [
      ...(await db.execute<{ code: string | null; bin: string; on_hand: string }>(
        sql`SELECT l.code, b.full_code AS bin, sb.on_hand FROM stock_bin_balances sb JOIN stock_bins b ON b.id = sb.bin_id LEFT JOIN stock_lots l ON l.id = sb.lot_id WHERE sb.location_id = ${loc}::uuid AND sb.product_id = ${productId} AND sb.on_hand > 0 ORDER BY l.code NULLS FIRST`,
      )),
    ];
    return rows.map((r) => `${r.code ?? '-'}@${r.bin}:${String(Number(r.on_hand))}`);
  };
  const unavailable = async (loc: string, productId: string) =>
    Number(
      [
        ...(await db.execute<{ u: string }>(
          sql`SELECT coalesce(sum(unavailable), 0) AS u FROM stock_balances WHERE location_id = ${loc}::uuid AND product_id = ${productId}`,
        )),
      ][0]?.u,
    );

  beforeAll(async () => {
    const mod = await import('@/server/di/container');
    db = (await import('@/server/db/drizzle/client')).drizzleDb;
    schema = await import('@/server/db/drizzle/schema');
    actions = await import('./bin-actions');
    c = mod.getContainer();
    companyId = (await c.companySettings.ensureSeeded()).id;
    await c.organizations.ensureDefaultOrgAndBranch(companyId, 'Batch Test Co');
    await c.stockLocations.ensureDefault(companyId);
    itemType = `it_lt_${randomUUID().slice(0, 6)}`;
    await db
      .insert(schema.itemTypes)
      .values({ id: itemType, code: Math.floor(Math.random() * 1e9), name: itemType });
    requirePermission.mockResolvedValue('user-1');
  });
  afterAll(async () => {
    // A product whose batch has stock history cannot be deleted (the ledger keeps it), so each is tried alone and the ones that are kept stay.
    for (const id of madeProducts) await db.delete(schema.products).where(inArray(schema.products.id, [id])).catch(() => undefined);
    await settleFinanceBacklog(c.finance);
  }, 120_000);
  beforeEach(() => {
    requirePermission.mockReset().mockResolvedValue('user-1');
  });

  describe('receiving by batch', () => {
    it('needs the batch for a product that is followed by batch, and an expiry date when it is followed by date', async () => {
      const loc = await place();
      const p = await product('lot_expiry');
      await expect(post(loc, p, 'receipt', 5)).rejects.toThrow(/batch number/i);
      await expect(post(loc, p, 'receipt', 5, { code: 'K1' })).rejects.toThrow(/expiry date/i);
      expect((await post(loc, p, 'receipt', 5, { code: 'K1', expiresOn: day(60) })).posted).toBe(
        true,
      );
      expect(await inBins(loc, p)).toEqual(['K1@UNASSIGNED:5']);
    });

    it('does not ask for a batch of a product that is not followed, or in a location that has bins off', async () => {
      const loc = await place();
      const plain = await product('none');
      expect((await post(loc, plain, 'receipt', 2)).posted).toBe(true);
      const off = await c.stockLocations.create(companyId, {
        code: code(),
        name: 'No bins',
        kind: 'warehouse',
      });
      const tracked = await product('lot_expiry');
      expect((await post(off.id, tracked, 'receipt', 2)).posted).toBe(true);
    });

    it('puts two receipts of the same batch together, and refuses another date for a batch', async () => {
      const loc = await place();
      const p = await product();
      await post(loc, p, 'receipt', 3, { code: 'K1', expiresOn: day(60) });
      await post(loc, p, 'receipt', 4, { code: 'k1', expiresOn: day(60) });
      expect(await inBins(loc, p)).toEqual(['K1@UNASSIGNED:7']);
      await expect(post(loc, p, 'receipt', 1, { code: 'K1', expiresOn: day(90) })).rejects.toThrow(
        /keeps its date/i,
      );
      expect(await inBins(loc, p)).toEqual(['K1@UNASSIGNED:7']);
    });

    it('fills in the expiry from the shelf life when only the day it was made is given', async () => {
      const loc = await place();
      const p = await product();
      ok(await actions.setProductTrackingAction(p, { tracking: 'lot_expiry', shelfLifeDays: 30 }));
      await post(loc, p, 'receipt', 1, { code: 'M1', manufacturedOn: day(-10) });
      expect((await lots('M1'))[0]).toMatchObject({ code: 'M1', expiresOn: day(20) });
    });
  });

  describe('taking the soonest expiry first', () => {
    it('sells the batch that expires first, whatever the order they arrived in', async () => {
      const loc = await place();
      const p = await product();
      await post(loc, p, 'receipt', 5, { code: 'LATE', expiresOn: day(90) });
      await post(loc, p, 'receipt', 5, { code: 'SOON', expiresOn: day(10) });
      await post(loc, p, 'sale_issue', -6);
      expect(await inBins(loc, p)).toEqual(['LATE@UNASSIGNED:4']);
    });

    it('never sells a batch past its date, and the stock of it cannot be sold', async () => {
      const loc = await place();
      const p = await product();
      await post(loc, p, 'receipt', 5, { code: 'OLD', expiresOn: day(-3) });
      expect(await unavailable(loc, p)).toBe(5);
      expect((await lots('OLD'))[0]).toMatchObject({ state: 'expired', band: 'expired' });
      await expect(post(loc, p, 'sale_issue', -1)).rejects.toThrow();
      await post(loc, p, 'write_off', -2);
      expect(await unavailable(loc, p)).toBe(3);
    });
  });

  describe('holding, releasing and recalling', () => {
    it('holds a batch out of what can be sold, and releases it', async () => {
      const loc = await place();
      const p = await product();
      await post(loc, p, 'receipt', 8, { code: 'H1', expiresOn: day(60) });
      const lot = (await lots('H1'))[0];
      expect((await c.stockAvailability.forProduct(p, 'ecommerce')).available).toBe(8);
      ok(await actions.setLotStateAction(lot?.id, 'hold', 'Supplier query'));
      expect(await unavailable(loc, p)).toBe(8);
      expect((await c.stockAvailability.forProduct(p, 'ecommerce')).available).toBe(0);
      await expect(post(loc, p, 'sale_issue', -1)).rejects.toThrow();
      ok(await actions.setLotStateAction(lot?.id, 'ok', 'Cleared'));
      expect(await unavailable(loc, p)).toBe(0);
      expect((await c.stockAvailability.forProduct(p, 'ecommerce')).available).toBe(8);
    });

    it('holds the batch in every location, and moves nothing', async () => {
      const one = await place();
      const two = await place();
      const p = await product();
      await post(one, p, 'receipt', 3, { code: 'X1', expiresOn: day(60) });
      await post(two, p, 'receipt', 4, { code: 'X1', expiresOn: day(60) });
      const lot = (await lots('X1'))[0];
      expect(
        ok(await actions.setLotStateAction(lot?.id, 'recalled', 'Contamination')).data.places,
      ).toBe(2);
      expect(await unavailable(one, p)).toBe(3);
      expect(await unavailable(two, p)).toBe(4);
      const where = ok(await actions.lotHoldingsAction(lot?.id)).data.holdings;
      expect(where.map((h) => h.onHand).sort()).toEqual([3, 4]);
      expect(where.every((h) => h.unavailable)).toBe(true);
    });

    it('wants a reason, the right permission, and does not put a recalled batch straight back on sale', async () => {
      const loc = await place();
      const p = await product();
      await post(loc, p, 'receipt', 2, { code: 'R1', expiresOn: day(60) });
      const lot = (await lots('R1'))[0];
      expect(await fail(actions.setLotStateAction(lot?.id, 'hold', ' '))).toMatch(/say why/i);
      requirePermission.mockClear();
      ok(await actions.setLotStateAction(lot?.id, 'recalled', 'Recall notice'));
      expect(requirePermission.mock.calls.map((x: unknown[]) => x[0])).toEqual(['stock:lots_hold']);
      expect(await fail(actions.setLotStateAction(lot?.id, 'ok', 'Fine'))).toMatch(/hold first/i);
      ok(await actions.setLotStateAction(lot?.id, 'hold', 'Cleared by the supplier'));
      ok(await actions.setLotStateAction(lot?.id, 'ok', 'Released'));
      expect(await fail(actions.setLotStateAction(lot?.id, 'expired', 'By hand'))).toMatch(
        /by itself/i,
      );
    });

    it('keeps stock in a quarantine bin unavailable when its batch is released', async () => {
      const loc = await place();
      const p = await product();
      await post(loc, p, 'receipt', 6, { code: 'Q1', expiresOn: day(60) });
      const unassigned = ok(
        await actions.binsPageAction(loc, { query: 'UNASSIGNED' }),
      ).data.rows.find((r) => r.isSystem)?.id;
      const q1 = ok(await actions.binsPageAction(loc, { query: 'Q-1' })).data.rows[0]?.id;
      ok(
        await actions.moveBinStockAction(loc, {
          productId: p,
          fromBinId: unassigned,
          toBinId: q1,
          quantity: 6,
        }),
      );
      const lot = (await lots('Q1'))[0];
      ok(await actions.setLotStateAction(lot?.id, 'hold', 'Check'));
      ok(await actions.setLotStateAction(lot?.id, 'ok', 'Fine'));
      expect(await unavailable(loc, p)).toBe(6);
    });
  });

  describe('batches passing their date', () => {
    it('marks a batch expired when its date passes, holds its stock out of sale, and only once', async () => {
      const loc = await place();
      const p = await product();
      await post(loc, p, 'receipt', 4, { code: 'D1', expiresOn: day(5) });
      await db
        .update(schema.stockLots)
        .set({ expiresOn: day(-1) })
        .where(eq(schema.stockLots.code, 'D1'));
      requirePermission.mockClear();
      expect(ok(await actions.expireLotsAction()).data.expired).toBeGreaterThanOrEqual(1);
      expect(requirePermission.mock.calls.map((x: unknown[]) => x[0])).toEqual([
        'stock:lots_manage',
      ]);
      expect((await lots('D1'))[0]).toMatchObject({ state: 'expired' });
      expect(await unavailable(loc, p)).toBe(4);
      expect(ok(await actions.expireLotsAction()).data.expired).toBe(0);
    });

    it('lists what is near its date, in the product’s own window', async () => {
      // Other tests and earlier runs share this database, so the batches get codes of this run only and only they are counted.
      const run = randomUUID().slice(0, 6).toUpperCase();
      const one = `N1${run}`;
      const two = `N2${run}`;
      const own = (c: string | null) => c === one || c === two;
      const loc = await place();
      const p = await product();
      await post(loc, p, 'receipt', 1, { code: one, expiresOn: day(10) });
      await post(loc, p, 'receipt', 1, { code: two, expiresOn: day(100) });
      expect((await lots(p, 'near')).map((l) => l.code)).toEqual([]);
      expect((await lots('N', 'near')).map((l) => l.code).filter(own)).toEqual([one]);
      ok(await actions.setProductTrackingAction(p, { tracking: 'lot_expiry', nearExpiryDays: 5 }));
      expect((await lots('N', 'near')).map((l) => l.code).filter(own)).toEqual([]);
      expect((await lots('N')).map((l) => l.code).filter(own)).toEqual([one, two]);
    });
  });

  describe('following a product by batch', () => {
    it('puts the stock already in bins into the batch OPENING, so nothing is lost', async () => {
      const loc = await place();
      const p = await product('none');
      await post(loc, p, 'receipt', 9);
      const res = ok(
        await actions.setProductTrackingAction(p, { tracking: 'lot', shelfLifeDays: 30 }),
      );
      expect(res.data.converted).toBe(1);
      expect(await inBins(loc, p)).toEqual(['OPENING@UNASSIGNED:9']);
      const [moves] = [
        ...(await db.execute<{ q: string }>(
          sql`SELECT coalesce(sum(quantity), 0) AS q FROM stock_bin_movements WHERE location_id = ${loc}::uuid AND product_id = ${p}`,
        )),
      ];
      expect(Number(moves?.q)).toBe(9);
      await post(loc, p, 'sale_issue', -2);
      expect(await inBins(loc, p)).toEqual(['OPENING@UNASSIGNED:7']);
    });

    it('wants its own permission, and refuses to stop following while batches hold stock', async () => {
      const loc = await place();
      const p = await product();
      await post(loc, p, 'receipt', 2, { code: 'S1', expiresOn: day(60) });
      requirePermission.mockClear();
      expect(await fail(actions.setProductTrackingAction(p, { tracking: 'none' }))).toMatch(
        /still sits in batches/i,
      );
      expect(requirePermission.mock.calls.map((x: unknown[]) => x[0])).toEqual([
        'stock:lots_manage',
      ]);
      expect(await fail(actions.setProductTrackingAction(p, { tracking: 'maybe' }))).toMatch(
        /how the product is followed/i,
      );
      expect(
        await fail(actions.setProductTrackingAction(p, { tracking: 'lot', shelfLifeDays: 0 })),
      ).toMatch(/whole number of days/i);
    });

    it('refuses to follow by date while batches in stock have none', async () => {
      const loc = await place();
      const p = await product('lot');
      await post(loc, p, 'receipt', 2, { code: 'U1' });
      expect(await fail(actions.setProductTrackingAction(p, { tracking: 'lot_expiry' }))).toMatch(
        /no expiry date/i,
      );
    });
  });

  it('finds batches by product name, code or sku, and shows batches with no stock only when asked', async () => {
    const loc = await place();
    const p = await product();
    await post(loc, p, 'receipt', 2, { code: 'Z9', expiresOn: day(60) });
    expect((await lots('Z9')).map((l) => l.code)).toEqual(['Z9']);
    await post(loc, p, 'sale_issue', -2);
    expect(await lots('Z9')).toEqual([]);
    const all = ok(await actions.lotsPageAction({ query: 'Z9', withStock: false })).data.rows;
    expect(all.map((l) => l.code)).toEqual(['Z9']);
  });
});
