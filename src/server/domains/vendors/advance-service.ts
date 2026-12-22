import { vendorApprovals, writerMayApprove } from './approval-gate';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { advanceAmortisations, glAccounts, purchaseOrders, vendorAdvancePayments, vendorBankAccounts, vendorSettings, type VendorAdvancePaymentRow } from '@/server/db/drizzle/schema';
import { has, trimToNull } from '@/lib/values';
import { advanceCeiling, checkAdvance } from '@/lib/purchase-order';
import { amortisationSchedule, checkPurpose, type AdvancePurpose } from '@/lib/advance-payment';
import { refusalText } from '@/lib/separation';
import { FinanceError, releasedByWorkflow, type FinanceContext } from '@/server/domains/finance/errors';
import type { VendorNotifier } from './notifier';
import { businessDate } from '@/server/kernel/numbering/business-date';
import type { NumberSeriesService } from '@/server/kernel/numbering/service';

type Tx = Parameters<Parameters<DrizzleDb['transaction']>[0]>[0];

const LIVE = ['draft', 'pending_approval', 'approved', 'paid'] as const;
/** The statuses of an order in which an advance may be asked for: it has been released. */
const RELEASED = ['approved', 'sent', 'confirmed'] as const;

/**
 * The advance payment document (design doc §9.4). An order that requires an advance has one document, written by one person,
 * approved by another, with the vendor's bank account fixed at approval. It is the only thing that lets an advance be paid (the
 * payment voucher must reference it, V-7), and its being approved or paid is what lets a supplier invoice without a delivery note
 * be accepted (V-6, `hasCover`).
 */
export class AdvancePaymentService {
  constructor(
    private readonly db: DrizzleDb,
    private readonly notify?: VendorNotifier,
    private readonly numbering?: NumberSeriesService,
  ) {}

  private async lock(tx: Tx, companyId: string, id: string): Promise<VendorAdvancePaymentRow> {
    const [a] = await tx.select().from(vendorAdvancePayments).where(and(eq(vendorAdvancePayments.companyId, companyId), eq(vendorAdvancePayments.id, id))).for('update');
    if (a === undefined) throw new FinanceError('NOT_FOUND', 'That advance payment does not exist.');
    return a;
  }

