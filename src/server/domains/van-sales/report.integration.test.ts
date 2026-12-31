import { booksStart } from '@/server/testing/books-start';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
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
 * The van sales report (database): what a day contributed, read from the day's own records, grouped as asked and scoped to the company.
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

describe.skipIf(url === undefined || url === '')('the van sales report (database)', () => {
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

  const month = (): { from: string; to: string } => ({ from: addDays(monday, -1), to: addDays(monday, 1) });

  it('counts what a day sold from its own records, and groups by rep, route, van and date', async () => {
    await c.vanOffline.saveSettings(companyId, actor, { enabled: true, limits: { maxCreditPerDay: 20000, maxHours: 24 } }, reason);
    const x = await outDay();
    const method = (await packOf(x)).methods[0]?.id ?? '';
    await arrive(x, x.s.a.id);
    expect(accepted(await send(x, await doc(x, visitOf(x, x.s.a.id)?.id, cashSale(x.s.p, 3, 100, method))))).toBe('accepted');
    await c.vanRun.finish(companyId, as(x.s.user), x.s.day.id, visitOf(x, x.s.a.id)?.id ?? '', { outcome: 'sold', reason: '' }, true);
    await c.vanRun.skip(companyId, as(x.s.user), x.s.day.id, visitOf(x, x.s.b.id)?.id ?? '', 'Not visited today', true);

    const report = await c.vanReport.report(companyId, { ...month(), group: 'rep' });
    const mine = report.rows.find((r) => r.key === x.s.rep.id);
    expect(mine).toMatchObject({ days: 1, visitsPlanned: 2, visitsMade: 1, visitsWithSale: 1, strikeRate: 100, visitsAgainstPlan: 50, cashSales: 300, creditSales: 0, ordersTaken: 0, totalValue: 300, dropSize: 300, linesPerCall: 1 });
    expect(report.totals?.cashSales).toBeGreaterThanOrEqual(300);
    expect((await c.vanReport.report(companyId, { ...month(), group: 'route' })).rows.find((r) => r.key === x.s.route.id)).toMatchObject({ days: 1, totalValue: 300 });
    expect((await c.vanReport.report(companyId, { ...month(), group: 'van' })).rows.find((r) => r.key === x.s.van?.id)).toMatchObject({ days: 1, cashSales: 300 });
    expect((await c.vanReport.report(companyId, { ...month(), group: 'day' })).rows.find((r) => r.key === monday)?.cashSales).toBeGreaterThanOrEqual(300);
  });

  it('leaves out days outside the period and days that did not go out, and never shows another company\'s days', async () => {
    const planned = await plannedDay();
    const rows = (await c.vanReport.report(companyId, { ...month(), group: 'rep' })).rows;
    expect(rows.find((r) => r.key === planned.rep.id)).toBeUndefined();
    const later = await c.vanReport.report(companyId, { from: addDays(monday, 10), to: addDays(monday, 20), group: 'rep' });
    expect(later.rows).toEqual([]);
    expect((await c.vanReport.report(randomUUID(), { ...month(), group: 'rep' })).rows).toEqual([]);
  });

  it('refuses a period that is missing, backwards or longer than a year', async () => {
    await expect(c.vanReport.report(companyId, { from: '', to: monday, group: 'rep' })).rejects.toThrow('first and last day');
    await expect(c.vanReport.report(companyId, { from: monday, to: addDays(monday, -3), group: 'rep' })).rejects.toThrow('before the first');
    await expect(c.vanReport.report(companyId, { from: addDays(monday, -400), to: monday, group: 'rep' })).rejects.toThrow('at most 366');
  });
});
