import { beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { getContainer } from '@/server/di/container';
import type { drizzleDb } from '@/server/db/drizzle/client';
import type * as schemaModule from '@/server/db/drizzle/schema';
import type * as registerModule from './selling-register';
import { EMPTY_SELLING_FILTER, type SellingFilter } from '@/lib/selling-register';

/**
 * The lists staff sell from (sales orders, credit sales, sales invoices): the day, whose, the words typed, the views and the order, paged
 * through a page at a time; and where an order stands for its tax invoice (database).
 *   TEST_DATABASE_URL=postgres://... pnpm test
 */
const url = process.env.TEST_DATABASE_URL;
if (url !== undefined && url !== '') process.env.DATABASE_URL = url;

const ZONE = 'Africa/Nairobi';

describe.skipIf(url === undefined || url === '')('the selling lists (database)', () => {
  let c: ReturnType<typeof getContainer>;
  let db: typeof drizzleDb;
  let schema: typeof schemaModule;
  let reg: typeof registerModule;
  let companyId: string;
  let ann: string;
  let ben: string;
  let tea: string;
  /** Every customer here carries this word, so a search finds this run's rows only and not what other tests left. */
  const run = randomUUID().slice(0, 6);
  const today = new Date().toLocaleDateString('en-CA', { timeZone: ZONE });

  const filter = (over: Partial<SellingFilter> = {}): SellingFilter => ({ ...EMPTY_SELLING_FILTER, query: run, who: 'all', ...over });
  const buyer = async (name: string, over: Record<string, unknown> = {}) => {
    const [row] = await db.insert(schema.customers).values({ companyId, number: `RG-${randomUUID().slice(0, 10)}`, name: `${name} ${run}`, email: `rg-${randomUUID().slice(0, 8)}@rg.test`, phone: '0711000444', accountType: 'credit', creditLimit: '1000000', paymentTermDays: 30, street: '1 Rd', city: 'Nairobi', countyOrState: 'Nairobi', country: 'Kenya', ...over }).returning();
    if (row === undefined) throw new Error('no customer');
    return row;
  };
  const sell = async (by: string, customerId: string, quantity: number, kind: 'sales_order' | 'credit_sale' = 'sales_order') => {
    const placed = await c.salesOrders.place(companyId, { userId: by, branchId: null }, { customerId, lines: [{ productId: tea, quantity }], paymentMethod: 'mpesa_daraja', neededOn: '', holdUntilPaid: false }, kind);
    if (!placed.ok) throw new Error(placed.error);
    return placed;
  };
  const numbers = async (f: SellingFilter, me: string, kind: 'sales_order' | 'credit_sale' = 'sales_order') => (await reg.listOrders(db, kind, f, ZONE, me, null, 100)).rows.map((r) => r.orderNumber);
  const staff = async (name: string) => {
    const [user] = await db.insert(schema.users).values({ email: `${name}-${randomUUID().slice(0, 8)}@rg.test`, passwordHash: 'x', name, role: 'manager' }).returning();
    return user?.id ?? '';
  };

  beforeAll(async () => {
    process.env.DATA_ENCRYPTION_KEY ??= Buffer.alloc(32, 7).toString('base64');
    const mod = await import('@/server/di/container');
    db = (await import('@/server/db/drizzle/client')).drizzleDb;
    schema = await import('@/server/db/drizzle/schema');
    reg = await import('./selling-register');
    c = mod.getContainer();
    companyId = (await c.companySettings.ensureSeeded()).id;
    await c.reasonCodes.ensureSystemReasons(companyId);
    const itemTypeId = `it_rg_${randomUUID().slice(0, 8)}`;
    await db.insert(schema.itemTypes).values({ id: itemTypeId, code: Math.floor(Math.random() * 1e9), name: itemTypeId });
    await db.insert(schema.currencies).values({ code: 'KES', name: 'Kenyan Shilling', symbol: 'KSh', isBaseCurrency: true }).onConflictDoNothing();
    await c.organizations.ensureDefaultOrgAndBranch(companyId, 'Lists Co');
    ann = await staff('Ann');
    ben = await staff('Ben');
    tea = `prod_${randomUUID()}`;
    await db.insert(schema.products).values({ id: tea, sku: `RG-${randomUUID().slice(0, 8)}`.toUpperCase(), stockCode: `RGS-${randomUUID().slice(0, 8)}`.toUpperCase(), name: 'List tea', slug: `rg-${randomUUID()}`, itemTypeId, price: '100', costPrice: '10', taxRate: '0', isTaxInclusive: true, stockQuantity: 10_000 });
  });

  it('shows a person their own orders, and everyone\'s only when asked for them', async () => {
    const cus = await buyer('Mine');
    const a1 = await sell(ann, cus.id, 1);
    const b1 = await sell(ben, cus.id, 2);
    const a2 = await sell(ann, cus.id, 3);
    const only = (me: string, who: 'mine' | 'all') => numbers(filter({ who, query: cus.name }), me);
    expect(await only(ann, 'mine')).toEqual([a2.orderNumber, a1.orderNumber]);
    expect(await only(ben, 'mine')).toEqual([b1.orderNumber]);
    expect(await only(ann, 'all')).toEqual([a2.orderNumber, b1.orderNumber, a1.orderNumber]);
    // A person with nothing of their own sees nothing, whoever's orders there are.
    expect(await only(await staff('Cy'), 'mine')).toEqual([]);
  });

  it('carries the number on the customer\'s card and the name of the order\'s branch', async () => {
    const cus = await buyer('Numbered');
    const [branch] = await db.select().from(schema.branches).where(eq(schema.branches.companyId, companyId)).limit(1);
    const placed = await c.salesOrders.place(companyId, { userId: ann, branchId: branch?.id ?? null }, { customerId: cus.id, lines: [{ productId: tea, quantity: 1 }], paymentMethod: 'mpesa_daraja', neededOn: '', holdUntilPaid: false }, 'sales_order');
    if (!placed.ok) throw new Error(placed.error);
    const found = (await reg.listOrders(db, 'sales_order', filter({ query: cus.name }), ZONE, ann, null, 10)).rows;
    expect(found.map((r) => [r.orderNumber, r.customerNumber, r.branch])).toEqual([[placed.orderNumber, cus.number, branch?.name ?? null]]);
  });

  it('shows the newest first by default, the oldest first when asked, and pages through the same rows once each in both', async () => {
    const cus = await buyer('Order');
    const made = [await sell(ann, cus.id, 1), await sell(ann, cus.id, 5), await sell(ann, cus.id, 3), await sell(ann, cus.id, 2), await sell(ann, cus.id, 4)].map((m) => m.orderNumber);
    const f = (sort: 'newest' | 'oldest') => filter({ who: 'mine', query: cus.name, sort });
    expect(await numbers(f('newest'), ann)).toEqual([...made].reverse());
    expect(await numbers(f('oldest'), ann)).toEqual(made);
    for (const sort of ['newest', 'oldest'] as const) {
      const walked: string[] = [];
      let cursor: string | null = null;
      for (let i = 0; i < 10; i += 1) {
        const page: Awaited<ReturnType<typeof reg.listOrders>> = await reg.listOrders(db, 'sales_order', f(sort), ZONE, ann, cursor, 2);
        walked.push(...page.rows.map((r) => r.orderNumber));
        cursor = page.next;
        if (cursor === null) break;
      }
      expect(walked, `paging ${sort}`).toEqual(await numbers(f(sort), ann));
      expect(new Set(walked).size).toBe(walked.length);
    }
  });

  it('shows the company\'s day: today\'s orders for today, none for another day, and every day when no day is named', async () => {
    const cus = await buyer('Day');
    const o = await sell(ann, cus.id, 1);
    const f = (over: Partial<SellingFilter>) => filter({ who: 'mine', query: cus.name, ...over });
    expect(await numbers(f({ from: today, to: today }), ann)).toEqual([o.orderNumber]);
    expect(await numbers(f({}), ann)).toEqual([o.orderNumber]);
    expect(await numbers(f({ from: '2000-01-01', to: '2000-01-01' }), ann)).toEqual([]);
    expect(await numbers(f({ from: '2999-01-01', to: '2999-01-01' }), ann)).toEqual([]);
    // An order made late in the evening belongs to the company's day, not to UTC's.
    await db.update(schema.orders).set({ createdAt: new Date(`${today}T23:30:00+03:00`) }).where(eq(schema.orders.id, o.orderId));
    expect(await numbers(f({ from: today, to: today }), ann)).toEqual([o.orderNumber]);
    await db.update(schema.orders).set({ createdAt: new Date(`${today}T00:10:00+03:00`) }).where(eq(schema.orders.id, o.orderId));
    expect(await numbers(f({ from: today, to: today }), ann)).toEqual([o.orderNumber]);
  });

  it('finds an order by its number, the customer or a phone, and narrows by payment, approval and invoice', async () => {
    // A phone of its own, so a search by phone finds this run's orders and not what an earlier run left.
    const phone = `07${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
    const dee = await buyer('Dee', { phone });
    const eli = await buyer('Eli');
    const a = await sell(ann, dee.id, 2);
    const b = await sell(ann, eli.id, 7);
    const d = await sell(ann, dee.id, 9);
    await db.update(schema.orders).set({ paymentStatus: 'paid' }).where(eq(schema.orders.id, a.orderId));
    await db.update(schema.orders).set({ paymentStatus: 'partially_paid' }).where(eq(schema.orders.id, d.orderId));
    await db.update(schema.orders).set({ approvalStatus: 'pending' }).where(eq(schema.orders.id, b.orderId));
    const mine = (over: Partial<SellingFilter>) => numbers(filter({ who: 'mine', ...over }), ann);
    expect(await mine({ query: a.orderNumber })).toEqual([a.orderNumber]);
    expect(await mine({ query: phone })).toEqual([d.orderNumber, a.orderNumber]);
    expect(await mine({ query: dee.name, payment: 'paid' })).toEqual([a.orderNumber]);
    expect(await mine({ query: dee.name, payment: 'partly_paid' })).toEqual([d.orderNumber]);
    expect(await mine({ query: eli.name, payment: 'unpaid' })).toEqual([b.orderNumber]);
    expect(await mine({ query: run, approval: 'pending' })).toEqual([b.orderNumber]);
    expect(await mine({ query: dee.name, approval: 'none' })).toEqual([d.orderNumber, a.orderNumber]);
    await c.salesInvoices.raise(a.orderId);
    expect(await mine({ query: dee.name, invoiced: 'with' })).toEqual([a.orderNumber]);
    expect(await mine({ query: dee.name, invoiced: 'without' })).toEqual([d.orderNumber]);
    const row = (await reg.listOrders(db, 'sales_order', filter({ who: 'mine', query: dee.name, invoiced: 'with' }), ZONE, ann, null, 10)).rows[0];
    expect(row).toMatchObject({ orderNumber: a.orderNumber, customerName: dee.name, status: 'pending', paymentStatus: 'paid', approvalStatus: 'none', total: 200, currency: 'KES' });
    expect(row?.invoiceNumber).toMatch(/\S/);
  });

  it('keeps sales orders and credit sales apart, and a search with a wildcard or a quote is only a word', async () => {
    const fay = await buyer('Fay');
    const order = await sell(ann, fay.id, 1);
    const credit = await sell(ann, fay.id, 2, 'credit_sale');
    expect(await numbers(filter({ who: 'mine', query: fay.name }), ann, 'sales_order')).toEqual([order.orderNumber]);
    expect(await numbers(filter({ who: 'mine', query: fay.name }), ann, 'credit_sale')).toEqual([credit.orderNumber]);
    expect(await numbers(filter({ query: "%' OR 1=1 --" }), ann)).toEqual([]);
    expect(await numbers(filter({ query: '%_%' }), ann)).toEqual([]);
  });

  it('counts and adds up what the request matches, a line for each currency and never across them', async () => {
    const gil = await buyer('Gil');
    await sell(ann, gil.id, 3);
    await sell(ann, gil.id, 1);
    const dropped = await sell(ann, gil.id, 4);
    await sell(ben, gil.id, 6);
    await db.update(schema.orders).set({ status: 'cancelled' }).where(eq(schema.orders.id, dropped.orderId));
    // A cancelled order is counted but not added to what was sold; another person's order is not the person's own.
    expect(await reg.orderTotals(db, 'sales_order', filter({ who: 'mine', query: gil.name }), ZONE, ann)).toEqual({ count: 3, byCurrency: [{ currency: 'KES', total: 400 }] });
    expect(await reg.orderTotals(db, 'sales_order', filter({ who: 'all', query: gil.name }), ZONE, ann)).toEqual({ count: 4, byCurrency: [{ currency: 'KES', total: 1000 }] });
    expect((await reg.orderTotals(db, 'sales_order', filter({ who: 'mine', query: gil.name, from: '2999-01-01', to: '2999-01-01' }), ZONE, ann)).count).toBe(0);
  });

  it('lists invoices of the person\'s own orders, by day, payment and signing, pages through them and adds them up', async () => {
    const ivy = await buyer('Ivy');
    const o1 = await sell(ann, ivy.id, 1);
    const o2 = await sell(ann, ivy.id, 6);
    const o3 = await sell(ann, ivy.id, 3);
    const theirs = await sell(ben, ivy.id, 8);
    const made = [await c.salesInvoices.raise(o1.orderId), await c.salesInvoices.raise(o2.orderId), await c.salesInvoices.raise(o3.orderId), await c.salesInvoices.raise(theirs.orderId)];
    if (!made.every((m) => m.ok)) throw new Error('an invoice was not raised');
    await db.update(schema.orders).set({ paymentStatus: 'paid' }).where(eq(schema.orders.id, o2.orderId));
    const f = (over: Partial<SellingFilter> = {}) => filter({ who: 'mine', query: ivy.name, ...over });
    const list = async (g: SellingFilter, me = ann) => (await reg.listInvoices(db, g, ZONE, me, null, 100)).rows;
    expect((await list(f())).map((r) => r.orderNumber)).toEqual([o3.orderNumber, o2.orderNumber, o1.orderNumber]);
    expect((await list(f({ sort: 'oldest' }))).map((r) => r.orderNumber)).toEqual([o1.orderNumber, o2.orderNumber, o3.orderNumber]);
    expect((await list(f({ who: 'all' }))).map((r) => r.orderNumber)).toEqual([theirs.orderNumber, o3.orderNumber, o2.orderNumber, o1.orderNumber]);
    expect((await list(f(), ben)).map((r) => r.orderNumber)).toEqual([theirs.orderNumber]);
    expect((await list(f({ payment: 'paid' }))).map((r) => r.orderNumber)).toEqual([o2.orderNumber]);
    expect(await list(f({ payment: 'unpaid' }))).toHaveLength(2);
    expect((await list(f({ query: o1.orderNumber }))).map((r) => r.orderNumber)).toEqual([o1.orderNumber]);
    expect(await list(f({ from: today, to: today }))).toHaveLength(3);
    expect(await list(f({ from: '2000-01-01', to: '2000-01-01' }))).toEqual([]);
    expect(await list(f({ signing: 'signed' }))).toEqual([]);
    for (const sort of ['newest', 'oldest'] as const) {
      const whole = (await list(f({ sort }))).map((r) => r.invoiceNumber);
      const walked: string[] = [];
      let cursor: string | null = null;
      for (let i = 0; i < 6; i += 1) {
        const page: Awaited<ReturnType<typeof reg.listInvoices>> = await reg.listInvoices(db, f({ sort }), ZONE, ann, cursor, 1);
        walked.push(...page.rows.map((r) => r.invoiceNumber));
        cursor = page.next;
        if (cursor === null) break;
      }
      expect(walked, `invoices ${sort}`).toEqual(whole);
    }
    expect(await reg.invoiceTotals(db, f(), ZONE, ann)).toEqual({ count: 3, byCurrency: [{ currency: 'KES', total: 1000 }] });
    expect(await reg.invoiceTotals(db, f({ who: 'all' }), ZONE, ann)).toEqual({ count: 4, byCurrency: [{ currency: 'KES', total: 1800 }] });
  });

  it('says where an order stands for its invoice, with the reason when it cannot be invoiced, and the raising says the same', async () => {
    const jo = await buyer('Jo');
    const ready = await sell(ann, jo.id, 1);
    expect((await c.salesInvoices.stateOf(ready.orderId))?.state).toEqual({ state: 'ready' });
    const waiting = await sell(ann, jo.id, 1);
    await db.update(schema.orders).set({ approvalStatus: 'pending' }).where(eq(schema.orders.id, waiting.orderId));
    const blocked = await c.salesInvoices.stateOf(waiting.orderId);
    expect(blocked?.state).toMatchObject({ state: 'blocked' });
    const refused = await c.salesInvoices.raise(waiting.orderId);
    expect(refused).toEqual({ ok: false, error: blocked?.state.state === 'blocked' ? blocked.state.reason : '' });
    const cancelled = await sell(ann, jo.id, 1);
    await db.update(schema.orders).set({ status: 'cancelled' }).where(eq(schema.orders.id, cancelled.orderId));
    const gone = (await c.salesInvoices.stateOf(cancelled.orderId))?.state;
    expect(gone?.state).toBe('blocked');
    expect(gone?.state === 'blocked' ? gone.reason : '').toMatch(/cancelled/);
    const made = await c.salesInvoices.raise(ready.orderId);
    if (!made.ok) throw new Error(made.error);
    expect((await c.salesInvoices.stateOf(ready.orderId))?.state).toEqual({ state: 'issued', invoiceNumber: made.invoiceNumber });
    expect(await c.salesInvoices.raise(ready.orderId)).toEqual({ ok: false, error: `Order ${ready.orderNumber} already has a tax invoice.` });
    expect(await c.salesInvoices.stateOf('ord_missing')).toBeNull();
  });
});
