import { and, desc, eq, gte, inArray, lte, sql, type SQL } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import {
  advanceRecoveries,
  bankLedgerEntries,
  financeSettings,
  glAccounts,
  paymentMethods,
  purchaseOrders,
  users,
  vendorAdvancePayments,
  vendorPaymentVouchers,
  vendorSettings,
  vendors,
  type AdvanceKind,
  type AdvancePaymentStatus,
  type AdvanceRecoveryKind,
  type VendorAdvancePaymentRow,
} from '@/server/db/drizzle/schema';
import { ADVANCE_VIEWS, checkStaffAdvance, isStaffKind, leftOf, retireBy, statusesOfAdvanceView, type AdvanceFilter, type AdvanceForm, type AdvanceView } from '@/lib/advance-payment';
import { approvalRefusal } from '@/lib/vendor-payment';
import { has, trimToNull } from '@/lib/values';
import { escapeLike } from '@/server/domains/lookups/request';
import { businessDate } from '@/server/kernel/numbering/business-date';
import type { NumberSeriesService } from '@/server/kernel/numbering/service';
import type { PostingEngine } from '@/server/domains/finance/engine';
import { FinanceError, type FinanceContext } from '@/server/domains/finance/errors';
import type { AdvancePaymentService } from '@/server/domains/vendors/advance-service';

type Tx = Parameters<Parameters<DrizzleDb['transaction']>[0]>[0];
const ENGINE = { canPostSoftClosed: false, canPostControlAccounts: true };
const cents = (v: string): number => Math.round(Number(v) * 100);
const money = (c: number): string => (c / 100).toFixed(2);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LIVE = ['draft', 'pending_approval', 'approved', 'paid'] as const;

/** The most rows one downloaded file holds; a longer list is narrowed first, never cut quietly. */
export const ADVANCE_EXPORT_MAX = 20_000;

export interface AdvanceExportRow {
  number: string | null;
  kind: AdvanceKind;
  status: AdvancePaymentStatus;
  payee: string;
  order: string | null;
  currency: string;
  amount: string;
  recovered: string;
  writtenOn: string;
  paidOn: string | null;
  deadline: string | null;
  reason: string;
}

export interface AdvanceRules {
  accountId: string | null;
  accountLabel: string | null;
  salaryLimit: string;
  expenseLimit: string;
  retireDays: number;
}

/** How a staff advance is paid: Finance writes a draft payment voucher to the person, which is then approved and released like any other. */
export interface AdvancePayDesk {
  write(ctx: FinanceContext, input: { advanceId: string; payeeRef: string; payeeName: string; methodId: string; amount: string; description: string }): Promise<{ voucherId: string }>;
}

export interface RecoveryInput {
  kind: Exclude<AdvanceRecoveryKind, 'write_off'>;
  amount: string;
  /** The account debited (pay owed, or an expense), for an instalment or a receipt. */
  accountId: string | null;
  /** The way the cash came back, for cash. */
  methodId: string | null;
  description: string;
  reference: string;
  on: string;
}

/**
 * The advance payment as a Finance document. Supplier advances keep their money path in the supplier modules (they are paid and applied
 * to an invoice there); this service gives every kind one number, one register and one set of rules, and runs the whole life of a salary
 * or expense advance: written, approved by someone else, paid by a payment voucher, then cleared by pay taken back, receipts and cash
 * returned, or written off. Until it is cleared the money is an asset (staff advances), never an expense.
 */
export class AdvanceService {
  private desk: AdvancePayDesk | null = null;

  constructor(
    private readonly db: DrizzleDb,
    private readonly numbering: NumberSeriesService,
    private readonly engine: PostingEngine,
    private readonly supplier: AdvancePaymentService,
  ) {}

  useDesk(desk: AdvancePayDesk): void {
    this.desk = desk;
  }

  private async lock(tx: Tx, companyId: string, id: string): Promise<VendorAdvancePaymentRow> {
    if (!UUID.test(id)) throw new FinanceError('NOT_FOUND', 'That advance payment does not exist.');
    const [a] = await tx.select().from(vendorAdvancePayments).where(and(eq(vendorAdvancePayments.companyId, companyId), eq(vendorAdvancePayments.id, id))).for('update');
    if (a === undefined) throw new FinanceError('NOT_FOUND', 'That advance payment does not exist.');
    return a;
  }

