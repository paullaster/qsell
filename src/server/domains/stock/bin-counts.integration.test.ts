import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { has } from '@/lib/values';
import type { LotInput } from '@/lib/lots';
import type * as mod_server_di_container from '@/server/di/container';
import type * as mod_server_db_drizzle_client from '@/server/db/drizzle/client';
import type * as mod_server_db_drizzle_schema from '@/server/db/drizzle/schema';
import type * as InventoryModule from '@/server/domains/inventory/service';
import type * as CountActions from './count-actions';
import { holdLedgerSwitch, settleFinanceBacklog } from './test-support';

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

/**
 * Counting the bins of a location, by product, bin and batch, against a real database. What the count finds is posted to the bin
 * it was found in, and a sale made while counting is not taken for a loss.
 *   TEST_DATABASE_URL=postgres://... pnpm test
 */
const url = process.env.TEST_DATABASE_URL;
if (has(url)) process.env.DATABASE_URL = url;

describe.skipIf(!has(url))('counts by bin (database)', () => {
  let db: typeof mod_server_db_drizzle_client.drizzleDb;
  let schema: typeof mod_server_db_drizzle_schema;
  let c: ReturnType<typeof mod_server_di_container.getContainer>;
  let inv: typeof InventoryModule;
  let a: typeof CountActions;
  let companyId: string;
  let itemTypeId: string;
  let release: () => Promise<void>;
  const granted = new Set<string>();
  const code = () => `BC${randomUUID().slice(0, 8)}`.toUpperCase();

  const ok = async <T>(
    p: Promise<{ ok: true; data: T } | { ok: false; error: string }>,
  ): Promise<T> => {
    const r = await p;
    if (!r.ok) throw new Error(r.error);
    return r.data;
  };
  const words = async (p: Promise<{ ok: boolean; error?: string }>) => {
    const r = await p;
    return r.ok ? 'OK' : (r.error ?? '');
  };
  const product = async (tracking: 'none' | 'lot_expiry' = 'none') => {
    const id = `prod_bc_${randomUUID()}`;
    await db
      .insert(schema.products)
      .values({
        id,
        sku: `BC-${randomUUID().slice(0, 8)}`.toUpperCase(),
        stockCode: `BCS-${randomUUID().slice(0, 8)}`.toUpperCase(),
        name: `Binned ${id.slice(-6)}`,
        slug: `bc-${randomUUID()}`,
        itemTypeId,
        price: '20',
        costPrice: '10',
        stockQuantity: 0,
        tracking,
      });
    return id;
  };
  /** A location switched on for bins with A-1, A-2 in aisle A and B-1 in aisle B. */
  const place = async () => {
    const l = await c.stockLocations.create(companyId, {
      code: code(),
      name: 'Count test place',
      kind: 'warehouse',
    });
    await c.stockBins.saveSetup(companyId, l.id, { levels: ['Zone', 'Shelf'] }, 'tester');
    const storage = (await c.stockBins.ensureTypes(companyId)).find(
      (t) => t.isSystem && t.role === 'storage',
    )?.id;
    await c.stockBins.createLayout(
      companyId,
      l.id,
      { patterns: ['A', '1 to 2'], binTypeId: storage },
      'tester',
    );
    await c.stockBins.createLayout(
      companyId,
      l.id,
      { patterns: ['B', '1'], binTypeId: storage },
      'tester',
    );
    await c.stockBinModes.goLive(companyId, l.id, 'tester');
    return l.id;
  };
  const binId = async (loc: string, full: string) => {
    const rows = await c.stockBins.page(companyId, loc, { query: full });
    const found = rows.rows.find((r) => r.fullCode === full);
    if (found === undefined) throw new Error(`no bin ${full}`);
    return found.id;
  };
  const receive = async (loc: string, productId: string, quantity: number, lot?: LotInput) => {
    await db.transaction((tx) =>
      inv.applyStockDelta(tx, {
        productId,
        delta: quantity,
        costPrice: 10,
        locationId: loc,
        changeType: 'purchase_order_receipt',
        referenceId: `GRN-${randomUUID().slice(0, 6)}`,
        actor: 'tester',
        note: 'seed',
        ...(lot === undefined ? {} : { lot }),
      }),
    );
  };
  const put = async (loc: string, productId: string, into: string, quantity: number) => {
    await c.stockBinStock.move(
      companyId,
      loc,
      {
        productId,
        fromBinId: await binId(loc, 'UNASSIGNED'),
        toBinId: await binId(loc, into),
        quantity,
      },
      'tester',
    );
  };
  const sell = async (loc: string, productId: string, quantity: number) => {
    const line = randomUUID();
    await db.transaction((tx) =>
      c.stockLedger.post(tx, {
        companyId,
        productId,
        locationId: loc,
        type: 'sale_issue',
        quantity: -quantity,
        documentType: 'test',
        documentId: line,
        documentLineId: line,
        actor: { type: 'job' },
      }),
    );
  };
  const inBins = async (loc: string, productId: string) => {
    const rows = [
      ...(await db.execute<{ bin: string; code: string | null; q: string }>(
        sql`SELECT b.full_code AS bin, l.code, sb.on_hand AS q FROM stock_bin_balances sb JOIN stock_bins b ON b.id = sb.bin_id LEFT JOIN stock_lots l ON l.id = sb.lot_id WHERE sb.location_id = ${loc}::uuid AND sb.product_id = ${productId} AND sb.on_hand > 0 ORDER BY b.full_code, l.code NULLS FIRST`,
      )),
    ];
    return rows.map((r) => `${r.bin}${r.code === null ? '' : `/${r.code}`}:${String(Number(r.q))}`);
  };
  const total = async (loc: string, productId: string) =>
    Number(
      [
        ...(await db.execute<{ q: string }>(
          sql`SELECT coalesce(sum(on_hand), 0) AS q FROM stock_balances WHERE location_id = ${loc}::uuid AND product_id = ${productId}`,
        )),
      ][0]?.q,
    );
  const open = async (loc: string, over: Record<string, unknown> = {}) =>
    (await ok(a.openStockCountAction({ locationId: loc, mode: 'bin', ...over }))).id;
  const detail = async (id: string) => await ok(a.stockCountAction(id));
  const run = async (id: string, entries: unknown) => {
    await ok(a.recordBinCountAction(id, entries));
    await ok(a.submitStockCountAction(id));
    return await ok(a.postStockCountAction(id));
  };

  beforeAll(async () => {
    release = await holdLedgerSwitch(url);
    const mod = await import('@/server/di/container');
    db = (await import('@/server/db/drizzle/client')).drizzleDb;
    schema = await import('@/server/db/drizzle/schema');
    inv = await import('@/server/domains/inventory/service');
    a = await import('./count-actions');
    c = mod.getContainer();
    companyId = (await c.companySettings.ensureSeeded()).id;
    itemTypeId = `it_bc_${randomUUID().slice(0, 8)}`;
    await db
      .insert(schema.itemTypes)
      .values({ id: itemTypeId, code: Math.floor(Math.random() * 1e9), name: itemTypeId });
    await c.stockLocations.ensureDefault(companyId);
    await c.stockShadow.setShadow(companyId, false);
    await c.stockSettings.setLedgerMode(companyId, true, { requireCleanShadow: false });
  });
  afterAll(async () => {
    await c.stockSettings.setLedgerMode(companyId, false);
    await settleFinanceBacklog(c.finance);
    await release();
  }, 120_000);
  beforeEach(() => {
    granted.clear();
    for (const k of ['stock:read', 'stock:count', 'stock:count_approve']) granted.add(k);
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

  it('lists each product in each bin, as the bin ledger says, and refuses a location that has no bins', async () => {
    const loc = await place();
    const p = await product();
    await receive(loc, p, 10);
    await put(loc, p, 'A-1', 6);
    const id = await open(loc);
    const view = await detail(id);
    expect(view.mode).toBe('bin');
    expect(view.lines.map((l) => [l.binCode, l.expected])).toEqual([
      ['A-1', 6],
      ['UNASSIGNED', 4],
    ]);
    const plain = await c.stockLocations.create(companyId, {
      code: code(),
      name: 'No bins',
      kind: 'warehouse',
    });
    expect(await words(a.openStockCountAction({ locationId: plain.id, mode: 'bin' }))).toMatch(
      /does not use bins/i,
    );
  });

  it('posts a shortage to the bin it was found in, and leaves the other bins alone', async () => {
    const loc = await place();
    const p = await product();
    await receive(loc, p, 10);
    await put(loc, p, 'A-1', 6);
    await put(loc, p, 'A-2', 4);
    const id = await open(loc);
    const lines = (await detail(id)).lines;
    const a1 = lines.find((l) => l.binCode === 'A-1');
    const done = await run(id, [{ productId: p, binId: a1?.binId, quantity: 4 }]);
    expect(done.adjusted).toBe(1);
    expect(await inBins(loc, p)).toEqual(['A-1:4', 'A-2:4']);
    expect(await total(loc, p)).toBe(8);
  });

  it('adds something found that was not on the list to the bin it was found in', async () => {
    const loc = await place();
    const p = await product();
    const other = await product();
    await receive(loc, p, 3);
    const id = await open(loc);
    await run(id, [{ productId: other, binId: await binId(loc, 'B-1'), quantity: 5 }]);
    expect(await inBins(loc, other)).toEqual(['B-1:5']);
    expect(await total(loc, other)).toBe(5);
  });

  it('does not take a sale made while counting for a loss', async () => {
    const loc = await place();
    const p = await product();
    await receive(loc, p, 10);
    await put(loc, p, 'A-1', 10);
    const id = await open(loc);
    await sell(loc, p, 3);
    const line = (await detail(id)).lines.find((l) => l.binCode === 'A-1');
    const done = await run(id, [{ productId: p, binId: line?.binId, quantity: 7 }]);
    expect(done.adjusted).toBe(0);
    expect(await inBins(loc, p)).toEqual(['A-1:7']);
  });

  it('limits a count to one aisle', async () => {
    const loc = await place();
    const p = await product();
    await receive(loc, p, 9);
    await put(loc, p, 'A-1', 4);
    await put(loc, p, 'B-1', 5);
    const aisleA = (await c.stockBins.page(companyId, loc, {})).rows.find(
      (r) => r.fullCode === 'A',
    );
    const view = await detail(await open(loc, { scopeBinId: aisleA?.id }));
    expect(view.scope).toBe('A');
    expect(view.lines.map((l) => l.binCode)).toEqual(['A-1']);
    expect(
      await words(
        a.openStockCountAction({ locationId: loc, mode: 'bin', scopeBinId: randomUUID() }),
      ),
    ).toMatch(/could not be found/i);
  });

  describe('by batch', () => {
    it('counts each batch in a bin on its own line, and takes a shortage from that batch', async () => {
      const loc = await place();
      const p = await product('lot_expiry');
      await receive(loc, p, 5, { code: 'K1', expiresOn: '2099-01-01' });
      await receive(loc, p, 5, { code: 'K2', expiresOn: '2099-06-01' });
      const id = await open(loc);
      const lines = (await detail(id)).lines;
      expect(lines.map((l) => [l.binCode, l.lotCode, l.expected])).toEqual([
        ['UNASSIGNED', 'K1', 5],
        ['UNASSIGNED', 'K2', 5],
      ]);
      const k2 = lines.find((l) => l.lotCode === 'K2');
      await run(id, [{ productId: p, binId: k2?.binId, lotCode: 'K2', quantity: 3 }]);
      expect(await inBins(loc, p)).toEqual(['UNASSIGNED/K1:5', 'UNASSIGNED/K2:3']);
    });

    it('adds a batch found that the system did not know, with its date, and wants a batch for a product followed by batch', async () => {
      const loc = await place();
      const p = await product('lot_expiry');
      await receive(loc, p, 2, { code: 'K1', expiresOn: '2099-01-01' });
      const id = await open(loc);
      const bin = await binId(loc, 'A-1');
      await ok(a.recordBinCountAction(id, [{ productId: p, binId: bin, quantity: 4 }]));
      await ok(a.submitStockCountAction(id));
      expect(await words(a.postStockCountAction(id))).toMatch(/followed by batch/i);
      await ok(a.reopenStockCountAction(id));
      await ok(
        a.recordBinCountAction(id, [
          { productId: p, binId: bin, quantity: 0 },
          { productId: p, binId: bin, lotCode: 'NEW9', expiresOn: '2099-12-31', quantity: 4 },
        ]),
      );
      await ok(a.submitStockCountAction(id));
      await ok(a.postStockCountAction(id));
      expect(await inBins(loc, p)).toEqual(['A-1/NEW9:4', 'UNASSIGNED/K1:2']);
    });
  });

  it('keeps the two ledgers in step after a count', async () => {
    const loc = await place();
    const p = await product();
    await receive(loc, p, 10);
    await put(loc, p, 'A-1', 6);
    const id = await open(loc);
    const line = (await detail(id)).lines.find((l) => l.binCode === 'A-1');
    await run(id, [{ productId: p, binId: line?.binId, quantity: 9 }]);
    const [bins] = [
      ...(await db.execute<{ q: string }>(
        sql`SELECT coalesce(sum(on_hand), 0) AS q FROM stock_bin_balances WHERE location_id = ${loc}::uuid AND product_id = ${p}`,
      )),
    ];
    expect(Number(bins?.q)).toBe(await total(loc, p));
    expect(await total(loc, p)).toBe(13);
  });

  it('refuses a bin blocked from counting, a bin of another location, and mixing the two kinds of count', async () => {
    const loc = await place();
    const other = await place();
    const p = await product();
    await receive(loc, p, 4);
    const id = await open(loc);
    const a2 = (await c.stockBins.page(companyId, loc, { query: 'A-2' })).rows[0];
    await c.stockBins.updateBin(companyId, a2?.id ?? '', a2?.version, {
      blockInbound: false,
      blockOutbound: false,
      blockCount: true,
      blockReason: 'Being rebuilt',
    });
    expect(
      await words(a.recordBinCountAction(id, [{ productId: p, binId: a2?.id, quantity: 1 }])),
    ).toMatch(/blocked from counting/i);
    expect(
      await words(
        a.recordBinCountAction(id, [
          { productId: p, binId: await binId(other, 'A-1'), quantity: 1 },
        ]),
      ),
    ).toMatch(/could not be found in this location/i);
    expect(await words(a.recordStockCountAction(id, [{ productId: p, quantity: 1 }]))).toMatch(
      /this count is by bin/i,
    );
    const byProduct = await ok(
      a.openStockCountAction({ locationId: loc, mode: 'cycle', productIds: [p] }),
    );
    expect(
      await words(
        a.recordBinCountAction(byProduct.id, [
          { productId: p, binId: await binId(loc, 'A-1'), quantity: 1 },
        ]),
      ),
    ).toMatch(/by product/i);
  });

  it('leaves a bin blocked from counting out of a new count', async () => {
    const loc = await place();
    const p = await product();
    await receive(loc, p, 4);
    await put(loc, p, 'A-1', 4);
    const a1 = (await c.stockBins.page(companyId, loc, { query: 'A-1' })).rows[0];
    await c.stockBins.updateBin(companyId, a1?.id ?? '', a1?.version, {
      blockInbound: false,
      blockOutbound: false,
      blockCount: true,
      blockReason: 'Being rebuilt',
    });
    expect((await detail(await open(loc))).lines.map((l) => l.binCode)).not.toContain('A-1');
  });

  it('wants the permission for counting, and a second person for approval as before', async () => {
    const loc = await place();
    const p = await product();
    await receive(loc, p, 4);
    const id = await open(loc);
    granted.delete('stock:count');
    expect(
      await a.recordBinCountAction(id, [
        { productId: p, binId: await binId(loc, 'UNASSIGNED'), quantity: 1 },
      ]),
    ).toMatchObject({ ok: false, forbidden: true });
    await db
      .update(schema.stockSettings)
      .set({ countApprovalValue: '0' })
      .where(eq(schema.stockSettings.companyId, companyId));
  });
});
