import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq, inArray, sql } from 'drizzle-orm';
import { has } from '@/lib/values';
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
 * Track mode (slice B-1) against a real database: switching a location on for bins, stock movements split over bins, moves between
 * bins, stock that cannot be sold, and switching off again. The two ledgers must agree after every step.
 *   TEST_DATABASE_URL=postgres://... pnpm test
 */
const url = process.env.TEST_DATABASE_URL;
if (has(url)) process.env.DATABASE_URL = url;

describe.skipIf(!has(url))('bins in Track mode (database)', () => {
  let db: typeof mod_server_db_drizzle_client.drizzleDb;
  let schema: typeof mod_server_db_drizzle_schema;
  let c: ReturnType<typeof mod_server_di_container.getContainer>;
  let actions: typeof BinActions;
  let companyId: string;
  let itemType: string;
  const madeProducts: string[] = [];
  const code = () => `TK${randomUUID().slice(0, 8)}`.toUpperCase();

  const fail = async (p: Promise<{ ok: boolean; error?: string }>) => {
    const r = await p;
    return r.ok ? 'OK' : (r.error ?? '');
  };
  const ok = <T extends { ok: boolean }>(r: T): Extract<T, { ok: true }> => {
    if (!r.ok) throw new Error(JSON.stringify(r));
    return r as Extract<T, { ok: true }>;
  };
  const product = async (name = 'Rice 5kg') => {
    const id = `prod_tk_${randomUUID()}`;
    madeProducts.push(id);
    await db
      .insert(schema.products)
      .values({
        id,
        sku: `TK-${randomUUID().slice(0, 8)}`.toUpperCase(),
        stockCode: `TKS-${randomUUID().slice(0, 8)}`.toUpperCase(),
        name,
        slug: `tk-${randomUUID()}`,
        itemTypeId: itemType,
        price: '1',
        stockQuantity: 0,
      });
    return id;
  };
  const post = async (
    locationId: string,
    productId: string,
    type: 'receipt' | 'sale_issue' | 'write_off' | 'sale_return',
    quantity: number,
    line = randomUUID(),
  ) =>
    await db.transaction((tx) =>
      c.stockLedger.post(tx, {
        companyId,
        productId,
        locationId,
        type,
        quantity,
        documentType: 'test',
        documentId: line,
        documentLineId: line,
        actor: { type: 'job' },
      }),
    );
  const typeId = async (role: string) =>
    ok(await actions.binTypesAction()).data.types.find((t) => t.isSystem && t.role === role)?.id ??
    '';
  const bin = async (locationId: string, codeOf: string) => {
    const r = ok(await actions.binsPageAction(locationId, { query: codeOf })).data.rows.find(
      (b) => b.fullCode === codeOf,
    );
    if (r === undefined) throw new Error(`no bin ${codeOf}`);
    return r.id;
  };
  /** A location with bins A-1, A-2, A-3 (storage) and Q-1 (quarantine), not yet switched on. */
  const place = async () => {
    const l = await c.stockLocations.create(companyId, {
      code: code(),
      name: 'Track test place',
      kind: 'warehouse',
    });
    ok(await actions.saveBinSetupAction(l.id, { levels: ['Zone', 'Shelf'] }));
    ok(
      await actions.createBinLayoutAction(l.id, {
        patterns: ['A', '1 to 3'],
        binTypeId: await typeId('storage'),
      }),
    );
    ok(
      await actions.createBinLayoutAction(l.id, {
        patterns: ['Q', '1'],
        binTypeId: await typeId('quarantine'),
      }),
    );
    return l.id;
  };
  const goLive = async (locationId: string) => ok(await actions.binGoLiveAction(locationId));
  /** Both ledgers must agree: per product the bins add up to the location, and unavailable is what sits in bins not for sale. */
  const agree = async (locationId: string, productId: string) => {
    const [loc] = [
      ...(await db.execute<{ on_hand: string; unavailable: string }>(
        sql`SELECT sum(on_hand) AS on_hand, sum(unavailable) AS unavailable FROM stock_balances WHERE location_id = ${locationId}::uuid AND product_id = ${productId}`,
      )),
    ];
    const [bins] = [
      ...(await db.execute<{ on_hand: string; unavailable: string }>(
        sql`SELECT coalesce(sum(on_hand), 0) AS on_hand, coalesce(sum(on_hand) FILTER (WHERE unavailable), 0) AS unavailable FROM stock_bin_balances WHERE location_id = ${locationId}::uuid AND product_id = ${productId}`,
      )),
    ];
    expect(Number(bins?.on_hand)).toBe(Number(loc?.on_hand));
    expect(Number(bins?.unavailable)).toBe(Number(loc?.unavailable));
    const [moves] = [
      ...(await db.execute<{ q: string }>(
        sql`SELECT coalesce(sum(quantity), 0) AS q FROM stock_bin_movements WHERE location_id = ${locationId}::uuid AND product_id = ${productId}`,
      )),
    ];
    expect(Number(moves?.q)).toBe(Number(bins?.on_hand));
  };
  const inBins = async (locationId: string, productId: string) => {
    const rows = ok(await actions.binStockPageAction(locationId, { query: '' })).data.rows.filter(
      (r) => r.productId === productId,
    );
    return Object.fromEntries(rows.map((r) => [r.binCode, r.onHand]));
  };

  beforeAll(async () => {
    const mod = await import('@/server/di/container');
    db = (await import('@/server/db/drizzle/client')).drizzleDb;
    schema = await import('@/server/db/drizzle/schema');
    actions = await import('./bin-actions');
    c = mod.getContainer();
    companyId = (await c.companySettings.ensureSeeded()).id;
    await c.organizations.ensureDefaultOrgAndBranch(companyId, 'Track Test Co');
    await c.stockLocations.ensureDefault(companyId);
    itemType = `it_tk_${randomUUID().slice(0, 6)}`;
    await db
      .insert(schema.itemTypes)
      .values({ id: itemType, code: Math.floor(Math.random() * 1e9), name: itemType });
    requirePermission.mockResolvedValue('user-1');
  });
  afterAll(async () => {
    if (madeProducts.length > 0)
      await db.delete(schema.products).where(inArray(schema.products.id, madeProducts));
    await settleFinanceBacklog(c.finance);
  }, 120_000);
  beforeEach(() => {
    requirePermission.mockReset().mockResolvedValue('user-1');
  });

  describe('switching on', () => {
    it('puts everything the location holds in the unassigned bin, and changes no figure', async () => {
      const loc = await place();
      const p = await product();
      await post(loc, p, 'receipt', 10);
      const check = ok(await actions.binGoLiveCheckAction(loc));
      expect(check.data).toMatchObject({ blockers: [], productsWithStock: 1, bins: 4 });
      expect(await goLive(loc)).toMatchObject({ data: { placed: 1 } });
      expect(await inBins(loc, p)).toEqual({ UNASSIGNED: 10 });
      expect((await c.stockLocations.get(companyId, loc)).binMode).toBe('track');
      await agree(loc, p);
    });

    it('wants the permission for switching on', async () => {
      const loc = await place();
      requirePermission.mockClear();
      await actions.binGoLiveCheckAction(loc);
      await actions.binGoLiveAction(loc);
      expect(requirePermission.mock.calls.map((x: unknown[]) => x[0])).toEqual([
        'stock:bins_golive',
        'stock:bins_golive',
      ]);
    });

    it('says what stands in the way, in words', async () => {
      const bare = await c.stockLocations.create(companyId, {
        code: code(),
        name: 'No levels',
        kind: 'warehouse',
      });
      expect(ok(await actions.binGoLiveCheckAction(bare.id)).data.blockers).toEqual(
        expect.arrayContaining([
          expect.stringMatching(/name the levels/i),
          expect.stringMatching(/at least one bin/i),
        ]),
      );
      const loc = await place();
      await c.stockLocations.update(companyId, loc, {
        code: (await c.stockLocations.get(companyId, loc)).code,
        name: 'x',
        kind: 'warehouse',
        allowNegative: true,
      });
      expect(ok(await actions.binGoLiveCheckAction(loc)).data.blockers.join(' ')).toMatch(
        /below zero/i,
      );
      expect(await fail(actions.binGoLiveAction(loc))).toMatch(/below zero/i);
    });

    it('refuses a location whose product shows less than nothing', async () => {
      const loc = await place();
      await c.stockLocations.update(companyId, loc, {
        code: (await c.stockLocations.get(companyId, loc)).code,
        name: 'x',
        kind: 'warehouse',
        allowNegative: true,
      });
      const p = await product();
      await post(loc, p, 'sale_issue', -2);
      await c.stockLocations.update(companyId, loc, {
        code: (await c.stockLocations.get(companyId, loc)).code,
        name: 'x',
        kind: 'warehouse',
        allowNegative: false,
      });
      expect(await fail(actions.binGoLiveAction(loc))).toMatch(/less than zero/i);
    });

    it('cannot be done twice, and then forbids letting the location go below zero', async () => {
      const loc = await place();
      await goLive(loc);
      expect(await fail(actions.binGoLiveAction(loc))).toMatch(/already uses bins/i);
      await expect(
        c.stockLocations.update(companyId, loc, {
          code: (await c.stockLocations.get(companyId, loc)).code,
          name: 'x',
          kind: 'warehouse',
          allowNegative: true,
        }),
      ).rejects.toThrow(/cannot hold less than nothing/i);
    });
  });

  describe('stock movements in a location with bins', () => {
    it('puts a receipt in the default bin, then takes a sale from the bins in walking order', async () => {
      const loc = await place();
      const p = await product();
      await post(loc, p, 'receipt', 10);
      await goLive(loc);
      const a1 = await bin(loc, 'A-1');
      const a2 = await bin(loc, 'A-2');
      ok(
        await actions.moveBinStockAction(loc, {
          productId: p,
          fromBinId: await bin(loc, 'UNASSIGNED'),
          toBinId: a1,
          quantity: 4,
        }),
      );
      ok(await actions.createAssignmentAction(loc, { productId: p, binId: a2, role: 'default' }));
      expect((await post(loc, p, 'receipt', 6)).posted).toBe(true);
      expect(await inBins(loc, p)).toEqual({ UNASSIGNED: 6, 'A-1': 4, 'A-2': 6 });
      await post(loc, p, 'sale_issue', -5);
      expect(await inBins(loc, p)).toEqual({ UNASSIGNED: 6, 'A-2': 5 });
      await agree(loc, p);
    });

    it('lands a receipt in the unassigned bin when nothing says otherwise', async () => {
      const loc = await place();
      const p = await product();
      await goLive(loc);
      await post(loc, p, 'receipt', 3);
      expect(await inBins(loc, p)).toEqual({ UNASSIGNED: 3 });
      await agree(loc, p);
    });

    it('does not write twice when the same line of a document is posted again', async () => {
      const loc = await place();
      const p = await product();
      await goLive(loc);
      const line = randomUUID();
      expect((await post(loc, p, 'receipt', 3, line)).posted).toBe(true);
      expect((await post(loc, p, 'receipt', 3, line)).posted).toBe(false);
      expect(await inBins(loc, p)).toEqual({ UNASSIGNED: 3 });
      await agree(loc, p);
    });

    it('refuses a sale the bins cannot supply, and changes nothing', async () => {
      const loc = await place();
      const p = await product();
      await post(loc, p, 'receipt', 2);
      await goLive(loc);
      await expect(post(loc, p, 'sale_issue', -3)).rejects.toThrow();
      expect(await inBins(loc, p)).toEqual({ UNASSIGNED: 2 });
      await agree(loc, p);
    });

    it('lets a person choose the bin afterwards: the sale starts from the unassigned bin', async () => {
      const loc = await place();
      ok(await actions.saveBinSetupAction(loc, { levels: ['Zone', 'Shelf'], picking: 'manual' }));
      const p = await product();
      await post(loc, p, 'receipt', 5);
      await goLive(loc);
      ok(
        await actions.moveBinStockAction(loc, {
          productId: p,
          fromBinId: await bin(loc, 'UNASSIGNED'),
          toBinId: await bin(loc, 'A-1'),
          quantity: 3,
        }),
      );
      await post(loc, p, 'sale_issue', -2);
      expect(await inBins(loc, p)).toEqual({ 'A-1': 3 });
      await agree(loc, p);
    });
  });

  describe('moving between bins', () => {
    it('moves stock, records both halves, and posts nothing to the books', async () => {
      const loc = await place();
      const p = await product();
      await post(loc, p, 'receipt', 8);
      await goLive(loc);
      const before = Number(
        [
          ...(await db.execute<{ n: string }>(
            sql`SELECT count(*) AS n FROM stock_movements WHERE location_id = ${loc}::uuid`,
          )),
        ][0]?.n,
      );
      ok(
        await actions.moveBinStockAction(loc, {
          productId: p,
          fromBinId: await bin(loc, 'UNASSIGNED'),
          toBinId: await bin(loc, 'A-3'),
          quantity: 5,
          note: 'Shelf tidy',
        }),
      );
      expect(await inBins(loc, p)).toEqual({ UNASSIGNED: 3, 'A-3': 5 });
      expect(
        Number(
          [
            ...(await db.execute<{ n: string }>(
              sql`SELECT count(*) AS n FROM stock_movements WHERE location_id = ${loc}::uuid`,
            )),
          ][0]?.n,
        ),
      ).toBe(before);
      const halves = [
        ...(await db.execute<{
          kind: string;
          quantity: string;
          pair_id: string | null;
          movement_id: string | null;
        }>(
          sql`SELECT kind, quantity, pair_id, movement_id FROM stock_bin_movements WHERE location_id = ${loc}::uuid AND kind IN ('move_out','move_in')`,
        )),
      ];
      expect(halves.map((h) => [h.kind, Number(h.quantity)]).sort()).toEqual([
        ['move_in', 5],
        ['move_out', -5],
      ]);
      expect(new Set(halves.map((h) => h.pair_id)).size).toBe(1);
      expect(halves.every((h) => h.movement_id === null)).toBe(true);
      await agree(loc, p);
    });

    it('wants the move permission, and refuses more than is there, the same bin, a blocked bin and a bin where stock is not put away', async () => {
      const loc = await place();
      const p = await product();
      await post(loc, p, 'receipt', 4);
      await goLive(loc);
      const from = await bin(loc, 'UNASSIGNED');
      const to = await bin(loc, 'A-1');
      requirePermission.mockClear();
      expect(
        await fail(
          actions.moveBinStockAction(loc, {
            productId: p,
            fromBinId: from,
            toBinId: to,
            quantity: 9,
          }),
        ),
      ).toMatch(/holds 4/i);
      expect(requirePermission.mock.calls.map((x: unknown[]) => x[0])).toEqual(['stock:bins_move']);
      expect(
        await fail(
          actions.moveBinStockAction(loc, {
            productId: p,
            fromBinId: from,
            toBinId: from,
            quantity: 1,
          }),
        ),
      ).toMatch(/two different bins/i);
      expect(
        await fail(
          actions.moveBinStockAction(loc, {
            productId: p,
            fromBinId: from,
            toBinId: to,
            quantity: 0,
          }),
        ),
      ).toMatch(/above zero/i);
      const bin1 = ok(await actions.binsPageAction(loc, { query: 'A-1' })).data.rows[0];
      ok(
        await actions.updateBinAction(bin1?.id, bin1?.version, {
          blockInbound: true,
          blockOutbound: false,
          blockCount: false,
          blockReason: 'Leak',
        }),
      );
      expect(
        await fail(
          actions.moveBinStockAction(loc, {
            productId: p,
            fromBinId: from,
            toBinId: to,
            quantity: 1,
          }),
        ),
      ).toMatch(/blocked/i);
      await agree(loc, p);
    });

    it('refuses a location that is not using bins', async () => {
      const loc = await place();
      const p = await product();
      expect(
        await fail(
          actions.moveBinStockAction(loc, {
            productId: p,
            fromBinId: randomUUID(),
            toBinId: randomUUID(),
            quantity: 1,
          }),
        ),
      ).toMatch(/not using bins/i);
    });
  });

  describe('stock that cannot be sold', () => {
    it('moves into the quarantine bin, drops out of what can be sold, and cannot be sold from there', async () => {
      const loc = await place();
      const p = await product();
      await post(loc, p, 'receipt', 10);
      await goLive(loc);
      ok(
        await actions.moveBinStockAction(loc, {
          productId: p,
          fromBinId: await bin(loc, 'UNASSIGNED'),
          toBinId: await bin(loc, 'Q-1'),
          quantity: 4,
        }),
      );
      expect(
        Number(
          [
            ...(await db.execute<{ u: string }>(
              sql`SELECT sum(unavailable) AS u FROM stock_balances WHERE location_id = ${loc}::uuid AND product_id = ${p}`,
            )),
          ][0]?.u,
        ),
      ).toBe(4);
      expect((await c.stockAvailability.forProduct(p, 'ecommerce')).available).toBe(6);
      await expect(post(loc, p, 'sale_issue', -7)).rejects.toThrow();
      await post(loc, p, 'sale_issue', -6);
      expect(await inBins(loc, p)).toEqual({ 'Q-1': 4 });
      await agree(loc, p);
    });

    it('can be written off from the quarantine bin, and the unavailable figure follows', async () => {
      const loc = await place();
      const p = await product();
      await post(loc, p, 'receipt', 5);
      await goLive(loc);
      ok(
        await actions.moveBinStockAction(loc, {
          productId: p,
          fromBinId: await bin(loc, 'UNASSIGNED'),
          toBinId: await bin(loc, 'Q-1'),
          quantity: 5,
        }),
      );
      await post(loc, p, 'write_off', -2);
      expect(await inBins(loc, p)).toEqual({ 'Q-1': 3 });
      await agree(loc, p);
    });

    it('refuses a move into quarantine that would leave less to sell than orders were promised', async () => {
      const loc = await place();
      const p = await product();
      await post(loc, p, 'receipt', 10);
      await goLive(loc);
      await db
        .update(schema.stockBalances)
        .set({ reserved: 8 })
        .where(eq(schema.stockBalances.locationId, loc));
      expect(
        await fail(
          actions.moveBinStockAction(loc, {
            productId: p,
            fromBinId: await bin(loc, 'UNASSIGNED'),
            toBinId: await bin(loc, 'Q-1'),
            quantity: 5,
          }),
        ),
      ).toMatch(/promised/i);
      ok(
        await actions.moveBinStockAction(loc, {
          productId: p,
          fromBinId: await bin(loc, 'UNASSIGNED'),
          toBinId: await bin(loc, 'Q-1'),
          quantity: 2,
        }),
      );
      await agree(loc, p);
    });
  });

  describe('bins that hold stock', () => {
    it('cannot be retired, in words, and the database agrees', async () => {
      const loc = await place();
      const p = await product();
      await post(loc, p, 'receipt', 3);
      await goLive(loc);
      const a1 = await bin(loc, 'A-1');
      ok(
        await actions.moveBinStockAction(loc, {
          productId: p,
          fromBinId: await bin(loc, 'UNASSIGNED'),
          toBinId: a1,
          quantity: 3,
        }),
      );
      expect(await fail(actions.retireBinAction(a1, 'Closed'))).toMatch(/still in it/i);
      await expect(
        db
          .update(schema.stockBins)
          .set({ isActive: false, retiredAt: new Date() })
          .where(eq(schema.stockBins.id, a1)),
      ).rejects.toThrow();
      const zone = ok(await actions.binsPageAction(loc, {})).data.rows.find(
        (r) => r.fullCode === 'A',
      );
      expect(await fail(actions.retireBinAction(zone?.id, 'Closed'))).toMatch(/still in it/i);
    });

    it('cannot hold stock on a container, or in a bin of another location, or less than nothing', async () => {
      const loc = await place();
      const p = await product();
      const zone = ok(await actions.binsPageAction(loc, {})).data.rows.find(
        (r) => r.fullCode === 'A',
      );
      const other = await place();
      const foreign = await bin(other, 'A-1');
      const base = { companyId, locationId: loc, productId: p, onHand: 1 };
      await expect(
        db.insert(schema.stockBinBalances).values({ ...base, binId: zone?.id ?? '' }),
      ).rejects.toThrow();
      await expect(
        db.insert(schema.stockBinBalances).values({ ...base, binId: foreign }),
      ).rejects.toThrow();
      await expect(
        db
          .insert(schema.stockBinBalances)
          .values({ ...base, binId: await bin(loc, 'A-1'), onHand: -1 }),
      ).rejects.toThrow();
    });

    it('keeps the bin ledger append-only', async () => {
      const loc = await place();
      const p = await product();
      await post(loc, p, 'receipt', 1);
      await goLive(loc);
      await expect(
        db
          .update(schema.stockBinMovements)
          .set({ note: 'x' })
          .where(eq(schema.stockBinMovements.locationId, loc)),
      ).rejects.toThrow();
      await expect(
        db.delete(schema.stockBinMovements).where(eq(schema.stockBinMovements.locationId, loc)),
      ).rejects.toThrow();
    });
  });

  describe('switching off', () => {
    it('wants a reason, closes the bin ledger for the location, removes the bin balances and sets the figures free', async () => {
      const loc = await place();
      const p = await product();
      await post(loc, p, 'receipt', 6);
      await goLive(loc);
      ok(
        await actions.moveBinStockAction(loc, {
          productId: p,
          fromBinId: await bin(loc, 'UNASSIGNED'),
          toBinId: await bin(loc, 'Q-1'),
          quantity: 2,
        }),
      );
      expect(await fail(actions.binWindDownAction(loc, ' '))).toMatch(/say why/i);
      const done = ok(await actions.binWindDownAction(loc, 'Not needed'));
      expect(done.data.released).toBe(1);
      const l = await c.stockLocations.get(companyId, loc);
      expect(l.binMode).toBe('off');
      expect(
        Number(
          [
            ...(await db.execute<{ n: string }>(
              sql`SELECT count(*) AS n FROM stock_bin_balances WHERE location_id = ${loc}::uuid`,
            )),
          ][0]?.n,
        ),
      ).toBe(0);
      expect(
        Number(
          [
            ...(await db.execute<{ u: string }>(
              sql`SELECT coalesce(sum(unavailable), 0) AS u FROM stock_balances WHERE location_id = ${loc}::uuid`,
            )),
          ][0]?.u,
        ),
      ).toBe(0);
      const [moves] = [
        ...(await db.execute<{ q: string }>(
          sql`SELECT coalesce(sum(quantity), 0) AS q FROM stock_bin_movements WHERE location_id = ${loc}::uuid AND product_id = ${p}`,
        )),
      ];
      expect(Number(moves?.q)).toBe(0);
      await post(loc, p, 'sale_issue', -1);
      expect(await fail(actions.binWindDownAction(loc, 'Again'))).toMatch(/does not use bins/i);
    });

    it('can be switched on again, and starts from the unassigned bin', async () => {
      const loc = await place();
      const p = await product();
      await post(loc, p, 'receipt', 4);
      await goLive(loc);
      ok(await actions.binWindDownAction(loc, 'Trying it out'));
      await post(loc, p, 'receipt', 2);
      await goLive(loc);
      expect(await inBins(loc, p)).toEqual({ UNASSIGNED: 6 });
      await agree(loc, p);
    });
  });

  describe('a location with bins off', () => {
    it('is untouched: no bin rows, no bin movements, unavailable stays zero', async () => {
      const loc = await place();
      const p = await product();
      await post(loc, p, 'receipt', 5);
      await post(loc, p, 'sale_issue', -2);
      expect(
        Number(
          [
            ...(await db.execute<{ n: string }>(
              sql`SELECT count(*) AS n FROM stock_bin_movements WHERE location_id = ${loc}::uuid`,
            )),
          ][0]?.n,
        ),
      ).toBe(0);
      expect(
        Number(
          [
            ...(await db.execute<{ n: string }>(
              sql`SELECT count(*) AS n FROM stock_bin_balances WHERE location_id = ${loc}::uuid`,
            )),
          ][0]?.n,
        ),
      ).toBe(0);
      expect((await c.stockAvailability.forProduct(p, 'ecommerce')).available).toBe(3);
    });
  });
});
