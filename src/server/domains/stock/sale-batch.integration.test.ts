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
  canPermission: () => Promise.resolve(true),
}));
vi.mock('@/server/domains/finance/action-runner', () => ({ injectedDelay: () => Promise.resolve() }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/headers', () => ({ headers: () => Promise.resolve(new Headers({ 'x-real-ip': '203.0.113.9' })), cookies: () => Promise.resolve({ get: () => undefined }) }));

/**
 * A sales line that names its batch: the batch is checked when the order is saved, the stock leaves from that batch when the order is
 * issued, the rest of the line follows the removal rules, and a pick list takes the named batch.
 *   TEST_DATABASE_URL=postgres://... pnpm test
 */
const url = process.env.TEST_DATABASE_URL;
if (has(url)) process.env.DATABASE_URL = url;

const day = (offset: number): string =>
  new Date(Date.parse(`${businessDate()}T00:00:00Z`) + offset * 86_400_000).toISOString().slice(0, 10);

describe.skipIf(!has(url))('sales lines that name a batch (database)', () => {
  let db: typeof mod_server_db_drizzle_client.drizzleDb;
  let schema: typeof mod_server_db_drizzle_schema;
  let c: ReturnType<typeof mod_server_di_container.getContainer>;
  let actions: typeof BinActions;
  let companyId: string;
  let itemType: string;
  let staffId: string;
  const madeProducts: string[] = [];
  const code = () => `SB${randomUUID().slice(0, 8)}`.toUpperCase();
  const ok = <T extends { ok: boolean }>(r: T): Extract<T, { ok: true }> => {
    if (!r.ok) throw new Error(JSON.stringify(r));
    return r as Extract<T, { ok: true }>;
  };
  const product = async (over: Record<string, unknown> = {}) => {
    const id = `prod_sb_${randomUUID()}`;
    madeProducts.push(id);
    await db.insert(schema.products).values({ id, sku: `SB-${randomUUID().slice(0, 8)}`.toUpperCase(), stockCode: `SBS-${randomUUID().slice(0, 8)}`.toUpperCase(), name: 'Juice 1L', slug: `sb-${randomUUID()}`, itemTypeId: itemType, price: '100', stockQuantity: 0, tracking: 'lot_expiry', ...over });
    return id;
  };
  const post = async (loc: string, productId: string, quantity: number, lot?: LotInput) => {
    const line = randomUUID();
    return await db.transaction((tx) => c.stockLedger.post(tx, { companyId, productId, locationId: loc, type: 'receipt', quantity, documentType: 'test', documentId: line, documentLineId: line, actor: { type: 'job' }, ...(lot === undefined ? {} : { lot }) }));
  };
  const place = async () => {
    const l = await c.stockLocations.create(companyId, { code: code(), name: 'Batch sale place', kind: 'warehouse' });
    ok(await actions.saveBinSetupAction(l.id, { levels: ['Zone', 'Shelf'] }));
    const types = ok(await actions.binTypesAction()).data.types;
    ok(await actions.createBinLayoutAction(l.id, { patterns: ['A', '1 to 3'], binTypeId: types.find((t) => t.isSystem && t.role === 'storage')?.id }));
    ok(await actions.createBinLayoutAction(l.id, { patterns: ['R', '1'], binTypeId: types.find((t) => t.isSystem && t.role === 'receiving')?.id }));
    ok(await actions.binGoLiveAction(l.id));
    return l.id;
  };
  const lotsOf = async (p: string) => await db.select().from(schema.stockLots).where(eq(schema.stockLots.productId, p));
  const onHand = async (p: string) =>
    [...(await db.execute<{ code: string | null; q: string }>(sql`SELECT l.code, sum(sb.on_hand) AS q FROM stock_bin_balances sb LEFT JOIN stock_lots l ON l.id = sb.lot_id WHERE sb.product_id = ${p} GROUP BY l.code ORDER BY l.code`))].map((r) => `${r.code ?? '-'}:${String(Number(r.q))}`);
  const buyer = async (over: Record<string, unknown> = {}) => {
    const [row] = await db.insert(schema.customers).values({ companyId, number: `SB-${randomUUID().slice(0, 10)}`, name: `Trade ${randomUUID().slice(0, 4)}`, email: `sb-${randomUUID().slice(0, 8)}@trade.test`, accountType: 'credit', creditLimit: '10000000', ...over } as never).returning();
    if (row === undefined) throw new Error('no customer');
    return row;
  };
  const order = async (lines: { productId: string; quantity: number; lotId?: string }[], customer: Record<string, unknown> = {}) => {
    const who = await buyer(customer);
    return await c.salesOrders.place(companyId, { userId: staffId, branchId: null }, { customerId: who.id, lines: lines as never, paymentMethod: 'mpesa_daraja', neededOn: '', holdUntilPaid: false } as never);
  };
  const issueOrder = async (orderId: string) => await c.stockReservations.consume({ companyId, refType: 'order', refId: orderId, actor: 'test' });

  /** Puts what has arrived on a shelf, since stock still in the receiving bin is not for sale. */
  const shelve = async (loc: string, p: string, shelf: string) => {
    const [from] = (await db.select().from(schema.stockBins).where(eq(schema.stockBins.locationId, loc))).filter((b) => b.fullCode === 'R-1');
    const [to] = (await db.select().from(schema.stockBins).where(eq(schema.stockBins.locationId, loc))).filter((b) => b.fullCode === shelf);
    for (const lot of await lotsOf(p)) ok(await actions.moveBinStockAction(loc, { productId: p, fromBinId: from?.id, toBinId: to?.id, quantity: 5, lotId: lot.id }));
  };

  /** A product with a sooner and a later batch, five of each, on a shelf. */
  const stock = async () => {
    const loc = await place();
    const p = await product();
    await post(loc, p, 5, { code: 'EARLYB', expiresOn: day(20) });
    await post(loc, p, 5, { code: 'LATEB', expiresOn: day(200) });
    await shelve(loc, p, 'A-1');
    return { loc, p, lots: await lotsOf(p) };
  };

  beforeAll(async () => {
    process.env.DATA_ENCRYPTION_KEY ??= Buffer.alloc(32, 7).toString('base64');
    const mod = await import('@/server/di/container');
    db = (await import('@/server/db/drizzle/client')).drizzleDb;
    schema = await import('@/server/db/drizzle/schema');
    actions = await import('./bin-actions');
    c = mod.getContainer();
    companyId = (await c.companySettings.ensureSeeded()).id;
    await c.reasonCodes.ensureSystemReasons(companyId);
    await c.organizations.ensureDefaultOrgAndBranch(companyId, 'Batch Sale Co');
    await c.stockLocations.ensureDefault(companyId);
    itemType = `it_sb_${randomUUID().slice(0, 6)}`;
    await db.insert(schema.itemTypes).values({ id: itemType, code: Math.floor(Math.random() * 1e9), name: itemType });
    await db.insert(schema.currencies).values({ code: 'KES', name: 'Kenyan Shilling', symbol: 'KSh', isBaseCurrency: true }).onConflictDoNothing();
    const [user] = await db.insert(schema.users).values({ email: `staff-${randomUUID().slice(0, 8)}@sb.test`, passwordHash: 'x', name: 'Order Taker', role: 'manager' }).returning();
    staffId = user?.id ?? '';
    await c.stockSettings.setLedgerMode(companyId, true, { requireCleanShadow: false });
    requirePermission.mockResolvedValue('user-1');
  });
  afterAll(async () => {
    for (const id of madeProducts) await db.delete(schema.products).where(inArray(schema.products.id, [id])).catch(() => undefined);
    // The ledger is a setting of the shared company: the files that run after this one start from the counters, as the other stock tests leave it.
    await c.stockSettings.setLedgerMode(companyId, false).catch(() => undefined);
    await settleFinanceBacklog(c.finance);
  }, 120_000);
  beforeEach(() => {
    requirePermission.mockReset().mockResolvedValue('user-1');
  });

  it('issues the batch the line names, though another expires sooner', async () => {
    const { p, lots } = await stock();
    const late = lots.find((l) => l.code === 'LATEB');
    const placed = await order([{ productId: p, quantity: 3, lotId: late?.id ?? '' }]);
    expect(placed.ok, JSON.stringify(placed)).toBe(true);
    if (!placed.ok) return;
    const [line] = await db.select().from(schema.orderItems).where(eq(schema.orderItems.orderId, placed.orderId));
    expect(line?.lotId).toBe(late?.id);
    await issueOrder(placed.orderId);
    expect(await onHand(p)).toEqual(['EARLYB:5', 'LATEB:2']);
    expect(await c.stockBinIntegrity.check(companyId)).toEqual(expect.not.arrayContaining([expect.objectContaining({ productId: p })]));
  });

  it('takes the named part from its batch and the rest as the removal rules choose', async () => {
    const { p, lots } = await stock();
    const late = lots.find((l) => l.code === 'LATEB');
    const placed = await order([
      { productId: p, quantity: 2, lotId: late?.id ?? '' },
      { productId: p, quantity: 4 },
    ]);
    expect(placed.ok, JSON.stringify(placed)).toBe(true);
    if (!placed.ok) return;
    await issueOrder(placed.orderId);
    // Two from the late batch as asked, then four by the soonest-expiry rule: all four from the early batch.
    expect(await onHand(p)).toEqual(['EARLYB:1', 'LATEB:3']);
  });

  it('keeps two lines of one product that name different batches as two lines', async () => {
    const { p, lots } = await stock();
    const placed = await order(lots.map((l) => ({ productId: p, quantity: 1, lotId: l.id })));
    expect(placed.ok, JSON.stringify(placed)).toBe(true);
    if (!placed.ok) return;
    const rows = await db.select().from(schema.orderItems).where(eq(schema.orderItems.orderId, placed.orderId));
    expect(rows.map((r) => r.lotId).sort()).toEqual(lots.map((l) => l.id).sort());
    await issueOrder(placed.orderId);
    expect(await onHand(p)).toEqual(['EARLYB:4', 'LATEB:4']);
  });

  it('refuses a batch that is not this product\'s, is on hold, has expired, or has less than was asked for', async () => {
    const { loc, p, lots } = await stock();
    const other = await product();
    await post(loc, other, 5, { code: 'OTHERB', expiresOn: day(100) });
    await shelve(loc, other, 'A-2');
    const otherLot = (await lotsOf(other))[0];
    const early = lots.find((l) => l.code === 'EARLYB');
    const wrong = await order([{ productId: p, quantity: 1, lotId: otherLot?.id ?? '' }]);
    expect(wrong.ok ? '' : wrong.error).toMatch(/not one of this product/i);
    const tooMany = await order([{ productId: p, quantity: 6, lotId: early?.id ?? '' }]);
    expect(tooMany.ok ? '' : tooMany.error).toMatch(/Batch EARLYB has 5 that can be sold, and 6 was asked for/);
    const twice = await order([{ productId: p, quantity: 3, lotId: early?.id ?? '' }, { productId: p, quantity: 3, lotId: early?.id ?? '' }]);
    expect(twice.ok ? '' : twice.error).toMatch(/has 5 that can be sold, and 6/);
    await db.update(schema.stockLots).set({ state: 'hold' }).where(eq(schema.stockLots.id, early?.id ?? ''));
    const held = await order([{ productId: p, quantity: 1, lotId: early?.id ?? '' }]);
    expect(held.ok ? '' : held.error).toMatch(/on hold and cannot be sold/i);
    await db.update(schema.stockLots).set({ state: 'ok', expiresOn: day(-1) }).where(eq(schema.stockLots.id, early?.id ?? ''));
    const gone = await order([{ productId: p, quantity: 1, lotId: early?.id ?? '' }]);
    expect(gone.ok ? '' : gone.error).toMatch(/has expired/i);
    const none = await product({ tracking: 'none' });
    const plain = await order([{ productId: none, quantity: 1, lotId: lots[0]?.id ?? '' }]);
    expect(plain.ok ? '' : plain.error).toMatch(/not (one of this product|followed by batch)/i);
  });

  it('offers a line the batches that can be sold, and none that are held, expired or empty', async () => {
    const { p, lots } = await stock();
    const { getLookupSource } = await import('@/server/domains/lookups/sources');
    const source = getLookupSource('stock-sale-batches');
    const ask = async () => (await source?.search({ companyId, query: '', limit: 20, after: null, filters: { product: p } }))?.options.map((o) => o.label).sort();
    expect(await ask()).toEqual(['EARLYB', 'LATEB']);
    const described = (await source?.search({ companyId, query: '', limit: 20, after: null, filters: { product: p } }))?.options.map((o) => o.description);
    expect(described?.every((d) => d?.endsWith('5 to sell') === true)).toBe(true);
    await db.update(schema.stockLots).set({ state: 'recalled' }).where(eq(schema.stockLots.id, lots.find((l) => l.code === 'EARLYB')?.id ?? ''));
    expect(await ask()).toEqual(['LATEB']);
    await db.update(schema.stockLots).set({ expiresOn: day(-2) }).where(eq(schema.stockLots.id, lots.find((l) => l.code === 'LATEB')?.id ?? ''));
    expect(await ask()).toEqual([]);
  });

  it('picks the named batch for the order, and the goods leave from the bins that were picked', async () => {
    const { loc, p, lots } = await stock();
    ok(await actions.binSetDirectedAction(loc, true, 'Lists'));
    const late = lots.find((l) => l.code === 'LATEB');
    const placed = await order([{ productId: p, quantity: 3, lotId: late?.id ?? '' }, { productId: p, quantity: 2 }]);
    expect(placed.ok, JSON.stringify(placed)).toBe(true);
    if (!placed.ok) return;
    const { orderStockAction } = await import('./order-stock-actions');
    const before = ok(await orderStockAction(placed.orderId)).data;
    expect(before.canMakeList).toBe(true);
    expect(before.lines.map((l) => l.batch).sort()).toEqual(['LATEB', null]);
    const made = await c.stockPicking.createForOrder(companyId, placed.orderId, 'u1');
    const after = ok(await orderStockAction(placed.orderId)).data;
    expect(after.canMakeList).toBe(false);
    expect(after.lists.map((l) => l.number)).toEqual([made.lists[0]?.number]);
    const list = await c.stockTasks.get(companyId, made.lists[0]?.id ?? '');
    const picked = list.tasks.map((t) => `${t.lotCode ?? '-'}:${String(t.quantity)}`).sort();
    expect(picked).toEqual(['EARLYB:2', 'LATEB:3']);
    for (const t of list.tasks) await c.stockTasks.confirm(companyId, 'u1', { taskId: t.id });
    await issueOrder(placed.orderId);
    expect(await onHand(p)).toEqual(['EARLYB:3', 'LATEB:2']);
  });

  it('applies the customer\'s shortest shelf life when goods are issued with no pick list', async () => {
    const { p } = await stock();
    // The early batch has 20 days left; this customer takes nothing with less than 60.
    const placed = await order([{ productId: p, quantity: 3 }], { minShelfLifeDays: 60 });
    expect(placed.ok, JSON.stringify(placed)).toBe(true);
    if (!placed.ok) return;
    await issueOrder(placed.orderId);
    expect(await onHand(p)).toEqual(['EARLYB:5', 'LATEB:2']);
    // Any other customer gets the soonest expiry first.
    const plain = await order([{ productId: p, quantity: 2 }]);
    expect(plain.ok).toBe(true);
    if (!plain.ok) return;
    await issueOrder(plain.orderId);
    expect(await onHand(p)).toEqual(['EARLYB:3', 'LATEB:2']);
  });

  it('offers a web shopper only the dates, never the batch numbers, and only for an item that has best-before dates and is sold on the web', async () => {
    const { shopBatchChoicesAction } = await import('@/server/domains/catalog/storefront-actions');
    const { loc, p, lots } = await stock();
    await db.update(schema.products).set({ showOnWebShop: true, isActive: true }).where(eq(schema.products.id, p));
    const asked = await shopBatchChoicesAction(p);
    expect(asked.ok).toBe(true);
    const data = asked.ok ? asked.data : [];
    expect(data.map((d) => d.expiresOn)).toEqual([day(20), day(200)]);
    expect(data.map((d) => d.available)).toEqual([5, 5]);
    expect(JSON.stringify(data)).not.toMatch(/EARLYB|LATEB/);
    // A batch on hold is not offered; an item kept off the shop, or without dates, offers nothing.
    await db.update(schema.stockLots).set({ state: 'hold' }).where(eq(schema.stockLots.id, lots.find((l) => l.code === 'EARLYB')?.id ?? ''));
    expect(((await shopBatchChoicesAction(p)) as { data: unknown[] }).data).toHaveLength(1);
    await db.update(schema.products).set({ showOnWebShop: false }).where(eq(schema.products.id, p));
    expect(((await shopBatchChoicesAction(p)) as { data: unknown[] }).data).toEqual([]);
    const plain = await product({ tracking: 'lot' });
    await post(loc, plain, 5, { code: 'PLAINB' });
    expect(((await shopBatchChoicesAction(plain)) as { data: unknown[] }).data).toEqual([]);
    expect(((await shopBatchChoicesAction(42)) as { data: unknown[] }).data).toEqual([]);
  });

  it('tells a web shopper about a date that is gone or short in words of dates, and refuses an item that has no dates', async () => {
    const { refuseNamedBatches } = await import('./sale-batches');
    const { loc, p, lots } = await stock();
    const early = lots.find((l) => l.code === 'EARLYB');
    const short = await refuseNamedBatches(db, companyId, [{ productId: p, lotId: early?.id ?? '', quantity: 9 }], businessDate(), 'shop');
    expect(short).toBe('Only 5 of Juice 1L are left with the best-before date you chose. Please lower the quantity or choose another date.');
    await db.update(schema.stockLots).set({ expiresOn: day(-1) }).where(eq(schema.stockLots.id, early?.id ?? ''));
    expect(await refuseNamedBatches(db, companyId, [{ productId: p, lotId: early?.id ?? '', quantity: 1 }], businessDate(), 'shop')).toBe('The best-before date you chose for Juice 1L is no longer available. Please choose another.');
    const lotOnly = await product({ tracking: 'lot', name: 'Cement' });
    await post(loc, lotOnly, 5, { code: 'CEM1' });
    const cem = (await lotsOf(lotOnly))[0];
    expect(await refuseNamedBatches(db, companyId, [{ productId: lotOnly, lotId: cem?.id ?? '', quantity: 1 }], businessDate(), 'shop')).toBe('Cement cannot be bought by best-before date.');
    for (const text of [short ?? '']) expect(text).not.toMatch(/EARLYB|LATEB/);
  });
});
