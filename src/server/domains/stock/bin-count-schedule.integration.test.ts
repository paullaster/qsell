import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq, inArray } from 'drizzle-orm';
import { has } from '@/lib/values';
import type { LotInput } from '@/lib/lots';
import { businessDate } from '@/server/kernel/numbering/business-date';
import type * as mod_server_di_container from '@/server/di/container';
import type * as mod_server_db_drizzle_client from '@/server/db/drizzle/client';
import type * as mod_server_db_drizzle_schema from '@/server/db/drizzle/schema';
import type * as BinActions from './bin-actions';
import type * as CountActions from './count-actions';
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
 * Cycle counts against a real database: counting only the products of one sales speed, two people counting the same lines blind and having to
 * agree, and a schedule that opens the counts that are due, once each.
 *   TEST_DATABASE_URL=postgres://... pnpm test
 */
const url = process.env.TEST_DATABASE_URL;
if (has(url)) process.env.DATABASE_URL = url;

const day = (offset: number): string =>
  new Date(Date.parse(`${businessDate()}T00:00:00Z`) + offset * 86_400_000).toISOString().slice(0, 10);

describe.skipIf(!has(url))('cycle counts by bin (database)', () => {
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
  const fail = async (p: Promise<{ ok: boolean; error?: string }>) => {
    const r = await p;
    return r.ok ? 'OK' : (r.error ?? '');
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
    const l = await c.stockLocations.create(companyId, { code: code(), name: 'Count test place', kind: 'warehouse' });
    ok(await actions.saveBinSetupAction(l.id, { levels: ['Zone', 'Shelf'] }));
    const types = ok(await actions.binTypesAction()).data.types;
    ok(await actions.createBinLayoutAction(l.id, { patterns: ['A', '1 to 3'], binTypeId: types.find((t) => t.isSystem && t.role === 'storage')?.id }));
    ok(await actions.binGoLiveAction(l.id));
    return l.id;
  };
  let countActions: typeof CountActions;
  const acts = () => countActions;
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
    countActions = await import('./count-actions');
    c = mod.getContainer();
    companyId = (await c.companySettings.ensureSeeded()).id;
    await c.organizations.ensureDefaultOrgAndBranch(companyId, 'Removal Test Co');
    await c.stockLocations.ensureDefault(companyId);
    itemType = `it_rm_${randomUUID().slice(0, 6)}`;
    await db.insert(schema.itemTypes).values({ id: itemType, code: Math.floor(Math.random() * 1e9), name: itemType });
    requirePermission.mockResolvedValue('user-1');
    // Counts work on the new stock ledger only.
    await c.stockSettings.setLedgerMode(companyId, true, { requireCleanShadow: false });
  });
  afterAll(async () => {
    await c.stockSettings.setLedgerMode(companyId, false).catch(() => undefined);
    for (const id of madeProducts) await db.delete(schema.products).where(inArray(schema.products.id, [id])).catch(() => undefined);
    await settleFinanceBacklog(c.finance);
  }, 120_000);
  beforeEach(() => {
    requirePermission.mockReset().mockResolvedValue('user-1');
  });

  const stocked = async (loc: string, p: string, into: string, q: number) => {
    await post(loc, p, 'receipt', q);
    const from = (await db.select().from(schema.stockBins).where(eq(schema.stockBins.fullCode, 'UNASSIGNED'))).find((b) => b.locationId === loc);
    ok(await actions.moveBinStockAction(loc, { productId: p, fromBinId: from?.id, toBinId: await binId(loc, into), quantity: q }));
  };
  const counts = () => c.stockCounts;

  describe('by sales speed', () => {
    it('lists only the products of the speed asked for', async () => {
      const loc = await place();
      const fast = await product({ tracking: 'none', velocityClass: 'A' });
      const slow = await product({ tracking: 'none', velocityClass: 'C' });
      await stocked(loc, fast, 'A-1', 5);
      await stocked(loc, slow, 'A-2', 5);
      const made = await counts().open(companyId, { id: 'u1' }, { locationId: loc, mode: 'bin', velocityClass: 'A' });
      const view = await counts().get(companyId, made.id);
      expect(view.lines.map((l) => l.line.productId)).toEqual([fast]);
      await expect(counts().open(companyId, { id: 'u1' }, { locationId: loc, mode: 'bin', velocityClass: 'Z' })).rejects.toThrow(/A, B or C/);
    });
  });

  describe('two people', () => {
    const entry = (p: string, bin: string, q: number) => [{ productId: p, binId: bin, lotCode: null, expiresOn: null, quantity: q }];
    it('keeps each figure from the other counter, refuses the same person twice, and needs the two to agree', async () => {
      const loc = await place();
      const p = await product({ tracking: 'none' });
      await stocked(loc, p, 'A-1', 6);
      const bin = await binId(loc, 'A-1');
      const made = await counts().open(companyId, { id: 'anna' }, { locationId: loc, mode: 'bin', blind: true, twoPerson: true });
      await counts().recordBins(companyId, { id: 'anna' }, made.id, entry(p, bin, 6));
      await expect(counts().recordSecond(companyId, { id: 'anna' }, made.id, entry(p, bin, 6))).rejects.toThrow(/first. The second count has to be someone else/);
      await counts().recordSecond(companyId, { id: 'ben' }, made.id, entry(p, bin, 5));
      await expect(counts().recordBins(companyId, { id: 'ben' }, made.id, entry(p, bin, 5))).rejects.toThrow(/second person/);
      // Each sees only their own figure while it is being counted.
      const asBen = await counts().get(companyId, made.id, { viewerId: 'ben' });
      expect(asBen.lines[0]?.line).toMatchObject({ countedQuantity: null, secondQuantity: 5 });
      const asAnna = await counts().get(companyId, made.id, { viewerId: 'anna' });
      expect(asAnna.lines[0]?.line).toMatchObject({ countedQuantity: 6, secondQuantity: null });
      // They differ, so it cannot be handed in.
      await expect(counts().submit(companyId, { id: 'anna' }, made.id)).rejects.toThrow(/1 line where the two counts differ/);
      await counts().recordSecond(companyId, { id: 'ben' }, made.id, entry(p, bin, 6));
      await counts().submit(companyId, { id: 'anna' }, made.id);
      expect((await counts().get(companyId, made.id)).document.state).toBe('counted');
    });

    it('is not handed in while a line has been counted by one person only', async () => {
      const loc = await place();
      const p = await product({ tracking: 'none' });
      await stocked(loc, p, 'A-1', 3);
      const made = await counts().open(companyId, { id: 'anna' }, { locationId: loc, mode: 'bin', twoPerson: true });
      await counts().recordBins(companyId, { id: 'anna' }, made.id, entry(p, await binId(loc, 'A-1'), 3));
      await expect(counts().submit(companyId, { id: 'anna' }, made.id)).rejects.toThrow(/counted by one person only/);
    });
  });

  describe('a schedule', () => {
    it('opens a count when it is due, not again while that count is open, and counts the next day from today', async () => {
      const loc = await place();
      const p = await product({ tracking: 'none' });
      await stocked(loc, p, 'A-1', 4);
      const today = businessDate();
      const sched = ok(await acts().saveCountScheduleAction(loc, null, { name: 'Weekly', everyDays: 7, nextDueOn: today, blind: true, twoPerson: true })).data;
      expect(await fail(acts().saveCountScheduleAction(loc, null, { name: 'x', everyDays: 0 }))).toMatch(/1 to 366/);
      const first = await c.stockCountSchedules.runDue(companyId, 'job', today);
      expect(first.opened).toHaveLength(1);
      expect(first.opened[0]?.schedule).toBe('Weekly');
      const [after] = (await c.stockCountSchedules.list(companyId, loc)).filter((s) => s.id === sched.id);
      expect(after).toMatchObject({ lastRunOn: today, nextDueOn: day(7), twoPerson: true });
      // Brought forward by hand: the count it made is still open, so nothing more is opened.
      await db.update(schema.stockCountSchedules).set({ nextDueOn: today }).where(eq(schema.stockCountSchedules.id, sched.id));
      const second = await c.stockCountSchedules.runDue(companyId, 'job', today);
      expect(second).toMatchObject({ opened: [], skipped: 1 });
      const made = (await db.select().from(schema.stockDocuments).where(eq(schema.stockDocuments.sourceId, sched.id)))[0];
      expect(made).toMatchObject({ twoPerson: true, blind: true, sourceType: 'count_schedule' });
    });

    it('tries again tomorrow and says why when a part has nothing to count', async () => {
      const loc = await place();
      const today = businessDate();
      ok(await acts().saveCountScheduleAction(loc, null, { name: 'Empty shelf', everyDays: 30, nextDueOn: today }));
      const r = await c.stockCountSchedules.runDue(companyId, 'job', today);
      expect(r.opened).toEqual([]);
      expect(r.failed).toHaveLength(1);
      const [s] = await c.stockCountSchedules.list(companyId, loc);
      expect(s?.nextDueOn).toBe(day(1));
    });

    it('can be switched off, and an off schedule is never opened', async () => {
      const loc = await place();
      const p = await product({ tracking: 'none' });
      await stocked(loc, p, 'A-2', 2);
      const sched = ok(await acts().saveCountScheduleAction(loc, null, { name: 'Off', everyDays: 7, nextDueOn: businessDate() })).data;
      ok(await acts().setCountScheduleActiveAction(sched.id, false));
      expect((await c.stockCountSchedules.runDue(companyId, 'job')).opened.filter((o) => o.schedule === 'Off')).toEqual([]);
    });
  });
});
