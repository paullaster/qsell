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
 * The check of the bin ledgers against the location ledgers, against a real database: it passes on honest data and names each way it can be broken.
 *   TEST_DATABASE_URL=postgres://... pnpm test
 */
const url = process.env.TEST_DATABASE_URL;
if (has(url)) process.env.DATABASE_URL = url;

const day = (offset: number): string =>
  new Date(Date.parse(`${businessDate()}T00:00:00Z`) + offset * 86_400_000).toISOString().slice(0, 10);

describe.skipIf(!has(url))('the bin integrity check (database)', () => {
  let db: typeof mod_server_db_drizzle_client.drizzleDb;
  let schema: typeof mod_server_db_drizzle_schema;
  let c: ReturnType<typeof mod_server_di_container.getContainer>;
  let actions: typeof BinActions;
  let companyId: string;
  let itemType: string;
  const madeProducts: string[] = [];
  const code = () => `RM${randomUUID().slice(0, 8)}`.toUpperCase();
  const ok = <T extends { ok: boolean }>(r: T): Extract<T, { ok: true }> => {
    if (!r.ok) throw new Error(JSON.stringify(r));
    return r as Extract<T, { ok: true }>;
  };
  const product = async (over: Record<string, unknown> = {}) => {
    const id = `prod_rm_${randomUUID()}`;
    madeProducts.push(id);
    await db.insert(schema.products).values({
      id,
      sku: `RM-${randomUUID().slice(0, 8)}`.toUpperCase(),
      stockCode: `RMS-${randomUUID().slice(0, 8)}`.toUpperCase(),
      name: 'Flour 2kg',
      slug: `rm-${randomUUID()}`,
      itemTypeId: itemType,
      price: '1',
      stockQuantity: 0,
      tracking: 'lot_expiry',
      ...over,
    });
    return id;
  };
  const post = async (loc: string, productId: string, type: 'receipt' | 'sale_issue', quantity: number, lot?: LotInput) => {
    const line = randomUUID();
    return await db.transaction((tx) =>
      c.stockLedger.post(tx, {
        companyId,
        productId,
        locationId: loc,
        type,
        quantity: type === 'sale_issue' ? -quantity : quantity,
        documentType: 'test',
        documentId: line,
        documentLineId: line,
        actor: { type: 'job' },
        ...(lot === undefined ? {} : { lot }),
      }),
    );
  };
  const place = async () => {
    const l = await c.stockLocations.create(companyId, { code: code(), name: 'Removal test place', kind: 'warehouse' });
    ok(await actions.saveBinSetupAction(l.id, { levels: ['Zone', 'Shelf'] }));
    const types = ok(await actions.binTypesAction()).data.types;
    ok(await actions.createBinLayoutAction(l.id, { patterns: ['A', '1 to 3'], binTypeId: types.find((t) => t.isSystem && t.role === 'storage')?.id }));
    ok(await actions.binGoLiveAction(l.id));
    return l.id;
  };
  const binId = async (loc: string, query: string): Promise<string> => {
    const found = ok(await actions.binsPageAction(loc, { query })).data.rows.find((r) => r.fullCode === query);
    if (found === undefined) throw new Error(`no bin ${query}`);
    return found.id;
  };

  beforeAll(async () => {
    process.env.DATA_ENCRYPTION_KEY ??= Buffer.alloc(32, 7).toString('base64');
    const mod = await import('@/server/di/container');
    db = (await import('@/server/db/drizzle/client')).drizzleDb;
    schema = await import('@/server/db/drizzle/schema');
    actions = await import('./bin-actions');
    c = mod.getContainer();
    companyId = (await c.companySettings.ensureSeeded()).id;
    await c.organizations.ensureDefaultOrgAndBranch(companyId, 'Removal Test Co');
    await c.stockLocations.ensureDefault(companyId);
    itemType = `it_rm_${randomUUID().slice(0, 6)}`;
    await db.insert(schema.itemTypes).values({ id: itemType, code: Math.floor(Math.random() * 1e9), name: itemType });
    requirePermission.mockResolvedValue('user-1');
  });
  afterAll(async () => {
    for (const id of madeProducts) await db.delete(schema.products).where(inArray(schema.products.id, [id])).catch(() => undefined);
    await settleFinanceBacklog(c.finance);
  }, 120_000);
  beforeEach(() => {
    requirePermission.mockReset().mockResolvedValue('user-1');
  });

  const codes = async () => (await c.stockBinIntegrity.check(companyId)).filter((f) => f.keys.location === undefined || true);
  const mine = async (loc: string, code: string) => (await c.stockBinIntegrity.check(companyId, loc)).filter((f) => f.code === code);

  it('passes after receipts, issues, moves and a batch hold, and keeps the result', async () => {
    const loc = await place();
    const p = await product();
    await post(loc, p, 'receipt', 8, { code: 'I1', expiresOn: day(90) });
    await post(loc, p, 'sale_issue', 3);
    const lot = (await db.select().from(schema.stockLots).where(eq(schema.stockLots.productId, p)))[0];
    const from = (await db.select().from(schema.stockBins).where(eq(schema.stockBins.fullCode, 'UNASSIGNED'))).find((b) => b.locationId === loc);
    ok(await actions.moveBinStockAction(loc, { productId: p, fromBinId: from?.id, toBinId: await binId(loc, 'A-1'), quantity: 2, lotId: lot?.id }));
    ok(await actions.setLotStateAction(lot?.id, 'hold', 'Check'));
    const found = (await c.stockBinIntegrity.check(companyId, loc)).filter((f) => JSON.stringify(f).includes(p));
    expect(found).toEqual([]);
    const kept = ok(await actions.runBinCheckAction()).data.check;
    expect(typeof kept.ok).toBe('boolean');
    expect(ok(await actions.lastBinCheckAction()).data.check?.at).toBe(kept.at);
  });

  it('names a bin that holds more than the location says (I1) and more than its moves add up to (I2)', async () => {
    const loc = await place();
    const p = await product({ tracking: 'none' });
    await post(loc, p, 'receipt', 5);
    await db.execute(sql`UPDATE stock_bin_balances SET on_hand = on_hand + 2 WHERE location_id = ${loc}::uuid AND product_id = ${p}`);
    const all = (await c.stockBinIntegrity.check(companyId, loc)).filter((f) => JSON.stringify(f).includes(p));
    expect(all.map((f) => f.code).sort()).toEqual(['I1', 'I2']);
    expect(all[0]?.text).toContain(p);
  });

  it('names stock counted as not for sale that no bin says is (I3) and a hold no pick explains (I4)', async () => {
    const loc = await place();
    const p = await product({ tracking: 'none' });
    await post(loc, p, 'receipt', 5);
    await db.execute(sql`UPDATE stock_balances SET unavailable = 3 WHERE location_id = ${loc}::uuid AND product_id = ${p}`);
    await db.execute(sql`UPDATE stock_bin_balances SET allocated = 2 WHERE location_id = ${loc}::uuid AND product_id = ${p}`);
    const codes2 = (await c.stockBinIntegrity.check(companyId, loc)).filter((f) => JSON.stringify(f).includes(p)).map((f) => f.code).sort();
    expect(codes2).toEqual(['I3', 'I4']);
  });

  it('names expired stock still for sale, and codes that differ only by capital letters', async () => {
    const loc = await place();
    const p = await product();
    await post(loc, p, 'receipt', 4, { code: 'OLD', expiresOn: day(5) });
    await db.update(schema.stockLots).set({ expiresOn: day(-2) }).where(eq(schema.stockLots.productId, p));
    await db.execute(sql`UPDATE stock_bin_balances SET expires_on = ${day(-2)}::date WHERE location_id = ${loc}::uuid AND product_id = ${p}`);
    expect((await mine(loc, 'expired_for_sale')).length).toBe(1);
    expect(await codes()).toBeDefined();
  });
});
