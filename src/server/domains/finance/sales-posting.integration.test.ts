import { beforeAll, describe, expect, it } from 'vitest';
import { and, eq, sql } from 'drizzle-orm';

import { has, isRecord, required } from '@/lib/values';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import type * as mod_server_db_drizzle_schema from '@/server/db/drizzle/schema';
import type { FinanceServices } from './index';
import type { CustomerMasterService } from '@/server/domains/customers/master-service';
import type { FinanceContext } from './errors';
import { booksStart } from '@/server/testing/books-start';

/** Needs a Postgres built from the migrations:  TEST_DATABASE_URL=postgres://... pnpm test */
const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!has(url))('sales posting (database)', () => {
  type Db = DrizzleDb;
  let db: Db;
  let schema: typeof mod_server_db_drizzle_schema;
  let fin: FinanceServices;
  let master: CustomerMasterService;
  let companyId: string;
  let ctx: FinanceContext;
  const acct: Record<string, string> = {};
  let seq = 0;
  const run = Math.random().toString(36).slice(2, 7);
  const origin = { surface: 'test', action: 'run' };
  // The day the books are on: policies and postings are dated by it, so the tests must be too.
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Nairobi' });

  async function customer(type: 'credit' | 'cash') {
    seq += 1;
    const [c] = await db
      .insert(schema.customers)
      .values({ companyId, number: `SP${run}${seq}`, name: `Sales ${seq}`, accountType: type, creditLimit: '10000000', paymentTermDays: 14 })
      .returning();
    return c;
  }
  /** An order row as checkout leaves it. */
  async function order(c: { id: string }, o: { total: number; tax?: number; shipping?: number; method?: string; currency?: string; tendered?: number }) {
    seq += 1;
    const id = `sp_${run}_${seq}`;
    await db.execute(sql`INSERT INTO orders (id, order_number, user_id, customer_name, customer_email, customer_phone, shipping_address, subtotal, tax, shipping_fee, total_amount, currency, payment_method, trade_customer_id, tendered_amount)
      VALUES (${id}, ${`SO-${run}-${seq}`}, 'u', 'n', 'e@x.io', '1', '{"street":"s","city":"c","countyOrState":"x","country":"k"}'::jsonb, ${o.total - (o.tax ?? 0) - (o.shipping ?? 0)}, ${o.tax ?? 0}, ${o.shipping ?? 0}, ${o.total}, ${o.currency ?? 'KES'}, ${o.method ?? 'mpesa_daraja'}, ${c.id}::uuid, ${o.tendered ?? 0})`);
    return { id, number: `SO-${run}-${seq}` };
  }
  const invoice = async (c: Awaited<ReturnType<typeof customer>>, ord: { id: string; number: string }, total: number) =>
    await master.postInvoice({ customer: c, orderId: ord.id, orderNumber: ord.number, amount: total, currency: 'KES' });
  const rows = async (kind?: string) =>
    (await db.select().from(schema.financeSalesPostings).where(and(eq(schema.financeSalesPostings.companyId, companyId), has(kind) ? eq(schema.financeSalesPostings.kind, kind as never) : undefined)));
  const glFor = async (registerId: string) => {
    const lines = await db.select().from(schema.glEntries).where(eq(schema.glEntries.registerId, registerId));
    const no = new Map(Object.entries(acct).map(([n, id]) => [id, n]));
    return lines.map((l) => [required(no.get(l.accountId)), Number(l.debit), Number(l.credit)] as const).sort((a, b) => a[0].localeCompare(b[0]));
  };
  const reconcile = async () => (await fin.salesPosting.reconciliation(companyId)).rows.map((r) => r.diffCents);

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    process.env.DATA_ENCRYPTION_KEY ??= Buffer.alloc(32, 7).toString('base64');
    ({ drizzleDb: db } = await import('@/server/db/drizzle/client'));
    schema = await import('@/server/db/drizzle/schema');
    const { getContainer } = await import('@/server/di/container');
    const container = getContainer();
    fin = container.finance;
    const { CustomerMasterService } = await import('@/server/domains/customers/master-service');
    master = new CustomerMasterService(db, {} as never, new (await import('@/server/domains/transactions/ledger-service')).TransactionLedgerService(db));
    const [company] = await db
      .insert(schema.companySettings)
      .values({ legalName: 'SP', tradingName: 'SP', email: 'a@b.c', phone: '1', streetAddress: 's', city: 'c', countyOrState: 'x', postalCode: '1', kraPin: 'P' })
      .returning();
    companyId = company.id;
    await container.reasonCodes.ensureSystemReasons(companyId);
    ctx = { companyId, actor: { type: 'user', id: 'tester' }, origin };
    await fin.setup.applyTemplate(ctx, 'kenya', { baseCurrency: 'KES', fiscalYearStart: booksStart() });
    await fin.paymentMethods.seedStandard(ctx);
    for (const a of await fin.setup.listAccounts(companyId)) acct[a.no] = a.id;
  });

  it('before go-live: a credit invoice is not queued, a cash sale writes its bank movement only', async () => {
    const credit = await customer('credit');
    const o1 = await order(credit, { total: 1000 });
    await invoice(credit, o1, 1000);
    expect(await rows('invoice')).toHaveLength(0);

    const cash = await customer('cash');
    const o2 = await order(cash, { total: 1160, tax: 160 });
    await invoice(cash, o2, 1160);
    await master.applyOrderPayment(o2.id).catch(() => undefined);
    // a cash order's payment reference comes from the order; give it one, as the gateway does
    await db.execute(sql`UPDATE orders SET transaction_reference = 'QX1', payment_status = 'paid' WHERE id = ${o2.id}`);
    await master.applyOrderPayment(o2.id);
    expect(await rows('cash_sale')).toHaveLength(1);
    await fin.salesPosting.processDue();
    const [row] = await rows('cash_sale');
    expect(row).toMatchObject({ status: 'posted', registerId: null });
    const bank = await db.select().from(schema.bankLedgerEntries).where(and(eq(schema.bankLedgerEntries.companyId, companyId), eq(schema.bankLedgerEntries.documentNo, o2.number)));
    expect(bank.map((b) => b.amount)).toEqual(['1160.0000']);
    // nothing in the general ledger
    expect((await db.select().from(schema.glEntries).where(eq(schema.glEntries.companyId, companyId)))).toHaveLength(0);
  });

  it('readiness names what is missing', async () => {
    const checks = await fin.salesPosting.readiness(companyId);
    expect(checks.filter((c) => c.blocking && !c.ok)).toEqual([]);
    await db.update(schema.financeSettings).set({ outputTaxAccountId: null }).where(eq(schema.financeSettings.companyId, companyId));
    const broken = await fin.salesPosting.readiness(companyId);
    expect(broken.find((c) => c.key === 'tax')).toMatchObject({ ok: false });
    await fin.salesPosting.setOutputTaxAccount(ctx, acct['2310']);
    expect(await fin.salesPosting.setOutputTaxAccount(ctx, acct['6200']).catch((e: unknown) => (e instanceof Error ? e.message : ''))).toMatch(/liability/);
  });

  it('go-live brings in what customers owe, once, and the books agree with the accounts', async () => {
    // customers who owe money today (from before the books started)
    const owing = await customer('credit');
    await fin.customerLedger.addEntry(db, { companyId, customerId: owing.id, documentType: 'invoice', documentNo: `OLD-${run}`, amountCents: 250000, currency: 'KES', postingDate: booksStart() });
    await db.update(schema.customers).set({ balance: '2500.00' }).where(eq(schema.customers.id, owing.id));
    expect(await fin.salesPosting.goLive(ctx, { offsetAccountId: acct['6200'] }).catch((e: unknown) => (e instanceof Error ? e.message : ''))).toMatch(/not an equity/);
    const out = await fin.salesPosting.goLive(ctx, { offsetAccountId: acct['3100'] });
    expect(out.opening).toEqual([{ group: 'DOMESTIC', amount: '3500.00' }]); // 1000 from the first test + 2500
    expect(await fin.salesPosting.goLive(ctx, { offsetAccountId: acct['3100'] }).catch((e: unknown) => (isRecord(e) ? e.code : undefined))).toBe('ALREADY_LIVE');
    expect(await reconcile()).toEqual([0]);
  });

  it('a credit invoice reaches the ledger with sales, tax and shipping, and stays in agreement', async () => {
    const c = await customer('credit');
    const o = await order(c, { total: 11600, tax: 1600, shipping: 500 });
    await invoice(c, o, 11600);
    const [q] = await rows('invoice');
    expect(q).toMatchObject({ status: 'pending', subjectId: o.id });
    // the sale already exists; the ledger catches up
    await fin.salesPosting.processDue();
    const [done] = (await rows('invoice')).filter((r) => r.status === 'posted');
    expect(done.status).toBe('posted');
    expect(await glFor(required(done.registerId))).toEqual([['1210', 11600, 0], ['2310', 0, 1600], ['4100', 0, 9500], ['4400', 0, 500]].sort((a, b) => String(a[0]).localeCompare(String(b[0]))));
    expect(await reconcile()).toEqual([0]);
    // queued twice, posted once
    await fin.salesPosting.attempt(done.id);
    expect((await rows('invoice')).length).toBe(1);
  });

  it('an order of cartons earns what the cartons were sold for, however many pieces they hold', async () => {
    const itemTypeId = `it_${run}_u`;
    await db.insert(schema.itemTypes).values({ id: itemTypeId, code: Math.floor(Math.random() * 1e9), name: itemTypeId });
    const id = `prod_${run}_carton`;
    await db.insert(schema.products).values({ id, sku: `U-${run}`.toUpperCase(), stockCode: `US-${run}`.toUpperCase(), name: 'Tea', slug: `u-${run}`, itemTypeId, price: '120', stockQuantity: 100 } as never);
    const [carton] = await db.insert(schema.unitsOfMeasure).values({ code: `CT${run}`.toUpperCase().slice(0, 20), name: `Carton ${run}`, kind: 'packaging', decimals: 0 }).returning({ id: schema.unitsOfMeasure.id, code: schema.unitsOfMeasure.code });
    const c = await customer('credit');
    // 3 cartons of 12 at 1,300: 36 pieces leave stock, and 3,900 is earned.
    const o = await order(c, { total: 3900 });
    await db.insert(schema.orderItems).values({ orderId: o.id, productId: id, productName: 'Tea', sku: 'U', quantity: 36, unitPrice: '108.33', totalPrice: '3900', unitId: required(carton).id, unitCode: required(carton).code, qtyPerUnit: '12', enteredQuantity: 3 } as never);
    await invoice(c, o, 3900);
    await fin.salesPosting.processDue();
    const row = required((await rows('invoice')).find((r) => r.subjectId === o.id));
    expect(row.status).toBe('posted');
    expect(await glFor(required(row.registerId))).toEqual([['1210', 3900, 0], ['4100', 0, 3900]]);
    expect(await reconcile()).toEqual([0]);
  });

  it('items in a posting group of their own earn into that group\'s income account, and the sale still balances to the cent', async () => {
    const overview = await fin.postingSetup.overview(companyId);
    const business = required(overview.business.find((b) => b.code === 'DOMESTIC'));
    await fin.postingSetup.addGroup(ctx, 'product', `FOODS${run}`.toUpperCase(), 'Foods');
    const foods = required((await fin.postingSetup.overview(companyId)).product.find((g) => g.code === `FOODS${run}`.toUpperCase()));
    await fin.postingSetup.saveGeneral(ctx, {
      businessGroupId: business.id,
      productGroupId: foods.id,
      effectiveFrom: '2026-01-01',
      accounts: { sales: acct['4400'], sales_returns: acct['4300'], sales_discount: acct['4300'], cogs: acct['5200'], inventory_adjustment: acct['5100'], inventory: acct['1310'], inventory_clearing: acct['2130'] },
    });
    const itemTypeId = `it_${run}_g`;
    await db.insert(schema.itemTypes).values({ id: itemTypeId, code: Math.floor(Math.random() * 1e9), name: itemTypeId });
    const make = async (name: string, groupId: string | null) => {
      const id = `prod_${run}_${name}`;
      await db.insert(schema.products).values({ id, sku: `G-${run}-${name}`.toUpperCase(), stockCode: `GS-${run}-${name}`.toUpperCase(), name, slug: `g-${run}-${name}`, itemTypeId, price: '100', stockQuantity: 0, ...(groupId === null ? {} : { productPostingGroupId: groupId }) });
      return id;
    };
    const plain = await make('plain', null);
    const food = await make('food', foods.id);
    const c = await customer('credit');
    const o = await order(c, { total: 11600, tax: 1600 });
    await db.insert(schema.orderItems).values([
      { orderId: o.id, productId: plain, productName: 'plain', sku: 'P', quantity: 1, unitPrice: '6960', totalPrice: '6960' },
      { orderId: o.id, productId: food, productName: 'food', sku: 'F', quantity: 1, unitPrice: '4640', totalPrice: '4640' },
    ]);
    await invoice(c, o, 11600);
    await fin.salesPosting.processDue();
    const row = required((await rows('invoice')).find((r) => r.subjectId === o.id));
    expect(row.status).toBe('posted');
    // 10000 of income, shared 6960 : 4640 of what was sold (tax is not a part of either): 6000 and 4000.
    expect(await glFor(required(row.registerId))).toEqual([['1210', 11600, 0], ['2310', 0, 1600], ['4100', 0, 6000], ['4400', 0, 4000]]);
    expect(await reconcile()).toEqual([0]);

    // An order of items with no group of their own posts exactly one income line, as it always did.
    const o2 = await order(c, { total: 3000 });
    await db.insert(schema.orderItems).values({ orderId: o2.id, productId: plain, productName: 'plain', sku: 'P', quantity: 1, unitPrice: '3000', totalPrice: '3000' });
    await invoice(c, o2, 3000);
    await fin.salesPosting.processDue();
    const row2 = required((await rows('invoice')).find((r) => r.subjectId === o2.id));
    expect(await glFor(required(row2.registerId))).toEqual([['1210', 3000, 0], ['4100', 0, 3000]]);
    expect(await reconcile()).toEqual([0]);

    // An order of items that are all in the one group earns into that group's account alone, not the default one.
    const o3 = await order(c, { total: 2000 });
    await db.insert(schema.orderItems).values({ orderId: o3.id, productId: food, productName: 'food', sku: 'F', quantity: 1, unitPrice: '2000', totalPrice: '2000' });
    await invoice(c, o3, 2000);
    await fin.salesPosting.processDue();
    const row3 = required((await rows('invoice')).find((r) => r.subjectId === o3.id));
    expect(await glFor(required(row3.registerId))).toEqual([['1210', 2000, 0], ['4400', 0, 2000]]);
    expect(await reconcile()).toEqual([0]);
  });

  it('shares the income of goods taxed differently by what each earned without tax, not by what it was priced at', async () => {
    const [food] = await db.select().from(schema.productPostingGroups).where(and(eq(schema.productPostingGroups.companyId, companyId), eq(schema.productPostingGroups.code, `FOODS${run}`.toUpperCase())));
    const itemTypeId = `it_${run}_t`;
    await db.insert(schema.itemTypes).values({ id: itemTypeId, code: Math.floor(Math.random() * 1e9), name: itemTypeId });
    const make = async (name: string, rate: string, groupId: string | null) => {
      const id = `prod_${run}_${name}`;
      await db.insert(schema.products).values({ id, sku: `T-${run}-${name}`.toUpperCase(), stockCode: `TS-${run}-${name}`.toUpperCase(), name, slug: `t-${run}-${name}`, itemTypeId, price: '100', stockQuantity: 0, taxRate: rate, isTaxInclusive: true, ...(groupId === null ? {} : { productPostingGroupId: groupId }) });
      return id;
    };
    const taxed = await make('taxed', '16', null);
    const zero = await make('zero', '0', required(food).id);
    const c = await customer('credit');
    // 1,160 with 16% tax in it (1,000 earned) and 1,000 at no tax (1,000 earned): 2,160 in all, 2,000 earned, 160 tax.
    const o = await order(c, { total: 2160, tax: 160 });
    await db.insert(schema.orderItems).values([
      { orderId: o.id, productId: taxed, productName: 'taxed', sku: 'T', quantity: 1, unitPrice: '1160', totalPrice: '1160' },
      { orderId: o.id, productId: zero, productName: 'zero', sku: 'Z', quantity: 1, unitPrice: '1000', totalPrice: '1000' },
    ]);
    await invoice(c, o, 2160);
    await fin.salesPosting.processDue();
    const row = required((await rows('invoice')).find((r) => r.subjectId === o.id));
    expect(await glFor(required(row.registerId))).toEqual([['1210', 2160, 0], ['2310', 0, 160], ['4100', 0, 1000], ['4400', 0, 1000]]);
    expect(await reconcile()).toEqual([0]);
  });

  it('readiness names a group an item was given whose accounts are not all set', async () => {
    const overview = await fin.postingSetup.overview(companyId);
    const business = required(overview.business.find((b) => b.code === 'DOMESTIC'));
    await fin.postingSetup.addGroup(ctx, 'product', `HALF${run}`.toUpperCase(), 'Half set up');
    const half = required((await fin.postingSetup.overview(companyId)).product.find((g) => g.code === `HALF${run}`.toUpperCase()));
    await fin.postingSetup.saveGeneral(ctx, { businessGroupId: business.id, productGroupId: half.id, effectiveFrom: '2026-01-01', accounts: { sales: null, sales_returns: acct['4200'] } });
    const itemTypeId = `it_${run}_h`;
    await db.insert(schema.itemTypes).values({ id: itemTypeId, code: Math.floor(Math.random() * 1e9), name: itemTypeId });
    const id = `prod_${run}_half`;
    await db.insert(schema.products).values({ id, sku: `H-${run}`.toUpperCase(), stockCode: `HS-${run}`.toUpperCase(), name: 'half', slug: `h-${run}`, itemTypeId, price: '1', stockQuantity: 0, productPostingGroupId: half.id });
    try {
      const checks = await fin.salesPosting.readiness(companyId);
      const sales = checks.find((c) => c.key === 'sales');
      expect(sales).toMatchObject({ ok: false });
      expect(sales?.detail).toContain(`HALF${run}`.toUpperCase());
    } finally {
      await db.update(schema.products).set({ productPostingGroupId: null }).where(eq(schema.products.id, id));
    }
  });

  it('a gateway payment of a credit order moves money in and debt out', async () => {
    const c = await customer('credit');
    const o = await order(c, { total: 5000, method: 'mpesa_daraja' });
    await invoice(c, o, 5000);
    await fin.salesPosting.processDue();
    await db.execute(sql`UPDATE orders SET transaction_reference = 'MPESAQ1', payment_status = 'paid' WHERE id = ${o.id}`);
    await master.applyOrderPayment(o.id);
    await fin.salesPosting.processDue();
    const [p] = await rows('credit_payment');
    expect(p).toMatchObject({ status: 'posted' });
    expect(await glFor(required(p.registerId))).toEqual([['1125', 5000, 0], ['1210', 0, 5000]]);
    expect(await reconcile()).toEqual([0]);
    const [row] = await db.select().from(schema.orders).where(eq(schema.orders.id, o.id));
    expect(row.paymentMethodId).toBeNull(); // raw insert here; new orders get it from the repository
  });

  it('a cash sale paid by M-Pesa plus a gift card debits both, and credits sales and tax', async () => {
    const c = await customer('cash');
    const o = await order(c, { total: 10000, tax: 1379, tendered: 3000 });
    await invoice(c, o, 10000);
    await db.insert(schema.orderTenders).values({ orderId: o.id, kind: 'gift_card', reference: 'GC1', amount: '3000.00', actor: 't' });
    await db.execute(sql`UPDATE orders SET transaction_reference = 'MP2', payment_status = 'paid' WHERE id = ${o.id}`);
    await master.applyOrderPayment(o.id);
    await fin.salesPosting.processDue();
    const row = required((await rows('cash_sale')).find((r) => r.subjectId === o.id));
    expect(row.status).toBe('posted');
    expect(await glFor(required(row.registerId))).toEqual([['1125', 7000, 0], ['2230', 3000, 0], ['2310', 0, 1379], ['4100', 0, 8621]]);
    expect(await reconcile()).toEqual([0]);
  });

  it('a sale paid into a bank group with an unreconciled receipts account waits there until the statement shows it', async () => {
    const { getContainer } = await import('@/server/di/container');
    const groups = getContainer().bankGroups;
    const [mpesa] = await db.select({ bank: schema.paymentMethods.balancingBankAccountId }).from(schema.paymentMethods).where(and(eq(schema.paymentMethods.companyId, companyId), eq(schema.paymentMethods.glAccountId, acct['1125'])));
    const bankId = required(mpesa).bank;
    const made = await groups.create(ctx, { code: 'HOLDS', name: 'Holds receipts', unreconciledGlAccountId: acct['1120'] });
    await db.update(schema.bankAccounts).set({ postingGroupId: made.id }).where(eq(schema.bankAccounts.id, bankId));
    try {
      const c = await customer('cash');
      const o = await order(c, { total: 10000, tax: 1379, tendered: 3000 });
      await invoice(c, o, 10000);
      await db.insert(schema.orderTenders).values({ orderId: o.id, kind: 'gift_card', reference: 'GC9', amount: '3000.00', actor: 't' });
      await db.execute(sql`UPDATE orders SET transaction_reference = 'MP9', payment_status = 'paid' WHERE id = ${o.id}`);
      await master.applyOrderPayment(o.id);
      await fin.salesPosting.processDue();
      const row = required((await rows('cash_sale')).find((r) => r.subjectId === o.id));
      expect(row.status).toBe('posted');
      // The M-Pesa part is in the unreconciled account, not the M-Pesa account.
      expect(await glFor(required(row.registerId))).toEqual([['1120', 7000, 0], ['2230', 3000, 0], ['2310', 0, 1379], ['4100', 0, 8621]]);
      const [held] = await db.select().from(schema.unreconciledReceipts).where(and(eq(schema.unreconciledReceipts.sourceType, 'sales_posting'), eq(schema.unreconciledReceipts.sourceId, o.id)));
      expect(held).toMatchObject({ state: 'held', amount: '7000.0000' });
    } finally {
      await db.update(schema.bankAccounts).set({ postingGroupId: null }).where(eq(schema.bankAccounts.id, bankId));
    }
  });

  it('a set-up mistake never stops the sale: the posting waits, says why, and succeeds once fixed', async () => {
    const c = await customer('credit');
    const o = await order(c, { total: 2100, shipping: 100 });
    await db.execute(sql`UPDATE customer_posting_groups SET service_charge_account_id = NULL WHERE company_id = ${companyId}::uuid AND code = 'DOMESTIC'`);
    await invoice(c, o, 2100); // the sale itself succeeds
    const r1 = await fin.salesPosting.processDue();
    expect(r1.failed).toBeGreaterThan(0);
    const [waiting] = (await rows('invoice')).filter((r) => r.subjectId === o.id);
    expect(waiting).toMatchObject({ status: 'failed' });
    expect(waiting.lastError).toMatch(/service_charge/);
    expect(await fin.salesPosting.backlog(companyId)).toMatchObject({ failed: expect.any(Number) as unknown });
    await fin.salesPosting.saveCustomerGroupAccounts(ctx, 'DOMESTIC', { service_charge: acct['4400'] });
    const r2 = await fin.salesPosting.retry(ctx, waiting.id);
    expect(r2.posted).toBeGreaterThanOrEqual(1);
    expect(required((await rows('invoice')).find((r) => r.subjectId === o.id)).status).toBe('posted');
    expect(await reconcile()).toEqual([0]);
  });

  it('a rebate credited to a customer costs the business and reduces the debt, in the books too', async () => {
    const c = await customer('credit');
    const o = await order(c, { total: 4000 });
    await invoice(c, o, 4000);
    await fin.salesPosting.processDue();
    // what the rebate settlement writes: a credit entry, applied to the invoice
    const [inv] = await db.select().from(schema.customerLedgerEntries).where(eq(schema.customerLedgerEntries.orderId, o.id));
    const credit = await fin.customerLedger.addEntry(db, { companyId, customerId: c.id, documentType: 'rebate_credit', documentNo: `RBT-${run}`, amountCents: -60000, currency: 'KES', postingDate: today });
    await db.transaction((tx) => fin.customerLedger.applyIn(tx, ctx, { customerId: c.id, creditEntryId: credit, applications: [{ entryId: inv.id, amountCents: 60000 }], postingDate: today, createdBy: null }));
    await fin.salesPosting.enqueue(db, { companyId, kind: 'rebate_credit', subjectId: credit });
    await fin.salesPosting.processDue();
    const r = required((await rows('rebate_credit')).find((x) => x.subjectId === credit));
    expect(r.status).toBe('posted');
    expect(await glFor(required(r.registerId))).toEqual([['1210', 0, 600], ['6310', 600, 0]]);
    await db.execute(sql`UPDATE customers SET balance = balance - 600 WHERE id = ${c.id}::uuid`);
    expect(await reconcile()).toEqual([0]);
  });

  it('refuses money taken by hand outside Receipts once the books are live', async () => {
    const c = await customer('credit');
    const o = await order(c, { total: 300 });
    await invoice(c, o, 300);
    await expect(master.receivePayment(companyId, c.id, { amount: 300, reference: 'HAND1', currency: 'KES' })).rejects.toThrow(/Finance → Receipts/);
  });

  it('manual receipts keep the control account in agreement too', async () => {
    const c = await customer('credit');
    const o = await order(c, { total: 700 });
    await invoice(c, o, 700);
    await fin.salesPosting.processDue();
    const r = await fin.receipts.create(ctx, { customerId: c.id, paymentMethodId: required((await fin.paymentMethods.list(companyId)).find((m) => m.method.code === 'CASH')).method.id, amount: '700', paymentDate: today });
    await fin.receipts.post(ctx, r.id, { allocate: 'oldest_first' });
    expect(await reconcile()).toEqual([0]);
  });

  describe('foreign currency', () => {
    const tomorrow = new Date(Date.parse(`${today}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
    let invoiceOrder: { id: string; number: string };
    let customerId: string;
    let credit = '';

    it('a sale waits, saying which rate is missing, and posts at the rate of the day once it is set', async () => {
      const c = await customer('credit');
      customerId = c.id;
      invoiceOrder = await order(c, { total: 100, currency: 'USD' });
      await master.postInvoice({ customer: c, orderId: invoiceOrder.id, orderNumber: invoiceOrder.number, amount: 100, currency: 'USD' });
      await fin.salesPosting.processDue();
      const waiting = required((await rows('invoice')).find((x) => x.subjectId === invoiceOrder.id));
      expect(waiting.status).toBe('failed');
      expect(waiting.lastError).toMatch(/no exchange rate for USD/i);
      // the screens still work while a rate is missing
      expect((await fin.salesPosting.reconciliation(companyId)).rows.length).toBeGreaterThan(0);

      await fin.fx.setRate(ctx, { currency: 'usd', effectiveOn: today, rate: '129' });
      expect((await fin.salesPosting.retry(ctx, waiting.id)).posted).toBeGreaterThanOrEqual(1);
      const posted = required((await rows('invoice')).find((x) => x.subjectId === invoiceOrder.id));
      expect(posted.status).toBe('posted');
      const [reg] = await db.select().from(schema.ledgerRegisters).where(eq(schema.ledgerRegisters.id, required(posted.registerId)));
      expect(reg).toMatchObject({ currency: 'USD' });
      expect(Number(reg.rate)).toBe(129);
      expect(Number(reg.baseTotalDebit)).toBe(12900);
      expect(await reconcile()).toEqual([0]);
    });

    it('a rate that postings used cannot be changed or removed, and a past day cannot be set', async () => {
      expect(await fin.fx.setRate(ctx, { currency: 'USD', effectiveOn: today, rate: '131' }).catch((e: unknown) => (isRecord(e) ? e.code : undefined))).toBe('RATE_IN_USE');
      const [row] = await db.select().from(schema.exchangeRates).where(and(eq(schema.exchangeRates.companyId, companyId), eq(schema.exchangeRates.currency, 'USD')));
      expect(await fin.fx.removeRate(ctx, row.id).catch((e: unknown) => (isRecord(e) ? e.code : undefined))).toBe('RATE_IN_USE');
      expect(await fin.fx.setRate(ctx, { currency: 'USD', effectiveOn: '2020-01-01', rate: '100' }).catch((e: unknown) => (isRecord(e) ? e.code : undefined))).toBe('DATE_PAST');
      expect(await fin.fx.setRate(ctx, { currency: 'KES', effectiveOn: tomorrow, rate: '1' }).catch((e: unknown) => (isRecord(e) ? e.code : undefined))).toBe('CURRENCY_IS_BASE');
      expect(await fin.fx.setRate(ctx, { currency: 'USD', effectiveOn: tomorrow, rate: '1,5' }).catch((e: unknown) => (isRecord(e) ? e.code : undefined))).toBe('RATE_INVALID');
      // a day that has passed is also held by the database
      const [old] = await db.insert(schema.exchangeRates).values({ companyId, currency: 'EUR', effectiveOn: '2020-01-01', rate: '100', createdBy: 'tester' }).returning();
      await expect(db.update(schema.exchangeRates).set({ rate: '1' }).where(eq(schema.exchangeRates.id, old.id))).rejects.toThrow();
      await expect(db.delete(schema.exchangeRates).where(eq(schema.exchangeRates.id, old.id))).rejects.toThrow();
    });

    it('a payment at a stronger rate than the invoice is a gain, and taking it back undoes the gain', async () => {
      await fin.fx.setRate(ctx, { currency: 'USD', effectiveOn: tomorrow, rate: '131' });
      const [inv] = await db.select().from(schema.customerLedgerEntries).where(eq(schema.customerLedgerEntries.orderId, invoiceOrder.id));
      credit = await fin.customerLedger.addEntry(db, { companyId, customerId, documentType: 'payment', documentNo: `PAY-${run}`, amountCents: -6000, currency: 'USD', postingDate: tomorrow });
      await db.transaction((tx) => fin.customerLedger.applyIn(tx, ctx, { customerId, creditEntryId: credit, applications: [{ entryId: inv.id, amountCents: 6000 }], postingDate: today, createdBy: null }));
      await fin.salesPosting.processDue();
      const [gain] = await rows('fx_application');
      expect(gain.status).toBe('posted');
      // 60 USD settled at 131 against 129: the business is 120 shillings better off
      expect(await glFor(required(gain.registerId))).toEqual([['1210', 120, 0], ['4410', 0, 120]]);
      const [apps] = await db.select({ id: schema.customerDetailedEntries.applicationId }).from(schema.customerDetailedEntries).where(and(eq(schema.customerDetailedEntries.entryType, 'application'), eq(schema.customerDetailedEntries.ledgerEntryId, credit))).limit(1);
      await db.transaction((tx) => fin.customerLedger.unapplyIn(tx, ctx, { applicationId: required(apps.id), postingDate: today, reasonCode: 'DATA_ENTRY_ERROR', createdBy: null }));
      await fin.salesPosting.processDue();
      const [undone] = await rows('fx_unapplication');
      expect(undone.status).toBe('posted');
      expect(await glFor(required(undone.registerId))).toEqual([['1210', 0, 120], ['6700', 120, 0]]); // booked as a loss of the same size: net effect on profit is nil
    });

    it('a dollar order paid with a dollar gift card takes the liability off at what the card was booked for, and the rest is an exchange difference', async () => {
      const { getContainer } = await import('@/server/di/container');
      const cardLiability = async () => {
        const [r] = await db.execute<{ n: string }>(sql`SELECT COALESCE(SUM(base_credit - base_debit),0)::text n FROM gl_account_balances WHERE company_id=${companyId}::uuid AND account_id=${acct['2230']}::uuid`);
        return Number(r.n);
      };
      const before = await cardLiability();
      // a card worth 100 dollars, given free at today's 129
      const [card] = await getContainer().giftCards.issue(companyId, { value: 100, currency: 'USD', funding: { kind: 'complimentary' } }, { type: 'user', id: 'tester' }, { code: 'DATA_ENTRY_ERROR' });
      expect(Number((await db.select().from(schema.giftCards).where(eq(schema.giftCards.id, card.id)))[0].rate)).toBe(129);
      await fin.salesPosting.processDue();
      expect(await cardLiability()).toBe(before + 12900);

      // it pays a 100 dollar order in full; the sale is booked at tomorrow's 131
      const c = await customer('cash');
      const o = await order(c, { total: 100, currency: 'USD', tendered: 100 });
      await master.postInvoice({ customer: c, orderId: o.id, orderNumber: o.number, amount: 100, currency: 'USD' });
      await db.insert(schema.orderTenders).values({ orderId: o.id, kind: 'gift_card', reference: card.id, amount: '100.00', actor: 't' });
      await db.update(schema.giftCards).set({ balance: '0.00' }).where(eq(schema.giftCards.id, card.id));
      await db.execute(sql`UPDATE orders SET transaction_reference = 'GCUSD1', payment_status = 'paid' WHERE id = ${o.id}`);
      await master.applyOrderPayment(o.id);
      await db.execute(sql`UPDATE finance_sales_postings SET event_date = ${tomorrow}::date WHERE company_id = ${companyId}::uuid AND subject_id = ${o.id} AND kind = 'cash_sale'`);
      await fin.salesPosting.processDue();
      const sale = required((await rows('cash_sale')).find((r) => r.subjectId === o.id));
      expect(sale.status).toBe('posted');
      const base = async (registerId: string) => {
        const no = new Map(Object.entries(acct).map(([n, id]) => [id, n]));
        return (await db.select().from(schema.glEntries).where(eq(schema.glEntries.registerId, registerId))).map((l) => [no.get(l.accountId), Number(l.baseDebit), Number(l.baseCredit)]).sort();
      };
      expect(await base(required(sale.registerId))).toEqual([['2230', 13100, 0], ['4100', 0, 13100]]);
      // 100 dollars were booked at 129 and the sale took 131: 200 shillings too much off the liability, a loss
      const [fxReg] = await db.select().from(schema.ledgerRegisters).where(and(eq(schema.ledgerRegisters.companyId, companyId), eq(schema.ledgerRegisters.idempotencyKey, `sales:cash_sale:${o.id}:tender-fx`)));
      expect(await base(fxReg.id)).toEqual([['2230', 0, 200], ['6700', 200, 0]]);
      expect(await cardLiability()).toBe(before);
      // a card still worth something is revalued with the rest (here pretending it was issued at 125)
      const [left] = await getContainer().giftCards.issue(companyId, { value: 10, currency: 'USD', funding: { kind: 'complimentary' } }, { type: 'user', id: 'tester' }, { code: 'DATA_ENTRY_ERROR' });
      await fin.salesPosting.processDue();
      await db.update(schema.giftCards).set({ rate: '125' }).where(eq(schema.giftCards.id, left.id));
    });

    it('points pay a dollar order at the day\'s rate, never more than is due, and the sale\'s rate difference is an exchange difference', async () => {
      const { getContainer } = await import('@/server/di/container');
      const k = getContainer();
      const actor = { type: 'user' as const, id: 'tester' };
      await k.loyalty.saveProgram(companyId, { name: 'Dollar points', status: 'active', config: { pointsPer100: 1, pointValue: 1, minRedeemPoints: 1, maxRedeemPercent: 100, expiryMonths: 12, tiers: [] } }, actor, { code: 'DATA_ENTRY_ERROR' });
      const c = await customer('cash');
      await k.loyalty.adjust(companyId, c.id, 10000, 'welcome', actor, { code: 'DATA_ENTRY_ERROR' });
      await fin.salesPosting.processDue();
      const noRate = await order(c, { total: 50, currency: 'GBP' });
      await expect(k.tenders.apply(companyId, noRate.id, { loyaltyPoints: 'all' }, actor)).rejects.toThrow(/no exchange rate/i);
      const o = await order(c, { total: 50, currency: 'USD' });
      // 6,450 points are 6,450 shillings: 50 dollars at today's 129, no more
      const res = await k.tenders.apply(companyId, o.id, { loyaltyPoints: 'all' }, actor);
      expect(res).toMatchObject({ tendered: 50, due: 0, paid: true });
      const [tender] = await db.select().from(schema.orderTenders).where(eq(schema.orderTenders.orderId, o.id));
      expect([tender.points, Number(tender.baseAmount)]).toEqual([6450, 6450]);
      await master.postInvoice({ customer: c, orderId: o.id, orderNumber: o.number, amount: 50, currency: 'USD' });
      await master.applyOrderPayment(o.id);
      await db.execute(sql`UPDATE finance_sales_postings SET event_date = ${tomorrow}::date WHERE company_id = ${companyId}::uuid AND subject_id = ${o.id} AND kind = 'cash_sale'`);
      await fin.salesPosting.processDue();
      const sale = required((await rows('cash_sale')).find((r) => r.subjectId === o.id));
      expect(sale.status).toBe('posted');
      const base = async (registerId: string) => {
        const no = new Map(Object.entries(acct).map(([n, id]) => [id, n]));
        return (await db.select().from(schema.glEntries).where(eq(schema.glEntries.registerId, registerId))).map((l) => [no.get(l.accountId), Number(l.baseDebit), Number(l.baseCredit)]).sort();
      };
      // the sale is at tomorrow's 131 (6,550) and the points were worth 6,450: 100 shillings too much off the provision
      expect(await base(required(sale.registerId))).toEqual([['2240', 6550, 0], ['4100', 0, 6550]]);
      const [fxReg] = await db.select().from(schema.ledgerRegisters).where(and(eq(schema.ledgerRegisters.companyId, companyId), eq(schema.ledgerRegisters.idempotencyKey, `sales:cash_sale:${o.id}:tender-fx`)));
      expect(await base(fxReg.id)).toEqual([['2240', 0, 100], ['6700', 100, 0]]);
    });

    it('revaluing brings the receivable to the day\'s rate once, and is undone the next day', async () => {
      const first = await fin.fx.revalue(ctx);
      expect(first.groups).toBeGreaterThan(0);
      expect(await fin.fx.revalue(ctx).catch((e: unknown) => (isRecord(e) ? e.code : undefined))).toBe('ALREADY_DONE');
      const [rev] = await db.select().from(schema.fxRevaluations).where(eq(schema.fxRevaluations.companyId, companyId));
      expect(rev.reversedAt).toBeNull();
      expect(Object.keys(rev.groups).some((k) => k.startsWith('giftcards:'))).toBe(true);
      // nothing to undo on the day itself
      expect(await fin.fx.reverseDue(new Date())).toBe(0);
      const later = new Date(Date.parse(`${today}T12:00:00+03:00`) + 86_400_000);
      expect(await fin.fx.reverseDue(later)).toBe(1);
      expect(await fin.fx.reverseDue(later)).toBe(0);
      const [done] = await db.select().from(schema.fxRevaluations).where(eq(schema.fxRevaluations.id, rev.id));
      expect(done.reversedAt).not.toBeNull();
      await expect(db.delete(schema.fxRevaluations).where(eq(schema.fxRevaluations.id, rev.id))).rejects.toThrow();
    });

    it('a dollar sale paid into a dollar account in a group with an unreconciled receipts account waits there, in dollars at the rate it was sold at', async () => {
      const { getContainer } = await import('@/server/di/container');
      const [anyMethod] = await db.select({ providerId: schema.paymentMethods.providerId }).from(schema.paymentMethods).where(eq(schema.paymentMethods.companyId, companyId)).limit(1);
      const [bank] = await db.insert(schema.bankAccounts).values({ companyId, code: `UD${run}`, name: `Dollar ${run}`, kind: 'bank', currency: 'USD', createdBy: 'test' }).returning();
      const [gl] = await db.insert(schema.glAccounts).values({ companyId, no: `19U${run}`, name: `Dollar ${run}`, type: 'posting', category: 'assets', normalBalance: 'debit' }).returning();
      const [method] = await db.insert(schema.paymentMethods).values({ companyId, providerId: required(anyMethod).providerId, code: `UD${run}`, name: `Dollar ${run}`, kind: 'bank_transfer', balancingBankAccountId: required(bank).id, glAccountId: required(gl).id, usableFor: ['customer_receipt'], createdBy: 'test' }).returning();
      const made = await getContainer().bankGroups.create(ctx, { code: 'HOLDUSD', name: 'Holds dollars', unreconciledGlAccountId: acct['1120'] });
      await db.update(schema.bankAccounts).set({ postingGroupId: made.id }).where(eq(schema.bankAccounts.id, required(bank).id));
      const drift = await reconcile();
      const c = await customer('cash');
      const o = await order(c, { total: 50, currency: 'USD' });
      await master.postInvoice({ customer: c, orderId: o.id, orderNumber: o.number, amount: 50, currency: 'USD' });
      await db.insert(schema.orderTenders).values({ orderId: o.id, kind: 'payment_method', reference: required(method).id, amount: '50.00', methodKind: 'bank_transfer', externalReference: 'USD1', actor: 'test' });
      await db.execute(sql`UPDATE orders SET transaction_reference = 'USD-HELD', payment_status = 'paid' WHERE id = ${o.id}`);
      await master.applyOrderPayment(o.id);
      await fin.salesPosting.processDue();
      const sale = required((await rows('cash_sale')).find((r) => r.subjectId === o.id));
      expect(sale.status).toBe('posted');
      const no = new Map(Object.entries(acct).map(([n, id]) => [id, n]));
      const lines = (await db.select().from(schema.glEntries).where(eq(schema.glEntries.registerId, required(sale.registerId)))).filter((l) => l.accountId === acct['1120'] || l.accountId === required(gl).id);
      // 50 dollars at 129 are in the unreconciled receipts account, and none in the dollar account's own.
      expect(lines.map((l) => [no.get(l.accountId) ?? 'own', Number(l.baseDebit)])).toEqual([['1120', 6450]]);
      const [held] = await db.select().from(schema.unreconciledReceipts).where(and(eq(schema.unreconciledReceipts.sourceType, 'sales_posting'), eq(schema.unreconciledReceipts.sourceId, o.id)));
      expect(held).toMatchObject({ state: 'held', currency: 'USD', amount: '50.0000' });
      expect(Number(required(held).rate)).toBe(129);
      // The sale leaves the receivables control account as it was.
      expect(await reconcile()).toEqual(drift);
    });
  });

  it('every queued event is accounted for: nothing stuck, books balanced, history intact', async () => {
    const waiting = (await rows()).filter((r) => r.status !== 'posted');
    expect(waiting).toEqual([]);
    expect((await fin.maintenance.checkIntegrity(companyId)).balanceDrift).toBe(0);
    expect(await fin.customerLedger.drift(companyId)).toEqual([]);
  });

  it('posts each counter tender to its own method\'s account, so a sale paid part by M-Pesa and part by cash puts money in two accounts', async () => {
    const [anyMethod] = await db.select({ providerId: schema.paymentMethods.providerId }).from(schema.paymentMethods).where(eq(schema.paymentMethods.companyId, companyId)).limit(1);
    const made = async (kind: 'cash' | 'mobile_money', tag: string) => {
      const [bank] = await db.insert(schema.bankAccounts).values({ companyId, code: `CT${tag}${run}`, name: `Counter ${tag} ${run}`, kind: kind === 'cash' ? 'cash' : 'bank', currency: 'KES', createdBy: 'test' }).returning();
      const [gl] = await db.insert(schema.glAccounts).values({ companyId, no: `18${tag}${run}`, name: `Counter ${tag} ${run}`, type: 'posting', category: 'assets', normalBalance: 'debit' }).returning();
      const [method] = await db.insert(schema.paymentMethods).values({ companyId, providerId: required(anyMethod).providerId, code: `CT${tag}${run}`, name: `Counter ${tag} ${run}`, kind, balancingBankAccountId: required(bank).id, glAccountId: required(gl).id, usableFor: ['customer_receipt'], createdBy: 'test' }).returning();
      return { method: required(method), bank: required(bank) };
    };
    const cash = await made('cash', 'C');
    const mpesa = await made('mobile_money', 'M');
    const c = await customer('cash');
    const o = await order(c, { total: 1000 });
    await invoice(c, o, 1000);
    await db.insert(schema.orderTenders).values([
      { orderId: o.id, kind: 'payment_method', reference: mpesa.method.id, amount: '800.00', methodKind: 'mobile_money', externalReference: 'QX9', actor: 'test' },
      { orderId: o.id, kind: 'payment_method', reference: cash.method.id, amount: '200.00', methodKind: 'cash', handedOver: '300.00', changeDue: '100.00', actor: 'test' },
    ]);
    await db.execute(sql`UPDATE orders SET transaction_reference = 'COUNTER-1', payment_status = 'paid' WHERE id = ${o.id}`);
    await master.applyOrderPayment(o.id);
    expect(await rows('cash_sale')).toBeDefined();
    await fin.salesPosting.processDue();
    const bank = await db.select().from(schema.bankLedgerEntries).where(and(eq(schema.bankLedgerEntries.companyId, companyId), eq(schema.bankLedgerEntries.documentNo, o.number)));
    expect(bank.map((b) => [b.bankAccountId === cash.bank.id ? 'cash' : 'mpesa', Number(b.amount)]).sort()).toEqual([['cash', 200], ['mpesa', 800]]);
  });
});