  async create(ctx: FinanceContext, poId: string, input: { amount: string; dueDate: string; reason: string; purpose?: AdvancePurpose; months?: string; startsOn?: string; expenseAccountId?: string }): Promise<{ id: string }> {
    return await this.db.transaction(async (tx) => {
      const [po] = await tx.select().from(purchaseOrders).where(and(eq(purchaseOrders.companyId, ctx.companyId), eq(purchaseOrders.id, poId))).for('update');
      if (po === undefined) throw new FinanceError('NOT_FOUND', 'That purchase order does not exist.');
      if (!po.requiresAdvancePayment) throw new FinanceError('NOT_FLAGGED', 'This order is not flagged as requiring an advance payment. Someone allowed to flag it must do that first.');
      if (!(RELEASED as readonly string[]).includes(po.status)) throw new FinanceError('NOT_RELEASED', 'An advance is asked for once the order is approved.');
      const [live] = await tx.select({ id: vendorAdvancePayments.id }).from(vendorAdvancePayments).where(and(eq(vendorAdvancePayments.poId, poId), inArray(vendorAdvancePayments.status, [...LIVE])));
      if (live !== undefined) throw new FinanceError('ALREADY', 'This order already has an advance payment document.');
      const [rules] = await tx.select({ days: vendorSettings.advanceBlockDays }).from(vendorSettings).where(eq(vendorSettings.companyId, ctx.companyId));
      if ((rules?.days ?? 0) > 0) {
        const [late] = await tx.select({ number: vendorAdvancePayments.number }).from(vendorAdvancePayments).where(and(eq(vendorAdvancePayments.companyId, ctx.companyId), eq(vendorAdvancePayments.vendorId, po.vendorId), eq(vendorAdvancePayments.status, 'paid'), sql`${vendorAdvancePayments.recovered} < ${vendorAdvancePayments.amount}`, sql`${vendorAdvancePayments.paidAt} < now() - (${rules?.days ?? 0} * interval '1 day')`)).limit(1);
        if (late !== undefined) throw new FinanceError('ADVANCE_OVERDUE', `This supplier still holds ${late.number ?? 'an earlier advance'}, paid more than ${String(rules?.days ?? 0)} days ago and not used. Clear it first.`);
      }
      const problems = checkAdvance(input.amount, advanceCeiling(Math.round(Number(po.total) * 100), 0), input.dueDate, input.reason);
      const first = Object.values(problems)[0];
      if (has(first)) throw new FinanceError('INVALID', first);
      const purpose = input.purpose ?? 'goods';
      const purposeProblem = Object.values(checkPurpose({ purpose, months: input.months ?? '', startsOn: input.startsOn ?? '', expenseAccountId: input.expenseAccountId ?? '' }))[0];
      if (has(purposeProblem)) throw new FinanceError('INVALID', purposeProblem);
      if (purpose === 'service') {
        const [account] = await tx.select({ type: glAccounts.type, blocked: glAccounts.blocked, direct: glAccounts.directPosting, source: glAccounts.postingSource, category: glAccounts.category }).from(glAccounts).where(and(eq(glAccounts.companyId, ctx.companyId), eq(glAccounts.id, input.expenseAccountId ?? '')));
        if (account?.type !== 'posting' || account.blocked || !account.direct || account.source !== 'manual' || account.category !== 'expense') throw new FinanceError('INVALID', 'Choose an open expense account each month can be charged to.');
      }
      const advanceId = crypto.randomUUID();
      const number = this.numbering === undefined ? null : (await this.numbering.assign('advance_payment', { companyId: ctx.companyId, branchId: null, date: businessDate(new Date()), document: { kind: 'advance_payment', id: advanceId } }, tx)).number;
      const [made] = await tx.insert(vendorAdvancePayments).values({ id: advanceId, number, kind: 'supplier', sourceType: 'purchase_order', sourceId: poId, purpose, serviceMonths: purpose === 'service' ? Number(input.months) : null, serviceStartsOn: purpose === 'service' ? (input.startsOn ?? null) : null, expenseAccountId: purpose === 'service' ? (input.expenseAccountId ?? null) : null, companyId: ctx.companyId, poId, vendorId: po.vendorId, amount: Number(input.amount).toFixed(2), currency: po.currency, dueDate: trimToNull(input.dueDate), reason: input.reason.trim().slice(0, 500), createdBy: ctx.actor.id }).returning({ id: vendorAdvancePayments.id });
      if (made === undefined) throw new FinanceError('NOT_SAVED', 'The advance payment could not be saved.');
      return made;
    });
  }

