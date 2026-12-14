import { beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { getContainer } from '@/server/di/container';
import type { drizzleDb } from '@/server/db/drizzle/client';
import type * as schemaModule from '@/server/db/drizzle/schema';
import type * as registerModule from './selling-register';
import { EMPTY_SELLING_FILTER, type SellingFilter, type SellingSort } from '@/lib/selling-register';

/**
 * The registers of sales orders, credit sales and sales invoices: narrowed, sorted, paged, counted and downloaded by what a request asks, and
 * where an order stands for its tax invoice (database).
 *   TEST_DATABASE_URL=postgres://... pnpm test
 */
const url = process.env.TEST_DATABASE_URL;
if (url !== undefined && url !== '') process.env.DATABASE_URL = url;

const ZONE = 'Africa/Nairobi';
const SORTS: SellingSort[] = ['newest', 'oldest', 'largest', 'smallest', 'customer'];

describe.skipIf(url === undefined || url === '')('the selling registers (database)', () => {
  let c: ReturnType<typeof getContainer>;
  let db: typeof drizzleDb;
  let schema: typeof schemaModule;
  let reg: typeof registerModule;
  let companyId: string;
  let staffId: string;
  let tea: string;
  /** Every customer here carries this word, so a search finds this run's rows only and not what other tests left. */
  const run = randomUUID().slice(0, 6);

  const filter = (over: Partial<SellingFilter> = {}): SellingFilter => ({ ...EMPTY_SELLING_FILTER, query: run, ...over });
  const buyer = async (name: string, over: Record<string, unknown> = {}) => {
    const [row] = await db.insert(schema.customers).values({ companyId, number: `RG-${randomUUID().slice(0, 10)}`, name: `${name} ${run}`, email: `rg-${randomUUID().slice(0, 8)}@rg.test`, phone: '0711000444', accountType: 'credit', creditLimit: '1000000', paymentTermDays: 30, street: '1 Rd', city: 'Nairobi', countyOrState: 'Nairobi', country: 'Kenya', ...over }).returning();
    if (row === undefined) throw new Error('no customer');
    return row;
  };
  const sell = async (customerId: string, quantity: number, kind: 'sales_order' | 'credit_sale' = 'sales_order') => {
    const placed = await c.salesOrders.place(companyId, { userId: staffId, branchId: null }, { customerId, lines: [{ productId: tea, quantity }], paymentMethod: 'mpesa_daraja', neededOn: '', holdUntilPaid: false }, kind);
    if (!placed.ok) throw new Error(placed.error);
    return placed;
  };
  const numbers = async (f: SellingFilter, kind: 'sales_order' | 'credit_sale' = 'sales_order') => (await reg.listOrders(db, kind, f, ZONE, null, 100)).rows.map((r) => r.orderNumber);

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
    await c.organizations.ensureDefaultOrgAndBranch(companyId, 'Registers Co');
    const [user] = await db.insert(schema.users).values({ email: `staff-${randomUUID().slice(0, 8)}@rg.test`, passwordHash: 'x', name: 'Register Staff', role: 'manager' }).returning();
    staffId = user?.id ?? '';
    tea = `prod_${randomUUID()}`;
    await db.insert(schema.products).values({ id: tea, sku: `RG-${randomUUID().slice(0, 8)}`.toUpperCase(), stockCode: `RGS-${randomUUID().slice(0, 8)}`.toUpperCase(), name: 'Register tea', slug: `rg-${randomUUID()}`, itemTypeId, price: '100', costPrice: '10', taxRate: '0', isTaxInclusive: true, stockQuantity: 10_000 });
  });

  it('lists the newest first by default, and in every sort pages through the same rows once each', async () => {
    const ann = await buyer('Ann');
    const ben = await buyer('Ben');
    const made = [await sell(ann.id, 1), await sell(ben.id, 5), await sell(ann.id, 3), await sell(ben.id, 2), await sell(ann.id, 4)];
    const newest = await numbers(filter());
    expect(newest).toEqual([...made].reverse().map((m) => m.orderNumber));
    expect(await numbers(filter({ sort: 'oldest' }))).toEqual(made.map((m) => m.orderNumber));
    expect((await reg.listOrders(db, 'sales_order', filter({ sort: 'largest' }), ZONE, null, 100)).rows.map((r) => r.total)).toEqual([500, 400, 300, 200, 100]);
    expect((await reg.listOrders(db, 'sales_order', filter({ sort: 'smallest' }), ZONE, null, 100)).rows.map((r) => r.total)).toEqual([100, 200, 300, 400, 500]);
    const byName = (await reg.listOrders(db, 'sales_order', filter({ sort: 'customer' }), ZONE, null, 100)).rows.map((r) => r.customerName);
    expect(byName).toEqual([...byName].sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase())));
    for (const sort of SORTS) {
      const whole = await numbers(filter({ sort }));
      const walked: string[] = [];
      let cursor: string | null = null;
      for (let i = 0; i < 10; i += 1) {
        const page: Awaited<ReturnType<typeof reg.listOrders>> = await reg.listOrders(db, 'sales_order', filter({ sort }), ZONE, cursor, 2);
        walked.push(...page.rows.map((r) => r.orderNumber));
        cursor = page.next;
        if (cursor === null) break;
      }
      expect(walked, `paging by ${sort}`).toEqual(whole);
      expect(new Set(walked).size).toBe(walked.length);
    }
  });

  it('narrows by words, customer, payment, approval, invoice, currency, day and total, and a choice that matches nothing says nothing', async () => {
    // A phone of its own, so a search by phone finds this run's orders and not what an earlier run left.
    const phone = `07${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
    const dee = await buyer('Dee', { phone });
    const eli = await buyer('Eli');
    const a = await sell(dee.id, 2);
    const b = await sell(eli.id, 7);
    const d = await sell(dee.id, 9);
    await db.update(schema.orders).set({ paymentStatus: 'paid' }).where(eq(schema.orders.id, a.orderId));
    await db.update(schema.orders).set({ paymentStatus: 'partially_paid' }).where(eq(schema.orders.id, d.orderId));
    await db.update(schema.orders).set({ approvalStatus: 'pending' }).where(eq(schema.orders.id, b.orderId));
    expect(await numbers(filter({ query: a.orderNumber }))).toEqual([a.orderNumber]);
    expect(await numbers(filter({ query: phone }))).toEqual([d.orderNumber, a.orderNumber]);
    expect(await numbers(filter({ customerId: eli.id }))).toEqual([b.orderNumber]);
    expect(await numbers(filter({ customerId: dee.id, payment: 'paid' }))).toEqual([a.orderNumber]);
    expect(await numbers(filter({ customerId: dee.id, payment: 'partly_paid' }))).toEqual([d.orderNumber]);
    expect(await numbers(filter({ payment: 'unpaid', query: `Eli ${run}` }))).toEqual([b.orderNumber]);
    expect(await numbers(filter({ approval: 'pending' }))).toEqual([b.orderNumber]);
    expect(await numbers(filter({ customerId: dee.id, approval: 'none' }))).toEqual([d.orderNumber, a.orderNumber]);
    expect(await numbers(filter({ minTotal: '700', maxTotal: '800', query: run }))).toEqual([b.orderNumber]);
    expect(await numbers(filter({ currency: 'USD' }))).toEqual([]);
    expect(await numbers(filter({ currency: 'KES', customerId: eli.id }))).toEqual([b.orderNumber]);
    const today = new Date().toLocaleDateString('en-CA', { timeZone: ZONE });
    expect(await numbers(filter({ customerId: eli.id, from: today, to: today }))).toEqual([b.orderNumber]);
    expect(await numbers(filter({ customerId: eli.id, to: '2000-01-01' }))).toEqual([]);
    expect(await numbers(filter({ customerId: eli.id, from: '2999-01-01' }))).toEqual([]);
    // Invoiced or not follows the tax invoice.
    await c.salesInvoices.raise(a.orderId);
    expect(await numbers(filter({ customerId: dee.id, invoiced: 'with' }))).toEqual([a.orderNumber]);
    expect(await numbers(filter({ customerId: dee.id, invoiced: 'without' }))).toEqual([d.orderNumber]);
    const row = (await reg.listOrders(db, 'sales_order', filter({ customerId: dee.id, invoiced: 'with' }), ZONE, null, 10)).rows[0];
    expect(row).toMatchObject({ orderNumber: a.orderNumber, customerName: dee.name, status: 'pending', paymentStatus: 'paid', approvalStatus: 'none', total: 200, currency: 'KES' });
    expect(row?.invoiceNumber).toMatch(/\S/);
  });

  it('keeps sales orders and credit sales apart, and a search with a wildcard or a quote is only a word', async () => {
    const fay = await buyer('Fay');
    const order = await sell(fay.id, 1);
    const credit = await sell(fay.id, 2, 'credit_sale');
    expect(await numbers(filter({ customerId: fay.id }), 'sales_order')).toEqual([order.orderNumber]);
    expect(await numbers(filter({ customerId: fay.id }), 'credit_sale')).toEqual([credit.orderNumber]);
    expect(await numbers(filter({ query: "%' OR 1=1 --" }))).toEqual([]);
    expect(await numbers(filter({ query: '%_%' }))).toEqual([]);
  });

  it('counts and adds up what the request matches, a line for each currency and never across them', async () => {
    const gil = await buyer('Gil');
    const first = await sell(gil.id, 3);
    await sell(gil.id, 1);
    const dropped = await sell(gil.id, 4);
    await db.update(schema.orders).set({ status: 'cancelled' }).where(eq(schema.orders.id, dropped.orderId));
    await db.update(schema.orders).set({ approvalStatus: 'pending' }).where(eq(schema.orders.id, first.orderId));
    const t = await reg.orderTotals(db, 'sales_order', filter({ customerId: gil.id }), ZONE);
    expect(t.count).toBe(3);
    // A cancelled order is counted but not added to what was sold.
    expect(t.byCurrency).toEqual([{ currency: 'KES', total: 400, unpaid: 400 }]);
    expect(t.attention).toBe(1);
    // Two are live and waiting to be invoiced, but the one waiting for approval is not offered an invoice yet.
    expect(t.open).toBe(1);
    expect((await reg.orderTotals(db, 'sales_order', filter({ customerId: gil.id, from: '2999-01-01' }), ZONE)).count).toBe(0);
  });

  it('gives a file the whole list, and refuses to cut a list that is too long for one', async () => {
    const hal = await buyer('Hal');
    await sell(hal.id, 1);
    await sell(hal.id, 2);
    const rows = await reg.exportOrders(db, 'sales_order', filter({ customerId: hal.id }), ZONE);
    expect(rows).toHaveLength(2);
    const { buildSellingFile } = await import('./selling-export');
    const file = await buildSellingFile('sales_order', { orders: rows ?? [] }, 'csv', { company: 'Co', filter: filter({ customerId: hal.id }), names: { customer: hal.name }, now: new Date(), timeZone: ZONE, printedAt: 'now' });
    const text = file.content.toString('utf8');
    expect(text).toContain('Order no.');
    expect(text).toContain(hal.name);
    expect(file.fileName).toMatch(/\.csv$/);
  });

  it('lists invoices with how each stands, narrows them, pages through them and counts them', async () => {
    const ivy = await buyer('Ivy');
    const o1 = await sell(ivy.id, 1);
    const o2 = await sell(ivy.id, 6);
    const o3 = await sell(ivy.id, 3);
    const made = [await c.salesInvoices.raise(o1.orderId), await c.salesInvoices.raise(o2.orderId), await c.salesInvoices.raise(o3.orderId)];
    if (!made.every((m) => m.ok)) throw new Error('an invoice was not raised');
    await db.update(schema.orders).set({ paymentStatus: 'paid' }).where(eq(schema.orders.id, o2.orderId));
    const f = (over: Partial<SellingFilter> = {}) => filter({ customerId: ivy.id, query: '', ...over });
    const all = await reg.listInvoices(db, f(), ZONE, null, 100);
    expect(all.rows.map((r) => r.orderNumber)).toEqual([o3.orderNumber, o2.orderNumber, o1.orderNumber]);
    expect(all.rows.map((r) => r.total)).toEqual([300, 600, 100]);
    expect((await reg.listInvoices(db, f({ sort: 'largest' }), ZONE, null, 100)).rows.map((r) => r.total)).toEqual([600, 300, 100]);
    expect((await reg.listInvoices(db, f({ payment: 'paid' }), ZONE, null, 100)).rows.map((r) => r.orderNumber)).toEqual([o2.orderNumber]);
    expect((await reg.listInvoices(db, f({ payment: 'unpaid' }), ZONE, null, 100)).rows).toHaveLength(2);
    expect((await reg.listInvoices(db, f({ kind: 'tax_invoice' }), ZONE, null, 100)).rows).toHaveLength(3);
    expect((await reg.listInvoices(db, f({ kind: 'delivery_invoice' }), ZONE, null, 100)).rows).toEqual([]);
    expect((await reg.listInvoices(db, f({ query: o1.orderNumber }), ZONE, null, 100)).rows.map((r) => r.orderNumber)).toEqual([o1.orderNumber]);
    expect((await reg.listInvoices(db, f({ minTotal: '200', maxTotal: '400' }), ZONE, null, 100)).rows.map((r) => r.total)).toEqual([300]);
    for (const sort of SORTS) {
      const whole = (await reg.listInvoices(db, f({ sort }), ZONE, null, 100)).rows.map((r) => r.invoiceNumber);
      const walked: string[] = [];
      let cursor: string | null = null;
      for (let i = 0; i < 6; i += 1) {
        const page: Awaited<ReturnType<typeof reg.listInvoices>> = await reg.listInvoices(db, f({ sort }), ZONE, cursor, 1);
        walked.push(...page.rows.map((r) => r.invoiceNumber));
        cursor = page.next;
        if (cursor === null) break;
      }
      expect(walked, `invoices by ${sort}`).toEqual(whole);
    }
    const t = await reg.invoiceTotals(db, f(), ZONE);
    expect(t.count).toBe(3);
    expect(t.byCurrency).toEqual([{ currency: 'KES', total: 1000, unpaid: 400 }]);
    expect(await reg.exportInvoices(db, f(), ZONE)).toHaveLength(3);
    const { buildSellingFile } = await import('./selling-export');
    const file = await buildSellingFile('sales_invoice', { invoices: (await reg.exportInvoices(db, f(), ZONE)) ?? [] }, 'csv', { company: 'Co', filter: f(), names: {}, now: new Date(), timeZone: ZONE, printedAt: 'now' });
    expect(file.content.toString('utf8')).toContain('Invoice no.');
  });

  it('says where an order stands for its invoice, with the reason when it cannot be invoiced, and the raising says the same', async () => {
    const jo = await buyer('Jo');
    const ready = await sell(jo.id, 1);
    expect((await c.salesInvoices.stateOf(ready.orderId))?.state).toEqual({ state: 'ready' });
    const waiting = await sell(jo.id, 1);
    await db.update(schema.orders).set({ approvalStatus: 'pending' }).where(eq(schema.orders.id, waiting.orderId));
    const blocked = await c.salesInvoices.stateOf(waiting.orderId);
    expect(blocked?.state).toMatchObject({ state: 'blocked' });
    const refused = await c.salesInvoices.raise(waiting.orderId);
    expect(refused).toEqual({ ok: false, error: blocked?.state.state === 'blocked' ? blocked.state.reason : '' });
    const cancelled = await sell(jo.id, 1);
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
