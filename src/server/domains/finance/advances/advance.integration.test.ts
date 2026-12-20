import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { and, eq, sql } from 'drizzle-orm';

import { has, isRecord, readText, required } from '@/lib/values';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import type * as mod_schema from '@/server/db/drizzle/schema';
import type { AppContainer } from '@/server/di/container';
import type { FinanceContext } from '@/server/domains/finance/errors';
import { businessDate } from '@/server/kernel/numbering/business-date';

/** Needs a Postgres built from the migrations:  TEST_DATABASE_URL=postgres://... pnpm test */
const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!has(url))('advance payments (database)', () => {
  let db: DrizzleDb;
  let schema: typeof mod_schema;
  let c: AppContainer;
  let companyId: string;
  let transfer = '';
  let advancesGl = '';
  let expenseGl = '';
  let payGl = '';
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

  async function person(name?: string) {
    seq += 1;
    const [u] = await db.insert(schema.users).values({ email: `adv${String(seq)}.${run}@example.test`, passwordHash: 'x', name: name ?? `Staff ${String(seq)} ${run}`, role: 'staff' }).returning();
    return required(u).id;
  }
  const form = (payeeRef: string, over: Record<string, string> = {}) => ({ kind: 'expense' as const, payeeRef, amount: '10000', reason: 'Travel to the Mombasa depot', dueDate: '', instalments: '', ...over });
  const balance = async (accountId: string) => {
    const [r] = await db.select({ n: sql<string>`coalesce(sum(${schema.glEntries.debit}) - sum(${schema.glEntries.credit}), 0)::text` }).from(schema.glEntries).where(and(eq(schema.glEntries.companyId, companyId), eq(schema.glEntries.accountId, accountId)));
    return Number(required(r).n);
  };

  /** Written by one person, approved by another. */
  async function approved(over: Record<string, string> = {}, who?: string) {
    const payee = who ?? (await person());
    const made = await c.advanceDocs.saveStaffDraft(as('writer'), null, form(payee, over));
    await c.advanceDocs.submit(as('writer'), made.id);
    await c.advanceDocs.approve(as('boss'), made.id);
    return { id: made.id, payee };
  }
  /** Paid through its payment voucher by other people. */
  async function paid(over: Record<string, string> = {}) {
    const a = await approved(over);
    const { voucherId } = await c.advanceDocs.pay(as('clerk'), a.id, transfer);
    await c.vendorPayments.submit(as('clerk'), voucherId);
    await c.vendorPayments.approve(as('boss'), voucherId);
    await c.vendorPayments.pay(as('till'), voucherId, { reference: `TRF-${String(++seq)}`, paidOn: businessDate() });
    return { ...a, voucherId };
  }
  const row = async (id: string) => required((await db.select().from(schema.vendorAdvancePayments).where(eq(schema.vendorAdvancePayments.id, id)))[0]);

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    process.env.DATA_ENCRYPTION_KEY ??= Buffer.alloc(32, 7).toString('base64');
    ({ drizzleDb: db } = await import('@/server/db/drizzle/client'));
    schema = await import('@/server/db/drizzle/schema');
    const { getContainer } = await import('@/server/di/container');
    c = getContainer();
    const [company] = await db.insert(schema.companySettings).values({ legalName: 'AD', tradingName: 'AD', email: 'buyer@ad.test', phone: '1', streetAddress: 's', city: 'c', countyOrState: 'x', postalCode: '1', kraPin: 'P' }).returning();
    companyId = required(company).id;
    await c.reasonCodes.ensureSystemReasons(companyId);
    await c.finance.setup.applyTemplate(as('reviewer'), 'kenya', { fiscalYearStart: '2026-01-01' });
    await db.insert(schema.currencies).values({ code: 'KES', name: 'Kenyan shilling', symbol: 'KSh', isBaseCurrency: true }).onConflictDoNothing();
    await c.finance.paymentMethods.seedStandard(as('reviewer'));
    const methods = await db.select().from(schema.paymentMethods).where(eq(schema.paymentMethods.companyId, companyId));
    for (const m of methods) await db.update(schema.paymentMethods).set({ usableFor: ['customer_receipt', 'vendor_payment'] }).where(eq(schema.paymentMethods.id, m.id));
    transfer = required(methods.find((m) => m.kind === 'bank_transfer')).id;
    const accounts = await db.select().from(schema.glAccounts).where(and(eq(schema.glAccounts.companyId, companyId), eq(schema.glAccounts.type, 'posting'), eq(schema.glAccounts.directPosting, true), eq(schema.glAccounts.postingSource, 'manual')));
    advancesGl = required(accounts.find((a) => a.category === 'assets')).id;
    expenseGl = required(accounts.find((a) => a.category === 'expense')).id;
    payGl = required(accounts.find((a) => a.category === 'liabilities')).id;
    await c.advanceDocs.saveRules(as('admin'), { accountId: advancesGl, salaryLimit: '50000', expenseLimit: '20000', retireDays: 14 });
  });

  it('writes a numbered draft, and refuses a second live advance of the same kind for the same person', async () => {
    const who = await person('Wanjiku Mwangi');
    const made = await c.advanceDocs.saveStaffDraft(as('writer'), null, form(who));
    const doc = await row(made.id);
    expect(doc.status).toBe('draft');
    expect(doc.number).toMatch(/^ADV-/);
    expect(doc.payeeName).toBe('Wanjiku Mwangi');
    expect(await codeOf(c.advanceDocs.saveStaffDraft(as('writer'), null, form(who)))).toBe('EARLIER_OPEN');
    // A different kind for the same person is a different advance.
    expect(await codeOf(c.advanceDocs.saveStaffDraft(as('writer'), null, form(who, { kind: 'salary', instalments: '3' })))).toBe('OK');
  });

  it('refuses a false request: a customer, a made-up person, an amount over the limit, a bad figure', async () => {
    const [cust] = await db.insert(schema.users).values({ email: `cust.${run}@example.test`, passwordHash: 'x', name: 'Customer', role: 'customer' }).returning();
    expect(await codeOf(c.advanceDocs.saveStaffDraft(as('writer'), null, form(required(cust).id)))).toBe('INVALID');
    expect(await codeOf(c.advanceDocs.saveStaffDraft(as('writer'), null, form(randomUUID())))).toBe('INVALID');
    expect(await codeOf(c.advanceDocs.saveStaffDraft(as('writer'), null, form(await person(), { amount: '20001' })))).toBe('INVALID');
    expect(await codeOf(c.advanceDocs.saveStaffDraft(as('writer'), null, form(await person(), { amount: '-5' })))).toBe('INVALID');
    expect(await codeOf(c.advanceDocs.saveStaffDraft(as('writer'), null, form(await person(), { amount: '10.999' })))).toBe('INVALID');
  });

  it('is approved by someone other than the writer, and only once', async () => {
    const made = await c.advanceDocs.saveStaffDraft(as('writer'), null, form(await person()));
    await c.advanceDocs.submit(as('writer'), made.id);
    expect(await codeOf(c.advanceDocs.submit(as('writer'), made.id))).toBe('NOT_DRAFT');
    expect(await codeOf(c.advanceDocs.approve(as('writer'), made.id))).toBe('FOUR_EYES');
    await c.advanceDocs.approve(as('boss'), made.id);
    expect(await codeOf(c.advanceDocs.approve(as('boss2'), made.id))).toBe('NOT_PENDING');
  });

  it('sent back needs a reason and returns to draft for the writer', async () => {
    const made = await c.advanceDocs.saveStaffDraft(as('writer'), null, form(await person()));
    await c.advanceDocs.submit(as('writer'), made.id);
    expect(await codeOf(c.advanceDocs.sendBack(as('boss'), made.id, ' '))).toBe('NOTE_REQUIRED');
    await c.advanceDocs.sendBack(as('boss'), made.id, 'Amount looks high');
    const doc = await row(made.id);
    expect(doc.status).toBe('draft');
    expect(doc.decisionNote).toBe('Amount looks high');
  });

  it('is paid through a payment voucher, once, for exactly its amount, to the person named', async () => {
    const a = await approved();
    const first = await c.advanceDocs.pay(as('clerk'), a.id, transfer);
    // Asking again finds the same voucher, never a second.
    expect((await c.advanceDocs.pay(as('clerk'), a.id, transfer)).voucherId).toBe(first.voucherId);
    expect(await codeOf(c.advanceDocs.cancel(as('writer'), a.id, 'Not needed'))).toBe('ON_VOUCHER');
    await c.vendorPayments.submit(as('clerk'), first.voucherId);
    await c.vendorPayments.approve(as('boss'), first.voucherId);
    await c.vendorPayments.pay(as('till'), first.voucherId, { reference: `TRF-${String(++seq)}`, paidOn: businessDate() });
    const doc = await row(a.id);
    expect(doc.status).toBe('paid');
    expect(doc.voucherId).toBe(first.voucherId);
    expect(doc.deadline).not.toBeNull();
    expect(await codeOf(c.advanceDocs.pay(as('clerk'), a.id, transfer))).toBe('NOT_APPROVED');
  });

  it('refuses a voucher line that names another person, a wrong amount or an unapproved advance', async () => {
    const a = await approved();
    const other = await person('Someone Else');
    const claim = (amount: string) => [{ sourceType: 'advance_payment', sourceId: a.id, description: 'x advance', amount, glAccountId: null }];
    const head = (payeeRef: string) => ({ payeeType: 'employee' as const, payeeRef, payeeName: 'X Person', methodId: transfer, destination: '', narration: '' });
    expect(await codeOf(c.payeeVouchers.saveDraft(as('clerk'), null, head(other), claim('10000')))).toBe('INVALID');
    expect(await codeOf(c.payeeVouchers.saveDraft(as('clerk'), null, head(a.payee), claim('9999')))).toBe('INVALID');
    const draft = await c.advanceDocs.saveStaffDraft(as('writer'), null, form(await person()));
    expect(await codeOf(c.payeeVouchers.saveDraft(as('clerk'), null, head(a.payee), [{ ...claim('10000').flatMap((x) => [x])[0], sourceId: draft.id }]))).toBe('WRONG_STATE');
  });

  it('refuses a second voucher for an advance already on one', async () => {
    const a = await approved();
    await c.advanceDocs.pay(as('clerk'), a.id, transfer);
    const claim = [{ sourceType: 'advance_payment', sourceId: a.id, description: 'again', amount: '10000', glAccountId: null }];
    expect(await codeOf(c.payeeVouchers.saveDraft(as('clerk'), null, { payeeType: 'employee', payeeRef: a.payee, payeeName: 'Staff', methodId: transfer, destination: '', narration: '' }, claim))).toBe('ALREADY');
  });

  it('keeps the money as an asset until it is cleared: paid out debits staff advances, never an expense', async () => {
    const before = await balance(advancesGl);
    const a = await paid({ amount: '12000' });
    expect(await balance(advancesGl)).toBe(before + 12000);
    expect(await row(a.id)).toMatchObject({ status: 'paid', recovered: '0.00' });
  });

  it('clears an expense advance with receipts and cash handed back, and the asset returns to nothing', async () => {
    const before = await balance(advancesGl);
    const expenseBefore = await balance(expenseGl);
    const a = await paid({ amount: '10000' });
    expect(await balance(advancesGl)).toBe(before + 10000);
    const r1 = await c.advanceDocs.recover(as('finance'), a.id, { kind: 'receipt', amount: '6500', accountId: expenseGl, methodId: null, description: 'Bus fare and lodging', reference: 'RCPT-11', on: businessDate() });
    expect(r1).toEqual({ left: '3500.00', cleared: false });
    expect(await row(a.id)).toMatchObject({ status: 'paid', recovered: '6500.00' });
    expect(await balance(expenseGl)).toBe(expenseBefore + 6500);
    // More than is left is refused, as is a receipt with no number and a future day.
    expect(await codeOf(c.advanceDocs.recover(as('finance'), a.id, { kind: 'receipt', amount: '3501', accountId: expenseGl, methodId: null, description: 'Too much', reference: 'RCPT-12', on: businessDate() }))).toBe('TOO_MUCH');
    expect(await codeOf(c.advanceDocs.recover(as('finance'), a.id, { kind: 'receipt', amount: '100', accountId: expenseGl, methodId: null, description: 'No number', reference: '', on: businessDate() }))).toBe('INVALID');
    expect(await codeOf(c.advanceDocs.recover(as('finance'), a.id, { kind: 'receipt', amount: '100', accountId: expenseGl, methodId: null, description: 'Tomorrow', reference: 'RCPT-13', on: '2999-01-01' }))).toBe('INVALID');
    // Pay cannot be taken back from an expense advance.
    expect(await codeOf(c.advanceDocs.recover(as('finance'), a.id, { kind: 'instalment', amount: '100', accountId: payGl, methodId: null, description: 'From pay', reference: '', on: businessDate() }))).toBe('INVALID');
    const r2 = await c.advanceDocs.recover(as('finance'), a.id, { kind: 'cash', amount: '3500', accountId: null, methodId: transfer, description: 'Change returned', reference: 'DEP-1', on: businessDate() });
    expect(r2).toEqual({ left: '0.00', cleared: true });
    expect(await row(a.id)).toMatchObject({ status: 'applied', recovered: '10000.00' });
    expect(await balance(advancesGl)).toBe(before);
    expect(await codeOf(c.advanceDocs.recover(as('finance'), a.id, { kind: 'cash', amount: '1', accountId: null, methodId: transfer, description: 'Late', reference: 'DEP-2', on: businessDate() }))).toBe('NOT_PAID');
  });

  it('takes a salary advance back from pay in instalments, only on a salary advance', async () => {
    const before = await balance(advancesGl);
    const a = await paid({ kind: 'salary', amount: '30000', instalments: '3' });
    expect(await codeOf(c.advanceDocs.recover(as('finance'), a.id, { kind: 'receipt', amount: '100', accountId: expenseGl, methodId: null, description: 'Wrong kind', reference: 'R-1', on: businessDate() }))).toBe('INVALID');
    const r = await c.advanceDocs.recover(as('finance'), a.id, { kind: 'instalment', amount: '10000', accountId: payGl, methodId: null, description: 'January pay', reference: '', on: businessDate() });
    expect(r.left).toBe('20000.00');
    await c.advanceDocs.recover(as('finance'), a.id, { kind: 'instalment', amount: '20000', accountId: payGl, methodId: null, description: 'February pay', reference: '', on: businessDate() });
    expect((await row(a.id)).status).toBe('applied');
    expect(await balance(advancesGl)).toBe(before);
  });

  it('writes off what is left with a reason, charged to an expense, and closes it', async () => {
    const a = await paid({ amount: '8000' });
    await c.advanceDocs.recover(as('finance'), a.id, { kind: 'receipt', amount: '3000', accountId: expenseGl, methodId: null, description: 'Fuel', reference: 'RCPT-21', on: businessDate() });
    const expenseBefore = await balance(expenseGl);
    expect(await codeOf(c.advanceDocs.writeOff(as('finance'), a.id, { accountId: expenseGl, reason: 'no' }))).toBe('NOTE_REQUIRED');
    await c.advanceDocs.writeOff(as('finance'), a.id, { accountId: expenseGl, reason: 'The person left and owes nothing more' });
    expect(await row(a.id)).toMatchObject({ status: 'written_off', recovered: '8000.00' });
    expect(await balance(expenseGl)).toBe(expenseBefore + 5000);
    expect(await codeOf(c.advanceDocs.writeOff(as('finance'), a.id, { accountId: expenseGl, reason: 'Again, for good measure' }))).toBe('NOT_PAID');
  });

  it('reverses a payment only while nothing has been recovered', async () => {
    const a = await paid({ amount: '5000' });
    const before = await balance(advancesGl);
    await c.vendorPayments.reverse(as('boss'), a.voucherId, 'Paid to the wrong account');
    expect(await row(a.id)).toMatchObject({ status: 'approved', voucherId: null });
    expect(await balance(advancesGl)).toBe(before - 5000);
    const b = await paid({ amount: '5000' });
    await c.advanceDocs.recover(as('finance'), b.id, { kind: 'receipt', amount: '1000', accountId: expenseGl, methodId: null, description: 'Taxi', reference: 'RCPT-31', on: businessDate() });
    expect(await codeOf(c.vendorPayments.reverse(as('boss'), b.voucherId, 'Wrong'))).toBe('ALREADY_RECOVERED');
    expect((await row(b.id)).status).toBe('paid');
  });

  it('cancels a draft with a reason, and a paid advance cannot be cancelled', async () => {
    const made = await c.advanceDocs.saveStaffDraft(as('writer'), null, form(await person()));
    expect(await codeOf(c.advanceDocs.cancel(as('writer'), made.id, ''))).toBe('NOTE_REQUIRED');
    await c.advanceDocs.cancel(as('writer'), made.id, 'No longer travelling');
    expect((await row(made.id)).status).toBe('cancelled');
    const a = await paid();
    expect(await codeOf(c.advanceDocs.cancel(as('writer'), a.id, 'Changed my mind'))).toBe('ALREADY_PAID');
  });

  it('cannot be sent without the account staff advances are kept in', async () => {
    await db.update(schema.vendorSettings).set({ staffAdvanceAccountId: null }).where(eq(schema.vendorSettings.companyId, companyId));
    const made = await c.advanceDocs.saveStaffDraft(as('writer'), null, form(await person()));
    expect(await codeOf(c.advanceDocs.submit(as('writer'), made.id))).toBe('NOT_SET_UP');
    await c.advanceDocs.saveRules(as('admin'), { accountId: advancesGl, salaryLimit: '50000', expenseLimit: '20000', retireDays: 14 });
    expect(await codeOf(c.advanceDocs.saveRules(as('admin'), { accountId: randomUUID(), salaryLimit: '0', expenseLimit: '0', retireDays: 14 }))).toBe('INVALID');
  });

  it('lists newest first with the views counted, and the filter narrows the figures', async () => {
    const page = await c.advanceDocs.list(companyId, { view: 'all', search: '', kind: '', from: '', to: '' }, null);
    expect(page.rows.length).toBeGreaterThan(5);
    const stamps = page.rows.map((r) => r.createdAt);
    expect([...stamps].sort().reverse()).toEqual(stamps);
    expect(page.counts.all).toBeGreaterThanOrEqual(page.rows.length);
    const salary = await c.advanceDocs.list(companyId, { view: 'all', search: '', kind: 'salary', from: '', to: '' }, null);
    expect(salary.rows.every((r) => r.kind === 'salary')).toBe(true);
    const totals = await c.advanceDocs.totals(companyId, { view: 'recovery', search: '', kind: '', from: '', to: '' });
    expect(totals.count).toBeGreaterThan(0);
    expect(await c.advanceDocs.list(companyId, { view: 'all', search: '%', kind: '', from: '', to: '' }, null)).toMatchObject({ rows: [] });
  });

  it('a person from another company finds nothing', async () => {
    const a = await approved();
    expect(await c.advanceDocs.get(randomUUID(), a.id)).toBeNull();
    expect(await c.advanceDocs.get(companyId, 'not-an-id')).toBeNull();
  });
});
