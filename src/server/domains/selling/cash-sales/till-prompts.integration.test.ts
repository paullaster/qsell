import { booksStart } from '@/server/testing/books-start';
import { beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { getContainer } from '@/server/di/container';
import type { drizzleDb } from '@/server/db/drizzle/client';
import type * as schemaModule from '@/server/db/drizzle/schema';
import { parseCount } from '../shifts/shift-rules';
import { TillPrompts } from './till-prompts';

/**
 * M-Pesa prompts from the till against a real database: the sale is rung up unpaid with its goods set aside, the payment is confirmed by the
 * platform (never the screen), a part payment is finished by the cashier with the rest, a sale asked for in full finishes by itself, a
 * prompt that fails leaves the sale open for another try, and one payment can only settle one sale, once, for exactly what it was.
 *   TEST_DATABASE_URL=postgres://... pnpm test
 */
const url = process.env.TEST_DATABASE_URL;
if (url !== undefined && url !== '') process.env.DATABASE_URL = url;

describe.skipIf(url === undefined || url === '')('till prompts (database)', () => {
  let c: ReturnType<typeof getContainer>;
  let db: typeof drizzleDb;
  let schema: typeof schemaModule;
  let prompts: TillPrompts;
  let companyId: string;
  let branchId: string;
  let itemTypeId: string;
  let darajaId: string;
  const actor = { type: 'user' as const, id: 'till-prompt-test' };
  const reason = { code: 'POLICY_CHANGE' };
  const methods: Record<'cash' | 'mobile_money', string> = { cash: '', mobile_money: '' };
  const PHONE = '0712345678';

  const user = async (name: string) => {
    const [row] = await db.insert(schema.users).values({ email: `${name}-${randomUUID().slice(0, 8)}@tp.test`, passwordHash: 'x', name, role: 'manager' }).returning();
    if (row === undefined) throw new Error('no user');
    return row;
  };
  const shiftFor = async (person: { id: string }) => {
    const name = `TP till ${randomUUID().slice(0, 6)}`;
    await c.shifts.saveRegister(companyId, actor, { branchId, name, isActive: true }, reason);
    const till = (await c.shifts.registerList(companyId)).find((r) => r.name === name);
    const float = parseCount({ total: 1000 }, 'cash');
    if (!float.ok) throw new Error(float.error);
    const opened = await c.shifts.open(companyId, { userId: person.id, branchId: null }, { registerId: till?.id ?? '', float });
    if (!opened.ok) throw new Error(opened.error);
    return opened.shiftId;
  };
  const tea = async (price = 100) => {
    const id = `prod_${randomUUID()}`;
    await db.insert(schema.products).values({ id, sku: `TP-${randomUUID().slice(0, 8)}`.toUpperCase(), stockCode: `TPS-${randomUUID().slice(0, 8)}`.toUpperCase(), name: 'Prompt tea', slug: `tp-${randomUUID()}`, itemTypeId, price: String(price), costPrice: '10', taxRate: '0', isTaxInclusive: true, stockQuantity: 100 });
    return id;
  };
  const stockOf = async (id: string) => {
    const [row] = await db.select({ stock: schema.products.stockQuantity, reserved: schema.products.reservedQuantity }).from(schema.products).where(eq(schema.products.id, id));
    return { stock: row?.stock ?? 0, reserved: row?.reserved ?? 0 };
  };
  const ask = async (person: { id: string }, productId: string, quantity: number, amount: number, saleKey: string, phone = PHONE) =>
    await prompts.send(companyId, { userId: person.id, branchId: null }, { customerId: null, lines: [{ productId, quantity }], saleKey, methodId: methods.mobile_money, amount, phone });
  /** The platform confirms the payment, as the callback would; the sale it finishes (if any) is waited for. */
  const confirm = async (attemptOf: string, receipt: string) => {
    const [row] = await db.select({ attemptId: schema.counterPrompts.attemptId }).from(schema.counterPrompts).where(eq(schema.counterPrompts.id, attemptOf));
    await c.payments.succeed(row?.attemptId ?? '', { reference: receipt, verifiedBy: 'test', transactionId: randomUUID() });
    await new Promise((resolve) => setTimeout(resolve, 400));
  };
  const orderOf = async (saleKey: string) => (await db.select().from(schema.orders).where(eq(schema.orders.idempotencyKey, saleKey)))[0];
  const tendersOf = async (orderId: string) => await db.select().from(schema.orderTenders).where(eq(schema.orderTenders.orderId, orderId));

  beforeAll(async () => {
    process.env.DATA_ENCRYPTION_KEY ??= Buffer.alloc(32, 7).toString('base64');
    const mod = await import('@/server/di/container');
    db = (await import('@/server/db/drizzle/client')).drizzleDb;
    schema = await import('@/server/db/drizzle/schema');
    const repo = await import('@/server/domains/payments/repository');
    c = mod.getContainer();
    companyId = (await c.companySettings.ensureSeeded()).id;
    const financeCtx = { companyId, actor, origin: { surface: 'test', action: 'setup' } };
    await c.finance.setup.applyTemplate(financeCtx, 'kenya', { baseCurrency: 'KES', fiscalYearStart: booksStart(new Date(), 11) }).catch((error: unknown) => {
      if (!(error instanceof Error) || !error.message.includes('already has a chart')) throw error;
    });
    await c.reasonCodes.ensureSystemReasons(companyId);
    itemTypeId = `it_tp_${randomUUID().slice(0, 8)}`;
    await db.insert(schema.itemTypes).values({ id: itemTypeId, code: Math.floor(Math.random() * 1e9), name: itemTypeId });
    await db.insert(schema.currencies).values({ code: 'KES', name: 'Kenyan Shilling', symbol: 'KSh' }).onConflictDoNothing();
    const { branch } = await c.organizations.ensureDefaultOrgAndBranch(companyId, 'Till Prompt Co');
    branchId = ((await c.branches.getDefault(companyId)) ?? branch).id;
    const [daraja] = await db.insert(schema.paymentProviderConfigs).values({ companyId, providerCode: 'mpesa_daraja', displayName: `M-Pesa ${randomUUID().slice(0, 6)}`, isEnabled: true, apiBaseUrl: 'https://daraja.invalid', environment: 'sandbox' } as never).returning({ id: schema.paymentProviderConfigs.id });
    darajaId = daraja?.id ?? '';
    for (const kind of ['cash', 'mobile_money'] as const) {
      const run = randomUUID().slice(0, 6).toUpperCase();
      const [bank] = await db.insert(schema.bankAccounts).values({ companyId, code: `TP${kind.slice(0, 1).toUpperCase()}${run}`, name: `Prompt ${kind} ${run}`, kind: kind === 'cash' ? 'cash' : 'bank', currency: 'KES', createdBy: 'test' } as never).returning();
      const [gl] = await db.insert(schema.glAccounts).values({ companyId, no: `18${kind.length}${run}`, name: `Prompt ${kind} ${run}`, type: 'posting', category: 'assets', normalBalance: 'debit' } as never).returning();
      const [method] = await db.insert(schema.paymentMethods).values({ companyId, providerId: darajaId, code: `TP${kind.slice(0, 1).toUpperCase()}${run}`, name: `Prompt ${kind} ${run}`, kind, balancingBankAccountId: bank?.id ?? '', glAccountId: gl?.id ?? '', usableFor: ['customer_receipt'], requiresReference: kind !== 'cash', createdBy: 'test' } as never).returning();
      methods[kind] = method?.id ?? '';
    }
    const attempts = new repo.PaymentAttemptRepository(db);
    prompts = new TillPrompts(db, c.shifts, c.cashSales, c.salesOrders, {
      start: async (input) => {
        const [order] = await db.select().from(schema.orders).where(eq(schema.orders.id, input.orderId));
        const attempt = await attempts.create({ branchId: input.branchId, providerConfigId: darajaId, providerCode: 'mpesa_daraja', orderId: input.orderId, orderNumber: order?.orderNumber ?? '', amount: input.amount.toFixed(2), currency: 'KES', callbackToken: randomUUID(), callbackUrl: 'https://shop.invalid/cb', customerPhone: input.payerPhone, customerEmail: 'walkin@tp.test', requestPayload: {} } as never);
        return { attemptId: attempt.id, status: 'pending', customerMessage: 'Enter your PIN' };
      },
      limit: () => Promise.resolve(null),
    });
  });

  it('rings the sale up unpaid with its goods taken off the shelf, asks the phone for exactly what was typed, and finishes the sale by itself when the whole of it is paid', async () => {
    const person = await user('cashier');
    await shiftFor(person);
    const product = await tea(100);
    const saleKey = randomUUID();
    const sent = await ask(person, product, 2, 200, saleKey);
    expect(sent.ok).toBe(true);
    if (!sent.ok) return;
    expect(sent.status.prompts).toEqual([expect.objectContaining({ amount: 200, state: 'waiting', phoneEnding: '678', counted: false })]);
    const order = await orderOf(saleKey);
    expect(order).toMatchObject({ salesModule: 'pos_cash_sale', paymentStatus: 'unpaid' });
    // A counter sale takes its goods off the shelf when it is rung up, as it always has; the open sale owns them until it is paid.
    expect(await stockOf(product)).toEqual({ stock: 98, reserved: 0 });
    const [attempt] = await db.select().from(schema.paymentAttempts).where(eq(schema.paymentAttempts.orderId, order?.id ?? ''));
    expect(attempt).toMatchObject({ amount: '200.00', customerPhone: '254712345678' });

    await confirm(sent.status.prompts[0]?.promptId ?? '', 'QKT1ABC234');
    const done = await orderOf(saleKey);
    expect(done?.paymentStatus).toBe('paid');
    expect(await tendersOf(done?.id ?? '')).toEqual([expect.objectContaining({ methodKind: 'mobile_money', amount: '200.00', externalReference: 'QKT1ABC234', reference: methods.mobile_money })]);
    expect(await stockOf(product)).toEqual({ stock: 98, reserved: 0 });
    const status = await prompts.status(companyId, person.id, saleKey);
    expect(status).toMatchObject({ paid: true, prompts: [expect.objectContaining({ state: 'paid', counted: true })] });

    // The cashier's screen then presses Complete with the same prompt: the sale is read back, nothing is counted twice.
    const again = await c.cashSales.complete(companyId, { userId: person.id, branchId: null }, { customerId: null, lines: [{ productId: product, quantity: 2 }], tenders: [{ methodId: methods.mobile_money, amount: 200, reference: '', promptId: sent.status.prompts[0]?.promptId ?? '' }], saleKey });
    expect(again.ok).toBe(true);
    expect(await tendersOf(done?.id ?? '')).toHaveLength(1);
  });

  it('takes a part payment by M-Pesa and the rest in cash, with the receipt taken from the platform and not from the screen', async () => {
    const person = await user('cashier');
    await shiftFor(person);
    const product = await tea(100);
    const saleKey = randomUUID();
    const sent = await ask(person, product, 3, 120, saleKey);
    if (!sent.ok) throw new Error(sent.error);
    const promptId = sent.status.prompts[0]?.promptId ?? '';
    const lines = [{ productId: product, quantity: 3 }];
    const who = { userId: person.id, branchId: null };

    // Before the platform confirms, the prompt cannot stand for a payment.
    const early = await c.cashSales.complete(companyId, who, { customerId: null, lines, tenders: [{ methodId: methods.mobile_money, amount: 120, reference: 'FAKE000001', promptId }, { methodId: methods.cash, amount: 200, reference: '' }], saleKey });
    expect(early).toMatchObject({ ok: false, error: 'The M-Pesa payment has not been confirmed yet.' });
    expect((await orderOf(saleKey))?.paymentStatus).toBe('unpaid');

    await confirm(promptId, 'QKT2DEF567');
    expect((await orderOf(saleKey))?.paymentStatus).toBe('unpaid');

    const wrongAmount = await c.cashSales.complete(companyId, who, { customerId: null, lines, tenders: [{ methodId: methods.mobile_money, amount: 100, reference: '', promptId }, { methodId: methods.cash, amount: 200, reference: '' }], saleKey });
    expect(wrongAmount).toMatchObject({ ok: false, error: 'The M-Pesa tender does not match what the customer paid.' });
    const wrongMethod = await c.cashSales.complete(companyId, who, { customerId: null, lines, tenders: [{ methodId: methods.cash, amount: 120, reference: '', promptId }, { methodId: methods.mobile_money, amount: 180, reference: 'X' }], saleKey });
    expect(wrongMethod.ok).toBe(false);

    const done = await c.cashSales.complete(companyId, who, { customerId: null, lines, tenders: [{ methodId: methods.mobile_money, amount: 120, reference: 'TYPED-BY-CASHIER', promptId }, { methodId: methods.cash, amount: 200, reference: '' }], saleKey });
    expect(done.ok).toBe(true);
    if (!done.ok) return;
    expect(done.sale).toMatchObject({ total: 300, changeDue: 20 });
    expect(done.sale.tenders).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'mobile_money', applied: 120, reference: 'QKT2DEF567' }), expect.objectContaining({ kind: 'cash', applied: 180, handedOver: 200 })]));
    expect(await stockOf(product)).toEqual({ stock: 97, reserved: 0 });
  });

  it('leaves the sale open when the customer does not pay, so another prompt can be sent', async () => {
    const person = await user('cashier');
    await shiftFor(person);
    const product = await tea(100);
    const saleKey = randomUUID();
    const first = await ask(person, product, 1, 100, saleKey);
    if (!first.ok) throw new Error(first.error);
    const firstId = first.status.prompts[0]?.promptId ?? '';
    const [row] = await db.select({ attemptId: schema.counterPrompts.attemptId }).from(schema.counterPrompts).where(eq(schema.counterPrompts.id, firstId));
    await c.payments.fail(row?.attemptId ?? '', { reason: 'Request cancelled by user', code: '1032' });

    const status = await prompts.status(companyId, person.id, saleKey);
    expect(status.prompts[0]).toMatchObject({ state: 'failed' });
    expect((await orderOf(saleKey))?.paymentStatus).not.toBe('paid');
    expect(await stockOf(product)).toEqual({ stock: 99, reserved: 0 });

    const second = await ask(person, product, 1, 100, saleKey);
    if (!second.ok) throw new Error(second.error);
    expect(second.status.prompts).toHaveLength(2);
    await confirm(second.status.prompts[0]?.promptId ?? '', 'QKT3GHI890');
    expect((await orderOf(saleKey))?.paymentStatus).toBe('paid');
    expect(await stockOf(product)).toEqual({ stock: 99, reserved: 0 });
  });

  it('refuses a prompt that is wrong: more than the sale, a bad number, another person\'s sale, a method not marked for the till, or a second prompt while one is out', async () => {
    const person = await user('cashier');
    const other = await user('other');
    await shiftFor(person);
    await shiftFor(other);
    const product = await tea(100);
    expect(await ask(person, product, 1, 150, randomUUID())).toMatchObject({ ok: false, error: expect.stringContaining('more than') as string });
    expect(await ask(person, product, 1, 50, randomUUID(), '12345')).toMatchObject({ ok: false, error: expect.stringContaining('number') as string });
    expect(await ask(person, product, 1, 0, randomUUID())).toMatchObject({ ok: false });

    const saleKey = randomUUID();
    const sent = await ask(person, product, 1, 50, saleKey);
    expect(sent.ok).toBe(true);
    expect(await ask(person, product, 1, 50, saleKey)).toMatchObject({ ok: false, error: expect.stringContaining('just sent') as string });
    expect(await ask(other, product, 1, 50, saleKey)).toMatchObject({ ok: false });
    expect(await prompts.status(companyId, other.id, saleKey)).toEqual({ orderId: null, paid: false, prompts: [] });

    await db.update(schema.paymentMethods).set({ channels: ['web_shop', 'back_office'] }).where(eq(schema.paymentMethods.id, methods.mobile_money));
    try {
      expect(await ask(person, product, 1, 50, randomUUID())).toMatchObject({ ok: false, error: 'That way of paying is not available at this till.' });
      expect((await c.cashSales.tenderMethods(companyId, branchId)).map((m) => m.id)).not.toContain(methods.mobile_money);
      expect((await c.cashSales.tenderMethods(companyId, branchId, 'web_shop')).map((m) => m.id)).toContain(methods.mobile_money);
    } finally {
      await db.update(schema.paymentMethods).set({ channels: ['cash_sale', 'web_shop', 'van_sales', 'delivery_door', 'back_office'] }).where(eq(schema.paymentMethods.id, methods.mobile_money));
    }
  });

  it('counts one payment for one sale only', async () => {
    const person = await user('cashier');
    await shiftFor(person);
    const product = await tea(100);
    const a = randomUUID();
    const b = randomUUID();
    const first = await ask(person, product, 2, 100, a);
    const second = await ask(person, product, 1, 100, b);
    if (!first.ok || !second.ok) throw new Error('prompts');
    const firstPrompt = first.status.prompts[0]?.promptId ?? '';
    await confirm(firstPrompt, 'QKT4JKL111');
    // The first prompt (a part of sale A) cannot be used on sale B.
    const stolen = await c.cashSales.complete(companyId, { userId: person.id, branchId: null }, { customerId: null, lines: [{ productId: product, quantity: 1 }], tenders: [{ methodId: methods.mobile_money, amount: 100, reference: '', promptId: firstPrompt }], saleKey: b });
    expect(stolen).toMatchObject({ ok: false, error: 'That M-Pesa prompt does not belong to this sale.' });
  });
});
