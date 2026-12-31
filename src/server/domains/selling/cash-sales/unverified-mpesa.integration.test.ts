import { booksStart } from '@/server/testing/books-start';
import { beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import type { getContainer } from '@/server/di/container';
import type { drizzleDb } from '@/server/db/drizzle/client';
import type * as schemaModule from '@/server/db/drizzle/schema';
import { businessDate } from '@/server/kernel/numbering/business-date';
import { addDays } from '@/server/domains/finance/domain/periods';
import { parseCount } from '../shifts/shift-rules';

/**
 * Closing a sale on an M-Pesa code nothing could confirm: only with the permission, only for a code nothing knows; the shift cannot close
 * while it waits; the till's bank statement settles it (found and confirmed it is verified and counted against the sale; not found, or
 * not confirmed, it is charged to the cashier through their staff posting group).
 *   TEST_DATABASE_URL=postgres://... pnpm test
 */
const url = process.env.TEST_DATABASE_URL;
/** A matcher for words in a message, typed as the text it stands for. */
const words = (pattern: RegExp): string => expect.stringMatching(pattern) as string;
if (url !== undefined && url !== '') process.env.DATABASE_URL = url;

describe.skipIf(url === undefined || url === '')('unverified M-Pesa and staff debtors (database)', () => {
  let c: ReturnType<typeof getContainer>;
  let db: typeof drizzleDb;
  let schema: typeof schemaModule;
  let companyId: string;
  let branchId: string;
  let itemTypeId: string;
  let darajaId: string;
  let methodId: string;
  let bankId: string;
  let glId: string;
  const actor = { type: 'user' as const, id: 'unverified-test' };
  const reason = { code: 'POLICY_CHANGE' };
  const SHORTCODE = '600638';
  const stamp = randomUUID().slice(0, 6).toUpperCase();
  let seq = 0;
  const code = () => `U${stamp}${String(++seq).padStart(3, '0')}`;
  const ctx = () => ({ companyId, actor, origin: { surface: 'test', action: 'settle' } });

  const user = async (name: string) => {
    const [row] = await db.insert(schema.users).values({ email: `${name}-${randomUUID().slice(0, 8)}@uv.test`, passwordHash: 'x', name, role: 'manager' }).returning();
    if (row === undefined) throw new Error('no user');
    return row;
  };
  const shiftFor = async (person: { id: string }) => {
    const name = `UV till ${randomUUID().slice(0, 6)}`;
    await c.shifts.saveRegister(companyId, actor, { branchId, name, isActive: true }, reason);
    const till = (await c.shifts.registerList(companyId)).find((r) => r.name === name);
    const float = parseCount({ total: 1000 }, 'cash');
    if (!float.ok) throw new Error(float.error);
    const opened = await c.shifts.open(companyId, { userId: person.id, branchId: null }, { registerId: till?.id ?? '', float });
    if (!opened.ok) throw new Error(opened.error);
    return opened.shiftId;
  };
  const tea = async () => {
    const id = `prod_${randomUUID()}`;
    await db.insert(schema.products).values({ id, sku: `UV-${randomUUID().slice(0, 8)}`.toUpperCase(), stockCode: `UVS-${randomUUID().slice(0, 8)}`.toUpperCase(), name: 'Unverified tea', slug: `uv-${randomUUID()}`, itemTypeId, price: '100', costPrice: '10', taxRate: '0', isTaxInclusive: true, stockQuantity: 100 });
    return id;
  };
  const sell = async (person: { id: string }, product: string, reference: string, over: { may?: boolean; unverified?: boolean } = {}) =>
    await c.cashSales.complete(companyId, { userId: person.id, branchId: null }, { customerId: null, lines: [{ productId: product, quantity: 2 }], tenders: [{ methodId, amount: 200, reference, ...(over.unverified === false ? {} : { unverified: true }) }], saleKey: randomUUID(), mayCloseUnverified: over.may ?? true });
  const unverifiedOf = async (ref: string) => (await db.select().from(schema.unverifiedMpesaPayments).where(eq(schema.unverifiedMpesaPayments.code, ref)))[0];
  /** An imported statement of the till's account that covers the sale's day and the day after, with these lines. */
  const statement = async (lines: { reference: string; amount: string }[]) => {
    const today = businessDate(new Date());
    const [imp] = await db.insert(schema.bankStatementImports).values({ companyId, bankAccountId: bankId, fileName: `uv-${randomUUID()}.csv`, fileHash: randomUUID(), format: 'csv', lineCount: lines.length, totalIn: '0', totalOut: '0', dateFrom: addDays(today, -1), dateTo: addDays(today, 2), importedBy: 'test' }).returning({ id: schema.bankStatementImports.id });
    for (const [n, l] of lines.entries()) await db.insert(schema.bankStatementLines).values({ companyId, importId: imp?.id ?? '', bankAccountId: bankId, lineNo: n + 1, lineDate: today, description: `MPESA ${l.reference} from someone`, reference: l.reference, amount: l.amount, lineHash: randomUUID() });
  };

  beforeAll(async () => {
    process.env.DATA_ENCRYPTION_KEY ??= Buffer.alloc(32, 7).toString('base64');
    const mod = await import('@/server/di/container');
    db = (await import('@/server/db/drizzle/client')).drizzleDb;
    schema = await import('@/server/db/drizzle/schema');
    c = mod.getContainer();
    companyId = (await c.companySettings.ensureSeeded()).id;
    await c.finance.setup.applyTemplate({ companyId, actor, origin: { surface: 'test', action: 'setup' } }, 'kenya', { baseCurrency: 'KES', fiscalYearStart: booksStart(new Date(), 11) }).catch((error: unknown) => {
      if (!(error instanceof Error) || !error.message.includes('already has a chart')) throw error;
    });
    await c.reasonCodes.ensureSystemReasons(companyId);
    itemTypeId = `it_uv_${randomUUID().slice(0, 8)}`;
    await db.insert(schema.itemTypes).values({ id: itemTypeId, code: Math.floor(Math.random() * 1e9), name: itemTypeId });
    await db.insert(schema.currencies).values({ code: 'KES', name: 'Kenyan Shilling', symbol: 'KSh' }).onConflictDoNothing();
    const { branch } = await c.organizations.ensureDefaultOrgAndBranch(companyId, 'Unverified Co');
    branchId = ((await c.branches.getDefault(companyId)) ?? branch).id;
    const [daraja] = await db.insert(schema.paymentProviderConfigs).values({ companyId, providerCode: 'mpesa_daraja', displayName: `M-Pesa ${randomUUID().slice(0, 6)}`, isEnabled: true, apiBaseUrl: 'https://daraja.invalid', environment: 'sandbox' } as never).returning({ id: schema.paymentProviderConfigs.id });
    darajaId = daraja?.id ?? '';
    const run = randomUUID().slice(0, 6).toUpperCase();
    const [bank] = await db.insert(schema.bankAccounts).values({ companyId, code: `UVB${run}`, name: `Till M-Pesa ${run}`, kind: 'bank', currency: 'KES', createdBy: 'test' } as never).returning();
    const [gl] = await db.insert(schema.glAccounts).values({ companyId, no: `17${run}`, name: `Till M-Pesa ${run}`, type: 'posting', category: 'assets', normalBalance: 'debit' } as never).returning();
    bankId = bank?.id ?? '';
    glId = gl?.id ?? '';
    const [method] = await db.insert(schema.paymentMethods).values({ companyId, providerId: darajaId, channelNumber: SHORTCODE, code: `UVM${run}`, name: `Till M-Pesa ${run}`, kind: 'mobile_money', balancingBankAccountId: bankId, glAccountId: glId, usableFor: ['customer_receipt'], requiresReference: true, createdBy: 'test' } as never).returning();
    methodId = method?.id ?? '';
  });

  it('closes a sale on a code nothing knows only for someone with the permission, and keeps the shift from closing', async () => {
    const person = await user('cashier');
    const shiftId = await shiftFor(person);
    const product = await tea();
    const ref = code();
    expect(await sell(person, product, ref, { may: false })).toMatchObject({ ok: false, error: words(/may not close/) });
    expect(await unverifiedOf(ref)).toBeUndefined();

    const done = await sell(person, product, ref);
    expect(done.ok).toBe(true);
    expect(await unverifiedOf(ref)).toMatchObject({ state: 'open', amount: '200.00', closedBy: person.id, shiftId, methodId, shortcode: SHORTCODE });
    expect(await c.unverifiedMpesa.openIn(shiftId)).toBe(1);
    const closed = await c.shifts.close(companyId, { userId: person.id, supervisor: true }, shiftId, { declared: parseCount({ total: 1000 }, 'cash') as Extract<ReturnType<typeof parseCount>, { ok: true }>, reason: '' });
    expect(closed).toMatchObject({ ok: false, error: words(/could not be confirmed/) });

    // The code cannot close a second sale.
    expect(await sell(person, product, ref.toLowerCase())).toMatchObject({ ok: false, error: words(/already used/) });
  });

  it('refuses the override for a code that is too short, and for one that has come in', async () => {
    const person = await user('cashier');
    await shiftFor(person);
    const product = await tea();
    expect(await sell(person, product, 'SHORT')).toMatchObject({ ok: false, error: words(/ten letters/) });
    const came = code();
    await db.insert(schema.providerTransactions).values({ currency: 'KES', companyId, providerId: darajaId, methodId, kind: 'c2b', platformReference: came, amount: '200.0000', shortcode: SHORTCODE, state: 'verified', occurredAt: new Date() } as never);
    expect(await sell(person, product, came)).toMatchObject({ ok: false, error: words(/has come in/) });
  });

  it('charges the cashier through their staff posting group when the statement covers the day and does not have the code', async () => {
    const person = await user('cashier');
    const shiftId = await shiftFor(person);
    const product = await tea();
    const ref = code();
    expect((await sell(person, product, ref)).ok).toBe(true);

    // No statement yet: nothing happens, it waits.
    expect(await c.unverifiedMpesa.settle(ctx(), bankId)).toMatchObject({ debited: 0 });
    expect((await unverifiedOf(ref))?.state).toBe('open');

    // A statement that covers the day and has other lines only.
    await statement([{ reference: code(), amount: '200.0000' }]);
    const out = await c.unverifiedMpesa.settle(ctx(), bankId);
    expect(out.debited).toBeGreaterThanOrEqual(1);
    const row = await unverifiedOf(ref);
    expect(row).toMatchObject({ state: 'debited' });
    expect(await c.unverifiedMpesa.openIn(shiftId)).toBe(0);

    const [entry] = await db.select().from(schema.staffLedgerEntries).where(eq(schema.staffLedgerEntries.id, row?.staffEntryId ?? ''));
    expect(entry).toMatchObject({ userId: person.id, kind: 'unverified_mpesa', amount: '200.00', sourceId: row?.id });
    const group = await c.staffDebtors.groupOf(companyId, person.id);
    expect(entry?.postingGroupId).toBe(group.id);
    expect((await c.staffDebtors.balances(companyId)).find((b) => b.userId === person.id)).toMatchObject({ balance: 200, groupCode: group.code });
    // The books moved from the till's M-Pesa account to the control account, and the till's own ledger followed.
    const [register] = await db.select().from(schema.ledgerRegisters).where(eq(schema.ledgerRegisters.id, entry?.registerId ?? ''));
    expect(register).toBeDefined();
    const [bankEntry] = await db.select().from(schema.bankLedgerEntries).where(and(eq(schema.bankLedgerEntries.bankAccountId, bankId), eq(schema.bankLedgerEntries.documentType, 'staff_debt'), sql`${schema.bankLedgerEntries.registerId} = ${entry?.registerId ?? ''}`));
    expect(bankEntry).toMatchObject({ amount: '-200.0000', glAccountId: glId });

    // Settling again charges nothing twice.
    await c.unverifiedMpesa.settle(ctx(), bankId);
    expect((await c.staffDebtors.balances(companyId)).find((b) => b.userId === person.id)?.balance).toBe(200);
  });

  it('verifies a payment found on the statement and among the till\'s unused payments, and counts that payment against the sale', async () => {
    const person = await user('cashier');
    const shiftId = await shiftFor(person);
    const product = await tea();
    const ref = code();
    const done = await sell(person, product, ref);
    expect(done.ok).toBe(true);
    // The announcement arrives after the sale (the cashier's check ran before it), and the statement carries the code.
    const [tx] = await db.insert(schema.providerTransactions).values({ currency: 'KES', companyId, providerId: darajaId, methodId, kind: 'c2b', platformReference: ref, amount: '200.0000', shortcode: SHORTCODE, state: 'verified', occurredAt: new Date(), verifiedBy: 'test' } as never).returning();
    await statement([{ reference: ref, amount: '200.0000' }]);
    const out = await c.unverifiedMpesa.settle(ctx(), bankId);
    expect(out.verified).toBeGreaterThanOrEqual(1);
    expect(await unverifiedOf(ref)).toMatchObject({ state: 'verified' });
    expect(await c.unverifiedMpesa.openIn(shiftId)).toBe(0);
    const [after] = await db.select().from(schema.providerTransactions).where(eq(schema.providerTransactions.id, tx?.id ?? ''));
    expect(after).toMatchObject({ state: 'consumed', consumedType: 'counter_sale' });
    expect((await c.staffDebtors.balances(companyId)).find((b) => b.userId === person.id)).toBeUndefined();
  });

  it('charges the cashier when the code is on the statement but the payment was used for something else', async () => {
    const person = await user('cashier');
    await shiftFor(person);
    const product = await tea();
    const ref = code();
    expect((await sell(person, product, ref)).ok).toBe(true);
    await db.insert(schema.providerTransactions).values({ currency: 'KES', companyId, providerId: darajaId, methodId, kind: 'c2b', platformReference: ref, amount: '200.0000', shortcode: SHORTCODE, state: 'consumed', consumedType: 'customer_receipt', consumedId: randomUUID(), consumedAt: new Date(), occurredAt: new Date() } as never);
    await statement([{ reference: ref, amount: '200.0000' }]);
    await c.unverifiedMpesa.settle(ctx(), bankId);
    expect(await unverifiedOf(ref)).toMatchObject({ state: 'debited' });
  });

  it('puts staff in a group of their own, charges through that group, takes repayments, and keeps every entry', async () => {
    const person = await user('cashier');
    const shiftId = await shiftFor(person);
    const product = await tea();
    const [account] = await db.insert(schema.glAccounts).values({ companyId, no: `18${stamp}`, name: 'Shop staff debtors', type: 'posting', category: 'assets', normalBalance: 'debit', postingSource: 'engine_only' } as never).returning();
    const [group] = await db.insert(schema.staffPostingGroups).values({ companyId, code: `SHOP${stamp}`, name: 'Shop staff', debtorsAccountId: account?.id ?? '' }).returning();
    await c.staffDebtors.assign(ctx(), person.id, group?.id ?? '');
    expect((await c.staffDebtors.groupOf(companyId, person.id)).id).toBe(group?.id);
    const ref = code();
    expect((await sell(person, product, ref)).ok).toBe(true);
    await statement([{ reference: code(), amount: '1.0000' }]);
    await c.unverifiedMpesa.settle(ctx(), bankId);
    expect(await c.unverifiedMpesa.openIn(shiftId)).toBe(0);
    const [entry] = await db.select().from(schema.staffLedgerEntries).where(and(eq(schema.staffLedgerEntries.userId, person.id), eq(schema.staffLedgerEntries.kind, 'unverified_mpesa')));
    expect(entry?.postingGroupId).toBe(group?.id);

    await expect(c.staffDebtors.repay(ctx(), { userId: person.id, amount: '250.00', methodId, reference: 'cash' })).rejects.toThrow(/most that can be paid back/);
    await c.staffDebtors.repay(ctx(), { userId: person.id, amount: '50.00', methodId, reference: 'cash from desk' });
    expect((await c.staffDebtors.balances(companyId)).find((b) => b.userId === person.id)?.balance).toBe(150);
    expect((await c.staffDebtors.entries(companyId, person.id)).map((e) => e.amount).sort((a, b) => a - b)).toEqual([-50, 200]);
    // What was written is kept: an entry cannot be changed or removed.
    await expect(db.update(schema.staffLedgerEntries).set({ amount: '1.00' }).where(eq(schema.staffLedgerEntries.userId, person.id))).rejects.toThrow();
    await expect(db.delete(schema.staffLedgerEntries).where(eq(schema.staffLedgerEntries.userId, person.id))).rejects.toThrow();
  });

  describe('a sale written with no signal and brought in', () => {
    const offlineSale = async (person: { id: string }, product: string, reference: string, channel: 'cash_sale' | 'van_sales' = 'cash_sale') =>
      await c.cashSales.complete(companyId, { userId: person.id, branchId: null }, {
        customerId: null,
        lines: [{ productId: product, quantity: 2 }],
        tenders: [{ methodId, amount: 200, reference }],
        saleKey: randomUUID(),
        channel,
        offline: { quotedItems: [{ productId: product, quantity: 2, productName: 'Unverified tea', sku: 'UV', lineAmount: 200, taxRate: 0, isTaxInclusive: true }], quotedTotals: { subtotal: 200, tax: 0, shippingFee: 0, totalAmount: 200 } },
      });

    it('is recorded, and its code is checked now: a payment that came in is counted, any other code waits for the statement', async () => {
      const person = await user('offline-cashier');
      const shiftId = await shiftFor(person);
      const product = await tea();
      const known = code();
      await db.insert(schema.providerTransactions).values({ currency: 'KES', companyId, providerId: darajaId, methodId, kind: 'c2b', platformReference: known, amount: '200.0000', shortcode: SHORTCODE, state: 'verified', payerName: 'Jane Wanjiru', occurredAt: new Date() } as never);
      expect((await offlineSale(person, product, known)).ok).toBe(true);
      expect(await unverifiedOf(known)).toBeUndefined();
      const [counted] = await db.select().from(schema.providerTransactions).where(eq(schema.providerTransactions.platformReference, known));
      expect(counted).toMatchObject({ state: 'consumed', consumedType: 'counter_sale' });

      const unknown = code();
      expect((await offlineSale(person, product, unknown)).ok).toBe(true);
      expect(await unverifiedOf(unknown)).toMatchObject({ state: 'open', origin: 'offline', shiftId, amount: '200.00' });
      expect(await c.unverifiedMpesa.openIn(shiftId)).toBe(1);
    });

    it('is still recorded when its code was used before, and charged when the statement is read', async () => {
      const person = await user('offline-reuse');
      await shiftFor(person);
      const product = await tea();
      const used = code();
      expect((await sell(person, product, used)).ok).toBe(true);
      const again = await offlineSale(person, product, used);
      expect(again.ok).toBe(true);
      expect(await db.select().from(schema.unverifiedMpesaPayments).where(eq(schema.unverifiedMpesaPayments.code, used))).toHaveLength(2);
    });

    it('is checked on a van too: a typed code alone is refused while online', async () => {
      const person = await user('van-online');
      await shiftFor(person);
      const product = await tea();
      const answer = await c.cashSales.complete(companyId, { userId: person.id, branchId: null }, { customerId: null, lines: [{ productId: product, quantity: 2 }], tenders: [{ methodId, amount: 200, reference: code() }], saleKey: randomUUID(), channel: 'van_sales' });
      expect(answer).toMatchObject({ ok: false });
    });
  });

  describe('a receipt recorded by hand for M-Pesa', () => {
    const customer = async () => {
      const [row] = await db.insert(schema.customers).values({ companyId, number: `UVC${randomUUID().slice(0, 6)}`.toUpperCase(), name: `Receipt customer ${randomUUID().slice(0, 4)}`, accountType: 'cash' } as never).returning();
      if (row === undefined) throw new Error('no customer');
      return row;
    };
    const receipt = async (paymentMethodId: string, externalReference: string, amount = '200.00') => {
      const who = await customer();
      return await c.finance.receipts.create(ctx(), { customerId: who.id, paymentMethodId, amount, externalReference, source: 'manual' });
    };
    const refused = async (p: Promise<unknown>) => ((await p.then(() => null, (e: unknown) => e)) as { message?: string } | null)?.message ?? null;

    it('needs a payment Safaricom confirmed for a method through Safaricom, counts it once, and refuses a code nothing knows', async () => {
      const unknown = code();
      expect(await refused(receipt(methodId, unknown))).toEqual(words(/has not come in|cannot be checked|not been confirmed|not confirmed/i));
      expect(await refused(receipt(methodId, 'SHORT'))).toEqual(words(/ten letters and numbers/));

      const known = code();
      await db.insert(schema.providerTransactions).values({ currency: 'KES', companyId, providerId: darajaId, methodId, kind: 'c2b', platformReference: known, amount: '200.0000', shortcode: SHORTCODE, state: 'verified', payerName: 'Jane Wanjiru', occurredAt: new Date() } as never);
      const made = await receipt(methodId, known);
      expect(made.number).toBeTruthy();
      const [counted] = await db.select().from(schema.providerTransactions).where(eq(schema.providerTransactions.platformReference, known));
      expect(counted).toMatchObject({ state: 'consumed', consumedType: 'customer_receipt', consumedId: made.id });
      // The same payment cannot make a second receipt.
      expect(await refused(receipt(methodId, known))).not.toBeNull();
      // A payment of another amount does not stand for it.
      const other = code();
      await db.insert(schema.providerTransactions).values({ currency: 'KES', companyId, providerId: darajaId, methodId, kind: 'c2b', platformReference: other, amount: '150.0000', shortcode: SHORTCODE, state: 'verified', occurredAt: new Date() } as never);
      expect(await refused(receipt(methodId, other))).toEqual(words(/less than the amount/));
      // A payment of more than the amount typed is received in full: the receipt is for what was paid.
      const more = code();
      await db.insert(schema.providerTransactions).values({ currency: 'KES', companyId, providerId: darajaId, methodId, kind: 'c2b', platformReference: more, amount: '320.0000', shortcode: SHORTCODE, state: 'verified', occurredAt: new Date() } as never);
      const big = await receipt(methodId, more);
      const [row] = await db.select().from(schema.customerReceipts).where(eq(schema.customerReceipts.id, big.id));
      expect(row?.amount).toBe('320.00');
    });

    it('needs the code on the imported statement for an M-Pesa way that does not go through Safaricom', async () => {
      const run = randomUUID().slice(0, 6).toUpperCase();
      const [manual] = await db.insert(schema.paymentProviderConfigs).values({ companyId, providerCode: 'manual', displayName: `Manual ${run}`, isEnabled: true, apiBaseUrl: 'https://manual.invalid', environment: 'sandbox' } as never).returning();
      const [bank] = await db.insert(schema.bankAccounts).values({ companyId, code: `UVN${run}`, name: `Other M-Pesa ${run}`, kind: 'bank', currency: 'KES', createdBy: 'test' } as never).returning();
      const [gl] = await db.insert(schema.glAccounts).values({ companyId, no: `16${run}`, name: `Other M-Pesa ${run}`, type: 'posting', category: 'assets', normalBalance: 'debit' } as never).returning();
      const [plain] = await db.insert(schema.paymentMethods).values({ companyId, providerId: manual?.id ?? '', code: `UVP${run}`, name: `Other M-Pesa ${run}`, kind: 'mobile_money', requiresReference: true, balancingBankAccountId: bank?.id ?? '', glAccountId: gl?.id ?? '', usableFor: ['customer_receipt'], createdBy: 'test' } as never).returning();
      const ref = code();
      expect(await refused(receipt(plain?.id ?? '', ref))).toEqual(words(/not on the imported bank statement/));
      const today = businessDate(new Date());
      const [imp] = await db.insert(schema.bankStatementImports).values({ companyId, bankAccountId: bank?.id ?? '', fileName: `uvn-${randomUUID()}.csv`, fileHash: randomUUID(), format: 'csv', lineCount: 1, totalIn: '200', totalOut: '0', dateFrom: addDays(today, -1), dateTo: today, importedBy: 'test' } as never).returning();
      await db.insert(schema.bankStatementLines).values({ companyId, importId: imp?.id ?? '', bankAccountId: bank?.id ?? '', lineNo: 1, lineDate: today, description: `MPESA ${ref} from someone`, reference: ref, amount: '200.0000', lineHash: randomUUID() } as never);
      expect((await receipt(plain?.id ?? '', ref)).number).toBeTruthy();
    });
  });
});
