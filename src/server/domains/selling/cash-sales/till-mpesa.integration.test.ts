import { booksStart } from '@/server/testing/books-start';
import { beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { getContainer } from '@/server/di/container';
import type { drizzleDb } from '@/server/db/drizzle/client';
import type * as schemaModule from '@/server/db/drizzle/schema';
import { parseCount } from '../shifts/shift-rules';
import { TillMpesa } from './till-mpesa';

/**
 * M-Pesa payments made straight to the till, taken at the counter, against a real database. Only a payment Safaricom confirmed, to this
 * method's shortcode, for exactly the amount, and not used anywhere, may stand for a tender, and only once. A typed code is never believed.
 *   TEST_DATABASE_URL=postgres://... pnpm test
 */
const url = process.env.TEST_DATABASE_URL;
/** A matcher for words in a message, typed as the text it stands for. */
const words = (pattern: RegExp): string => expect.stringMatching(pattern) as string;
if (url !== undefined && url !== '') process.env.DATABASE_URL = url;

describe.skipIf(url === undefined || url === '')('till M-Pesa payments (database)', () => {
  let c: ReturnType<typeof getContainer>;
  let db: typeof drizzleDb;
  let schema: typeof schemaModule;
  let mpesa: TillMpesa;
  let companyId: string;
  let branchId: string;
  let itemTypeId: string;
  let darajaId: string;
  let manualId: string;
  const actor = { type: 'user' as const, id: 'till-mpesa-test' };
  const reason = { code: 'POLICY_CHANGE' };
  const SHORTCODE = '600638';
  const ids = { checked: '', plain: '', cash: '' };
  const stamp = randomUUID().slice(0, 6).toUpperCase();
  let seq = 0;
  const code = () => `T${stamp}${String(++seq).padStart(3, '0')}`;

  const user = async (name: string) => {
    const [row] = await db.insert(schema.users).values({ email: `${name}-${randomUUID().slice(0, 8)}@tm.test`, passwordHash: 'x', name, role: 'manager' }).returning();
    if (row === undefined) throw new Error('no user');
    return row;
  };
  const shiftFor = async (person: { id: string }) => {
    const name = `TM till ${randomUUID().slice(0, 6)}`;
    await c.shifts.saveRegister(companyId, actor, { branchId, name, isActive: true }, reason);
    const till = (await c.shifts.registerList(companyId)).find((r) => r.name === name);
    const float = parseCount({ total: 1000 }, 'cash');
    if (!float.ok) throw new Error(float.error);
    const opened = await c.shifts.open(companyId, { userId: person.id, branchId: null }, { registerId: till?.id ?? '', float });
    if (!opened.ok) throw new Error(opened.error);
  };
  const tea = async (price = 100) => {
    const id = `prod_${randomUUID()}`;
    await db.insert(schema.products).values({ id, sku: `TM-${randomUUID().slice(0, 8)}`.toUpperCase(), stockCode: `TMS-${randomUUID().slice(0, 8)}`.toUpperCase(), name: 'Received tea', slug: `tm-${randomUUID()}`, itemTypeId, price: String(price), costPrice: '10', taxRate: '0', isTaxInclusive: true, stockQuantity: 100 });
    return id;
  };
  /** A payment as Safaricom announced it (and confirmed, unless said otherwise). */
  const received = async (over: Partial<typeof schemaModule.providerTransactions.$inferInsert> = {}) => {
    const [row] = await db.insert(schema.providerTransactions).values({ currency: 'KES', companyId, providerId: darajaId, methodId: ids.checked, kind: 'c2b', platformReference: code(), amount: '200.0000', shortcode: SHORTCODE, state: 'verified', payerName: 'Jane Wanjiru', occurredAt: new Date(), ...over } as never).returning();
    if (row === undefined) throw new Error('no payment');
    return row;
  };
  const sell = async (person: { id: string }, product: string, tenders: { methodId: string; amount: number; reference?: string; paymentId?: string }[], quantity = 2, saleKey: string = randomUUID()) =>
    await c.cashSales.complete(companyId, { userId: person.id, branchId: null }, { customerId: null, lines: [{ productId: product, quantity }], tenders: tenders.map((t) => ({ reference: '', ...t })), saleKey });
  const txOf = async (id: string) => (await db.select().from(schema.providerTransactions).where(eq(schema.providerTransactions.id, id)))[0];

  beforeAll(async () => {
    process.env.DATA_ENCRYPTION_KEY ??= Buffer.alloc(32, 7).toString('base64');
    const mod = await import('@/server/di/container');
    db = (await import('@/server/db/drizzle/client')).drizzleDb;
    schema = await import('@/server/db/drizzle/schema');
    c = mod.getContainer();
    companyId = (await c.companySettings.ensureSeeded()).id;
    const financeCtx = { companyId, actor, origin: { surface: 'test', action: 'setup' } };
    await c.finance.setup.applyTemplate(financeCtx, 'kenya', { baseCurrency: 'KES', fiscalYearStart: booksStart(new Date(), 11) }).catch((error: unknown) => {
      if (!(error instanceof Error) || !error.message.includes('already has a chart')) throw error;
    });
    await c.reasonCodes.ensureSystemReasons(companyId);
    itemTypeId = `it_tm_${randomUUID().slice(0, 8)}`;
    await db.insert(schema.itemTypes).values({ id: itemTypeId, code: Math.floor(Math.random() * 1e9), name: itemTypeId });
    await db.insert(schema.currencies).values({ code: 'KES', name: 'Kenyan Shilling', symbol: 'KSh' }).onConflictDoNothing();
    const { branch } = await c.organizations.ensureDefaultOrgAndBranch(companyId, 'Till Mpesa Co');
    branchId = ((await c.branches.getDefault(companyId)) ?? branch).id;
    const [daraja] = await db.insert(schema.paymentProviderConfigs).values({ companyId, providerCode: 'mpesa_daraja', displayName: `M-Pesa ${randomUUID().slice(0, 6)}`, isEnabled: true, apiBaseUrl: 'https://daraja.invalid', environment: 'sandbox' } as never).returning({ id: schema.paymentProviderConfigs.id });
    darajaId = daraja?.id ?? '';
    const [manual] = await db.insert(schema.paymentProviderConfigs).values({ companyId, providerCode: 'manual', displayName: `Manual ${randomUUID().slice(0, 6)}`, isEnabled: true, apiBaseUrl: 'https://manual.invalid', environment: 'production' } as never).returning({ id: schema.paymentProviderConfigs.id });
    manualId = manual?.id ?? '';
    for (const [key, kind, provider, channelNumber] of [['checked', 'mobile_money', darajaId, SHORTCODE], ['plain', 'mobile_money', manualId, null], ['cash', 'cash', manualId, null]] as const) {
      const run = randomUUID().slice(0, 6).toUpperCase();
      const [bank] = await db.insert(schema.bankAccounts).values({ companyId, code: `TM${key.slice(0, 1).toUpperCase()}${run}`, name: `Received ${key} ${run}`, kind: kind === 'cash' ? 'cash' : 'bank', currency: 'KES', createdBy: 'test' } as never).returning();
      const [gl] = await db.insert(schema.glAccounts).values({ companyId, no: `19${key.length}${run}`, name: `Received ${key} ${run}`, type: 'posting', category: 'assets', normalBalance: 'debit' } as never).returning();
      const [method] = await db.insert(schema.paymentMethods).values({ companyId, providerId: provider, channelNumber, code: `TM${key.slice(0, 1).toUpperCase()}${run}`, name: `Received ${key} ${run}`, kind, balancingBankAccountId: bank?.id ?? '', glAccountId: gl?.id ?? '', usableFor: ['customer_receipt'], requiresReference: kind !== 'cash', createdBy: 'test' } as never).returning();
      ids[key] = method?.id ?? '';
    }
    mpesa = new TillMpesa(db, c.shifts, c.cashSales, () => c.paymentEngine, { limit: () => Promise.resolve(null) });
  });

  it('offers only payments that are confirmed, unused, to this shortcode, for exactly this amount and recent, and never a code or a phone number', async () => {
    const person = await user('cashier');
    await shiftFor(person);
    const amount = 321 + Math.floor(Math.random() * 100);
    const mine = await received({ amount: `${String(amount)}.0000`, payerName: 'Jane Wanjiru' });
    const inReview = await received({ amount: `${String(amount)}.0000`, state: 'review', payerName: null });
    await received({ amount: `${String(amount)}.0000`, state: 'claimed' });
    await received({ amount: `${String(amount)}.0000`, state: 'rejected' });
    await received({ amount: `${String(amount)}.0000`, shortcode: '999999' });
    await received({ amount: `${String(amount + 1)}.0000` });
    await received({ amount: `${String(amount)}.0000`, occurredAt: new Date(Date.now() - 30 * 3600_000) });
    const used = await received({ amount: `${String(amount)}.0000` });
    await db.update(schema.providerTransactions).set({ state: 'consumed', consumedType: 'customer_receipt', consumedId: randomUUID(), consumedAt: new Date() }).where(eq(schema.providerTransactions.id, used.id));

    const list = await mpesa.received(companyId, { userId: person.id, branchId: null }, { methodId: ids.checked, amount });
    expect(list.ok).toBe(true);
    if (!list.ok) return;
    expect(list.payments.map((p) => p.paymentId).sort()).toEqual([mine.id, inReview.id].sort());
    expect(list.payments.find((p) => p.paymentId === mine.id)).toMatchObject({ amount, name: 'Jane Wanjiru' });
    expect(JSON.stringify(list.payments)).not.toContain(mine.platformReference);
    // A method that is not M-Pesa through Safaricom has nothing to offer.
    expect((await mpesa.received(companyId, { userId: person.id, branchId: null }, { methodId: ids.plain, amount })).ok).toBe(false);
  });

  it('closes a sale on a received payment, takes its code from Safaricom\'s record, and counts the payment once', async () => {
    const person = await user('cashier');
    await shiftFor(person);
    const product = await tea(100);
    const pay = await received({ amount: '200.0000' });
    const done = await sell(person, product, [{ methodId: ids.checked, amount: 200, paymentId: pay.id, reference: 'MADE-UP-ONE' }]);
    expect(done.ok).toBe(true);
    if (!done.ok) return;
    expect(done.sale.tenders).toEqual([expect.objectContaining({ kind: 'mobile_money', applied: 200, reference: pay.platformReference })]);
    expect(await txOf(pay.id)).toMatchObject({ state: 'consumed', consumedType: 'counter_sale', consumedId: done.sale.orderId });

    // The same payment cannot close a second sale, however it is asked for.
    const second = await sell(person, product, [{ methodId: ids.checked, amount: 200, paymentId: pay.id }]);
    expect(second).toMatchObject({ ok: false, error: words(/already used/) });
    // Nor can its code be typed into a till that cannot ask Safaricom.
    const typed = await sell(person, product, [{ methodId: ids.plain, amount: 200, reference: pay.platformReference.toLowerCase() }]);
    expect(typed).toMatchObject({ ok: false, error: words(/already used/) });
  });

  it('refuses a typed code alone for M-Pesa through Safaricom, and a payment for another amount, till or provider state', async () => {
    const person = await user('cashier');
    await shiftFor(person);
    const product = await tea(100);
    const typedOnly = await sell(person, product, [{ methodId: ids.checked, amount: 200, reference: code() }]);
    expect(typedOnly).toMatchObject({ ok: false, error: words(/Choose the M-Pesa payment/) });

    const wrongAmount = await received({ amount: '150.0000' });
    expect(await sell(person, product, [{ methodId: ids.checked, amount: 200, paymentId: wrongAmount.id }])).toMatchObject({ ok: false, error: words(/different amount/) });
    const otherTill = await received({ amount: '200.0000', shortcode: '999999' });
    expect(await sell(person, product, [{ methodId: ids.checked, amount: 200, paymentId: otherTill.id }])).toMatchObject({ ok: false, error: words(/not made to this till/) });
    const unconfirmed = await received({ amount: '200.0000', state: 'claimed' });
    expect(await sell(person, product, [{ methodId: ids.checked, amount: 200, paymentId: unconfirmed.id }])).toMatchObject({ ok: false, error: words(/still being confirmed/) });
    // A made-up id is just as refused.
    expect(await sell(person, product, [{ methodId: ids.checked, amount: 200, paymentId: randomUUID() }])).toMatchObject({ ok: false });
    for (const tx of [wrongAmount, otherTill, unconfirmed]) expect((await txOf(tx.id))?.consumedAt).toBeNull();
  });

  it('lets one payment close one sale when two tills pick it at the same moment', async () => {
    const [a, b] = [await user('cashier-a'), await user('cashier-b')];
    await shiftFor(a);
    await shiftFor(b);
    const product = await tea(100);
    const pay = await received({ amount: '200.0000' });
    const both = await Promise.all([a, b].map((p) => sell(p, product, [{ methodId: ids.checked, amount: 200, paymentId: pay.id }])));
    expect(both.filter((r) => r.ok)).toHaveLength(1);
    const lost = both.find((r) => !r.ok);
    expect(lost).toMatchObject({ ok: false });
    expect((await db.select().from(schema.orderTenders).where(eq(schema.orderTenders.externalReference, pay.platformReference)))).toHaveLength(1);
  });

  it('stands a received payment for part of a sale, with the rest in cash', async () => {
    const person = await user('cashier');
    await shiftFor(person);
    const product = await tea(100);
    const pay = await received({ amount: '120.0000' });
    const done = await sell(person, product, [{ methodId: ids.checked, amount: 120, paymentId: pay.id }, { methodId: ids.cash, amount: 80 }]);
    expect(done.ok).toBe(true);
    expect((await txOf(pay.id))?.state).toBe('consumed');
  });

  it('keeps a code that was used on a sale from being typed again on a method Safaricom cannot be asked about', async () => {
    const person = await user('cashier');
    await shiftFor(person);
    const product = await tea(100);
    const ref = code();
    expect((await sell(person, product, [{ methodId: ids.plain, amount: 200, reference: ref }])).ok).toBe(true);
    expect(await sell(person, product, [{ methodId: ids.plain, amount: 200, reference: ref.toLowerCase() }])).toMatchObject({ ok: false, error: words(/already used/) });
  });

  it('looks a typed code up among what has come in, and refuses anything that does not match to the cent', async () => {
    const person = await user('cashier');
    await shiftFor(person);
    const who = { userId: person.id, branchId: null };
    const pay = await received({ amount: '200.0000' });
    expect(await mpesa.check(companyId, who, { methodId: ids.checked, amount: 200, code: ` ${pay.platformReference.toLowerCase()} ` })).toMatchObject({ state: 'ready', paymentId: pay.id, amount: 200, name: 'Jane Wanjiru' });
    expect(await mpesa.check(companyId, who, { methodId: ids.checked, amount: 199.99, code: pay.platformReference })).toMatchObject({ state: 'refused', message: words(/different amount/) });
    expect(await mpesa.check(companyId, who, { methodId: ids.checked, amount: 200, code: 'short' })).toMatchObject({ state: 'refused', message: words(/ten letters/) });
    expect(await mpesa.check(companyId, who, { methodId: ids.plain, amount: 200, code: pay.platformReference })).toMatchObject({ state: 'refused' });

    const elsewhere = await received({ amount: '200.0000', shortcode: '999999' });
    expect(await mpesa.check(companyId, who, { methodId: ids.checked, amount: 200, code: elsewhere.platformReference })).toMatchObject({ state: 'refused', message: words(/not made to this till/) });

    const spent = await received({ amount: '200.0000' });
    await db.update(schema.providerTransactions).set({ state: 'consumed', consumedType: 'customer_receipt', consumedId: randomUUID(), consumedAt: new Date() }).where(eq(schema.providerTransactions.id, spent.id));
    expect(await mpesa.check(companyId, who, { methodId: ids.checked, amount: 200, code: spent.platformReference })).toMatchObject({ state: 'refused', message: words(/already used/) });
  });

  it('refuses a code that never came in when Safaricom cannot be asked, and a code used on a sale', async () => {
    const person = await user('cashier');
    await shiftFor(person);
    const who = { userId: person.id, branchId: null };
    const product = await tea(100);
    const unknown = code();
    const out = await mpesa.check(companyId, who, { methodId: ids.checked, amount: 200, code: unknown });
    expect(out).toMatchObject({ state: 'refused', message: words(/cannot be checked with Safaricom/) });
    // No claim was left behind for a code nobody could ask about.
    expect(await db.select().from(schema.providerTransactions).where(eq(schema.providerTransactions.platformReference, unknown))).toHaveLength(0);

    const typed = code();
    expect((await sell(person, product, [{ methodId: ids.plain, amount: 200, reference: typed }])).ok).toBe(true);
    expect(await mpesa.check(companyId, who, { methodId: ids.checked, amount: 200, code: typed })).toMatchObject({ state: 'refused', message: words(/already used/) });
  });
});
