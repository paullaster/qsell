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
 * Warehouse job lists against a real database: put-away from the receiving bin, picks that hold stock, short picks, confirmations sent twice
 * and at once, cancelling, and the stock leaving from exactly the bins that were picked.
 *   TEST_DATABASE_URL=postgres://... pnpm test
 */
const url = process.env.TEST_DATABASE_URL;
if (has(url)) process.env.DATABASE_URL = url;

const day = (offset: number): string =>
  new Date(Date.parse(`${businessDate()}T00:00:00Z`) + offset * 86_400_000).toISOString().slice(0, 10);

describe.skipIf(!has(url))('warehouse job lists (database)', () => {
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
  const inBins = async (loc: string, productId: string) =>
    [
      ...(await db.execute<{ code: string | null; bin: string; on_hand: string }>(
        sql`SELECT l.code, b.full_code AS bin, sb.on_hand FROM stock_bin_balances sb JOIN stock_bins b ON b.id = sb.bin_id LEFT JOIN stock_lots l ON l.id = sb.lot_id WHERE sb.location_id = ${loc}::uuid AND sb.product_id = ${productId} AND sb.on_hand > 0 ORDER BY b.full_code, l.code`,
      )),
    ].map((r) => `${r.code ?? '-'}@${r.bin}:${String(Number(r.on_hand))}`);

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
  const held = async (loc: string, p: string) =>
    [...(await db.execute<{ bin: string; code: string | null; a: string }>(sql`SELECT b.full_code AS bin, l.code, sb.allocated AS a FROM stock_bin_balances sb JOIN stock_bins b ON b.id = sb.bin_id LEFT JOIN stock_lots l ON l.id = sb.lot_id WHERE sb.location_id = ${loc}::uuid AND sb.product_id = ${p} AND sb.allocated > 0 ORDER BY b.full_code, l.code`))].map((r) => `${r.code ?? '-'}@${r.bin}:${String(Number(r.a))}`);
  const findings = async (p: string) => (await c.stockBinIntegrity.check(companyId)).filter((f) => JSON.stringify(f).includes(p));
  const issue = async (loc: string, p: string, q: number, refId: string) => {
    const { givenForIssue } = await import('./pick-issue');
    const line = randomUUID();
    return await db.transaction((tx) =>
      c.stockLedger.post(tx, { companyId, productId: p, locationId: loc, type: 'sale_issue', quantity: -q, documentType: 'order', documentId: refId, documentLineId: line, actor: { type: 'job' }, binsFor: (qq) => givenForIssue(qq, { companyId, locationId: loc, refType: 'order', refId, productId: p, quantity: q }) }),
    );
  };

  describe('directed mode', () => {
    it('needs bins on and a reason, and cannot be left while a list is open', async () => {
      const off = await c.stockLocations.create(companyId, { code: code(), name: 'No bins', kind: 'warehouse' });
      expect(await fail(actions.binSetDirectedAction(off.id, true, 'x'))).toMatch(/bins on first/i);
      const loc = await place(false);
      expect(await fail(actions.binSetDirectedAction(loc, true, ''))).toMatch(/why/i);
      ok(await actions.binSetDirectedAction(loc, true, 'Lists'));
      const p = await product({ tracking: 'none' });
      await post(loc, p, 'receipt', 4);
      const made = await tasks().createPutAwayList(companyId, loc, 'u1');
      expect(made?.tasks).toBeGreaterThan(0);
      expect(await fail(actions.binSetDirectedAction(loc, false, 'Back'))).toMatch(/open job list/i);
      expect(await fail(actions.binWindDownAction(loc, 'Stop'))).toMatch(/directed|open job list/i);
      await tasks().cancel(companyId, 'u1', made?.id ?? '', 'Not needed');
      ok(await actions.binSetDirectedAction(loc, false, 'Back'));
    });
  });

  describe('put-away', () => {
    it('leaves arriving goods in the receiving bin, lists where each goes, and does not list them twice', async () => {
      const loc = await place();
      const p = await product({ tracking: 'none' });
      await post(loc, p, 'receipt', 10);
      expect(await inBins(loc, p)).toEqual(['-@R-1:10']);
      const made = await tasks().createPutAwayList(companyId, loc, 'u1');
      expect(made).not.toBeNull();
      expect(await tasks().createPutAwayList(companyId, loc, 'u1')).toBeNull();
      const list = await tasks().get(companyId, made?.id ?? '');
      expect(list.kind).toBe('put_away');
      expect(list.number).toMatch(/^PUT-/);
      expect(list.tasks.every((t) => t.fromBinCode === 'R-1' && t.trace !== '')).toBe(true);
      for (const t of list.tasks) await tasks().confirm(companyId, 'u1', { taskId: t.id });
      const done = await tasks().get(companyId, list.id);
      expect(done.state).toBe('done');
      expect(await inBins(loc, p)).not.toContain('-@R-1:10');
      expect(await findings(p)).toEqual([]);
    });

    it('asks why when the goods go to a bin other than the one suggested, and why when less is moved', async () => {
      const loc = await place();
      const p = await product({ tracking: 'none' });
      await post(loc, p, 'receipt', 6);
      const made = await tasks().createPutAwayList(companyId, loc, 'u1');
      const job = (await tasks().get(companyId, made?.id ?? '')).tasks[0];
      const other = (await binId(loc, 'A-3')) === job?.toBinId ? await binId(loc, 'A-2') : await binId(loc, 'A-3');
      await expect(tasks().confirm(companyId, 'u1', { taskId: job?.id ?? '', toBinId: other })).rejects.toThrow(/different bin/i);
      await expect(tasks().confirm(companyId, 'u1', { taskId: job?.id ?? '', quantity: 1 })).rejects.toThrow(/why less/i);
      await tasks().confirm(companyId, 'u1', { taskId: job?.id ?? '', toBinId: other, overrideReason: 'closer' });
      const after = await tasks().get(companyId, made?.id ?? '');
      expect(after.tasks[0]).toMatchObject({ state: 'done', overrideReason: 'closer' });
    });

    it('is done once only: the second of two people confirming the same job is told who did it', async () => {
      const loc = await place();
      const p = await product({ tracking: 'none' });
      await post(loc, p, 'receipt', 3);
      const made = await tasks().createPutAwayList(companyId, loc, 'u1');
      const job = (await tasks().get(companyId, made?.id ?? '')).tasks[0];
      const results = await Promise.allSettled([tasks().confirm(companyId, 'anna', { taskId: job?.id ?? '' }), tasks().confirm(companyId, 'ben', { taskId: job?.id ?? '' })]);
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      const rejected = results.find((r): r is PromiseRejectedResult => r.status === 'rejected');
      expect(String(rejected?.reason)).toMatch(/already done by (anna|ben)/);
    });

    it('does nothing twice when the phone sends the same confirmation again', async () => {
      const loc = await place();
      const p = await product({ tracking: 'none' });
      await post(loc, p, 'receipt', 5);
      const made = await tasks().createPutAwayList(companyId, loc, 'u1');
      const jobs = (await tasks().get(companyId, made?.id ?? '')).tasks;
      const first = await tasks().confirm(companyId, 'u1', { taskId: jobs[0]?.id ?? '', clientKey: 'phone-key-1', deviceTime: '2026-12-13T10:00:00Z' });
      const again = await tasks().confirm(companyId, 'u1', { taskId: jobs[0]?.id ?? '', clientKey: 'phone-key-1' });
      expect(first.replay).toBe(false);
      expect(again.replay).toBe(true);
      if (jobs[1] !== undefined) await expect(tasks().confirm(companyId, 'u1', { taskId: jobs[1].id, clientKey: 'phone-key-1' })).rejects.toThrow(/already used/i);
    });
  });

  describe('picking', () => {
    const stock = async () => {
      const loc = await place(false);
      const p = await product();
      await post(loc, p, 'receipt', 5, { code: 'FAR', expiresOn: day(120) });
      await post(loc, p, 'receipt', 5, { code: 'EARLY', expiresOn: day(20) });
      const unassigned = (await db.select().from(schema.stockBins).where(eq(schema.stockBins.fullCode, 'R-1'))).find((b) => b.locationId === loc);
      const lots = await db.select().from(schema.stockLots).where(eq(schema.stockLots.productId, p));
      for (const [code2, bin] of [['EARLY', 'A-1'], ['FAR', 'A-2']] as const)
        ok(await actions.moveBinStockAction(loc, { productId: p, fromBinId: unassigned?.id, toBinId: await binId(loc, bin), quantity: 5, lotId: lots.find((l) => l.code === code2)?.id }));
      ok(await actions.binSetDirectedAction(loc, true, 'Lists'));
      return { loc, p };
    };

    it('holds the soonest-expiry stock for the pick, walks in order, and lets the goods leave from exactly those bins', async () => {
      const { loc, p } = await stock();
      const order = `ord_${randomUUID()}`;
      const made = await tasks().createPickList(companyId, loc, 'u1', { type: 'order', id: order }, [{ productId: p, quantity: 7, lineId: 'L1' }]);
      expect(made.short).toEqual([]);
      expect(await held(loc, p)).toEqual(['EARLY@A-1:5', 'FAR@A-2:2']);
      expect(await findings(p)).toEqual([]);
      // Asking again for the same order gives back the same list and holds nothing more.
      const again = await tasks().createPickList(companyId, loc, 'u1', { type: 'order', id: order }, [{ productId: p, quantity: 7 }]);
      expect(again).toMatchObject({ existing: true, id: made.id });
      expect(await held(loc, p)).toEqual(['EARLY@A-1:5', 'FAR@A-2:2']);
      const list = await tasks().get(companyId, made.id);
      expect(list.number).toMatch(/^PCK-/);
      for (const t of list.tasks) await tasks().confirm(companyId, 'u1', { taskId: t.id });
      expect((await tasks().get(companyId, made.id)).state).toBe('done');
      // Nothing has left yet: the goods are picked and held.
      expect(await inBins(loc, p)).toEqual(['EARLY@A-1:5', 'FAR@A-2:5']);
      await issue(loc, p, 7, order);
      expect(await inBins(loc, p)).toEqual(['FAR@A-2:3']);
      expect(await held(loc, p)).toEqual([]);
      expect(await findings(p)).toEqual([]);
    });

    it('does not hold the same stock for two lists, and reports what the bins cannot cover', async () => {
      const { loc, p } = await stock();
      await tasks().createPickList(companyId, loc, 'u1', { type: 'order', id: `ord_${randomUUID()}` }, [{ productId: p, quantity: 8 }]);
      const second = await tasks().createPickList(companyId, loc, 'u1', { type: 'order', id: `ord_${randomUUID()}` }, [{ productId: p, quantity: 5 }]);
      expect(second.short).toEqual([{ productId: p, quantity: 3, forShelfLife: 0 }]);
      expect(await held(loc, p)).toEqual(['EARLY@A-1:5', 'FAR@A-2:5']);
    });

    it('finds the rest elsewhere when a picker finds a bin short, asks for a count of that bin, and lets go of the hold', async () => {
      const { loc, p } = await stock();
      // Counts work on the new stock ledger only.
      await c.stockSettings.setLedgerMode(companyId, true, { requireCleanShadow: false });
      const order = `ord_${randomUUID()}`;
      const made = await tasks().createPickList(companyId, loc, 'u1', { type: 'order', id: order }, [{ productId: p, quantity: 5 }]);
      const first = (await tasks().get(companyId, made.id)).tasks[0];
      await expect(tasks().confirm(companyId, 'u1', { taskId: first?.id ?? '', quantity: 2 })).rejects.toThrow(/why less/i);
      const r = await tasks().confirm(companyId, 'u1', { taskId: first?.id ?? '', quantity: 2, shortReason: 'not_found' });
      expect(r.followUp.moreJobs).toBe(1);
      expect(r.followUp.stillShort).toBe(0);
      expect(r.followUp.countId).not.toBeNull();
      const list = await tasks().get(companyId, made.id);
      expect(list.state).toBe('in_progress');
      expect(list.tasks.map((t) => [t.fromBinCode, t.quantity, t.state])).toEqual([['A-1', 5, 'short'], ['A-2', 3, 'open']]);
      expect(await held(loc, p)).toEqual(['EARLY@A-1:2', 'FAR@A-2:3']);
      await tasks().confirm(companyId, 'u1', { taskId: list.tasks[1]?.id ?? '' });
      const done = await tasks().get(companyId, made.id);
      expect(done.state).toBe('partly_done');
      await c.stockSettings.setLedgerMode(companyId, false);
      expect(await findings(p)).toEqual([]);
    });

    it('lets go of everything held when a list is cancelled, and refuses a confirmation on it', async () => {
      const { loc, p } = await stock();
      const made = await tasks().createPickList(companyId, loc, 'u1', { type: 'order', id: `ord_${randomUUID()}` }, [{ productId: p, quantity: 6 }]);
      const job = (await tasks().get(companyId, made.id)).tasks[0];
      await expect(tasks().cancel(companyId, 'u1', made.id, '')).rejects.toThrow(/why/i);
      await tasks().cancel(companyId, 'u1', made.id, 'Order cancelled');
      expect(await held(loc, p)).toEqual([]);
      await expect(tasks().confirm(companyId, 'u1', { taskId: job?.id ?? '' })).rejects.toThrow(/cancelled/i);
      expect(await findings(p)).toEqual([]);
    });

    it('is picked for a customer who wants a long shelf life from the batch that qualifies', async () => {
      const { loc, p } = await stock();
      const [customer] = await db.insert(schema.customers).values({ companyId, number: `TK-${randomUUID().slice(0, 8)}`, name: 'Chain', accountType: 'cash', minShelfLifeDays: 60 }).returning();
      const made = await tasks().createPickList(companyId, loc, 'u1', { type: 'order', id: `ord_${randomUUID()}` }, [{ productId: p, quantity: 4 }], { customerId: customer?.id ?? null, deliveryOn: day(0) });
      expect((await tasks().get(companyId, made.id)).tasks.map((t) => t.fromBinCode)).toEqual(['A-2']);
    });
  });

  describe('many pickers at once', () => {
    it('never holds the same stock twice and never deadlocks, with 40 lists for 3 hot products', async () => {
      const loc = await place();
      const hot = [await product({ tracking: 'none' }), await product({ tracking: 'none' }), await product({ tracking: 'none' })];
      for (const p of hot) {
        await post(loc, p, 'receipt', 60);
        const from = (await db.select().from(schema.stockBins).where(eq(schema.stockBins.fullCode, 'R-1'))).find((b) => b.locationId === loc);
        for (const bin of ['A-1', 'A-2', 'A-3']) ok(await actions.moveBinStockAction(loc, { productId: p, fromBinId: from?.id, toBinId: await binId(loc, bin), quantity: 20 }));
      }
      const results = await Promise.allSettled(
        Array.from({ length: 40 }, (_, i) =>
          tasks().createPickList(companyId, loc, `picker${String(i)}`, { type: 'order', id: `ord_${randomUUID()}` }, hot.map((p) => ({ productId: p, quantity: 5 })).slice(i % 3).concat(hot.map((p) => ({ productId: p, quantity: 1 })).slice(0, i % 2))),
        ),
      );
      // Some lists find the stock already held and are refused in words; nothing else may go wrong (no deadlock, no other error).
      const refused = results.filter((r) => r.status === 'rejected').map((r) => String((r).reason));
      expect(refused.filter((x) => !x.includes('Nothing could be held'))).toEqual([]);
      expect(results.filter((r) => r.status === 'fulfilled').length).toBeGreaterThan(5);
      for (const p of hot) {
        const [row] = [...(await db.execute<{ held: string; hand: string }>(sql`SELECT sum(allocated)::text AS held, sum(on_hand)::text AS hand FROM stock_bin_balances WHERE location_id = ${loc}::uuid AND product_id = ${p}`))];
        expect(Number(row?.held)).toBeLessThanOrEqual(Number(row?.hand));
        expect(await findings(p)).toEqual([]);
      }
    });
  });

  describe('who may do what', () => {
    it('asks for the permission of the kind of list when a job is confirmed', async () => {
      const loc = await place();
      const p = await product({ tracking: 'none' });
      await post(loc, p, 'receipt', 2);
      const made = await tasks().createPutAwayList(companyId, loc, 'u1');
      const job = (await tasks().get(companyId, made?.id ?? '')).tasks[0];
      const acts = await import('./task-actions');
      ok(await acts.confirmTaskAction(job?.id, {}));
      expect(requirePermission.mock.calls.map((x: unknown[]) => x[0])).toContain('stock:bins_putaway');
    });
  });
});
