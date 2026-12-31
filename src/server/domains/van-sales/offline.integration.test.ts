import { booksStart } from '@/server/testing/books-start';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import type { getContainer } from '@/server/di/container';
import type { drizzleDb } from '@/server/db/drizzle/client';
import type * as schemaModule from '@/server/db/drizzle/schema';
import type { Actor } from '@/server/kernel/context';
import { businessDate } from '@/server/kernel/numbering/business-date';
import { holdLedgerSwitch, settleFinanceBacklog } from '@/server/domains/stock/test-support';
import { VAN_SALES_DEFAULTS } from '@/lib/van-sales/settings';
import { signDoc } from './offline';
import type { DocBody, SignedOfflineDoc } from '@/lib/van-sales/offline';
import { dayNumber, maskOf, weekdayIndex } from '@/lib/van-sales/visits';

/**
 * Working with no signal (database): the pack a phone takes, and each document it writes taken in on sync: signed, once, at the price the customer was
 * charged, flagged where it differs, parked where the stock is not on the van, and refused where it is not allowed.
 *   TEST_DATABASE_URL=postgres://... pnpm test
 */
const url = process.env.TEST_DATABASE_URL;
if (url !== undefined && url !== '') process.env.DATABASE_URL = url;

const addDays = (date: string, n: number): string => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const firstMonday = (): string => {
  let d = addDays(businessDate(), 7);
  while (weekdayIndex(dayNumber(d) ?? 0) !== 0) d = addDays(d, 1);
  return d;
};

