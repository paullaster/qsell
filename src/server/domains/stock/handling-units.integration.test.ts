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
import type * as UnitActions from './handling-unit-actions';
import { settleFinanceBacklog } from './test-support';

const { requirePermission } = vi.hoisted(() => ({ requirePermission: vi.fn() }));
vi.mock('@/server/domains/access-control/guard', async (original) => ({ ...(await original<Record<string, unknown>>()), requirePermission, canPermission: () => Promise.resolve(true) }));
vi.mock('@/server/domains/finance/action-runner', () => ({ injectedDelay: () => Promise.resolve() }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

/**
 * Pallets, cases and cages against a real database: they claim only what the bin holds, move whole or not at all, are cut back when
 * stock leaves the bin another way, and never disturb another pallet in the same bin.
 *   TEST_DATABASE_URL=postgres://... pnpm test
 */
const url = process.env.TEST_DATABASE_URL;
if (has(url)) process.env.DATABASE_URL = url;

const day = (offset: number): string => new Date(Date.parse(`${businessDate()}T00:00:00Z`) + offset * 86_400_000).toISOString().slice(0, 10);

describe.skipIf(!has(url))('pallets and cases (database)', () => {
  let db: typeof mod_server_db_drizzle_client.drizzleDb;
  let schema: typeof mod_server_db_drizzle_schema;
  let c: ReturnType<typeof mod_server_di_container.getContainer>;
  let actions: typeof BinActions;
  let units: typeof UnitActions;
  let companyId: string;
  let itemType: string;
  const madeProducts: string[] = [];
  const code = () => `HU${randomUUID().slice(0, 8)}`.toUpperCase();
  const ok = <T extends { ok: boolean }>(r: T): Extract<T, { ok: true }> => {
    if (!r.ok) throw new Error(JSON.stringify(r));
    return r as Extract<T, { ok: true }>;
  };
  const refused = (r: { ok: boolean; error?: string }): string => (r.ok ? 'OK' : (r.error ?? ''));
  const product = async (over: Record<string, unknown> = {}) => {
    const id = `prod_hu_${randomUUID()}`;
    madeProducts.push(id);
    await db.insert(schema.products).values({ id, sku: `HU-${randomUUID().slice(0, 8)}`.toUpperCase(), stockCode: `HUS-${randomUUID().slice(0, 8)}`.toUpperCase(), name: 'Soda crate', slug: `hu-${randomUUID()}`, itemTypeId: itemType, price: '1', stockQuantity: 0, tracking: 'none', ...over });
    return id;
  };
  const place = async () => {
    const l = await c.stockLocations.create(companyId, { code: code(), name: 'Pallet place', kind: 'warehouse' });
    ok(await actions.saveBinSetupAction(l.id, { levels: ['Zone', 'Shelf'] }));
    const types = ok(await actions.binTypesAction()).data.types;
    ok(await actions.createBinLayoutAction(l.id, { patterns: ['A', '1 to 4'], binTypeId: types.find((t) => t.isSystem && t.role === 'storage')?.id }));
    ok(await actions.createBinLayoutAction(l.id, { patterns: ['R', '1'], binTypeId: types.find((t) => t.isSystem && t.role === 'receiving')?.id }));
    ok(await actions.binGoLiveAction(l.id));
    return l.id;
  };
  const binId = async (loc: string, query: string): Promise<string> => {
    const found = ok(await actions.binsPageAction(loc, { query })).data.rows.find((r) => r.fullCode === query);
    if (found === undefined) throw new Error(`no bin ${query}`);
    return found.id;
  };
  const post = async (loc: string, productId: string, type: 'receipt' | 'sale_issue', quantity: number, lot?: LotInput) => {
    const line = randomUUID();
    return await db.transaction((tx) => c.stockLedger.post(tx, { companyId, productId, locationId: loc, type, quantity: type === 'sale_issue' ? -quantity : quantity, documentType: 'test', documentId: line, documentLineId: line, actor: { type: 'job' }, ...(lot === undefined ? {} : { lot }) }));
  };
  /** Stock on a shelf: received, then moved out of the receiving bin. */
  const shelved = async (loc: string, p: string, shelf: string, q: number, lot?: LotInput) => {
    await post(loc, p, 'receipt', q, lot);
    const [from] = (await db.select().from(schema.stockBins).where(eq(schema.stockBins.locationId, loc))).filter((b) => b.fullCode === 'R-1');
    const lots = lot === undefined ? [] : await db.select().from(schema.stockLots).where(eq(schema.stockLots.productId, p));
    const lotId = lot === undefined ? undefined : lots.find((l) => l.code === lot.code)?.id;
    ok(await actions.moveBinStockAction(loc, { productId: p, fromBinId: from?.id, toBinId: await binId(loc, shelf), quantity: q, ...(lotId === undefined ? {} : { lotId }) }));
  };
  const inBins = async (p: string) =>
    [...(await db.execute<{ bin: string; code: string | null; q: string }>(sql`SELECT b.full_code AS bin, l.code, sb.on_hand AS q FROM stock_bin_balances sb JOIN stock_bins b ON b.id = sb.bin_id LEFT JOIN stock_lots l ON l.id = sb.lot_id WHERE sb.product_id = ${p} AND sb.on_hand > 0 ORDER BY 1, 2`))].map((r) => `${r.code ?? '-'}@${r.bin}:${String(Number(r.q))}`);
  const pallet = async (loc: string, bin: string) => {
    const made = ok(await units.createHandlingUnitAction({ locationId: loc, kind: 'pallet', binId: await binId(loc, bin) })).data;
    return made;
  };
  const view = async (id: string) => ok(await units.handlingUnitAction(id)).data;
  const findings = async (p: string) => (await c.stockBinIntegrity.check(companyId)).filter((f) => JSON.stringify(f).includes(p) || f.code === 'PALLET');

  beforeAll(async () => {
    process.env.DATA_ENCRYPTION_KEY ??= Buffer.alloc(32, 7).toString('base64');
    const mod = await import('@/server/di/container');
    db = (await import('@/server/db/drizzle/client')).drizzleDb;
    schema = await import('@/server/db/drizzle/schema');
    actions = await import('./bin-actions');
    units = await import('./handling-unit-actions');
    c = mod.getContainer();
    companyId = (await c.companySettings.ensureSeeded()).id;
    await c.organizations.ensureDefaultOrgAndBranch(companyId, 'Pallet Co');
    await c.stockLocations.ensureDefault(companyId);
    itemType = `it_hu_${randomUUID().slice(0, 6)}`;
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

  it('numbers a pallet, puts only what the bin holds on it, and never lets two pallets claim the same stock', async () => {
    const loc = await place();
    const p = await product();
    await shelved(loc, p, 'A-1', 20);
    const a = await pallet(loc, 'A-1');
    expect(a.code).toMatch(/^HU-\d{7}$/);
    ok(await units.packHandlingUnitAction(a.id, { productId: p, quantity: 12 }));
    expect(refused(await units.packHandlingUnitAction(a.id, { productId: p, quantity: 9 }))).toMatch(/Only 8 of this/);
    const b = await pallet(loc, 'A-1');
    expect(refused(await units.packHandlingUnitAction(b.id, { productId: p, quantity: 9 }))).toMatch(/Only 8 of this/);
    ok(await units.packHandlingUnitAction(b.id, { productId: p, quantity: 8 }));
    expect(refused(await units.packHandlingUnitAction(b.id, { productId: p, quantity: 1 }))).toMatch(/already on a pallet/);
    expect(ok(await units.looseStockAction(a.id)).data.rows).toEqual([]);
    expect((await view(a.id)).lines.map((l) => l.quantity)).toEqual([12]);
    expect(refused(await units.packHandlingUnitAction(a.id, { productId: p, quantity: 0 }))).toMatch(/above zero/);
    expect(refused(await units.packHandlingUnitAction(a.id, { productId: await product(), quantity: 1 }))).toMatch(/There is none of/);
    expect(await findings(p)).toEqual([]);
  });

  it('moves the whole pallet in one go: every line, the batches kept, the stock ledgers unchanged', async () => {
    const loc = await place();
    const p = await product({ tracking: 'lot_expiry' });
    const q = await product();
    await shelved(loc, p, 'A-1', 6, { code: 'EARLY', expiresOn: day(400) });
    await shelved(loc, p, 'A-1', 4, { code: 'LATE', expiresOn: day(500) });
    await shelved(loc, q, 'A-1', 5);
    const a = await pallet(loc, 'A-1');
    const lots = await db.select().from(schema.stockLots).where(eq(schema.stockLots.productId, p));
    ok(await units.packHandlingUnitAction(a.id, { productId: p, lotId: lots.find((l) => l.code === 'EARLY')?.id, quantity: 6 }));
    ok(await units.packHandlingUnitAction(a.id, { productId: p, lotId: lots.find((l) => l.code === 'LATE')?.id, quantity: 3 }));
    ok(await units.packHandlingUnitAction(a.id, { productId: q, quantity: 5 }));
    const before = await db.execute<{ q: string }>(sql`SELECT coalesce(sum(on_hand), 0)::text AS q FROM stock_balances WHERE location_id = ${loc}::uuid`);
    const moved = ok(await units.moveHandlingUnitAction(a.id, await binId(loc, 'A-3'), undefined)).data;
    expect(moved).toMatchObject({ from: 'A-1', to: 'A-3', lines: 3 });
    expect(await inBins(p)).toEqual(['LATE@A-1:1', 'EARLY@A-3:6', 'LATE@A-3:3']);
    expect(await inBins(q)).toEqual(['-@A-3:5']);
    const after = await view(a.id);
    expect(after.binCode).toBe('A-3');
    expect(after.lines.map((l) => `${l.lotCode ?? '-'}:${String(l.quantity)}`).sort()).toEqual(['-:5', 'EARLY:6', 'LATE:3']);
    expect([...(await db.execute<{ q: string }>(sql`SELECT coalesce(sum(on_hand), 0)::text AS q FROM stock_balances WHERE location_id = ${loc}::uuid`))][0]?.q).toBe([...before][0]?.q);
    expect(refused(await units.moveHandlingUnitAction(a.id, await binId(loc, 'A-3'), undefined))).toMatch(/already in that bin/);
    expect(await findings(p)).toEqual([]);
    expect(await findings(q)).toEqual([]);
  });

  it('moves all of it or none: a bin that is blocked refuses the pallet and nothing changes', async () => {
    const loc = await place();
    const p = await product();
    const q = await product();
    await shelved(loc, p, 'A-1', 5);
    await shelved(loc, q, 'A-1', 7);
    const a = await pallet(loc, 'A-1');
    ok(await units.packHandlingUnitAction(a.id, { productId: p, quantity: 5 }));
    ok(await units.packHandlingUnitAction(a.id, { productId: q, quantity: 7 }));
    const target = await binId(loc, 'A-2');
    await db.update(schema.stockBins).set({ blockInbound: true }).where(eq(schema.stockBins.id, target));
    expect(refused(await units.moveHandlingUnitAction(a.id, target, undefined))).toMatch(/blocked/);
    expect(await inBins(p)).toEqual(['-@A-1:5']);
    expect(await inBins(q)).toEqual(['-@A-1:7']);
    const same = await view(a.id);
    expect(same.binCode).toBe('A-1');
    expect(same.lines.map((l) => l.quantity).sort()).toEqual([5, 7]);
  });

  it('cuts a pallet back when stock leaves its bin another way, and leaves a neighbouring pallet alone', async () => {
    const loc = await place();
    const p = await product();
    await shelved(loc, p, 'A-1', 20);
    const older = await pallet(loc, 'A-1');
    ok(await units.packHandlingUnitAction(older.id, { productId: p, quantity: 8 }));
    const newer = await pallet(loc, 'A-1');
    ok(await units.packHandlingUnitAction(newer.id, { productId: p, quantity: 8 }));
    // Four loose units remain; selling 6 takes the four loose and two from the newest pallet.
    await post(loc, p, 'sale_issue', 6);
    expect(await inBins(p)).toEqual(['-@A-1:14']);
    expect((await view(older.id)).lines.map((l) => l.quantity)).toEqual([8]);
    expect((await view(newer.id)).lines.map((l) => l.quantity)).toEqual([6]);
    expect(await findings(p)).toEqual([]);
    // Moving the older pallet leaves the newer one exactly as it was.
    ok(await units.moveHandlingUnitAction(older.id, await binId(loc, 'A-2'), undefined));
    expect(await inBins(p)).toEqual(['-@A-1:6', '-@A-2:8']);
    expect((await view(newer.id)).lines.map((l) => l.quantity)).toEqual([6]);
    expect(await findings(p)).toEqual([]);
  });

  it('takes a line off, or the whole pallet apart, leaving the stock in the bin', async () => {
    const loc = await place();
    const p = await product();
    await shelved(loc, p, 'A-1', 10);
    const a = await pallet(loc, 'A-1');
    ok(await units.packHandlingUnitAction(a.id, { productId: p, quantity: 10 }));
    const line = (await view(a.id)).lines[0];
    ok(await units.unpackHandlingUnitAction(a.id, line?.id, 4));
    expect((await view(a.id)).lines.map((l) => l.quantity)).toEqual([6]);
    ok(await units.dissolveHandlingUnitAction(a.id));
    const gone = await view(a.id);
    expect(gone).toMatchObject({ state: 'dissolved', binCode: null, lines: [] });
    expect(await inBins(p)).toEqual(['-@A-1:10']);
    expect(refused(await units.packHandlingUnitAction(a.id, { productId: p, quantity: 1 }))).toMatch(/taken apart/);
    expect(refused(await units.moveHandlingUnitAction(a.id, await binId(loc, 'A-2'), undefined))).toMatch(/taken apart/);
  });

  it('finds a pallet by what a scan reads or by the code typed, lists it, and refuses a stranger\'s code', async () => {
    const loc = await place();
    const a = await pallet(loc, 'A-2');
    expect(ok(await units.handlingUnitByCodeAction(`qsell:hu:${a.code}`)).data.id).toBe(a.id);
    expect(ok(await units.handlingUnitByCodeAction(a.code.toLowerCase())).data.id).toBe(a.id);
    expect(refused(await units.handlingUnitByCodeAction('HU-9999999'))).toMatch(/No pallet/);
    expect(refused(await units.handlingUnitByCodeAction(''))).toMatch(/Scan or type/);
    const page = ok(await units.handlingUnitsPageAction({ locationId: loc, query: 'A-2' })).data;
    expect(page.rows.map((r) => r.code)).toEqual([a.code]);
    expect(ok(await units.handlingUnitsPageAction({ locationId: loc, state: 'dissolved' })).data.rows).toEqual([]);
    expect(refused(await units.createHandlingUnitAction({ locationId: loc, kind: 'crate', binId: await binId(loc, 'A-1') }))).toMatch(/pallet, case or cage/);
    const off = await c.stockLocations.create(companyId, { code: code(), name: 'No bins', kind: 'warehouse' });
    expect(refused(await units.createHandlingUnitAction({ locationId: off.id, kind: 'pallet', binId: randomUUID() }))).toMatch(/bin|Bins|found/i);
  });

  it('keeps the books and the pallets consistent when two people move the same pallet at once', async () => {
    const loc = await place();
    const p = await product();
    await shelved(loc, p, 'A-1', 9);
    const a = await pallet(loc, 'A-1');
    ok(await units.packHandlingUnitAction(a.id, { productId: p, quantity: 9 }));
    const [one, two] = await Promise.all([units.moveHandlingUnitAction(a.id, await binId(loc, 'A-2'), undefined), units.moveHandlingUnitAction(a.id, await binId(loc, 'A-3'), undefined)]);
    expect([one.ok, two.ok].filter(Boolean).length).toBeGreaterThanOrEqual(1);
    const final = await view(a.id);
    expect(await inBins(p)).toEqual([`-@${final.binCode ?? ''}:9`]);
    expect(final.lines.map((l) => l.quantity)).toEqual([9]);
    expect(await findings(p)).toEqual([]);
  });

  it('shows in the nightly check when a pallet and its bin disagree', async () => {
    const loc = await place();
    const p = await product();
    await shelved(loc, p, 'A-1', 5);
    const a = await pallet(loc, 'A-1');
    ok(await units.packHandlingUnitAction(a.id, { productId: p, quantity: 5 }));
    await db.execute(sql`UPDATE stock_handling_unit_lines SET quantity = 9 WHERE unit_id = ${a.id}::uuid`);
    const found = (await c.stockBinIntegrity.check(companyId, loc)).filter((f) => f.code === 'PALLET');
    expect(found.map((f) => f.text)).toEqual([expect.stringMatching(/claims 9 of Soda crate, and the bin holds 5/)]);
  });

  it('lists an item\'s bins for its card by branch, location and bin, with the unit', async () => {
    const { ItemFacts } = await import('@/server/domains/item-card/facts');
    const loc = await place();
    const p = await product();
    await shelved(loc, p, 'A-2', 7);
    await shelved(loc, p, 'A-1', 3);
    const [place1] = await db.select().from(schema.stockLocations).where(eq(schema.stockLocations.id, loc));
    const rows = await new ItemFacts(db).bins(companyId, p);
    expect(rows.map((r) => [r.binCode, r.onHand])).toEqual([['A-1', 3], ['A-2', 7]]);
    expect(rows.every((r) => r.locationCode === place1?.code && r.locationName === 'Pallet place' && r.branchName === null)).toBe(true);
  });
});
