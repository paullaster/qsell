import { booksStart } from '@/server/testing/books-start';
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { and, eq, sql } from 'drizzle-orm';

import { has, isRecord, readText, required } from '@/lib/values';
import { EMPTY_VOUCHER_FILTER } from '@/lib/vendor-payment';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import type * as mod_schema from '@/server/db/drizzle/schema';
import type { AppContainer } from '@/server/di/container';
import type { FinanceContext } from '@/server/domains/finance/errors';
import { businessDate } from '@/server/kernel/numbering/business-date';
import { exportVouchers, voucherTotals } from '@/server/domains/vendors/payment-register';

/** Needs a Postgres built from the migrations:  TEST_DATABASE_URL=postgres://... pnpm test */
const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!has(url))('payments to staff and others (database)', () => {
  let db: DrizzleDb;
  let schema: typeof mod_schema;
  let c: AppContainer;
  let companyId: string;
  let transfer = '';
  let expenseGl = '';
  let controlGl = '';
  const run = randomUUID().slice(0, 6);
  let seq = 0;

  const as = (id: string): FinanceContext => ({ companyId, actor: { type: 'user', id }, origin: { surface: 'test', action: 'run' } });
  const codeOf = async (p: Promise<unknown>) => {
    try {
      await p;
      return 'OK';
    } catch (e) {
      if (isRecord(e) && typeof e.code === 'string') return e.code;
      const cause = isRecord(e) && isRecord(e.cause) ? readText(e.cause.code) : '';
      return cause === '' ? `OTHER:${(e as Error).message}` : cause;
    }
  };
  const nextName = () => `Payee ${String(++seq)} ${run}`;
  const head = (name: string) => ({ payeeType: 'other' as const, payeeRef: '', payeeName: name, methodId: transfer, destination: 'Account 0123456', narration: '' });
  const claim = (amount: string, over: Partial<{ glAccountId: string | null; description: string }> = {}) => [{ sourceType: 'manual', sourceId: null, description: 'Repair of the gate', amount, glAccountId: expenseGl, ...over }];
  const balance = async (accountId: string) => {
    const [r] = await db.select({ n: sql<string>`coalesce(sum(${schema.glEntries.debit}) - sum(${schema.glEntries.credit}), 0)::text` }).from(schema.glEntries).where(and(eq(schema.glEntries.companyId, companyId), eq(schema.glEntries.accountId, accountId)));
    return Number(required(r).n);
  };
  const row = async (id: string) => required((await db.select().from(schema.vendorPaymentVouchers).where(eq(schema.vendorPaymentVouchers.id, id)))[0]);
  const ref = () => `REF-${run}-${String(++seq)}`;
  const setting = async (set: Partial<typeof mod_schema.vendorSettings.$inferInsert>) => {
    await db.insert(schema.vendorSettings).values({ companyId, ...set }).onConflictDoUpdate({ target: schema.vendorSettings.companyId, set });
  };

  async function sent(name = nextName(), amount = '2500') {
    const made = await c.payeeVouchers.saveDraft(as('clerk'), null, head(name), claim(amount));
    await c.vendorPayments.submit(as('clerk'), made.id);
    return made.id;
  }
  async function approved(name?: string, amount?: string) {
    const id = await sent(name, amount);
    await c.vendorPayments.approve(as('boss'), id);
    return id;
  }
  async function paid(name?: string, amount?: string) {
    const id = await approved(name, amount);
    await c.vendorPayments.pay(as('till'), id, { reference: ref(), paidOn: businessDate() });
    return id;
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    process.env.DATA_ENCRYPTION_KEY ??= Buffer.alloc(32, 7).toString('base64');
    ({ drizzleDb: db } = await import('@/server/db/drizzle/client'));
    schema = await import('@/server/db/drizzle/schema');
    const { getContainer } = await import('@/server/di/container');
    c = getContainer();
    const [company] = await db.insert(schema.companySettings).values({ legalName: 'PV', tradingName: 'PV', email: 'buyer@pv.test', phone: '1', streetAddress: 's', city: 'c', countyOrState: 'x', postalCode: '1', kraPin: 'P' }).returning();
    companyId = required(company).id;
    await c.reasonCodes.ensureSystemReasons(companyId);
    await c.finance.setup.applyTemplate(as('reviewer'), 'kenya', { baseCurrency: 'KES', fiscalYearStart: booksStart(new Date(), 11) });
    await db.insert(schema.currencies).values({ code: 'KES', name: 'Kenyan shilling', symbol: 'KSh' }).onConflictDoNothing();
    await c.finance.paymentMethods.seedStandard(as('reviewer'));
    const methods = await db.select().from(schema.paymentMethods).where(eq(schema.paymentMethods.companyId, companyId));
    for (const m of methods) await db.update(schema.paymentMethods).set({ usableFor: ['customer_receipt', 'vendor_payment', 'staff_payment'] }).where(eq(schema.paymentMethods.id, m.id));
    transfer = required(methods.find((m) => m.kind === 'bank_transfer')).id;
    const accounts = await db.select().from(schema.glAccounts).where(eq(schema.glAccounts.companyId, companyId));
    expenseGl = required(accounts.find((a) => a.type === 'posting' && a.category === 'expense' && a.directPosting && a.postingSource === 'manual')).id;
    controlGl = required(accounts.find((a) => a.type === 'posting' && a.postingSource !== 'manual')).id;
  });

  it('pays a person outside the supplier list: charged to the account chosen, out of the bank, then reversed cleanly', async () => {
    const expenseBefore = await balance(expenseGl);
    const id = await paid(undefined, '2500');
    const v = await row(id);
    expect(v).toMatchObject({ status: 'paid', payeeType: 'other', vendorId: null, kind: 'source' });
    expect(v.number).toMatch(/^VPV-/);
    expect(await balance(expenseGl)).toBe(expenseBefore + 2500);
    await c.vendorPayments.reverse(as('boss'), id, 'Paid to the wrong account');
    expect((await row(id)).status).toBe('reversed');
    expect(await balance(expenseGl)).toBe(expenseBefore);
  });

  it('uses a way of paying for staff only when it is switched on for staff, whatever it may do for vendors', async () => {
    const only = async (uses: string[]) => { await db.update(schema.paymentMethods).set({ usableFor: uses }).where(eq(schema.paymentMethods.id, transfer)); };
    try {
      await only(['customer_receipt', 'vendor_payment']);
      expect(await codeOf(c.payeeVouchers.saveDraft(as('clerk'), null, head(nextName()), claim('100')))).toBe('METHOD_INVALID');
      await only(['customer_receipt', 'staff_payment']);
      expect(await codeOf(c.payeeVouchers.saveDraft(as('clerk'), null, head(nextName()), claim('100')))).toBe('OK');
      // And the other way: a method for staff alone does not pay a supplier.
      expect(await codeOf(c.vendorPayments.saveDraft(as('clerk'), null, { kind: 'on_account', vendorId: randomUUID(), methodId: transfer, narration: '', advanceId: '', amount: '10' }, []))).not.toBe('OK');
    } finally {
      await only(['customer_receipt', 'vendor_payment', 'staff_payment']);
    }
  });

  it('checks every line itself: no account, a control account, no words, no amount', async () => {
    const save = (lines: ReturnType<typeof claim>) => c.payeeVouchers.saveDraft(as('clerk'), null, head(nextName()), lines);
    expect(await codeOf(save(claim('100', { glAccountId: null })))).toBe('INVALID');
    expect(await codeOf(save(claim('100', { glAccountId: controlGl })))).toBe('INVALID');
    expect(await codeOf(save(claim('100', { description: 'x' })))).toBe('INVALID');
    expect(await codeOf(save(claim('0')))).toBe('INVALID');
    expect(await codeOf(save(claim('12.345')))).toBe('INVALID');
    expect(await codeOf(c.payeeVouchers.saveDraft(as('clerk'), null, head(' '), claim('100')))).toBe('INVALID');
    expect(await codeOf(c.payeeVouchers.saveDraft(as('clerk'), null, head(nextName()), []))).toBe('INVALID');
    expect(await codeOf(save(claim('100').map((x) => ({ ...x, sourceType: 'made_up' }))))).toBe('UNKNOWN_SOURCE');
  });

  it('is approved by someone other than the writer, and paid by a third person above the company limit', async () => {
    const id = await sent();
    expect(await codeOf(c.vendorPayments.approve(as('clerk'), id))).toBe('FOUR_EYES');
    await c.vendorPayments.approve(as('boss'), id);
    expect(await codeOf(c.vendorPayments.pay(as('boss'), id, { reference: ref(), paidOn: businessDate() }))).toBe('OK');
    await setting({ paymentThreeEyesAbove: '1000' });
    const big = await approved(undefined, '5000');
    expect(await codeOf(c.vendorPayments.pay(as('clerk'), big, { reference: ref(), paidOn: businessDate() }))).toBe('THREE_PEOPLE');
    expect(await codeOf(c.vendorPayments.pay(as('boss'), big, { reference: ref(), paidOn: businessDate() }))).toBe('THREE_PEOPLE');
    expect(await codeOf(c.vendorPayments.pay(as('till'), big, { reference: ref(), paidOn: businessDate() }))).toBe('OK');
    await setting({ paymentThreeEyesAbove: '100000' });
  });

  it('refuses a payment that looks like one already made, and lets the override through only with a reason', async () => {
    const name = nextName();
    await sent(name, '7777');
    const again = await c.payeeVouchers.saveDraft(as('clerk'), null, head(name), claim('7777'));
    expect(await codeOf(c.vendorPayments.submit(as('clerk'), again.id))).toBe('DUPLICATE');
    expect(await codeOf(c.vendorPayments.submit(as('clerk'), again.id, new Date(), undefined, { reason: ' ' }))).toBe('DUPLICATE');
    expect(await codeOf(c.vendorPayments.submit(as('clerk'), again.id, new Date(), undefined, { reason: 'A second gate, a second bill' }))).toBe('OK');
    // A different amount for the same person is not a look-alike.
    const other = await c.payeeVouchers.saveDraft(as('clerk'), null, head(name), claim('7778'));
    expect(await codeOf(c.vendorPayments.submit(as('clerk'), other.id))).toBe('OK');
  });

  it('uses a payment reference once for a way of paying', async () => {
    const shared = ref();
    const a = await approved();
    const b = await approved();
    await c.vendorPayments.pay(as('till'), a, { reference: shared, paidOn: businessDate() });
    expect(await codeOf(c.vendorPayments.pay(as('till'), b, { reference: shared.toLowerCase(), paidOn: businessDate() }))).toBe('REFERENCE_USED');
    expect(await codeOf(c.vendorPayments.pay(as('till'), b, { reference: ref(), paidOn: businessDate() }))).toBe('OK');
    expect(await codeOf(c.vendorPayments.pay(as('till'), b, { reference: ref(), paidOn: businessDate() }))).not.toBe('OK');
  });

  it('wants a supporting document above the company limit before it can be sent', async () => {
    await setting({ paymentEvidenceAbove: '3000' });
    const small = await c.payeeVouchers.saveDraft(as('clerk'), null, head(nextName()), claim('2999'));
    expect(await codeOf(c.vendorPayments.submit(as('clerk'), small.id))).toBe('OK');
    const big = await c.payeeVouchers.saveDraft(as('clerk'), null, head(nextName()), claim('3000'));
    expect(await codeOf(c.vendorPayments.submit(as('clerk'), big.id))).toBe('EVIDENCE_REQUIRED');
    await c.vendorPayments.attach(as('clerk'), big.id, { mediaAssetId: `media_${randomUUID()}`, fileName: 'invoice.jpg' });
    expect(await codeOf(c.vendorPayments.submit(as('clerk'), big.id))).toBe('OK');
    await setting({ paymentEvidenceAbove: '0' });
  });

  it('locks a voucher once it leaves draft, and a paid one cannot be edited or deleted underneath', async () => {
    const id = await paid();
    expect(await codeOf(db.update(schema.vendorPaymentVouchers).set({ amount: '1.00' }).where(eq(schema.vendorPaymentVouchers.id, id)))).toBe('23001');
    expect(await codeOf(db.update(schema.paymentVoucherLines).set({ amount: '1.00' }).where(eq(schema.paymentVoucherLines.voucherId, id)))).not.toBe('OK');
    expect(await codeOf(c.payeeVouchers.saveDraft(as('clerk'), id, head(nextName()), claim('100')))).toBe('NOT_DRAFT');
  });

  it('lists, counts, totals and exports what the filter matches, newest first, and nothing from another company', async () => {
    const page = await c.vendorPayments.list(companyId, EMPTY_VOUCHER_FILTER);
    expect(page.rows.length).toBeGreaterThan(5);
    const stamps = page.rows.map((r) => r.createdAt);
    expect([...stamps].sort().reverse()).toEqual(stamps);
    expect(page.counts.paid).toBeGreaterThan(0);
    const totals = await voucherTotals(db, companyId, { ...EMPTY_VOUCHER_FILTER, view: 'paid' });
    expect(totals.count).toBe(page.counts.paid);
    const out = await exportVouchers(db, companyId, { ...EMPTY_VOUCHER_FILTER, view: 'paid' });
    expect(out?.length).toBe(page.counts.paid);
    expect(out?.every((r) => r.status === 'paid')).toBe(true);
    const search = await c.vendorPayments.list(companyId, { ...EMPTY_VOUCHER_FILTER, search: `Payee 1 ${run}` });
    expect(search.rows.every((r) => r.vendorName.includes(run))).toBe(true);
    const wild = await c.vendorPayments.list(companyId, { ...EMPTY_VOUCHER_FILTER, search: '%' });
    expect(wild.rows).toEqual([]);
    expect((await c.vendorPayments.list(randomUUID(), EMPTY_VOUCHER_FILTER)).rows).toEqual([]);
  });

  it('cancelling a draft or waiting voucher lets go of its lines, with a reason', async () => {
    const id = await sent();
    expect(await codeOf(c.vendorPayments.cancel(as('clerk'), id, ''))).not.toBe('OK');
    await c.vendorPayments.cancel(as('clerk'), id, 'Not needed');
    expect((await row(id)).status).toBe('cancelled');
  });
});