  private async openAccount(tx: Tx | DrizzleDb, companyId: string, accountId: string | null, what: string): Promise<string> {
    if (accountId === null || !UUID.test(accountId)) throw new FinanceError('INVALID', `Choose ${what}.`);
    const [account] = await tx.select({ type: glAccounts.type, blocked: glAccounts.blocked, direct: glAccounts.directPosting, source: glAccounts.postingSource }).from(glAccounts).where(and(eq(glAccounts.companyId, companyId), eq(glAccounts.id, accountId)));
    if (account?.type !== 'posting' || account.blocked || !account.direct || account.source !== 'manual') throw new FinanceError('INVALID', 'That account cannot be charged directly. Choose another.');
    return accountId;
  }

  async rules(companyId: string): Promise<AdvanceRules> {
    const [row] = await this.db.select({ s: vendorSettings, no: glAccounts.no, name: glAccounts.name }).from(vendorSettings).leftJoin(glAccounts, eq(glAccounts.id, vendorSettings.staffAdvanceAccountId)).where(eq(vendorSettings.companyId, companyId));
    return {
      accountId: row?.s.staffAdvanceAccountId ?? null,
      accountLabel: row?.no == null ? null : `${row.no} ${row.name ?? ''}`.trim(),
      salaryLimit: row?.s.advanceSalaryLimit ?? '0.00',
      expenseLimit: row?.s.advanceExpenseLimit ?? '0.00',
      retireDays: row?.s.advanceRetireDays ?? 14,
    };
  }

  async saveRules(ctx: FinanceContext, input: { accountId: string | null; salaryLimit: string; expenseLimit: string; retireDays: number }): Promise<void> {
    const amount = (v: string, what: string): string => {
      if (!/^\d{1,12}(\.\d{1,2})?$/.test(v.trim())) throw new FinanceError('INVALID', `${what}: give a figure, or 0 for no limit.`);
      return Number(v).toFixed(2);
    };
    if (!Number.isInteger(input.retireDays) || input.retireDays < 1 || input.retireDays > 365) throw new FinanceError('INVALID', 'Give the days to account for an expense advance as 1 to 365.');
    const accountId = input.accountId === null ? null : await this.openAccount(this.db, ctx.companyId, input.accountId, 'the account staff advances are kept in');
    const values = { staffAdvanceAccountId: accountId, advanceSalaryLimit: amount(input.salaryLimit, 'Salary advance limit'), advanceExpenseLimit: amount(input.expenseLimit, 'Expense advance limit'), advanceRetireDays: input.retireDays };
    await this.db.insert(vendorSettings).values({ companyId: ctx.companyId, ...values }).onConflictDoUpdate({ target: vendorSettings.companyId, set: values });
  }

  /** Writes or changes a draft salary or expense advance. Every part is checked here; the screen's check is a convenience. */
  async saveStaffDraft(ctx: FinanceContext, id: string | null, form: AdvanceForm): Promise<{ id: string; number: string | null }> {
    const rules = await this.rules(ctx.companyId);
    const problems = checkStaffAdvance(form, { salary: rules.salaryLimit, expense: rules.expenseLimit });
    const first = Object.values(problems)[0];
    if (has(first)) throw new FinanceError('INVALID', first);
    if (!UUID.test(form.payeeRef)) throw new FinanceError('INVALID', 'Choose who is paid.');
    return await this.db.transaction(async (tx) => {
      const [person] = await tx.select({ name: users.name, role: users.role, status: users.status }).from(users).where(eq(users.id, form.payeeRef));
      if (person === undefined || person.role === 'customer' || person.status !== 'active') throw new FinanceError('INVALID', 'That person is not an active member of staff.');
      const [earlier] = await tx
        .select({ id: vendorAdvancePayments.id, number: vendorAdvancePayments.number })
        .from(vendorAdvancePayments)
        .where(and(eq(vendorAdvancePayments.companyId, ctx.companyId), eq(vendorAdvancePayments.payeeRef, form.payeeRef), eq(vendorAdvancePayments.kind, form.kind), inArray(vendorAdvancePayments.status, [...LIVE])));
      if (earlier !== undefined && earlier.id !== id) throw new FinanceError('EARLIER_OPEN', `${person.name} still has ${earlier.number ?? 'an earlier advance'} of this kind that is not cleared. Clear it first.`);
      const [fs] = await tx.select({ base: financeSettings.baseCurrency }).from(financeSettings).where(eq(financeSettings.companyId, ctx.companyId));
      if (fs === undefined) throw new FinanceError('FINANCE_NOT_SET_UP', 'Finance has not been set up yet.');
      const values = {
        kind: form.kind,
        payeeType: 'employee',
        payeeRef: form.payeeRef,
        payeeName: person.name,
        amount: Number(form.amount).toFixed(2),
        currency: fs.base,
        reason: form.reason.trim().slice(0, 500),
        dueDate: trimToNull(form.dueDate),
        instalments: form.kind === 'salary' ? Number(form.instalments) : null,
        updatedAt: new Date(),
      };
      if (id === null) {
        const made = crypto.randomUUID();
        const { number } = await this.numbering.assign('advance_payment', { companyId: ctx.companyId, branchId: null, date: businessDate(new Date()), document: { kind: 'advance_payment', id: made } }, tx);
        await tx.insert(vendorAdvancePayments).values({ id: made, companyId: ctx.companyId, number, createdBy: ctx.actor.id, ...values });
        return { id: made, number };
      }
      const a = await this.lock(tx, ctx.companyId, id);
      if (!isStaffKind(a.kind)) throw new FinanceError('NOT_ALLOWED', 'A supplier advance is changed on its order.');
      if (a.status !== 'draft') throw new FinanceError('NOT_DRAFT', 'Only a draft can be changed. Ask for it to be sent back first.');
      if (a.createdBy !== ctx.actor.id) throw new FinanceError('NOT_YOURS', 'Only the person who wrote it changes it.');
      await tx.update(vendorAdvancePayments).set(values).where(eq(vendorAdvancePayments.id, id));
      return { id, number: a.number };
    });
  }

