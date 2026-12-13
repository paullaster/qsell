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
 * The warehouse reports against a real database, each proved against the ledgers it reads: stock by bin adds up to the locations' stock, expiring
 * stock is worth its cost, and the trace of a batch accounts for every unit.
 *   TEST_DATABASE_URL=postgres://... pnpm test
 */
const url = process.env.TEST_DATABASE_URL;
if (has(url)) process.env.DATABASE_URL = url;

const day = (offset: number): string =>
  new Date(Date.parse(`${businessDate()}T00:00:00Z`) + offset * 86_400_000).toISOString().slice(0, 10);

describe.skipIf(!has(url))('the warehouse reports (database)', () => {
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

  const stocked = async (loc: string, p: string, into: string, q: number, lot?: LotInput) => {
    await post(loc, p, 'receipt', q, lot);
    const from = (await db.select().from(schema.stockBins).where(eq(schema.stockBins.fullCode, 'UNASSIGNED'))).find((b) => b.locationId === loc);
    const lotRow = lot === undefined ? undefined : (await db.select().from(schema.stockLots).where(eq(schema.stockLots.productId, p))).find((l) => l.code === lot.code);
    ok(await actions.moveBinStockAction(loc, { productId: p, fromBinId: from?.id, toBinId: await binId(loc, into), quantity: q, ...(lotRow === undefined ? {} : { lotId: lotRow.id }) }));
  };
  const report = async (code: Parameters<typeof c.stockBinReports.run>[1], params: Parameters<typeof c.stockBinReports.run>[2] = {}) => await c.stockBinReports.run(companyId, code, params);
  const onHandAt = async (loc: string) => Number([...(await db.execute<{ q: string }>(sql`SELECT coalesce(sum(on_hand), 0)::text AS q FROM stock_balances WHERE location_id = ${loc}::uuid`))][0]?.q);

  it('stock by bin adds up to what the location holds, by bin, by zone and by class', async () => {
    const loc = await place();
    const a = await product({ tracking: 'none', name: 'Sugar' });
    const b = await product({ tracking: 'lot_expiry', name: 'Milk' });
    await stocked(loc, a, 'A-1', 12);
    await stocked(loc, b, 'A-2', 7, { code: 'M1', expiresOn: day(20) });
    await post(loc, a, 'receipt', 3);
    for (const group of ['bin', 'zone', 'class'] as const) {
      const r = await report('stock_by_bin', { locationId: loc, group });
      expect(r.totals?.on_hand).toBe(await onHandAt(loc));
    }
    const byBin = await report('stock_by_bin', { locationId: loc });
    expect(byBin.rows.map((x) => [x.bin, x.product, x.on_hand])).toEqual([['A-1', 'Sugar', 12], ['A-2', 'Milk', 7], ['Unassigned', 'Sugar', 3]]);
    expect(byBin.rows.find((x) => x.product === 'Milk')?.batch).toBe('M1');
  });

  it('expiry ageing puts each batch in its band and values the soon and the expired at cost', async () => {
    const loc = await place();
    const cat = `cat_rp_${randomUUID().slice(0, 6)}`;
    await db.insert(schema.categories).values({ id: cat, name: `Dairy ${cat}`, slug: cat });
    const p = await product({ name: 'Yoghurt', categoryId: cat, costPrice: '10' });
    await stocked(loc, p, 'A-1', 5, { code: 'EXPIRED1', expiresOn: day(-3) });
    await stocked(loc, p, 'A-2', 4, { code: 'EARLY1', expiresOn: day(10) });
    await stocked(loc, p, 'A-3', 6, { code: 'LATER1', expiresOn: day(200) });
    const r = await report('expiry_ageing', { locationId: loc });
    const row = r.rows.find((x) => String(x.category).startsWith('Dairy'));
    expect(row).toMatchObject({ expired: 5, d30: 4, later: 6, none: 0, at_risk: 90 });
  });

  it('bin utilisation counts empty bins and bins over their capacity', async () => {
    const loc = await place();
    const p = await product({ tracking: 'none' });
    await db.update(schema.stockBins).set({ capacityUnits: 5 }).where(eq(schema.stockBins.id, await binId(loc, 'A-1')));
    await stocked(loc, p, 'A-1', 9);
    const r = await report('bin_utilisation', { locationId: loc });
    expect(r.rows[0]).toMatchObject({ zone: 'A', bins: 3, empty: 2, used: 9, capacity: 5, over: 1 });
  });

  it('traces a batch from its receipt to its issue and to where the rest is now, and the units add up', async () => {
    const loc = await place();
    const p = await product({ name: 'Juice' });
    await stocked(loc, p, 'A-1', 10, { code: 'JUICE9', expiresOn: day(90) });
    await db.transaction((tx) => c.stockLedger.post(tx, { companyId, productId: p, locationId: loc, type: 'sale_issue', quantity: -4, documentType: 'order', documentId: 'ord_trace', documentLineId: 'l1', actor: { type: 'job' } }));
    const r = await report('lot_trace', { lotCode: 'jUiCe9' });
    expect(r.rows.map((x) => x.what)).toEqual(['Received', 'Moved out of', 'Moved into', 'Left']);
    expect(r.totals).toMatchObject({ when: 'Received', what: '10', bin: 'Left', quantity: 4, document: 'Held now', customer: '6' });
    expect(r.notes.join(' ')).toContain('Held now: A-1 6');
    await expect(report('lot_trace', { lotCode: 'NOPE' })).rejects.toThrow(/No batch/);
    await expect(report('lot_trace', {})).rejects.toThrow(/batch number/);
  });

  it('count accuracy and shrinkage come from the counts that were posted', async () => {
    const loc = await place();
    const p = await product({ tracking: 'none', costPrice: '20' });
    await stocked(loc, p, 'A-1', 10);
    const bin = await binId(loc, 'A-1');
    const made = await c.stockCounts.open(companyId, { id: 'anna' }, { locationId: loc, mode: 'bin' });
    await c.stockCounts.recordBins(companyId, { id: 'anna' }, made.id, [{ productId: p, binId: bin, lotCode: null, expiresOn: null, quantity: 8 }]);
    await c.stockCounts.submit(companyId, { id: 'anna' }, made.id);
    await c.stockCounts.approve(companyId, { id: 'ben' }, made.id);
    await c.stockCounts.post(companyId, { id: 'ben' }, made.id);
    const acc = await report('count_accuracy', { locationId: loc });
    expect(acc.rows.find((x) => x.name === 'A-1')).toMatchObject({ lines: 1, with_difference: 1, accuracy_pct: 0, net: -2, absolute: 2 });
    const shr = await report('shrinkage', { locationId: loc });
    expect(shr.rows[0]).toMatchObject({ bin: 'A-1', because: 'A count found less', units: 2, value: 40 });
    expect(shr.totals?.value).toBe(40);
  });

  it('put-away and pick performance count the jobs people confirmed', async () => {
    const loc = await place();
    const p = await product({ tracking: 'none' });
    await post(loc, p, 'receipt', 6);
    ok(await actions.binSetDirectedAction(loc, true, 'Lists'));
    const put = await c.stockTasks.createPutAwayList(companyId, loc, 'u1');
    for (const t of (await c.stockTasks.get(companyId, put?.id ?? '')).tasks) await c.stockTasks.confirm(companyId, 'anna', { taskId: t.id });
    const pick = await c.stockTasks.createPickList(companyId, loc, 'u1', { type: 'order', id: `ord_${randomUUID()}` }, [{ productId: p, quantity: 4 }]);
    for (const t of (await c.stockTasks.get(companyId, pick.id)).tasks) await c.stockTasks.confirm(companyId, 'ben', { taskId: t.id, quantity: 1, shortReason: 'not_found' });
    const pa = await report('put_away_performance', { locationId: loc });
    expect(pa.rows[0]).toMatchObject({ person: 'anna', other_bin: 0 });
    expect(Number(pa.rows[0]?.jobs)).toBeGreaterThan(0);
    const pk = await report('pick_performance', { locationId: loc });
    expect(pk.rows[0]).toMatchObject({ person: 'ben', short_lines: pk.rows[0]?.lines });
  });

  it('slotting says so when nothing was picked, and every report can be made as a CSV file', async () => {
    const loc = await place();
    const sl = await report('slotting', { locationId: loc });
    expect(sl.rows).toEqual([]);
    expect(sl.notes.join(' ')).toMatch(/Nothing was picked/);
    const csv = ok(await actions.binReportCsvAction('stock_by_bin', { locationId: loc })).data;
    expect(csv.filename).toBe('stock-by-bin.csv');
    expect(csv.content.charCodeAt(0)).toBe(0xfeff);
    expect(csv.content).toContain('Product');
    expect(await fail(actions.binReportAction('nonsense', {}))).toMatch(/could not be found/);
    expect(await fail(actions.binReportAction('stock_by_bin', { locationId: 'nope' }))).toMatch(/could not be found/);
    expect(await fail(actions.binReportAction('pick_performance', { from: '2026-12-10', to: '2026-12-01' }))).toMatch(/after the last/);
  });

  it('lists the goods put in another bin, with who and why, and the bin ledger nets to what the location holds', async () => {
    const loc = await place();
    const p = await product({ tracking: 'none', name: 'Rice' });
    await post(loc, p, 'receipt', 8);
    ok(await actions.binSetDirectedAction(loc, true, 'Lists'));
    const put = await c.stockTasks.createPutAwayList(companyId, loc, 'u1');
    const job = (await c.stockTasks.get(companyId, put?.id ?? '')).tasks[0];
    const other = (await binId(loc, 'A-3')) === job?.toBinId ? await binId(loc, 'A-2') : await binId(loc, 'A-3');
    await c.stockTasks.confirm(companyId, 'anna', { taskId: job?.id ?? '', toBinId: other, overrideReason: 'bin_full' });
    const ov = await report('putaway_overrides', { locationId: loc });
    expect(ov.rows).toHaveLength(1);
    expect(ov.rows[0]).toMatchObject({ person: 'anna', product: 'Rice', because: 'The bin is full' });
    const ledger = await report('bin_ledger', { locationId: loc });
    expect(ledger.totals?.quantity).toBe(await onHandAt(loc));
    expect(ledger.rows.length).toBeGreaterThan(1);
    const csv = ok(await actions.binReportCsvAction('bin_ledger', { locationId: loc })).data;
    expect(csv.content.split('\r\n').length).toBeGreaterThan(3);
  });

  it('works out sales speed from sale lines, keeps a class someone chose unless told to overwrite', async () => {
    const loc = await place();
    const fast = await product({ tracking: 'none', name: 'Fast' });
    const mid = await product({ tracking: 'none', name: 'Mid', velocityClass: 'C' });
    const slow = await product({ tracking: 'none', name: 'Slow' });
    for (const p of [fast, mid, slow]) await post(loc, p, 'receipt', 100);
    for (let i = 0; i < 30; i += 1) await post(loc, fast, 'sale_issue', 1);
    for (let i = 0; i < 3; i += 1) await post(loc, mid, 'sale_issue', 1);
    await post(loc, slow, 'sale_issue', 1);
    expect(await fail(actions.velocityPreviewAction(3))).toMatch(/7 to 730/);
    const preview = ok(await actions.velocityPreviewAction(30)).data;
    expect(preview.products).toBeGreaterThanOrEqual(3);
    const first = ok(await actions.velocityApplyAction(30, false)).data;
    expect(first.set).toBeGreaterThanOrEqual(2);
    const classes = async () => Object.fromEntries((await db.select({ id: schema.products.id, v: schema.products.velocityClass }).from(schema.products).where(inArray(schema.products.id, [fast, mid, slow]))).map((r) => [r.id, r.v]));
    expect((await classes())[fast]).toBe('A');
    expect((await classes())[mid]).toBe('C');
    ok(await actions.velocityApplyAction(30, true));
    expect((await classes())[mid]).not.toBeNull();
  });

  it('lists stock that cannot be sold with the reason, and what it is worth', async () => {
    const loc = await place();
    const p = await product({ tracking: 'lot_expiry', name: 'Yoghurt', costPrice: '10' });
    await stocked(loc, p, 'A-1', 8, { code: 'Y1', expiresOn: day(30) });
    await stocked(loc, p, 'A-2', 6, { code: 'Y2', expiresOn: day(60) });
    const lots = await db.select().from(schema.stockLots).where(eq(schema.stockLots.productId, p));
    const y2 = lots.find((l) => l.code === 'Y2');
    ok(await actions.setLotStateAction(y2?.id ?? '', 'hold', 'Checking a complaint'));
    const found = await report('unsellable_stock', { locationId: loc });
    expect(found.rows).toEqual([expect.objectContaining({ product: 'Yoghurt', batch: 'Y2', because: 'Batch on hold', units: 6, value: 60 })]);
    expect(found.totals).toMatchObject({ units: 6, value: 60 });
  });

  it('lists stock in bins that nobody has moved for a long time, and leaves out the receiving and unassigned bins', async () => {
    const loc = await place();
    const old = await product({ tracking: 'none', name: 'Old tins', costPrice: '5' });
    const fresh = await product({ tracking: 'none', name: 'New tins', costPrice: '5' });
    await stocked(loc, old, 'A-1', 10);
    await stocked(loc, fresh, 'A-2', 4);
    await post(loc, fresh, 'receipt', 2);
    await db.execute(sql`UPDATE stock_bin_balances SET last_moved_at = now() - interval '200 days' WHERE location_id = ${loc}::uuid AND product_id = ${old}`);
    const r = await report('idle_stock', { locationId: loc, group: '90' });
    expect(r.rows).toEqual([expect.objectContaining({ product: 'Old tins', bin: 'A-1', on_hand: 10, value: 50 })]);
    expect((await report('idle_stock', { locationId: loc, group: '365' })).rows).toEqual([]);
  });

  it('lists the warehouse job lists with how far along each is, and can show the open ones only', async () => {
    const loc = await place();
    const p = await product({ tracking: 'none', name: 'Tea cartons' });
    await post(loc, p, 'receipt', 9);
    ok(await actions.binSetDirectedAction(loc, true, 'Lists'));
    const made = await c.stockTasks.createPutAwayList(companyId, loc, 'u1');
    const r = await report('job_lists', { locationId: loc });
    expect(r.rows).toEqual([expect.objectContaining({ number: made?.number, kind: 'Put away', state: 'Waiting', jobs: made?.tasks, done: 0 })]);
    const job = (await c.stockTasks.get(companyId, made?.id ?? '')).tasks[0];
    await c.stockTasks.confirm(companyId, 'u1', { taskId: job?.id ?? '' });
    const after = await report('job_lists', { locationId: loc, group: 'open' });
    expect(after.rows.every((x) => x.state !== 'Done')).toBe(true);
  });
});