describe.skipIf(url === undefined || url === '')('working with no signal (database)', () => {
  let c: ReturnType<typeof getContainer>;
  let db: typeof drizzleDb;
  let schema: typeof schemaModule;
  let release: () => Promise<void> = () => Promise.resolve();
  let companyId: string;
  let branchId: string;
  let itemTypeId: string;
  let warehouse: string;
  const actor: Actor = { type: 'user', id: 'sale-test' };
  const reason = { code: 'POLICY_CHANGE' };
  const tag = randomUUID().slice(0, 6);
  let seq = 0;
  const next = () => ++seq;
  const name = (base: string) => `${base} ${tag}${String(next())}`;
  const monday = firstMonday();
  const noLimits = { maxDiscountPercent: 0, maxCreditPerDay: 0, mayOverridePrice: false, maySellOnCredit: false };

  const person = async () => {
    const [u] = await db.insert(schema.users).values({ email: `sl-${randomUUID().slice(0, 8)}@sale.test`, passwordHash: 'x', name: name('SRep'), role: 'super_admin' }).returning();
    if (u === undefined) throw new Error('no user');
    return u;
  };
  const as = (user: { id: string }): Actor => ({ type: 'user', id: user.id });
  const customer = async (over: Partial<typeof schemaModule.customers.$inferInsert> = {}) => {
    const [row] = await db.insert(schema.customers).values({ companyId, number: `SL${tag}${String(next())}`.toUpperCase(), name: name('Duka'), accountType: 'cash', ...over }).returning();
    if (row === undefined) throw new Error('no customer');
    return row;
  };
  const refusedBy = async (p: Promise<unknown>) => {
    const e = (await p.then(() => null, (err: unknown) => err)) as { message?: string; cause?: { message?: string } } | null;
    return e === null ? null : `${e.message ?? ''} ${e.cause?.message ?? ''}`;
  };

  /** A planned day (route with both modes and a van) with two customers on its visits, a product at the warehouse, and the rep. */
  const plannedDay = async (over: { warehouseStock?: number; mode?: string; limits?: Partial<typeof noLimits> } = {}) => {
    const mode = over.mode ?? 'both';
    const user = await person();
    const rep = await c.salesReps.create(companyId, actor, { userId: user.id, phone: '', homeBranchId: null, modes: ['van_sell', 'pre_sell'], limits: { ...noLimits, ...over.limits } });
    const van = mode === 'pre_sell' ? null : await c.vans.create(companyId, actor, { name: name('DVan'), branchId, vehicleId: null, cashAccountId: null, maxCash: null });
    const route = await c.salesRoutes.create(companyId, actor, { code: `D${tag}${String(next())}`.toUpperCase(), name: name('DRoute'), branchId, mode, defaultVanId: van?.id ?? null, defaultRepId: rep.id });
    const a = await customer({ email: `dr-${randomUUID().slice(0, 8)}@drop.test`, phone: '0711000888', street: '5 Lane', city: 'Ruiru', countyOrState: 'Kiambu', country: 'Kenya' });
    const b = await customer();
    for (const x of [a, b]) await c.salesRoutes.addStop(companyId, actor, route.id, { customerId: x.id, visitDays: maskOf([0]), every: 1, anchor: monday, note: '' });
    const p = `prod_${randomUUID()}`;
    const q = `prod_${randomUUID()}`;
    for (const [id, label] of [[p, 'Crate'], [q, 'Bottle']] as const) {
      await db.insert(schema.products).values({ id, sku: `DR-${randomUUID().slice(0, 8)}`.toUpperCase(), stockCode: `DRS-${randomUUID().slice(0, 8)}`.toUpperCase(), name: name(label), slug: `dr-${randomUUID()}`, itemTypeId, price: '100', costPrice: '50' });
      await db.transaction(async (tx) => await c.stockLedger.post(tx, { companyId, productId: id, locationId: warehouse, type: 'receipt', quantity: over.warehouseStock ?? 100, unitCost: 50, actor: { type: 'user', id: 'seed' }, note: 'seed' }));
    }
    const day = (await c.vanDays.plan(companyId, actor, { routeId: route.id, date: monday })).day;
    return { user, rep, van, route, a, b, p, q, day };
  };
  type Planned = Awaited<ReturnType<typeof plannedDay>>;
  /** A sales order for a customer, holding its stock at the warehouse, as a rep's order at a visit does. */
  const orderFor = async (s: Planned, customerId: string, productId: string, quantity: number, kind: 'sales_order' | 'credit_sale' = 'sales_order') => {
    const placed = await c.salesOrders.place(companyId, { userId: s.user.id, branchId }, { customerId, lines: [{ productId, quantity }], paymentMethod: 'counter', neededOn: '', holdUntilPaid: false }, kind);
    if (!placed.ok) throw new Error(placed.error);
    return placed;
  };
  const load = async (s: Planned, lines: { productId: string; quantity: number }[]) => (await c.vanLoads.create(companyId, actor, s.day.id, { kind: 'load', fromLocationId: warehouse, lines })).at(-1);

  beforeAll(async () => {
    process.env.DATA_ENCRYPTION_KEY ??= Buffer.alloc(32, 7).toString('base64');
    release = await holdLedgerSwitch(url);
    const mod = await import('@/server/di/container');
    db = (await import('@/server/db/drizzle/client')).drizzleDb;
    schema = await import('@/server/db/drizzle/schema');
    c = mod.getContainer();
    companyId = (await c.companySettings.ensureSeeded()).id;
    await c.reasonCodes.ensureSystemReasons(companyId);
    await db.insert(schema.currencies).values({ code: 'KES', name: 'Kenyan Shilling', symbol: 'KSh' }).onConflictDoNothing();
    itemTypeId = `it_sl_${randomUUID().slice(0, 8)}`;
    await db.insert(schema.itemTypes).values({ id: itemTypeId, code: Math.floor(Math.random() * 1e9), name: itemTypeId });
    const [branch] = await db.insert(schema.branches).values({ companyId, name: name('Sale branch'), code: `SB${tag}${String(next())}`.toUpperCase().slice(0, 10) } as never).returning();
    branchId = branch?.id ?? '';
    warehouse = (await c.stockLocations.create(companyId, { code: `SW${tag}`.toUpperCase(), name: `Sale warehouse ${tag}`, kind: 'warehouse', branchId })).id;
    await c.stockShadow.setShadow(companyId, false);
    await c.stockSettings.setLedgerMode(companyId, true, { requireCleanShadow: false });
    const now = await c.vanSalesSettings.screen(companyId);
    await c.vanSalesSettings.save(companyId, actor, { ...VAN_SALES_DEFAULTS, ...now.settings, vanSell: true, preSell: true, position: 'record', offRoute: 'allow' }, now.version, reason);
    // A chart is applied before any account is added by hand: any account at all stops a template from being applied later, for every file after this one.
    const financeCtx = { companyId, actor, origin: { surface: 'test', action: 'setup' } };
    await c.finance.setup.applyTemplate(financeCtx, 'kenya', { baseCurrency: 'KES', fiscalYearStart: booksStart(new Date(), 11) }).catch((error: unknown) => {
      if (!(error instanceof Error) || !error.message.includes('already has a chart')) throw error;
    });
    await c.finance.paymentMethods.seedStandard(financeCtx).catch(() => undefined);
    const [existing] = await db.select({ id: schema.paymentProviderConfigs.id }).from(schema.paymentProviderConfigs).limit(1);
    const provider = existing ?? (await db.insert(schema.paymentProviderConfigs).values({ companyId, providerCode: 'manual', displayName: 'Manual', isSystem: true, isEnabled: true, apiBaseUrl: 'https://manual.invalid', environment: 'sandbox' } as never).returning({ id: schema.paymentProviderConfigs.id }))[0];
    const run = randomUUID().slice(0, 6).toUpperCase();
    const [bank] = await db.insert(schema.bankAccounts).values({ companyId, code: `OFC${run}`, name: `Van cash ${run}`, kind: 'cash', currency: 'KES', createdBy: 'test' } as never).returning();
    const [gl] = await db.insert(schema.glAccounts).values({ companyId, no: `19${run}`, name: `Van cash ${run}`, type: 'posting', category: 'assets', normalBalance: 'debit' } as never).returning();
    await db.insert(schema.paymentMethods).values({ companyId, providerId: provider?.id ?? '', code: `OFC${run}`, name: `Van cash ${run}`, kind: 'cash', balancingBankAccountId: bank?.id ?? '', glAccountId: gl?.id ?? '', usableFor: ['customer_receipt'], createdBy: 'test' } as never);
    await db.update(schema.paymentMethods).set({ usableFor: ['customer_receipt', 'customer_refund'], refundDestination: 'manual' }).where(eq(schema.paymentMethods.code, `OFC${run}`));
  }, 120_000);

  afterAll(async () => {
    await db.update(schema.vanDays).set({ status: 'cancelled', statusReason: 'Cleared after a test run' }).where(sql`${schema.vanDays.status} IN ('planned','loading','out','returning','reconciling')`);
    await db.update(schema.salesRoutes).set({ status: 'stopped', statusReason: 'Cleared after a test run' }).where(eq(schema.salesRoutes.status, 'active'));
    await db.update(schema.shifts).set({ status: 'closed', closedAt: new Date(), closedBy: 'test', declaredCash: '0', zNumber: `Z-SL-${tag}` }).where(sql`${schema.shifts.status} IN ('open','closing') AND ${schema.shifts.openedBy} IN (SELECT id::text FROM users WHERE email LIKE '%@sale.test')`).catch(() => undefined);
    await c.stockSettings.setLedgerMode(companyId, false);
    await settleFinanceBacklog(c.finance);
    await release();
  }, 120_000);


  /** A day that is out with 20 of one product on the van and an order of 4 of it delivered by drop to the first customer, the rep not yet back. */
  const outDay = async (over: { drop?: boolean } = {}) => {
    const s = await plannedDay();
    const placed = over.drop === true ? await orderFor(s, s.a.id, s.p, 4) : null;
    if (placed !== null) {
      await db.update(schema.orders).set({ paymentStatus: 'paid' }).where(eq(schema.orders.id, placed.orderId));
      await c.vanDrops.add(companyId, actor, s.day.id, placed.orderId);
    }
    const made = await load(s, [{ productId: s.p, quantity: placed === null ? 10 : 14 }]);
    await c.vanLoads.ship(companyId, actor, made?.id ?? '');
    await c.vanLoads.sign(companyId, as(s.user), made?.id ?? '', {}, { maySell: true, mayPlan: false });
    await c.vanRun.sendOut(companyId, as(s.user), s.day.id, { float: 0, expectedVersion: (await c.vanDays.find(companyId, s.day.id))?.day.version }, true);
    const visits = (await c.vanDays.find(companyId, s.day.id))?.visits ?? [];
    return { s, visits, placed };
  };
  const back = async (x: Awaited<ReturnType<typeof outDay>>, user: { id: string } = x.s.user) => await c.vanRun.comeBack(companyId, as(user), x.s.day.id, { expectedVersion: (await c.vanDays.find(companyId, x.s.day.id))?.day.version }, true);
  const skipAll = async (x: Awaited<ReturnType<typeof outDay>>) => {
    for (const v of x.visits) await c.vanRun.skip(companyId, as(x.s.user), x.s.day.id, v.id, 'Not visited today', true);
  };

  const enable = async (over: Partial<{ enabled: boolean; maxCreditPerDay: number; maxHours: number }> = {}) => {
    await c.vanOffline.saveSettings(companyId, actor, { enabled: over.enabled ?? true, limits: { maxCreditPerDay: over.maxCreditPerDay ?? 20000, maxHours: over.maxHours ?? 24 } }, reason);
  };
  type Out = Awaited<ReturnType<typeof outDay>>;
  const packOf = async (x: Out) => await c.vanOffline.pack(companyId, as(x.s.user), x.s.day.id, true);
  const visitOf = (x: Out, customerId: string) => x.visits.find((v) => v.customerId === customerId);
  const sign = (secret: string, doc: Omit<SignedOfflineDoc, 'signature'>): SignedOfflineDoc => ({ ...doc, signature: signDoc(secret, doc) });
  const doc = async (x: Out, visitId: string | undefined, body: DocBody, over: Partial<SignedOfflineDoc> = {}) => {
    const pack = await packOf(x);
    return sign(pack.secret, { key: randomUUID(), dayId: x.s.day.id, visitId: visitId ?? '', deviceRef: `VAN-T-${String(next())}`, deviceTime: new Date().toISOString(), body, ...over });
  };
  const send = async (x: Out, d: SignedOfflineDoc, user: { id: string } = x.s.user) => {
    const r = await c.vanOffline.ingest(companyId, { userId: user.id }, d, true);
    return r;
  };
  const arrive = async (x: Out, customerId: string) => await send(x, await doc(x, visitOf(x, customerId)?.id, { kind: 'arrive', position: { lat: -1.1465, lng: 36.96 } }));
  const cashSale = (productId: string, quantity: number, unitPrice: number, methodId: string): DocBody => ({ kind: 'sale', sale: 'cash', lines: [{ productId, quantity, unitPrice }], tenders: [{ methodId, amount: Math.round(quantity * unitPrice * 100) / 100, reference: '' }], total: Math.round(quantity * unitPrice * 100) / 100 });
  const accepted = (r: Awaited<ReturnType<typeof send>>) => (r.ok ? r.status : `error: ${r.error}`);

  describe('the setting', () => {
    it('is off until a company switches it on, with a reason, and keeps what it was and became', async () => {
      await enable({ enabled: false });
      const x = await outDay();
      await expect(packOf(x)).rejects.toThrow('switched off');
      const off = await c.vanOffline.ingest(companyId, { userId: x.s.user.id }, {}, true);
      expect(off).toMatchObject({ ok: false, error: expect.stringContaining('switched off') as string });
      await expect(c.vanOffline.saveSettings(companyId, actor, { enabled: true, limits: { maxCreditPerDay: -1, maxHours: 24 } }, reason)).rejects.toThrow('0 to 10,000,000');
      await expect(c.vanOffline.saveSettings(companyId, actor, { enabled: true, limits: { maxCreditPerDay: 100, maxHours: 0 } }, reason)).rejects.toThrow('whole number of hours');
      await expect(c.vanOffline.saveSettings(companyId, actor, { enabled: true, limits: { maxCreditPerDay: 100, maxHours: 24 } }, { code: 'NOT_A_REASON' })).rejects.toThrow();
      const before = (await c.vanOffline.settings(companyId)).version;
      await enable({ maxCreditPerDay: 5000, maxHours: 12 });
      expect(await c.vanOffline.settings(companyId)).toMatchObject({ enabled: true, limits: { maxCreditPerDay: 5000, maxHours: 12 }, version: before + 1, updatedBy: actor.id });
      await enable();
    });
  });

  describe('the pack', () => {
    it('has the day, each customer with their prices, the van\'s stock, the ways of paying and the day\'s key, for the day\'s own rep while it is out', async () => {
      await enable();
      const x = await outDay();
      const pack = await packOf(x);
      expect(pack).toMatchObject({ dayId: x.s.day.id, dayNumber: x.s.day.number, creditRoom: 20000, maySell: true, mayOrder: true, maySellOnCredit: false, limits: { maxCreditPerDay: 20000, maxHours: 24 } });
      expect(pack.secret).toMatch(/^[0-9a-f]{64}$/);
      expect(pack.visits.map((v) => v.customerId)).toEqual(expect.arrayContaining([x.s.a.id, x.s.b.id]));
      const a = pack.visits.find((v) => v.customerId === x.s.a.id);
      expect(a).toMatchObject({ name: x.s.a.name, blocked: false, credit: null, prices: { [x.s.p]: 100 } });
      expect(pack.products).toEqual([expect.objectContaining({ id: x.s.p, onVan: 10 })]);
      expect((await packOf(x)).secret).toBe(pack.secret);
      await expect(c.vanOffline.pack(companyId, as(await person()), x.s.day.id, true)).rejects.toThrow('runs their own day');
      await skipAll(x);
      await back(x);
      await expect(packOf(x)).rejects.toThrow('while the day is out');
    });
  });

  describe('a cash sale written with no signal', () => {
    it('is made at the price the customer was charged, from the van\'s stock, tied to the visit and counted in the till, once', async () => {
      await enable();
      const x = await outDay();
      const pack = await packOf(x);
      const method = pack.methods[0]?.id ?? '';
      expect(await arrive(x, x.s.a.id)).toMatchObject({ ok: true, status: 'accepted' });
      const sale = await doc(x, visitOf(x, x.s.a.id)?.id, cashSale(x.s.p, 3, 100, method));
      const first = await send(x, sale);
      expect(first).toMatchObject({ ok: true, status: 'accepted', flags: [] });
      const orderNumber = first.ok && first.status === 'accepted' ? first.result : null;
      expect(orderNumber).not.toBeNull();
      expect((await send(x, sale))).toEqual(first);
      const [row] = await db.select().from(schema.vanOfflineDocs).where(eq(schema.vanOfflineDocs.docKey, sale.key));
      expect(row).toMatchObject({ kind: 'sale', status: 'accepted', result: orderNumber, total: '300.00', deviceRef: sale.deviceRef });
      expect((await c.vanSales.forDay(companyId, x.s.day.id)).rows).toEqual([expect.objectContaining({ orderNumber, kind: 'cash', total: 300 })]);
      const van = await db.select({ n: schema.stockBalances.onHand }).from(schema.stockBalances).where(and(eq(schema.stockBalances.productId, x.s.p), eq(schema.stockBalances.locationId, x.s.van?.locationId ?? '')));
      expect(van[0]?.n).toBe(7);
    });

    it('is accepted at a price lower than today\'s and flagged for a person to look at, never charged more', async () => {
      await enable();
      const x = await outDay();
      const method = (await packOf(x)).methods[0]?.id ?? '';
      await arrive(x, x.s.a.id);
      const result = await send(x, await doc(x, visitOf(x, x.s.a.id)?.id, cashSale(x.s.p, 2, 90, method)));
      expect(result).toMatchObject({ ok: true, status: 'needs_review', flags: ['price_differs'] });
      expect((await c.vanSales.forDay(companyId, x.s.day.id)).rows[0]).toMatchObject({ total: 180 });
      const [review] = await c.vanOffline.review(companyId);
      expect(review).toMatchObject({ kind: 'sale', status: 'needs_review', flags: ['price_differs'], customerName: x.s.a.name, total: 180 });
      expect(await c.vanOffline.acknowledge(companyId, actor, review?.id ?? '')).toEqual({ ok: true });
      expect((await c.vanOffline.review(companyId)).filter((r) => r.id === review?.id)).toEqual([]);
      expect(await c.vanOffline.acknowledge(companyId, actor, review?.id ?? '')).toMatchObject({ ok: false });
    });

    it('is refused when it was changed after it was written, from another person\'s day, too late, or after the day came back', async () => {
      await enable({ maxHours: 24 });
      const x = await outDay();
      const method = (await packOf(x)).methods[0]?.id ?? '';
      await arrive(x, x.s.a.id);
      const good = await doc(x, visitOf(x, x.s.a.id)?.id, cashSale(x.s.p, 1, 100, method));
      const tampered: SignedOfflineDoc = { ...good, body: cashSale(x.s.p, 1, 10, method) };
      expect(await send(x, tampered)).toMatchObject({ ok: true, status: 'rejected', reason: expect.stringContaining('changed after it was written') as string });
      expect(await send(x, await doc(x, visitOf(x, x.s.a.id)?.id, cashSale(x.s.p, 1, 100, method)), await person())).toMatchObject({ ok: false, error: expect.stringContaining('not from one of your days') as string });
      const old = await doc(x, visitOf(x, x.s.a.id)?.id, cashSale(x.s.p, 1, 100, method), { deviceTime: new Date(Date.now() - 30 * 3_600_000).toISOString() });
      expect(await send(x, old)).toMatchObject({ ok: true, status: 'rejected', reason: expect.stringContaining('more than 24 hours') as string });
      await c.vanRun.finish(companyId, as(x.s.user), x.s.day.id, visitOf(x, x.s.a.id)?.id ?? '', { outcome: 'no_sale', reason: 'Nothing wanted' }, true);
      await skipAll({ ...x, visits: x.visits.filter((v) => v.customerId !== x.s.a.id) });
      // Two refused documents stop the day coming back until a person gives them up.
      await expect(back(x)).rejects.toThrow('2 things sent from the phone still need a person');
      for (const r of (await c.vanOffline.review(companyId)).filter((row) => row.dayId === x.s.day.id)) await c.vanOffline.discard(companyId, actor, r.id, 'The customer paid for something else');
      const late = await doc(x, visitOf(x, x.s.b.id)?.id, { kind: 'skip', reason: 'Not visited today' });
      await back(x);
      expect(await send(x, late)).toMatchObject({ ok: true, status: 'rejected', reason: expect.stringContaining('no longer out') as string });
      expect(await c.vanOffline.needingAttention(x.s.day.id)).toBe(1);
      expect(await send(x, { ...good, visitId: 'nope' })).toMatchObject({ ok: false });
    });

    it('is parked when the van does not have the stock, with what follows it at the visit waiting behind, and tried again once the stock is put right', async () => {
      await enable();
      const x = await outDay();
      const method = (await packOf(x)).methods[0]?.id ?? '';
      await arrive(x, x.s.a.id);
      const big = await doc(x, visitOf(x, x.s.a.id)?.id, cashSale(x.s.p, 15, 100, method));
      expect(await send(x, big)).toMatchObject({ ok: true, status: 'parked', reason: expect.stringContaining('Insufficient inventory') as string });
      const finish = await doc(x, visitOf(x, x.s.a.id)?.id, { kind: 'finish', outcome: 'sold', reason: '' });
      expect(await send(x, finish)).toMatchObject({ ok: true, status: 'parked', reason: expect.stringContaining('Waiting for an earlier document of this visit') as string });
      expect(await c.vanOffline.needingAttention(x.s.day.id)).toBe(2);
      await skipAll({ ...x, visits: x.visits.filter((v) => v.customerId !== x.s.a.id) });
      // The visit is still under way (its finish is waiting behind the sale), so the day cannot come back yet.
      await expect(back(x)).rejects.toThrow('has not been finished');
      await db.transaction(async (tx) => await c.stockLedger.post(tx, { companyId, productId: x.s.p, locationId: x.s.van?.locationId ?? '', type: 'receipt', quantity: 10, unitCost: 50, actor: { type: 'user', id: 'seed' }, note: 'topped up' }));
      const rows = (await c.vanOffline.review(companyId)).filter((r) => r.dayId === x.s.day.id);
      const saleRow = rows.find((r) => r.docKey === big.key);
      const finishRow = rows.find((r) => r.docKey === finish.key);
      expect(await c.vanOffline.retryParked(companyId, saleRow?.id ?? '')).toMatchObject({ ok: true, status: 'accepted' });
      expect(await c.vanOffline.retryParked(companyId, finishRow?.id ?? '')).toMatchObject({ ok: true, status: 'accepted' });
      expect(await c.vanOffline.needingAttention(x.s.day.id)).toBe(0);
      expect((await c.vanDays.find(companyId, x.s.day.id))?.visits.find((v) => v.customerId === x.s.a.id)).toMatchObject({ status: 'done', outcome: 'sold' });
      expect(await c.vanOffline.retryParked(companyId, saleRow?.id ?? '')).toMatchObject({ ok: false });
      await back(x);
    });

    it('can be given up with a reason, which is kept, and then no longer stops the day', async () => {
      await enable();
      const x = await outDay();
      const method = (await packOf(x)).methods[0]?.id ?? '';
      await arrive(x, x.s.a.id);
      const big = await doc(x, visitOf(x, x.s.a.id)?.id, cashSale(x.s.p, 15, 100, method));
      await send(x, big);
      const [row] = (await c.vanOffline.review(companyId)).filter((r) => r.docKey === big.key);
      expect(await c.vanOffline.discard(companyId, actor, row?.id ?? '', 'no')).toMatchObject({ ok: false });
      expect(await c.vanOffline.discard(companyId, actor, row?.id ?? '', 'The goods were returned on the spot')).toEqual({ ok: true });
      expect(await c.vanOffline.needingAttention(x.s.day.id)).toBe(0);
      const [kept] = await db.select().from(schema.vanOfflineDocs).where(eq(schema.vanOfflineDocs.docKey, big.key));
      expect(kept).toMatchObject({ status: 'discarded', reason: 'Given up: The goods were returned on the spot' });
      expect(await c.vanOffline.discard(companyId, actor, row?.id ?? '', 'again please')).toMatchObject({ ok: false });
    });
  });

  describe('a sale on account written with no signal', () => {
    it('is refused for a rep who may not sell on credit, past the day\'s allowance, and flagged when it passes the rep\'s own limit', async () => {
      await enable({ maxCreditPerDay: 150 });
      const x = await outDay();
      await db.update(schema.customers).set({ accountType: 'credit', creditLimit: '100000', paymentTermDays: 30 }).where(eq(schema.customers.id, x.s.a.id));
      await arrive(x, x.s.a.id);
      const credit = (total: number): DocBody => ({ kind: 'sale', sale: 'credit', lines: [{ productId: x.s.p, quantity: 1, unitPrice: total }], tenders: [], total });
      expect(await send(x, await doc(x, visitOf(x, x.s.a.id)?.id, credit(100)))).toMatchObject({ ok: true, status: 'rejected', reason: expect.stringContaining('not allowed to sell on credit') as string });
      expect(await send(x, await doc(x, visitOf(x, x.s.a.id)?.id, credit(200)))).toMatchObject({ ok: true, status: 'rejected', reason: expect.stringContaining('most allowed is 150') as string });
      const y = await outDay();
      await enable({ maxCreditPerDay: 20000 });
      await db.update(schema.salesReps).set({ maySellOnCredit: true, maxCreditPerDay: '100' }).where(eq(schema.salesReps.id, y.s.rep.id));
      await db.update(schema.customers).set({ accountType: 'credit', creditLimit: '100000', paymentTermDays: 30 }).where(eq(schema.customers.id, y.s.a.id));
      await arrive(y, y.s.a.id);
      const over = await send(y, await doc(y, visitOf(y, y.s.a.id)?.id, { kind: 'sale', sale: 'credit', lines: [{ productId: y.s.p, quantity: 2, unitPrice: 100 }], tenders: [], total: 200 }));
      expect(over).toMatchObject({ ok: true, status: 'needs_review', flags: ['over_rep_credit_limit'] });
      expect((await c.vanSales.forDay(companyId, y.s.day.id)).totals.credit).toBe(200);
      expect((await packOf(y)).creditRoom).toBe(19800);
    });
  });

  describe('an order written with no signal', () => {
    it('is priced by the server, with the phone\'s figure compared, and is taken at the customer\'s visit', async () => {
      await enable();
      const x = await outDay();
      await arrive(x, x.s.a.id);
      const order = (price: number): DocBody => ({ kind: 'order', lines: [{ productId: x.s.p, quantity: 4, unitPrice: price }], neededOn: '2026-12-15', total: price * 4 });
      const same = await send(x, await doc(x, visitOf(x, x.s.a.id)?.id, order(100)));
      expect(same).toMatchObject({ ok: true, status: 'accepted', flags: [] });
      const different = await send(x, await doc(x, visitOf(x, x.s.a.id)?.id, order(90)));
      expect(different).toMatchObject({ ok: true, status: 'needs_review', flags: ['price_differs'] });
      expect((await c.vanSales.forDay(companyId, x.s.day.id)).rows.map((r) => [r.kind, r.total])).toEqual([['order', 400], ['order', 400]]);
    });
  });

  describe('the steps of a visit written with no signal', () => {
    it('arrive, finish and skip are done as when online, in the order they were written', async () => {
      await enable();
      const x = await outDay();
      expect(accepted(await arrive(x, x.s.a.id))).toBe('accepted');
      expect(accepted(await send(x, await doc(x, visitOf(x, x.s.a.id)?.id, { kind: 'finish', outcome: 'no_sale', reason: 'Has enough for the week' })))).toBe('accepted');
      expect(accepted(await send(x, await doc(x, visitOf(x, x.s.b.id)?.id, { kind: 'closed_shop' })))).toBe('accepted');
      const visits = (await c.vanDays.find(companyId, x.s.day.id))?.visits ?? [];
      expect(visits.find((v) => v.customerId === x.s.a.id)).toMatchObject({ status: 'done', outcome: 'no_sale', noSaleReason: 'Has enough for the week' });
      expect(visits.find((v) => v.customerId === x.s.b.id)).toMatchObject({ status: 'closed_shop' });
    });

    it('a step the rules refuse is refused and kept for a person, so a sale after a missing arrival does not slip through', async () => {
      await enable();
      const x = await outDay();
      const method = (await packOf(x)).methods[0]?.id ?? '';
      const noArrival = await send(x, await doc(x, visitOf(x, x.s.a.id)?.id, cashSale(x.s.p, 1, 100, method)));
      expect(noArrival).toMatchObject({ ok: true, status: 'rejected', reason: expect.stringContaining('Arrive at') as string });
      expect((await c.vanOffline.review(companyId)).filter((r) => r.dayId === x.s.day.id).map((r) => r.status)).toEqual(['rejected']);
    });
  });

  /** An open invoice of the given amount on a customer's account, as a credit sale leaves one. */
  const owes = async (customerId: string, amount: number) => {
    await c.finance.customerLedger.addEntry(db, { companyId, customerId, documentType: 'invoice', documentNo: `INV-${randomUUID().slice(0, 8)}`, amountCents: Math.round(amount * 100), currency: 'KES', postingDate: '2026-11-01', dueDate: new Date('2026-11-20T00:00:00Z') });
  };
  const collectBody = (methodId: string, amount: number, reference = ''): DocBody => ({ kind: 'collect', methodId, amount, reference });
  const returnBody = (orderId: string, productId: string, quantity: number, refundMethodId: string, over: Partial<Extract<DocBody, { kind: 'return' }>> = {}): DocBody => ({ kind: 'return', orderId, lines: [{ productId, quantity }], reasonCode: 'POLICY_CHANGE', reasonText: 'changed their mind', restock: true, refundMethodId, total: quantity * 100, ...over });

  describe('a payment written with no signal', () => {
    it('is the same receipt as when online, applied to what the customer owes and paid into the van\'s till, once, and the pack says what each customer owes', async () => {
      await enable();
      const x = await outDay();
      await owes(x.s.a.id, 1500);
      const pack = await packOf(x);
      expect(pack.visits.find((v) => v.customerId === x.s.a.id)?.owed).toBe(1500);
      expect(pack.visits.find((v) => v.customerId === x.s.b.id)?.owed).toBe(0);
      const method = pack.methods[0]?.id ?? '';
      await arrive(x, x.s.a.id);
      const d = await doc(x, visitOf(x, x.s.a.id)?.id, collectBody(method, 1000));
      const r = await send(x, d);
      expect(accepted(r)).toBe('accepted');
      const taken = await c.vanCollections.forDay(companyId, x.s.day.id);
      expect(taken).toHaveLength(1);
      expect(taken[0]).toMatchObject({ amount: 1000, methodKind: 'cash', customerName: x.s.a.name });
      expect(r.ok && r.status === 'accepted' ? r.result : null).toBe(taken[0]?.receiptNumber);
      expect((await c.finance.customerLedger.netOwedCents(companyId, x.s.a.id)) / 100).toBe(500);
      expect(accepted(await send(x, d))).toBe('accepted');
      expect(await c.vanCollections.forDay(companyId, x.s.day.id)).toHaveLength(1);
      expect((await c.vanCash.forDay(companyId, x.s.day.id))?.cash).toBe(1000);
    });

    it('is still taken in when the customer owes less by the time it is sent, with the extra held on their account and flagged', async () => {
      await enable();
      const x = await outDay();
      await owes(x.s.a.id, 300);
      const method = (await packOf(x)).methods[0]?.id ?? '';
      await arrive(x, x.s.a.id);
      const r = await send(x, await doc(x, visitOf(x, x.s.a.id)?.id, collectBody(method, 500)));
      expect(r).toMatchObject({ ok: true, status: 'needs_review', flags: ['paid_more_than_owed'] });
      expect((await c.vanCollections.forDay(companyId, x.s.day.id))[0]?.amount).toBe(500);
      expect((await c.finance.customerLedger.netOwedCents(companyId, x.s.a.id)) / 100).toBe(-200);
    });

    it('is refused before the rep has arrived, or when the way of paying is not there, and kept for a person', async () => {
      await enable();
      const x = await outDay();
      await owes(x.s.a.id, 300);
      const method = (await packOf(x)).methods[0]?.id ?? '';
      expect(await send(x, await doc(x, visitOf(x, x.s.a.id)?.id, collectBody(method, 100)))).toMatchObject({ ok: true, status: 'rejected', reason: expect.stringContaining('Arrive at') as string });
      await arrive(x, x.s.a.id);
      expect(await send(x, await doc(x, visitOf(x, x.s.a.id)?.id, collectBody(randomUUID(), 100)))).toMatchObject({ ok: true, status: 'rejected', reason: expect.stringContaining('not available') as string });
      expect(await c.vanCollections.forDay(companyId, x.s.day.id)).toHaveLength(0);
      expect(await c.vanOffline.needingAttention(x.s.day.id)).toBe(2);
    });
  });

  describe('goods taken back written with no signal', () => {
    /** A day with a cash sale of 4 to the first customer already made, the rep at the customer, and the pack made afterwards so it carries that sale. */
    const withSale = async () => {
      await enable();
      const x = await outDay();
      const first = await packOf(x);
      await arrive(x, x.s.a.id);
      expect(accepted(await send(x, await doc(x, visitOf(x, x.s.a.id)?.id, cashSale(x.s.p, 4, 100, first.methods[0]?.id ?? ''))))).toBe('accepted');
      const pack = await packOf(x);
      const sale = pack.visits.find((v) => v.customerId === x.s.a.id)?.returnable[0];
      return { x, pack, sale, visit: visitOf(x, x.s.a.id)?.id };
    };

    it('is carried in the pack with what can still be returned, how the customer is paid back and the reasons', async () => {
      const { pack, sale, x } = await withSale();
      expect(sale).toMatchObject({ lines: [expect.objectContaining({ productId: x.s.p, unitPrice: 100, remaining: 4 })] });
      expect(pack.visits.find((v) => v.customerId === x.s.b.id)?.returnable).toEqual([]);
      expect(pack.refundMethods.length).toBeGreaterThanOrEqual(1);
      expect(pack.returnReasons.map((r) => r.code)).toContain('POLICY_CHANGE');
    });

    it('is the same counter return as when online: the customer paid back from the van\'s till and the goods fit to sell again back on the van, once', async () => {
      const { x, pack, sale, visit } = await withSale();
      const cashBefore = (await c.vanCash.forDay(companyId, x.s.day.id))?.cash ?? 0;
      const d = await doc(x, visit, returnBody(sale?.orderId ?? '', x.s.p, 1, pack.refundMethods[0]?.id ?? ''));
      const r = await send(x, d);
      expect(r).toMatchObject({ ok: true, status: 'accepted', result: 'KES 100.00 paid back' });
      expect((await c.vanReturns.forDay(companyId, x.s.day.id))[0]).toMatchObject({ amount: 100, restock: true, customerName: x.s.a.name });
      expect((await c.vanCash.forDay(companyId, x.s.day.id))?.cash).toBe(cashBefore - 100);
      expect((await packOf(x)).products[0]?.onVan).toBe(7);
      expect(accepted(await send(x, d))).toBe('accepted');
      expect(await c.vanReturns.forDay(companyId, x.s.day.id)).toHaveLength(1);
    });

    it('is kept for a person, not refused, when the same refund was just made for the customer: nothing is paid twice', async () => {
      const { x, pack, sale, visit } = await withSale();
      const refund = pack.refundMethods[0]?.id ?? '';
      expect(accepted(await send(x, await doc(x, visit, returnBody(sale?.orderId ?? '', x.s.p, 1, refund))))).toBe('accepted');
      const again = await send(x, await doc(x, visit, returnBody(sale?.orderId ?? '', x.s.p, 1, refund)));
      expect(again).toMatchObject({ ok: true, status: 'parked', reason: expect.stringContaining('same amount was already asked') as string });
      const made = await c.vanReturns.forDay(companyId, x.s.day.id);
      expect(made.map((r) => r.status)).toEqual(['completed', expect.not.stringMatching(/^completed$/) as string]);
      expect(await c.vanOffline.needingAttention(x.s.day.id)).toBe(1);
    });

    it('leaves damaged goods off the van and flags a total that is not what was paid back', async () => {
      const { x, pack, sale, visit } = await withSale();
      const damaged = await send(x, await doc(x, visit, returnBody(sale?.orderId ?? '', x.s.p, 1, pack.refundMethods[0]?.id ?? '', { restock: false })));
      expect(accepted(damaged)).toBe('accepted');
      expect((await packOf(x)).products[0]?.onVan).toBe(6);
      const off = await send(x, await doc(x, visit, returnBody(sale?.orderId ?? '', x.s.p, 2, pack.refundMethods[0]?.id ?? '', { total: 190 })));
      expect(off).toMatchObject({ ok: true, status: 'needs_review', flags: ['amount_differs'] });
    });

    it('is refused for more than was sold, another customer\'s sale, an unknown sale and a way of paying back that is not there, and kept for a person', async () => {
      const { x, pack, sale, visit } = await withSale();
      const refund = pack.refundMethods[0]?.id ?? '';
      expect(await send(x, await doc(x, visit, returnBody(sale?.orderId ?? '', x.s.p, 9, refund)))).toMatchObject({ ok: true, status: 'rejected' });
      expect(await send(x, await doc(x, visit, returnBody('order_nope', x.s.p, 1, refund)))).toMatchObject({ ok: true, status: 'rejected' });
      expect(await send(x, await doc(x, visit, returnBody(sale?.orderId ?? '', x.s.p, 1, randomUUID())))).toMatchObject({ ok: true, status: 'rejected' });
      await send(x, await doc(x, visitOf(x, x.s.a.id)?.id, { kind: 'finish', outcome: 'sold', reason: '' }));
      await arrive(x, x.s.b.id);
      expect(await send(x, await doc(x, visitOf(x, x.s.b.id)?.id, returnBody(sale?.orderId ?? '', x.s.p, 1, refund)))).toMatchObject({ ok: true, status: 'rejected', reason: expect.stringContaining('not made to') as string });
      expect(await c.vanReturns.forDay(companyId, x.s.day.id)).toHaveLength(0);
    });
  });

  describe('held by the database itself', () => {
    it('never changes or deletes what was received, and refuses wrong values', async () => {
      await enable();
      const x = await outDay();
      await arrive(x, x.s.a.id);
      const [row] = await db.select().from(schema.vanOfflineDocs).where(eq(schema.vanOfflineDocs.dayId, x.s.day.id));
      const bad = async (set: string) => await refusedBy(db.execute(sql.raw(`UPDATE van_offline_docs SET ${set} WHERE id = '${row?.id ?? ''}'`)));
      expect(await bad("payload = '{}'::jsonb")).toContain('cannot be changed after it was received');
      expect(await bad("device_ref = 'other'")).toContain('cannot be changed after it was received');
      expect(await bad("status = 'lost'")).toContain('van_offline_docs_status_chk');
      expect(await refusedBy(db.execute(sql.raw(`DELETE FROM van_offline_docs WHERE id = '${row?.id ?? ''}'`)))).toContain('never deleted');
      expect(await refusedBy(db.insert(schema.vanOfflineDocs).values({ companyId, dayId: x.s.day.id, visitId: row?.visitId ?? '', docKey: row?.docKey ?? '', kind: 'arrive', deviceRef: 'x', deviceTime: new Date(), status: 'accepted', payload: {} }))).toContain('van_offline_docs_key_uidx');
      expect(await refusedBy(db.insert(schema.vanOfflineDocs).values({ companyId, dayId: x.s.day.id, visitId: row?.visitId ?? '', docKey: randomUUID(), kind: 'transfer', deviceRef: 'x', deviceTime: new Date(), status: 'accepted', payload: {} }))).toContain('van_offline_docs_kind_chk');
    });
  });
});