  async submit(ctx: FinanceContext, id: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      const a = await this.lock(tx, ctx.companyId, id);
      if (!isStaffKind(a.kind)) throw new FinanceError('NOT_ALLOWED', 'A supplier advance is sent for approval from its order.');
      if (a.status !== 'draft') throw new FinanceError('NOT_DRAFT', 'This advance payment was already sent for approval.');
      if (a.createdBy !== ctx.actor.id) throw new FinanceError('NOT_YOURS', 'Only the person who wrote it sends it for approval.');
      const rules = await this.rules(ctx.companyId);
      if (rules.accountId === null) throw new FinanceError('NOT_SET_UP', 'Choose the account staff advances are kept in, under Advance rules, before an advance is sent.');
      await tx.update(vendorAdvancePayments).set({ status: 'pending_approval', decisionNote: null, updatedAt: new Date() }).where(eq(vendorAdvancePayments.id, id));
    });
  }

  async approve(ctx: FinanceContext, id: string, now: Date = new Date()): Promise<void> {
    await this.db.transaction(async (tx) => {
      const a = await this.lock(tx, ctx.companyId, id);
      if (!isStaffKind(a.kind)) throw new FinanceError('NOT_ALLOWED', 'A supplier advance is approved from its order.');
      if (a.status !== 'pending_approval') throw new FinanceError('NOT_PENDING', 'This advance payment is not waiting for approval.');
      const refusal = approvalRefusal(ctx.actor.id ?? '', a.createdBy);
      if (refusal !== null) throw new FinanceError('FOUR_EYES', refusal);
      const rules = await this.rules(ctx.companyId);
      if (rules.accountId === null) throw new FinanceError('NOT_SET_UP', 'Choose the account staff advances are kept in, under Advance rules, first.');
      const limit = cents(a.kind === 'salary' ? rules.salaryLimit : rules.expenseLimit);
      if (limit > 0 && cents(a.amount) > limit) throw new FinanceError('OVER_LIMIT', `The advance is now more than the limit of ${money(limit)}.`);
      await tx.update(vendorAdvancePayments).set({ status: 'approved', approvedBy: ctx.actor.id, approvedAt: now, updatedAt: now }).where(eq(vendorAdvancePayments.id, id));
    });
  }

  async sendBack(ctx: FinanceContext, id: string, reason: string): Promise<void> {
    const text = trimToNull(reason);
    if (!has(text)) throw new FinanceError('NOTE_REQUIRED', 'Say why it is sent back.');
    await this.db.transaction(async (tx) => {
      const a = await this.lock(tx, ctx.companyId, id);
      if (!isStaffKind(a.kind)) throw new FinanceError('NOT_ALLOWED', 'A supplier advance is sent back from its order.');
      if (a.status !== 'pending_approval') throw new FinanceError('NOT_PENDING', 'This advance payment is not waiting for approval.');
      if (a.createdBy === ctx.actor.id) throw new FinanceError('FOUR_EYES', 'You wrote this advance payment; cancel it instead.');
      await tx.update(vendorAdvancePayments).set({ status: 'draft', decisionNote: text.slice(0, 500), updatedAt: new Date() }).where(eq(vendorAdvancePayments.id, id));
    });
  }

  async cancel(ctx: FinanceContext, id: string, reason: string): Promise<void> {
    const kind = await this.kindOf(ctx.companyId, id);
    if (!isStaffKind(kind)) { await this.supplier.cancel(ctx, id, reason); return; }
    const text = trimToNull(reason);
    if (!has(text)) throw new FinanceError('NOTE_REQUIRED', 'Say why it is cancelled.');
    await this.db.transaction(async (tx) => {
      const a = await this.lock(tx, ctx.companyId, id);
      if (a.status === 'paid') throw new FinanceError('ALREADY_PAID', 'It was paid. Clear it by recovery, or write it off.');
      if (!(['draft', 'pending_approval', 'approved'] as string[]).includes(a.status)) throw new FinanceError('NOT_ALLOWED', 'This advance payment cannot be cancelled.');
      await this.refuseWhileOnVoucher(tx, id);
      await tx.update(vendorAdvancePayments).set({ status: 'cancelled', decisionNote: text.slice(0, 500), updatedAt: new Date() }).where(eq(vendorAdvancePayments.id, id));
    });
  }

  async kindOf(companyId: string, id: string): Promise<AdvanceKind> {
    if (!UUID.test(id)) throw new FinanceError('NOT_FOUND', 'That advance payment does not exist.');
    const [a] = await this.db.select({ kind: vendorAdvancePayments.kind }).from(vendorAdvancePayments).where(and(eq(vendorAdvancePayments.companyId, companyId), eq(vendorAdvancePayments.id, id)));
    if (a === undefined) throw new FinanceError('NOT_FOUND', 'That advance payment does not exist.');
    return a.kind;
  }

  /** The payment voucher still holding this advance, if one is. */
  async liveVoucher(tx: Tx | DrizzleDb, advanceId: string, exceptVoucherId: string | null = null): Promise<{ id: string; number: string | null; status: string } | null> {
    const found = await tx
      .select({ id: vendorPaymentVouchers.id, number: vendorPaymentVouchers.number, status: vendorPaymentVouchers.status })
      .from(vendorPaymentVouchers)
      .where(and(inArray(vendorPaymentVouchers.status, ['draft', 'pending_approval', 'approved']), sql`exists (select 1 from payment_voucher_lines l where l.voucher_id = ${vendorPaymentVouchers.id} and l.source_type = 'advance_payment' and l.source_id = ${advanceId})`));
    return found.find((v) => v.id !== exceptVoucherId) ?? null;
  }

  private async refuseWhileOnVoucher(tx: Tx, advanceId: string): Promise<void> {
    const v = await this.liveVoucher(tx, advanceId);
    if (v !== null) throw new FinanceError('ON_VOUCHER', `It is on payment voucher ${v.number ?? 'a draft'}. Cancel that first.`);
  }

  /** Writes the payment voucher that will pay an approved staff advance, and answers where it is. A second ask finds the first. */
  async pay(ctx: FinanceContext, id: string, methodId: string): Promise<{ voucherId: string }> {
    if (this.desk === null) throw new FinanceError('NOT_SET_UP', 'Payment vouchers are not connected.');
    if (!UUID.test(methodId)) throw new FinanceError('INVALID', 'Choose how it will be paid.');
    const a = await this.db.transaction(async (tx) => await this.lock(tx, ctx.companyId, id));
    if (!isStaffKind(a.kind)) throw new FinanceError('NOT_ALLOWED', 'A supplier advance is paid from the supplier’s payment screen.');
    if (a.status !== 'approved') throw new FinanceError('NOT_APPROVED', a.status === 'paid' ? 'This advance payment was already paid.' : 'Only an approved advance payment can be paid.');
    const existing = await this.liveVoucher(this.db, id);
    if (existing !== null) return { voucherId: existing.id };
    if (a.payeeRef === null || a.payeeName === null) throw new FinanceError('INVALID', 'The advance has no payee.');
    return await this.desk.write(ctx, { advanceId: id, payeeRef: a.payeeRef, payeeName: a.payeeName, methodId, amount: a.amount, description: `${a.number ?? 'Advance'}: ${a.reason}`.slice(0, 300) });
  }

  /**
   * Takes part of a paid staff advance back: pay taken, a receipt for spending, or cash returned. Posts Dr (the account chosen, or the cash
   * account) and Cr staff advances, once, in one transaction with the record of it. It is cleared when nothing is left.
   */
  async recover(ctx: FinanceContext, id: string, input: RecoveryInput, now: Date = new Date()): Promise<{ left: string; cleared: boolean }> {
    if (!/^\d{1,12}(\.\d{1,2})?$/.test(input.amount.trim()) || Number(input.amount) <= 0) throw new FinanceError('INVALID', 'Give the amount as a figure above zero.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.on) || input.on > businessDate(now)) throw new FinanceError('INVALID', 'Enter the day it happened, not in the future.');
    const description = input.description.trim();
    if (description.length < 3) throw new FinanceError('INVALID', 'Say what it was.');
    const reference = input.reference.trim();
    if (input.kind === 'receipt' && reference.length < 2) throw new FinanceError('INVALID', 'Enter the receipt number. A receipt is the evidence for spending.');
    if (input.kind === 'cash' && reference.length < 2) throw new FinanceError('INVALID', 'Enter the reference of the cash received: a receipt or deposit number.');
    return await this.db.transaction(async (tx) => {
      const a = await this.lock(tx, ctx.companyId, id);
      if (!isStaffKind(a.kind)) throw new FinanceError('NOT_ALLOWED', 'A supplier advance is set against the supplier’s invoice.');
      if (a.status !== 'paid') throw new FinanceError('NOT_PAID', 'Only a paid advance can be recovered.');
      if (input.kind === 'instalment' && a.kind !== 'salary') throw new FinanceError('INVALID', 'Pay is taken back only on a salary advance.');
      if (input.kind === 'receipt' && a.kind !== 'expense') throw new FinanceError('INVALID', 'Receipts account for an expense advance.');
      const left = cents(leftOf(a));
      const amount = cents(input.amount);
      if (amount > left) throw new FinanceError('TOO_MUCH', `Only ${money(left)} is left on this advance.`);
      const rules = await this.rules(ctx.companyId);
      if (rules.accountId === null) throw new FinanceError('NOT_SET_UP', 'The account staff advances are kept in is not chosen.');
      let debit: string;
      let bankAccountId: string | null = null;
      if (input.kind === 'cash') {
        if (input.methodId === null || !UUID.test(input.methodId)) throw new FinanceError('INVALID', 'Choose how the cash came back.');
        const [m] = await tx.select().from(paymentMethods).where(and(eq(paymentMethods.companyId, ctx.companyId), eq(paymentMethods.id, input.methodId)));
        if (m?.enabled !== true) throw new FinanceError('METHOD_INVALID', 'Choose a way of receiving that is set up.');
        const [fs] = await tx.select({ base: financeSettings.baseCurrency }).from(financeSettings).where(eq(financeSettings.companyId, ctx.companyId));
        if (fs?.base !== a.currency) throw new FinanceError('FOREIGN_CURRENCY', 'Cash can be taken back only in the company’s own currency.');
        debit = m.glAccountId;
        bankAccountId = m.balancingBankAccountId;
      } else {
        debit = await this.openAccount(tx, ctx.companyId, input.accountId, input.kind === 'instalment' ? 'the account the pay owed is kept in' : 'the expense account');
      }
      const label = `${a.number ?? 'Advance'} ${a.payeeName ?? ''}: ${description}`.slice(0, 200);
      const { registerId } = await this.engine.post(
        {
          companyId: ctx.companyId,
          idempotencyKey: `advance-recovery:${id}:${String(cents(a.recovered))}:${input.kind}:${String(amount)}`,
          postingDate: input.on,
          documentType: `advance_${input.kind}`,
          documentNo: a.number ?? '',
          description: label,
          currency: a.currency,
          rate: '1',
          rateSource: 'base',
          lines: [
            { accountId: debit, debit: money(amount), credit: '0', description: label, ...(bankAccountId === null ? {} : { sourceLedger: 'bank' as const, sourceEntryId: bankAccountId }) },
            { accountId: rules.accountId, debit: '0', credit: money(amount), description: label },
          ],
          chainKey: 'general',
          origin: ctx.origin,
          source: { type: 'advance_payment', id },
          postedBy: 'engine',
        },
        ENGINE,
        tx,
      );
      if (bankAccountId !== null) await tx.insert(bankLedgerEntries).values({ companyId: ctx.companyId, bankAccountId, glAccountId: debit, postingDate: input.on, documentType: 'advance_cash', documentNo: a.number ?? '', documentId: id, description: label, amount: money(amount), currency: a.currency, registerId, createdBy: ctx.actor.id });
      await tx.insert(advanceRecoveries).values({ companyId: ctx.companyId, advanceId: id, kind: input.kind, amount: money(amount), postingDate: input.on, description: description.slice(0, 300), glAccountId: debit, bankAccountId, reference: trimToNull(reference)?.slice(0, 120) ?? null, registerId, createdBy: ctx.actor.id });
      const after = left - amount;
      await tx.update(vendorAdvancePayments).set({ recovered: money(cents(a.amount) - after), status: after === 0 ? 'applied' : 'paid', updatedAt: now }).where(eq(vendorAdvancePayments.id, id));
      return { left: money(after), cleared: after === 0 };
    });
  }

  /** What is left on a staff advance that will not be recovered is charged to an expense, with an approval's worth of reason, and the advance is closed. */
  async writeOff(ctx: FinanceContext, id: string, input: { accountId: string | null; reason: string }, now: Date = new Date()): Promise<void> {
    const reason = input.reason.trim();
    if (reason.length < 5) throw new FinanceError('NOTE_REQUIRED', 'Say why what is left is written off.');
    await this.db.transaction(async (tx) => {
      const a = await this.lock(tx, ctx.companyId, id);
      if (!isStaffKind(a.kind)) throw new FinanceError('NOT_ALLOWED', 'A supplier advance is refunded or applied through the supplier.');
      if (a.status !== 'paid') throw new FinanceError('NOT_PAID', 'Only a paid advance can be written off.');
      const left = cents(leftOf(a));
      if (left <= 0) throw new FinanceError('NOTHING_LEFT', 'Nothing is left to write off.');
      const debit = await this.openAccount(tx, ctx.companyId, input.accountId, 'the expense account it is charged to');
      const rules = await this.rules(ctx.companyId);
      if (rules.accountId === null) throw new FinanceError('NOT_SET_UP', 'The account staff advances are kept in is not chosen.');
      const on = businessDate(now);
      const label = `${a.number ?? 'Advance'} ${a.payeeName ?? ''}: written off, ${reason}`.slice(0, 200);
      const { registerId } = await this.engine.post(
        { companyId: ctx.companyId, idempotencyKey: `advance-write-off:${id}`, postingDate: on, documentType: 'advance_write_off', documentNo: a.number ?? '', description: label, currency: a.currency, rate: '1', rateSource: 'base', lines: [{ accountId: debit, debit: money(left), credit: '0', description: label }, { accountId: rules.accountId, debit: '0', credit: money(left), description: label }], chainKey: 'general', origin: ctx.origin, source: { type: 'advance_payment', id }, postedBy: 'engine' },
        ENGINE,
        tx,
      );
      await tx.insert(advanceRecoveries).values({ companyId: ctx.companyId, advanceId: id, kind: 'write_off', amount: money(left), postingDate: on, description: reason.slice(0, 300), glAccountId: debit, registerId, createdBy: ctx.actor.id });
      await tx.update(vendorAdvancePayments).set({ recovered: a.amount, status: 'written_off', decisionNote: reason.slice(0, 500), updatedAt: now }).where(eq(vendorAdvancePayments.id, id));
    });
  }

  conditions(companyId: string, f: AdvanceFilter, withView = true): SQL[] {
    const t = vendorAdvancePayments;
    const c: (SQL | undefined)[] = [eq(t.companyId, companyId)];
    if (f.search !== '') {
      const like = `%${escapeLike(f.search)}%`;
      c.push(sql`(${t.number} ILIKE ${like} OR ${t.payeeName} ILIKE ${like} OR ${vendors.legalName} ILIKE ${like} OR ${purchaseOrders.number} ILIKE ${like})`);
    }
    if (f.kind !== '') c.push(eq(t.kind, f.kind));
    if (f.from !== '') c.push(gte(t.createdAt, sql`${f.from}::date`));
    if (f.to !== '') c.push(lte(t.createdAt, sql`(${f.to}::date + 1) - interval '1 microsecond'`));
    if (withView) c.push(inArray(t.status, [...statusesOfAdvanceView(f.view)]));
    return c.filter((x): x is SQL => x !== undefined);
  }

  /** One page of the register, newest first, with how many each view holds. */
  async list(companyId: string, filter: AdvanceFilter, before: { stamp: string; id: string } | null, limit = 50) {
    const t = vendorAdvancePayments;
    const take = Math.min(Math.max(limit, 1), 100);
    const found = await this.db
      .select({ a: t, vendorName: vendors.legalName, poNumber: purchaseOrders.number, stamp: sql<string>`${t.createdAt}::text` })
      .from(t)
      .leftJoin(vendors, eq(vendors.id, t.vendorId))
      .leftJoin(purchaseOrders, eq(purchaseOrders.id, t.poId))
      .where(and(...this.conditions(companyId, filter), before === null ? undefined : sql`(${t.createdAt}::text, ${t.id}::text) < (${before.stamp}, ${before.id})`))
      .orderBy(desc(t.createdAt), desc(t.id))
      .limit(take + 1);
    const counted = await this.db
      .select({ status: t.status, n: sql<number>`count(*)::int` })
      .from(t)
      .leftJoin(vendors, eq(vendors.id, t.vendorId))
      .leftJoin(purchaseOrders, eq(purchaseOrders.id, t.poId))
      .where(and(...this.conditions(companyId, filter, false)))
      .groupBy(t.status);
    const counts = Object.fromEntries(ADVANCE_VIEWS.map((v) => [v.id, counted.filter((c) => (v.statuses as readonly string[]).includes(c.status)).reduce((n, c) => n + c.n, 0)])) as Record<AdvanceView, number>;
    const page = found.slice(0, take);
    const last = page.at(-1);
    return {
      rows: page.map((x) => ({
        id: x.a.id,
        number: x.a.number,
        kind: x.a.kind,
        status: x.a.status,
        payee: x.a.kind === 'supplier' ? (x.vendorName ?? '') : (x.a.payeeName ?? ''),
        source: x.poNumber,
        amount: x.a.amount,
        recovered: x.a.recovered,
        currency: x.a.currency,
        dueDate: x.a.dueDate,
        deadline: x.a.deadline,
        createdBy: x.a.createdBy,
        createdAt: x.a.createdAt.toISOString(),
      })),
      next: found.length > take && last !== undefined ? { stamp: last.stamp, id: last.a.id } : null,
      counts,
    };
  }

  /** Every advance the filter matches, newest first, or null when there are more than a file holds. */
  async exportRows(companyId: string, filter: AdvanceFilter): Promise<AdvanceExportRow[] | null> {
    const t = vendorAdvancePayments;
    const found = await this.db
      .select({ a: t, vendorName: vendors.legalName, poNumber: purchaseOrders.number })
      .from(t)
      .leftJoin(vendors, eq(vendors.id, t.vendorId))
      .leftJoin(purchaseOrders, eq(purchaseOrders.id, t.poId))
      .where(and(...this.conditions(companyId, filter)))
      .orderBy(desc(t.createdAt), desc(t.id))
      .limit(ADVANCE_EXPORT_MAX + 1);
    if (found.length > ADVANCE_EXPORT_MAX) return null;
    return found.map(({ a, vendorName, poNumber }) => ({ number: a.number, kind: a.kind, status: a.status, payee: a.kind === 'supplier' ? (vendorName ?? '') : (a.payeeName ?? ''), order: poNumber, currency: a.currency, amount: a.amount, recovered: a.recovered, writtenOn: a.createdAt.toISOString().slice(0, 10), paidOn: a.paidAt?.toISOString().slice(0, 10) ?? null, deadline: a.deadline, reason: a.reason }));
  }

  /** Figures over everything the filter matches. */
  async totals(companyId: string, filter: AdvanceFilter) {
    const t = vendorAdvancePayments;
    const rows = await this.db
      .select({ currency: t.currency, n: sql<number>`count(*)::int`, amount: sql<string>`coalesce(sum(${t.amount}), 0)::text`, left: sql<string>`coalesce(sum(case when ${t.status} = 'paid' then ${t.amount} - ${t.recovered} else 0 end), 0)::text` })
      .from(t)
      .leftJoin(vendors, eq(vendors.id, t.vendorId))
      .leftJoin(purchaseOrders, eq(purchaseOrders.id, t.poId))
      .where(and(...this.conditions(companyId, filter)))
      .groupBy(t.currency)
      .orderBy(t.currency);
    return { count: rows.reduce((n, r) => n + r.n, 0), byCurrency: rows.map((r) => ({ currency: r.currency, amount: r.amount, left: r.left })) };
  }

  /** One advance for its page: the document, who and what it concerns, its recoveries and its timeline, newest first. */
  async get(companyId: string, id: string) {
    if (!UUID.test(id)) return null;
    const t = vendorAdvancePayments;
    const [head] = await this.db
      .select({ a: t, vendorName: vendors.legalName, poNumber: purchaseOrders.number, voucherNumber: vendorPaymentVouchers.number })
      .from(t)
      .leftJoin(vendors, eq(vendors.id, t.vendorId))
      .leftJoin(purchaseOrders, eq(purchaseOrders.id, t.poId))
      .leftJoin(vendorPaymentVouchers, eq(vendorPaymentVouchers.id, t.voucherId))
      .where(and(eq(t.companyId, companyId), eq(t.id, id)));
    if (head === undefined) return null;
    const recoveries = await this.db.select({ r: advanceRecoveries, account: glAccounts.name }).from(advanceRecoveries).innerJoin(glAccounts, eq(glAccounts.id, advanceRecoveries.glAccountId)).where(eq(advanceRecoveries.advanceId, id)).orderBy(desc(advanceRecoveries.createdAt), desc(advanceRecoveries.id));
    const onVoucher = head.a.status === 'approved' ? await this.liveVoucher(this.db, id) : null;
    const a = head.a;
    return {
      advance: { ...a, createdAt: a.createdAt.toISOString(), updatedAt: a.updatedAt.toISOString(), approvedAt: a.approvedAt?.toISOString() ?? null, paidAt: a.paidAt?.toISOString() ?? null },
      payee: a.kind === 'supplier' ? (head.vendorName ?? '') : (a.payeeName ?? ''),
      order: head.poNumber,
      voucherNumber: head.voucherNumber,
      onVoucher,
      recoveries: recoveries.map(({ r, account }) => ({ id: r.id, kind: r.kind, amount: r.amount, on: r.postingDate, description: r.description, account, reference: r.reference, at: r.createdAt.toISOString() })),
    };
  }

  /** What an advance on an order starts from: who is paid, in what currency, and the most it may be (the order total less any other advance still live). */
  async orderPrefill(companyId: string, poId: string) {
    if (!UUID.test(poId)) return null;
    const [po] = await this.db
      .select({ id: purchaseOrders.id, number: purchaseOrders.number, total: purchaseOrders.total, currency: purchaseOrders.currency, expected: purchaseOrders.expectedDate, vendorName: vendors.legalName, flagged: purchaseOrders.requiresAdvancePayment, status: purchaseOrders.status })
      .from(purchaseOrders)
      .innerJoin(vendors, eq(vendors.id, purchaseOrders.vendorId))
      .where(and(eq(purchaseOrders.companyId, companyId), eq(purchaseOrders.id, poId)));
    if (po === undefined) return null;
    const [live] = await this.db.select({ n: sql<number>`count(*)::int` }).from(vendorAdvancePayments).where(and(eq(vendorAdvancePayments.poId, poId), inArray(vendorAdvancePayments.status, [...LIVE])));
    return { poId: po.id, number: po.number ?? '', vendorName: po.vendorName, currency: po.currency, ceiling: money(cents(po.total)), expected: po.expected, ready: po.flagged && ['approved', 'sent', 'confirmed'].includes(po.status), taken: (live?.n ?? 0) > 0 };
  }

  /** The drafts, approvals and payments belonging to one order, for the order's short table. */
  async forOrder(companyId: string, poId: string) {
    const t = vendorAdvancePayments;
    const rows = await this.db.select().from(t).where(and(eq(t.companyId, companyId), eq(t.poId, poId))).orderBy(desc(t.createdAt));
    return rows.map((a) => ({ id: a.id, number: a.number, status: a.status, amount: a.amount, currency: a.currency }));
  }

  /** Where an approved or paid advance's retirement deadline falls once it is paid. */
  deadlineFor(a: Pick<VendorAdvancePaymentRow, 'kind'>, paidOn: string, days: number): string | null {
    return a.kind === 'expense' ? retireBy(paidOn, days) : null;
  }
}
