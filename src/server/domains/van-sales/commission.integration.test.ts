import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { getContainer } from '@/server/di/container';
import type { drizzleDb } from '@/server/db/drizzle/client';
import type * as schemaModule from '@/server/db/drizzle/schema';
import type { Actor } from '@/server/kernel/context';
import { businessDate } from '@/server/kernel/numbering/business-date';
import { holdLedgerSwitch, settleFinanceBacklog } from '@/server/domains/stock/test-support';
import { VAN_SALES_DEFAULTS } from '@/lib/van-sales/settings';
import { dayNumber, maskOf, weekdayIndex } from '@/lib/van-sales/visits';

/**
 * Rep commission (database): worked out once for each closed day from the day's own records, by the rule of the moment; approved, paid and set
 * aside in order; never changed behind the screen's back.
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

describe.skipIf(url === undefined || url === '')('rep commission (database)', () => {
  let c: ReturnType<typeof getContainer>;
  let db: typeof drizzleDb;
  let schema: typeof schemaModule;
  let release: () => Promise<void> = () => Promise.resolve();
  let companyId: string;
  let branchId: string;
  let itemTypeId: string;
  let warehouse: string;
  const actor: Actor = { type: 'user', id: 'comm-test' };
  const reason = { code: 'POLICY_CHANGE' };
  const tag = randomUUID().slice(0, 6);
  let seq = 0;
  const next = () => ++seq;
  const name = (base: string) => `${base} ${tag}${String(next())}`;
  const monday = firstMonday();
  const noLimits = { maxDiscountPercent: 0, maxCreditPerDay: 0, mayOverridePrice: false, maySellOnCredit: false };
  const period = { from: addDays(monday, -1), to: addDays(monday, 1) };

  /** A closed day for a new rep that sold: one order of `quantity` of a product at 100, taken on the first of two visits (one visit made). */
  const closedDay = async (quantity: number) => {
    const [user] = await db.insert(schema.users).values({ email: `cm-${randomUUID().slice(0, 8)}@comm.test`, passwordHash: 'x', name: name('CRep'), role: 'super_admin' }).returning();
    if (user === undefined) throw new Error('no user');
    const rep = await c.salesReps.create(companyId, actor, { userId: user.id, phone: '', homeBranchId: null, modes: ['van_sell', 'pre_sell'], limits: noLimits });
    const route = await c.salesRoutes.create(companyId, actor, { code: `C${tag}${String(next())}`.toUpperCase(), name: name('CRoute'), branchId, mode: 'pre_sell', defaultVanId: null, defaultRepId: rep.id });
    const customers: { id: string }[] = [];
    for (let i = 0; i < 2; i++) {
      const [row] = await db.insert(schema.customers).values({ companyId, number: `CM${tag}${String(next())}`.toUpperCase(), name: name('Duka'), accountType: 'cash' }).returning();
      if (row === undefined) throw new Error('no customer');
      await c.salesRoutes.addStop(companyId, actor, route.id, { customerId: row.id, visitDays: maskOf([0]), every: 1, anchor: monday, note: '' });
      customers.push(row);
    }
    const productId = `prod_${randomUUID()}`;
    await db.insert(schema.products).values({ id: productId, sku: `CM-${randomUUID().slice(0, 8)}`.toUpperCase(), stockCode: `CMS-${randomUUID().slice(0, 8)}`.toUpperCase(), name: name('Crate'), slug: `cm-${randomUUID()}`, itemTypeId, price: '100', costPrice: '50' });
    await db.transaction(async (tx) => await c.stockLedger.post(tx, { companyId, productId, locationId: warehouse, type: 'receipt', quantity: 1000, unitCost: 50, actor: { type: 'user', id: 'seed' }, note: 'seed' }));
    const day = (await c.vanDays.plan(companyId, actor, { routeId: route.id, date: monday })).day;
    const visits = (await c.vanDays.find(companyId, day.id))?.visits ?? [];
    const first = visits.find((v) => v.customerId === customers[0]?.id);
    const placed = await c.salesOrders.place(companyId, { userId: user.id, branchId }, { customerId: customers[0]?.id ?? '', lines: [{ productId, quantity }], paymentMethod: 'counter', neededOn: '', holdUntilPaid: false }, 'sales_order');
    if (!placed.ok) throw new Error(placed.error);
    await db.insert(schema.vanDayOrders).values({ companyId, dayId: day.id, visitId: first?.id ?? '', orderId: placed.orderId, kind: 'order', total: String(quantity * 100), createdBy: 'test' });
    if (first !== undefined) await db.update(schema.vanVisits).set({ status: 'done', outcome: 'order_taken' }).where(eq(schema.vanVisits.id, first.id));
    const second = visits.find((v) => v.customerId === customers[1]?.id);
    if (second !== undefined) await db.update(schema.vanVisits).set({ status: 'skipped', skipReason: 'Not visited today' } as never).where(eq(schema.vanVisits.id, second.id)).catch(() => undefined);
    await db.update(schema.vanDays).set({ status: 'closed' }).where(eq(schema.vanDays.id, day.id));
    return { rep, day, user };
  };

  beforeAll(async () => {
    process.env.DATA_ENCRYPTION_KEY ??= Buffer.alloc(32, 7).toString('base64');
    release = await holdLedgerSwitch(url);
    const mod = await import('@/server/di/container');
    db = (await import('@/server/db/drizzle/client')).drizzleDb;
    schema = await import('@/server/db/drizzle/schema');
    c = mod.getContainer();
    companyId = (await c.companySettings.ensureSeeded()).id;
    await c.reasonCodes.ensureSystemReasons(companyId);
    await db.insert(schema.currencies).values({ code: 'KES', name: 'Kenyan Shilling', symbol: 'KSh', isBaseCurrency: true }).onConflictDoNothing();
    itemTypeId = `it_cm_${randomUUID().slice(0, 8)}`;
    await db.insert(schema.itemTypes).values({ id: itemTypeId, code: Math.floor(Math.random() * 1e9), name: itemTypeId });
    const [branch] = await db.insert(schema.branches).values({ companyId, name: name('Comm branch'), code: `CB${tag}${String(next())}`.toUpperCase().slice(0, 10) } as never).returning();
    branchId = branch?.id ?? '';
    warehouse = (await c.stockLocations.create(companyId, { code: `CW${tag}`.toUpperCase(), name: `Comm warehouse ${tag}`, kind: 'warehouse', branchId })).id;
    await c.stockShadow.setShadow(companyId, false);
    await c.stockSettings.setLedgerMode(companyId, true, { requireCleanShadow: false });
    const now = await c.vanSalesSettings.screen(companyId);
    await c.vanSalesSettings.save(companyId, actor, { ...VAN_SALES_DEFAULTS, ...now.settings, vanSell: true, preSell: true }, now.version, reason);
  }, 120_000);

  afterAll(async () => {
    await db.update(schema.salesRoutes).set({ status: 'stopped', statusReason: 'Cleared after a test run' }).where(eq(schema.salesRoutes.status, 'active'));
    await c.stockSettings.setLedgerMode(companyId, false);
    await settleFinanceBacklog(c.finance);
    await release();
  }, 120_000);

  const turnOn = async () => {
    const s = await c.vanCommission.screen(companyId);
    if (!s.enabled) await c.vanCommission.setEnabled(companyId, actor, true, s.version, reason);
  };

  it('is off until switched on, and refuses to work anything out while off', async () => {
    const before = await c.vanCommission.screen(companyId);
    expect(before.enabled).toBe(false);
    await expect(c.vanCommission.work(companyId, actor, period.from, period.to)).rejects.toThrow('switched off');
    await turnOn();
    expect((await c.vanCommission.screen(companyId)).enabled).toBe(true);
    await expect(c.vanCommission.setEnabled(companyId, actor, false, 0, reason)).rejects.toThrow('Someone else changed');
  });

  it('keeps one rule for each rep and one for everyone, and removes a rule', async () => {
    await turnOn();
    const a = await closedDay(1);
    await c.vanCommission.saveRule(companyId, actor, { method: 'percent', rate: 1 }, reason);
    await c.vanCommission.saveRule(companyId, actor, { method: 'percent', rate: 2 }, reason);
    await c.vanCommission.saveRule(companyId, actor, { repId: a.rep.id, method: 'per_unit', rate: 7 }, reason);
    const rules = (await c.vanCommission.screen(companyId)).rules;
    expect(rules.filter((r) => r.repId === null)).toHaveLength(1);
    expect(rules.find((r) => r.repId === null)).toMatchObject({ method: 'percent', rate: 2 });
    const own = rules.find((r) => r.repId === a.rep.id);
    expect(own).toMatchObject({ method: 'per_unit', rate: 7, repName: a.rep.name });
    await expect(c.vanCommission.saveRule(companyId, actor, { repId: randomUUID(), method: 'percent', rate: 1 }, reason)).rejects.toThrow('could not be found');
    await expect(c.vanCommission.saveRule(companyId, actor, { method: 'percent', rate: 150 }, reason)).rejects.toThrow('0 to 100');
    await c.vanCommission.removeRule(companyId, actor, own?.id, reason);
    expect((await c.vanCommission.screen(companyId)).rules.some((r) => r.repId === a.rep.id)).toBe(false);
    await expect(c.vanCommission.removeRule(companyId, actor, own?.id, reason)).rejects.toThrow('could not be found');
  });

  it('works a closed day out once, from its own records, and not again', async () => {
    await turnOn();
    const x = await closedDay(4);
    await c.vanCommission.saveRule(companyId, actor, { repId: x.rep.id, method: 'per_unit', rate: 5, bonusStrikeRate: 100, bonusAmount: 50 }, reason);
    const first = await c.vanCommission.work(companyId, actor, period.from, period.to);
    expect(first.worked).toBeGreaterThanOrEqual(1);
    const line = (await c.vanCommission.list(companyId, { repId: x.rep.id })).lines[0];
    expect(line).toMatchObject({ dayId: x.day.id, sales: 400, base: 20, bonus: 50, amount: 70, status: 'earned', strikeRate: 100 });
    expect(line?.rule).toContain('KES 5 for each unit');
    const again = await c.vanCommission.work(companyId, actor, period.from, period.to);
    expect(again.worked).toBe(0);
    expect(again.alreadyDone).toBeGreaterThanOrEqual(1);
    // Changing the rule afterwards leaves the worked-out day as it was.
    await c.vanCommission.saveRule(companyId, actor, { repId: x.rep.id, method: 'per_unit', rate: 9 }, reason);
    expect((await c.vanCommission.list(companyId, { repId: x.rep.id })).lines[0]?.amount).toBe(70);
  });

  it('leaves a day with no rule for later, and leaves out days that are not closed', async () => {
    await turnOn();
    const rules = (await c.vanCommission.screen(companyId)).rules;
    for (const r of rules) await c.vanCommission.removeRule(companyId, actor, r.id, reason);
    const x = await closedDay(1);
    const open = await closedDay(1);
    await db.update(schema.vanDays).set({ status: 'reconciling' }).where(eq(schema.vanDays.id, open.day.id));
    const r = await c.vanCommission.work(companyId, actor, period.from, period.to);
    expect(r.withoutRule).toBeGreaterThanOrEqual(1);
    expect((await c.vanCommission.list(companyId, { repId: x.rep.id })).lines).toEqual([]);
    await c.vanCommission.saveRule(companyId, actor, { method: 'percent', rate: 10 }, reason);
    await c.vanCommission.work(companyId, actor, period.from, period.to);
    expect((await c.vanCommission.list(companyId, { repId: x.rep.id })).lines[0]?.amount).toBe(10);
    expect((await c.vanCommission.list(companyId, { repId: open.rep.id })).lines).toEqual([]);
  });

  it('moves a day from earned to approved to paid in order, one rep and one reference at a time', async () => {
    await turnOn();
    await c.vanCommission.saveRule(companyId, actor, { method: 'percent', rate: 10 }, reason);
    const x = await closedDay(2);
    const y = await closedDay(3);
    await c.vanCommission.work(companyId, actor, period.from, period.to);
    const idOf = async (rep: string) => (await c.vanCommission.list(companyId, { repId: rep })).lines[0]?.id ?? '';
    const [ix, iy] = [await idOf(x.rep.id), await idOf(y.rep.id)];
    await expect(c.vanCommission.markPaid(companyId, actor, [ix], 'MP123')).rejects.toThrow('no longer where they were');
    expect(await c.vanCommission.approve(companyId, actor, [ix, iy])).toBe(2);
    await expect(c.vanCommission.approve(companyId, actor, [ix])).rejects.toThrow('no longer where they were');
    await expect(c.vanCommission.markPaid(companyId, actor, [ix], '  ')).rejects.toThrow('reference');
    await expect(c.vanCommission.markPaid(companyId, actor, [ix, iy], 'MP123')).rejects.toThrow('one rep');
    expect(await c.vanCommission.markPaid(companyId, actor, [ix], ' MP123 ')).toBe(1);
    const paid = (await c.vanCommission.list(companyId, { repId: x.rep.id })).lines[0];
    expect(paid).toMatchObject({ status: 'paid', paidReference: 'MP123' });
    await expect(c.vanCommission.setAside(companyId, actor, ix, 'Too late')).rejects.toThrow('already be paid');
    expect((await c.vanCommission.list(companyId, { repId: y.rep.id })).lines[0]?.status).toBe('approved');
  });

  it('sets a day aside with a reason, for good, and keeps it out of the totals', async () => {
    await turnOn();
    await c.vanCommission.saveRule(companyId, actor, { method: 'percent', rate: 10 }, reason);
    const x = await closedDay(2);
    await c.vanCommission.work(companyId, actor, period.from, period.to);
    const id = (await c.vanCommission.list(companyId, { repId: x.rep.id })).lines[0]?.id ?? '';
    await expect(c.vanCommission.setAside(companyId, actor, id, ' ')).rejects.toThrow('Say why');
    await c.vanCommission.setAside(companyId, actor, id, 'The day was entered for the wrong rep');
    expect((await c.vanCommission.list(companyId, { repId: x.rep.id })).lines[0]).toMatchObject({ status: 'set_aside', setAsideReason: 'The day was entered for the wrong rep' });
    await expect(c.vanCommission.approve(companyId, actor, [id])).rejects.toThrow('no longer where they were');
    expect(await c.vanCommission.work(companyId, actor, period.from, period.to)).toMatchObject({ worked: 0 });
  });

  it('is protected by the database: figures cannot change, nothing is deleted, no step is skipped', async () => {
    await turnOn();
    await c.vanCommission.saveRule(companyId, actor, { method: 'percent', rate: 10 }, reason);
    const x = await closedDay(2);
    await c.vanCommission.work(companyId, actor, period.from, period.to);
    const id = (await c.vanCommission.list(companyId, { repId: x.rep.id })).lines[0]?.id ?? '';
    await expect(db.update(schema.vanCommissions).set({ amount: '999', baseAmount: '999' }).where(eq(schema.vanCommissions.id, id))).rejects.toThrow();
    await expect(db.delete(schema.vanCommissions).where(eq(schema.vanCommissions.id, id))).rejects.toThrow();
    await expect(db.update(schema.vanCommissions).set({ status: 'paid', paidAt: new Date(), paidReference: 'X', approvedAt: new Date() }).where(eq(schema.vanCommissions.id, id))).rejects.toThrow();
    await expect(db.insert(schema.vanCommissions).values({ companyId, dayId: x.day.id, repId: x.rep.id, dayDate: monday, sales: '0', units: '0', visitsMade: 0, visitsWithSale: 0, ruleWords: 'x', baseAmount: '0', bonusAmount: '0', amount: '0', createdBy: 't' })).rejects.toThrow();
  });

  it('never shows or moves another company\'s days', async () => {
    const other = randomUUID();
    expect((await c.vanCommission.list(other, {})).lines).toEqual([]);
    await expect(c.vanCommission.approve(other, actor, [randomUUID()])).rejects.toThrow('no longer where they were');
    await expect(c.vanCommission.approve(companyId, actor, ['not-an-id'])).rejects.toThrow('could not be found');
    await expect(c.vanCommission.work(companyId, actor, '2026-01-01', '2026-12-31')).rejects.toThrow('93');
  });
});