  async submit(ctx: FinanceContext, id: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      const a = await this.lock(tx, ctx.companyId, id);
      if (a.status !== 'draft') throw new FinanceError('NOT_DRAFT', 'This advance payment was already sent for approval.');
      if (a.createdBy !== ctx.actor.id) throw new FinanceError('NOT_YOURS', 'Only the person who wrote it sends it for approval.');
      const [mode] = await tx.select({ m: vendorSettings.advanceApprovalMode }).from(vendorSettings).where(eq(vendorSettings.companyId, ctx.companyId));
      if (mode?.m === 'voucher_only') {
        // The payment voucher is the one approval: the advance is ready to be paid, with the supplier's account fixed as it would be at approval.
        await this.authoriseIn(tx, a, new Date());
        return;
      }
      await tx.update(vendorAdvancePayments).set({ status: 'pending_approval', updatedAt: new Date() }).where(eq(vendorAdvancePayments.id, id));
      await vendorApprovals.submit(tx, { companyId: ctx.companyId, trigger: 'vendor.advance_payment', documentId: id, requestedBy: ctx.actor.id ?? '', amount: Number(a.amount), snapshot: { vendor: { id: a.vendorId ?? '' }, advanceKind: 'supplier', currency: a.currency } });
    });
  }

  /** A person other than the writer approves; the vendor's bank account that will be paid is fixed here. */
  async approve(ctx: FinanceContext, id: string, now: Date = new Date()): Promise<void> {
    const d = await this.db.transaction(async (tx) => {
      await vendorApprovals.refuseIfHeld(tx, ctx.companyId, 'vendor_advance', id);
      return await this.approveIn(tx, ctx, id, now);
    });
    await this.tellApproved(d);
  }

  /** The approval inside the caller's transaction (a person here, or the engine when its workflow is complete); the caller tells the vendor once it has committed. */
  async approveIn(tx: Parameters<Parameters<DrizzleDb['transaction']>[0]>[0], ctx: FinanceContext, id: string, now: Date = new Date()): Promise<{ vendorId: string; number: string; amount: string; currency: string }> {
    const a = await this.lock(tx, ctx.companyId, id);
    if (a.status !== 'pending_approval') throw new FinanceError('NOT_PENDING', 'This advance payment is not waiting for approval.');
    if (a.createdBy === ctx.actor.id && !releasedByWorkflow(ctx) && !(await writerMayApprove(tx, ctx.companyId, 'advances'))) throw new FinanceError('FOUR_EYES', refusalText('wrote this advance payment', 'approve', 'advances'));
    const [bank] = await tx.select().from(vendorBankAccounts).where(and(eq(vendorBankAccounts.vendorId, a.vendorId ?? ''), eq(vendorBankAccounts.status, 'active'))).orderBy(asc(vendorBankAccounts.createdAt)).limit(1);
    if (bank === undefined) throw new FinanceError('NO_BANK_ACCOUNT', 'The vendor has no bank account in use to be paid into.');
    const [po] = await tx.select({ number: purchaseOrders.number, status: purchaseOrders.status, total: purchaseOrders.total }).from(purchaseOrders).where(eq(purchaseOrders.id, a.poId ?? ''));
    if (po === undefined || !(RELEASED as readonly string[]).includes(po.status)) throw new FinanceError('NOT_RELEASED', 'The order is no longer open for an advance.');
    if (Number(a.amount) > Number(po.total)) throw new FinanceError('INVALID', 'The advance is now more than the order total.');
    await tx.update(vendorAdvancePayments).set({ status: 'approved', approvedBy: ctx.actor.id, approvedAt: now, bankAccountId: bank.id, updatedAt: now }).where(eq(vendorAdvancePayments.id, id));
    return { vendorId: a.vendorId ?? '', number: po.number ?? '', amount: a.amount, currency: a.currency };
  }

  /** Makes an advance ready for payment without a separate approval (the company lets its payment voucher be the only approval). */
  private async authoriseIn(tx: Tx, a: VendorAdvancePaymentRow, now: Date): Promise<void> {
    const [bank] = await tx.select().from(vendorBankAccounts).where(and(eq(vendorBankAccounts.vendorId, a.vendorId ?? ''), eq(vendorBankAccounts.status, 'active'))).orderBy(asc(vendorBankAccounts.createdAt)).limit(1);
    if (bank === undefined) throw new FinanceError('NO_BANK_ACCOUNT', 'The vendor has no bank account in use to be paid into.');
    const [po] = await tx.select({ status: purchaseOrders.status, total: purchaseOrders.total }).from(purchaseOrders).where(eq(purchaseOrders.id, a.poId ?? ''));
    if (po === undefined || !(RELEASED as readonly string[]).includes(po.status)) throw new FinanceError('NOT_RELEASED', 'The order is no longer open for an advance.');
    await tx.update(vendorAdvancePayments).set({ status: 'approved', approvedAt: now, bankAccountId: bank.id, updatedAt: now }).where(eq(vendorAdvancePayments.id, a.id));
  }

  /** Tells the vendor an advance was approved. */
  async tellApproved(d: { vendorId: string; number: string; amount: string; currency: string }): Promise<void> {
    await this.notify?.advanceApproved(d.vendorId, d.number, d.amount, d.currency);
  }

  /** The workflow refused it, was withdrawn or was reopened: back to a draft. */
  async backFromWorkflow(tx: Parameters<Parameters<DrizzleDb['transaction']>[0]>[0], id: string, why: string): Promise<void> {
    await tx.update(vendorAdvancePayments).set({ status: 'draft', decisionNote: why.slice(0, 500), updatedAt: new Date() }).where(and(eq(vendorAdvancePayments.id, id), eq(vendorAdvancePayments.status, 'pending_approval')));
  }

  async reject(ctx: FinanceContext, id: string, reason: string): Promise<void> {
    const text = trimToNull(reason);
    if (!has(text)) throw new FinanceError('NOTE_REQUIRED', 'Say why it is sent back.');
    await this.db.transaction(async (tx) => {
      const a = await this.lock(tx, ctx.companyId, id);
      if (a.status !== 'pending_approval') throw new FinanceError('NOT_PENDING', 'This advance payment is not waiting for approval.');
      await vendorApprovals.refuseIfHeld(tx, ctx.companyId, 'vendor_advance', id);
      if (a.createdBy === ctx.actor.id) throw new FinanceError('FOUR_EYES', 'You wrote this advance payment; withdraw it instead.');
      await tx.update(vendorAdvancePayments).set({ status: 'draft', decisionNote: text.slice(0, 500), updatedAt: new Date() }).where(eq(vendorAdvancePayments.id, id));
    });
  }

  async cancel(ctx: FinanceContext, id: string, reason: string): Promise<void> {
    const text = trimToNull(reason);
    if (!has(text)) throw new FinanceError('NOTE_REQUIRED', 'Say why it is cancelled.');
    await this.db.transaction(async (tx) => {
      const a = await this.lock(tx, ctx.companyId, id);
      await vendorApprovals.refuseIfHeld(tx, ctx.companyId, 'vendor_advance', id);
      if (a.status === 'paid') throw new FinanceError('ALREADY_PAID', 'It was paid. Ask the vendor to refund it, or apply it to an invoice.');
      if (!(['draft', 'pending_approval', 'approved'] as string[]).includes(a.status)) throw new FinanceError('NOT_ALLOWED', 'This advance payment cannot be cancelled.');
      await tx.update(vendorAdvancePayments).set({ status: 'cancelled', decisionNote: text.slice(0, 500), updatedAt: new Date() }).where(eq(vendorAdvancePayments.id, id));
    });
  }

  /**
   * The payment voucher that paid it calls this (V-7), naming itself. Only an approved document can be paid, and only once: a second
   * voucher is refused here, so the document cannot be paid twice.
   */
  async recordPayment(companyId: string, id: string, voucherId: string, now: Date = new Date()): Promise<void> {
    await this.db.transaction(async (tx) => {
      const a = await this.lock(tx, companyId, id);
      if (a.status !== 'approved') throw new FinanceError('NOT_APPROVED', a.status === 'paid' ? 'This advance payment was already paid by another voucher.' : 'Only an approved advance payment can be paid.');
      await tx.update(vendorAdvancePayments).set({ status: 'paid', voucherId, paidAt: now, updatedAt: now }).where(eq(vendorAdvancePayments.id, id));
    });
  }

  /** Inside the voucher's own transaction: the voucher that pays the advance marks it paid. */
  async payIn(tx: Tx, companyId: string, id: string, voucherId: string, now: Date): Promise<void> {
    const a = await this.lock(tx, companyId, id);
    if (a.status !== 'approved') throw new FinanceError('NOT_APPROVED', a.status === 'paid' ? 'This advance payment was already paid by another voucher.' : 'Only an approved advance payment can be paid.');
    await tx.update(vendorAdvancePayments).set({ status: 'paid', voucherId, paidAt: now, updatedAt: now }).where(eq(vendorAdvancePayments.id, id));
    // A service advance is charged to expense a month at a time from the day it starts: the months are laid out now, and posted as they fall due.
    if (a.purpose === 'service' && a.serviceMonths !== null && a.serviceStartsOn !== null) {
      const rows = amortisationSchedule(Math.round(Number(a.amount) * 100), a.serviceMonths, a.serviceStartsOn);
      await tx.insert(advanceAmortisations).values(rows.map((r) => ({ companyId, advanceId: id, dueOn: r.dueOn, amount: (r.cents / 100).toFixed(2) })));
    }
  }

  /** A reversed voucher gives the advance back to the state it was in: approved, unpaid. Refused once any of it was applied to an invoice. */
  async reopenIn(tx: Tx, companyId: string, id: string, now: Date): Promise<void> {
    const a = await this.lock(tx, companyId, id);
    if (a.status !== 'paid') throw new FinanceError('NOT_PAID', 'Only a paid advance payment can be reopened.');
    const [charged] = await tx.select({ id: advanceAmortisations.id }).from(advanceAmortisations).where(and(eq(advanceAmortisations.advanceId, id), eq(advanceAmortisations.status, 'posted'))).limit(1);
    if (charged !== undefined) throw new FinanceError('ALREADY_CHARGED', 'Some of this advance has already been charged to expense, so its payment cannot be reversed.');
    await tx.update(advanceAmortisations).set({ status: 'cancelled' }).where(and(eq(advanceAmortisations.advanceId, id), eq(advanceAmortisations.status, 'pending')));
    await tx.update(vendorAdvancePayments).set({ status: 'approved', voucherId: null, paidAt: null, updatedAt: now }).where(eq(vendorAdvancePayments.id, id));
  }

  /** The whole advance has been set against invoices. */
  async appliedIn(tx: Tx, companyId: string, id: string, now: Date): Promise<void> {
    const a = await this.lock(tx, companyId, id);
    if (a.status !== 'paid') throw new FinanceError('NOT_PAID', 'Only a paid advance payment can be applied.');
    await tx.update(vendorAdvancePayments).set({ status: 'applied', updatedAt: now }).where(eq(vendorAdvancePayments.id, id));
  }

  /**
   * Is an invoice for this order without any delivery note allowed? Only when the order is flagged and an advance document for it is
   * approved or paid. The answer carries the reason, so the vendor portal can say exactly what is missing.
   */
  async hasCover(poId: string): Promise<{ ok: boolean; reason: string }> {
    const [po] = await this.db.select({ flagged: purchaseOrders.requiresAdvancePayment }).from(purchaseOrders).where(eq(purchaseOrders.id, poId));
    if (po === undefined) return { ok: false, reason: 'That order does not exist.' };
    if (!po.flagged) return { ok: false, reason: 'This order was not set up to require an advance payment, so an invoice needs a delivery note.' };
    const [doc] = await this.db.select({ status: vendorAdvancePayments.status }).from(vendorAdvancePayments).where(and(eq(vendorAdvancePayments.poId, poId), inArray(vendorAdvancePayments.status, ['approved', 'paid'])));
    if (doc === undefined) return { ok: false, reason: 'No approved advance payment exists for this order yet, so an invoice needs a delivery note.' };
    return { ok: true, reason: `An advance payment of the order is ${doc.status}.` };
  }

  async list(companyId: string, status?: string) {
    return await this.db
      .select({ a: vendorAdvancePayments, number: purchaseOrders.number })
      .from(vendorAdvancePayments)
      .innerJoin(purchaseOrders, eq(purchaseOrders.id, vendorAdvancePayments.poId))
      .where(and(eq(vendorAdvancePayments.companyId, companyId), status === undefined ? inArray(vendorAdvancePayments.status, ['pending_approval', 'approved']) : eq(vendorAdvancePayments.status, status as VendorAdvancePaymentRow['status'])))
      .orderBy(desc(vendorAdvancePayments.createdAt))
      .limit(100);
  }
}
