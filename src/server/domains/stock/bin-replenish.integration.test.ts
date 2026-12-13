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
 * Refilling pick faces from the reserve against a real database: what makes a face due, the refill list, running it twice, and a simulated
 * day of fast selling in which the face must never run dry while the reserve has stock, and older batches must not be buried.
 *   TEST_DATABASE_URL=postgres://... pnpm test
 */
const url = process.env.TEST_DATABASE_URL;
if (has(url)) process.env.DATABASE_URL = url;

const day = (offset: number): string =>
  new Date(Date.parse(`${businessDate()}T00:00:00Z`) + offset * 86_400_000).toISOString().slice(0, 10);

describe.skipIf(!has(url))('refilling pick faces (database)', () => {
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
  const place = async (directed = true) => {
    const l = await c.stockLocations.create(companyId, { code: code(), name: 'Task test place', kind: 'warehouse' });
    ok(await actions.saveBinSetupAction(l.id, { levels: ['Zone', 'Shelf'] }));
    const types = ok(await actions.binTypesAction()).data.types;
    ok(await actions.createBinLayoutAction(l.id, { patterns: ['A', '1 to 3'], binTypeId: types.find((t) => t.isSystem && t.role === 'storage')?.id }));
    ok(await actions.createBinLayoutAction(l.id, { patterns: ['R', '1'], binTypeId: types.find((t) => t.isSystem && t.role === 'receiving')?.id }));
    ok(await actions.binGoLiveAction(l.id));
    if (directed) ok(await actions.binSetDirectedAction(l.id, true, 'Work from lists'));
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

  const tasks = () => c.stockTasks;
  const findings = async (p: string) => (await c.stockBinIntegrity.check(companyId)).filter((f) => JSON.stringify(f).includes(p));

  const setup = async () => {
    const loc = await place(false);
    const p = await product();
    await post(loc, p, 'receipt', 80, { code: 'OLD', expiresOn: day(40) });
    await post(loc, p, 'receipt', 120, { code: 'FRESH', expiresOn: day(200) });
    const from = (await db.select().from(schema.stockBins).where(eq(schema.stockBins.fullCode, 'R-1'))).find((b) => b.locationId === loc);
    const lots = await db.select().from(schema.stockLots).where(eq(schema.stockLots.productId, p));
    // OLD sits in A-2, FRESH in A-3, and the face is A-1.
    ok(await actions.moveBinStockAction(loc, { productId: p, fromBinId: from?.id, toBinId: await binId(loc, 'A-2'), quantity: 80, lotId: lots.find((l) => l.code === 'OLD')?.id }));
    ok(await actions.moveBinStockAction(loc, { productId: p, fromBinId: from?.id, toBinId: await binId(loc, 'A-3'), quantity: 120, lotId: lots.find((l) => l.code === 'FRESH')?.id }));
    ok(await actions.createAssignmentAction(loc, { productId: p, binId: await binId(loc, 'A-1'), role: 'pick_face', minQuantity: 8, maxQuantity: 20 }));
    ok(await actions.binSetDirectedAction(loc, true, 'Lists'));
    return { loc, p };
  };
  const faceOf = async (loc: string, p: string) => (await c.stockReplenishment.faces(companyId, { locationId: loc, productId: p }))[0];

  it('knows a face is due only when it is below its minimum, and brings it to the maximum, soonest expiry first', async () => {
    const { loc, p } = await setup();
    const empty = await faceOf(loc, p);
    expect(empty).toMatchObject({ onHand: 0, min: 8, max: 20, due: true });
    const r = await c.stockReplenishment.scan(companyId, 'u1', { locationId: loc });
    expect(r).toMatchObject({ faces: 1, due: 1 });
    expect(r.short).toEqual([]);
    const list = await tasks().get(companyId, r.lists[0]?.id ?? '');
    expect(list.number).toMatch(/^RPL-/);
    expect(list.tasks.map((t) => [t.fromBinCode, t.toBinCode, t.quantity, t.lotCode])).toEqual([['A-2', 'A-1', 20, 'OLD']]);
    // The refill is on its way, so a second scan makes nothing more.
    expect((await c.stockReplenishment.scan(companyId, 'u1', { locationId: loc })).lists).toEqual([]);
    await tasks().confirm(companyId, 'u1', { taskId: list.tasks[0]?.id ?? '' });
    expect(await faceOf(loc, p)).toMatchObject({ onHand: 20, due: false });
    expect(await findings(p)).toEqual([]);
  });

  it('keeps a fast seller from running dry through a day of picking, and never buries the older batch', async () => {
    const { loc, p } = await setup();
    let seed = 7;
    const next = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    const lowest: number[] = [];
    let sold = 0;
    const first = await c.stockReplenishment.scan(companyId, 'u1', { locationId: loc });
    for (const l of first.lists) for (const t of (await tasks().get(companyId, l.id)).tasks) await tasks().confirm(companyId, 'u1', { taskId: t.id });
    for (let i = 0; i < 25; i += 1) {
      const q = 1 + Math.floor(next() * 5);
      const order = `ord_${randomUUID()}`;
      // Each sale is picked from the face (the pick-face rule is the shop's choice) and leaves with its order.
      const rule = ok(await actions.saveRemovalRuleAction(null, { name: `Face ${String(i)}`, method: 'pick_face_first', conditions: { productIds: [p] } })).data;
      ok(await actions.publishRemovalRuleAction(rule.id));
      const made = await tasks().createPickList(companyId, loc, 'u1', { type: 'order', id: order }, [{ productId: p, quantity: q }]);
      for (const t of (await tasks().get(companyId, made.id)).tasks) await tasks().confirm(companyId, 'u1', { taskId: t.id });
      const { givenForIssue } = await import('./pick-issue');
      const line = randomUUID();
      await db.transaction((tx) => c.stockLedger.post(tx, { companyId, productId: p, locationId: loc, type: 'sale_issue', quantity: -q, documentType: 'order', documentId: order, documentLineId: line, actor: { type: 'job' }, binsFor: (qq) => givenForIssue(qq, { companyId, locationId: loc, refType: 'order', refId: order, productId: p, quantity: q }) }));
      sold += q;
      ok(await actions.retireRemovalRuleAction(rule.id, 'Next'));
      // The job runs; whatever refill lists are waiting (made after the pick, or by the job) are done by the loader at once.
      await c.stockReplenishment.scan(companyId, 'u1', { locationId: loc });
      for (const l of (await tasks().page(companyId, { kind: 'replenish', state: 'active', locationId: loc })).rows)
        for (const t of (await tasks().get(companyId, l.id)).tasks.filter((x) => x.state === 'open')) await tasks().confirm(companyId, 'u1', { taskId: t.id });
      const face = await faceOf(loc, p);
      lowest.push(face?.onHand ?? -1);
    }
    expect(sold).toBeGreaterThan(40);
    expect(sold).toBeLessThanOrEqual(80);
    expect(Math.min(...lowest)).toBeGreaterThan(0);
    // Older stock was used up before the newer batch was touched: the batch that expires later still has all its stock in the reserve.
    const left = [...(await db.execute<{ code: string; q: string }>(sql`SELECT l.code, sum(sb.on_hand)::text AS q FROM stock_bin_balances sb JOIN stock_lots l ON l.id = sb.lot_id WHERE sb.location_id = ${loc}::uuid AND sb.product_id = ${p} GROUP BY l.code ORDER BY l.code`))].map((r) => `${r.code}:${String(Number(r.q))}`);
    expect(left.find((x) => x.startsWith('FRESH'))).toBe('FRESH:120');
    expect(await findings(p)).toEqual([]);
  }, 180_000);

  it('says what the reserve could not supply when it runs short', async () => {
    const { loc, p } = await setup();
    await db.execute(sql`UPDATE stock_bin_balances SET on_hand = 3 WHERE location_id = ${loc}::uuid AND product_id = ${p} AND bin_id = ${await binId(loc, 'A-2')}::uuid`);
    await db.execute(sql`UPDATE stock_bin_balances SET on_hand = 2 WHERE location_id = ${loc}::uuid AND product_id = ${p} AND bin_id = ${await binId(loc, 'A-3')}::uuid`);
    const r = await c.stockReplenishment.scan(companyId, 'u1', { locationId: loc });
    expect(r.short).toEqual([{ productId: p, binCode: 'A-1', quantity: 15 }]);
  });
});
