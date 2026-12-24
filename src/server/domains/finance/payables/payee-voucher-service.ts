import { and, asc, eq } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { bankAccounts, bankLedgerEntries, financeSettings, paymentMethods, paymentVoucherLines, vendorPaymentEvents, vendorPaymentVouchers, type PayeeType, type VendorPaymentVoucherRow } from '@/server/db/drizzle/schema';
import { has, trimToNull } from '@/lib/values';
import { approvalRefusal, fromCents, needsThreePeople, releaseRefusal, toCents } from '@/lib/vendor-payment';
import { businessDate } from '@/server/kernel/numbering/business-date';
import type { NumberSeriesService } from '@/server/kernel/numbering/service';
import type { PostingEngine } from '../engine';
import { FinanceError, releasedByWorkflow, type FinanceContext } from '../errors';
import { vendorApprovals, writerMayApprove } from '@/server/domains/vendors/approval-gate';
import type { PaidInfo, PayableLineClaim, PayableSourceRegistry, PayeeOfVoucher, ReversedInfo, SourceLine, VerifiedLine } from './payable-source';

type Tx = Parameters<Parameters<DrizzleDb['transaction']>[0]>[0];
const ENGINE = { canPostSoftClosed: false, canPostControlAccounts: true };
/** Not offered here: an M-Pesa payout needs a destination the payee's own record has verified, which these payees do not carry yet. */
const NOT_FOR_PAYEES = ['mobile_money'];

export interface PayeeHeader {
  payeeType: PayeeType;
  payeeRef: string;
  payeeName: string;
  methodId: string;
  /** Where the money goes, in the writer's words (an account to be paid into). The approver reads it before approving. */
  destination: string;
  narration: string;
}

export interface PayeePaid {
  number: string;
  registerId: string;
  amount: string;
  currency: string;
  reference: string;
}

/**
 * The payment voucher for a payee that is not a supplier: an employee, a tax or other authority, a petty cash custodian, anyone else.
 * It uses the same voucher table, the same numbers, the same events, four-eyes and three-people rules as a supplier payment; what differs is
 * that its lines name the module they come from, and a registered {@link PayableSourceRegistry} source checks each line and moves its
 * own record when the money has gone or been reversed. Supplier vouchers stay with the vendor payment service, which hands these here.
 */
export class PayeeVoucherService {
  private gate: ((tx: Tx, input: { companyId: string; documentId: string; requestedBy: string; amount: number; snapshot: Record<string, unknown> }) => Promise<void>) | null = null;

  /** Where the approval workflow takes a voucher that has been sent: set at the composition root, so Finance holds no knowledge of the engine. */
  useApprovalGate(gate: NonNullable<PayeeVoucherService['gate']>): void {
    this.gate = gate;
  }

  constructor(
    private readonly db: DrizzleDb,
    private readonly numbering: NumberSeriesService,
    private readonly engine: PostingEngine,
    private readonly sources: PayableSourceRegistry,
    private readonly threshold: (tx: Tx, companyId: string) => Promise<number>,
  ) {}

  private async event(tx: Tx, ctx: FinanceContext, voucherId: string, event: string, from: string | null, to: string | null, extra: { reason?: string; data?: Record<string, unknown> } = {}): Promise<void> {
    await tx.insert(vendorPaymentEvents).values({ voucherId, event, fromStatus: from, toStatus: to, reasonText: extra.reason ?? null, data: extra.data ?? {}, actorType: ctx.actor.type, actorId: ctx.actor.id });
  }

  private async method(tx: Tx, companyId: string, methodId: string) {
    const [m] = await tx.select().from(paymentMethods).where(and(eq(paymentMethods.companyId, companyId), eq(paymentMethods.id, methodId)));
    if (m === undefined || !m.enabled || !m.usableFor.includes('staff_payment') || NOT_FOR_PAYEES.includes(m.kind)) throw new FinanceError('METHOD_INVALID', 'Choose a way of paying that is set up for paying out: a bank transfer, a cheque or cash.');
    const [bank] = await tx.select().from(bankAccounts).where(eq(bankAccounts.id, m.balancingBankAccountId));
    if (bank === undefined || bank.blocked) throw new FinanceError('METHOD_INVALID', 'The bank account behind that way of paying is blocked.');
    const [fs] = await tx.select({ base: financeSettings.baseCurrency }).from(financeSettings).where(eq(financeSettings.companyId, companyId));
    if (fs === undefined) throw new FinanceError('FINANCE_NOT_SET_UP', 'Finance has not been set up yet.');
    return { method: m, base: fs.base, currency: bank.currency };
  }

  private payeeOf(v: Pick<VendorPaymentVoucherRow, 'payeeType' | 'payeeRef' | 'payeeName'>): PayeeOfVoucher {
    return { type: v.payeeType, ref: v.payeeRef, name: v.payeeName ?? '' };
  }

  private async linesOf(tx: Tx, voucherId: string) {
    return await tx.select().from(paymentVoucherLines).where(eq(paymentVoucherLines.voucherId, voucherId)).orderBy(asc(paymentVoucherLines.position));
  }

  /** Reads every line against its source, line by line, so the answer names the line to fix. */
  private async verify(tx: Tx, companyId: string, payee: PayeeOfVoucher, claims: readonly PayableLineClaim[], voucherId: string | null): Promise<VerifiedLine[]> {
    const out: VerifiedLine[] = new Array<VerifiedLine>(claims.length);
    const bySource = new Map<string, number[]>();
    claims.forEach((c, i) => bySource.set(c.sourceType, [...(bySource.get(c.sourceType) ?? []), i]));
    for (const [type, positions] of bySource) {
      const source = this.sources.get(type);
      if (!source.payeeTypes.includes(payee.type)) throw new FinanceError('INVALID', `${source.label} cannot be paid to that kind of payee.`);
      const verified = await source.verify(tx, companyId, payee, positions.flatMap((i) => { const c = claims[i]; return c === undefined ? [] : [c]; }), voucherId);
      positions.forEach((at, k) => {
        const line = verified[k];
        if (line === undefined) throw new FinanceError('INVALID', `Line ${String(at + 1)} could not be checked.`);
        out[at] = line;
      });
    }
    return out;
  }

  async saveDraft(ctx: FinanceContext, id: string | null, header: PayeeHeader, claims: readonly PayableLineClaim[]): Promise<{ id: string; amount: string }> {
    const name = header.payeeName.trim();
    if (name.length < 2) throw new FinanceError('INVALID', 'Say who is being paid.');
    if (header.payeeType === 'vendor') throw new FinanceError('INVALID', 'A supplier is paid with the supplier payment screen.');
    if (claims.length === 0) throw new FinanceError('INVALID', 'Add at least one line: what is being paid.');
    for (const [n, c] of claims.entries()) if (!/^\d{1,12}(\.\d{1,2})?$/.test(c.amount.trim()) || Number(c.amount) <= 0) throw new FinanceError('INVALID', `Line ${String(n + 1)}: give the amount as a figure above zero.`);
    return await this.db.transaction(async (tx) => {
      const { currency } = await this.method(tx, ctx.companyId, header.methodId);
      const payee: PayeeOfVoucher = { type: header.payeeType, ref: trimToNull(header.payeeRef), name };
      const lines = await this.verify(tx, ctx.companyId, payee, claims, id);
      const total = lines.reduce((n, l) => n + toCents(l.amount), 0);
      const values = { payeeType: header.payeeType, payeeRef: payee.ref, payeeName: name, vendorId: null, kind: 'source' as const, currency, amount: fromCents(total), cashAmount: fromCents(total), methodId: header.methodId, destination: trimToNull(header.destination)?.slice(0, 300) ?? null, narration: trimToNull(header.narration)?.slice(0, 500) ?? null, updatedAt: new Date() };
      let voucherId = id;
      if (id === null) {
        const [made] = await tx.insert(vendorPaymentVouchers).values({ companyId: ctx.companyId, createdBy: ctx.actor.id, ...values }).returning({ id: vendorPaymentVouchers.id });
        voucherId = made?.id ?? null;
      } else {
        const [v] = await tx.select().from(vendorPaymentVouchers).where(and(eq(vendorPaymentVouchers.companyId, ctx.companyId), eq(vendorPaymentVouchers.id, id))).for('update');
        if (v === undefined || v.payeeType === 'vendor') throw new FinanceError('NOT_FOUND', 'That payment voucher does not exist.');
        if (v.status !== 'draft') throw new FinanceError('NOT_DRAFT', 'Only a draft can be changed. Ask for it to be sent back first.');
        await tx.update(vendorPaymentVouchers).set(values).where(eq(vendorPaymentVouchers.id, id));
        await tx.delete(paymentVoucherLines).where(eq(paymentVoucherLines.voucherId, id));
      }
      if (voucherId === null) throw new FinanceError('FAILED', 'The voucher could not be saved.');
      await tx.insert(paymentVoucherLines).values(lines.map((l, i) => ({ voucherId, position: i + 1, sourceType: claims[i]?.sourceType ?? 'manual', sourceId: claims[i]?.sourceId ?? null, description: l.description, amount: l.amount, glAccountId: l.glAccountId })));
      if (id === null) await this.event(tx, ctx, voucherId, 'created', null, 'draft', { data: { payeeType: header.payeeType, amount: fromCents(total) } });
      return { id: voucherId, amount: fromCents(total) };
    });
  }

  async submit(tx: Tx, ctx: FinanceContext, v: VendorPaymentVoucherRow, now: Date, sentAnyway?: { overrode: readonly { number: string | null }[]; reason: string }): Promise<void> {
    if (v.status !== 'draft') throw new FinanceError('NOT_DRAFT', 'Only a draft can be sent for approval.');
    await this.recheck(tx, ctx.companyId, v);
    await tx.update(vendorPaymentVouchers).set({ status: 'pending_approval', submittedAt: now, sendBackReason: null, updatedAt: now }).where(eq(vendorPaymentVouchers.id, v.id));
    await this.gate?.(tx, { companyId: ctx.companyId, documentId: v.id, requestedBy: ctx.actor.id ?? '', amount: Number(v.amount), snapshot: { payee: { type: v.payeeType, name: v.payeeName }, voucherKind: v.kind } });
    await this.event(tx, ctx, v.id, 'submitted', 'draft', 'pending_approval', sentAnyway === undefined ? {} : { reason: `Sent although it looks like ${sentAnyway.overrode.map((l) => l.number ?? 'a draft').join(', ')}: ${sentAnyway.reason}`.slice(0, 500) });
  }

  /** Every line still holds what it said when it was written: the source answers again, with this voucher's own claim set aside. */
  private async recheck(tx: Tx, companyId: string, v: VendorPaymentVoucherRow): Promise<void> {
    const rows = await this.linesOf(tx, v.id);
    const claims: PayableLineClaim[] = rows.map((l) => ({ sourceType: l.sourceType, sourceId: l.sourceId, description: l.description, amount: l.amount, glAccountId: l.glAccountId }));
    await this.verify(tx, companyId, this.payeeOf(v), claims, v.id);
  }

  async approveIn(tx: Tx, ctx: FinanceContext, v: VendorPaymentVoucherRow, now: Date): Promise<{ number: string }> {
    if (v.status !== 'pending_approval') throw new FinanceError('WRONG_STATE', 'This payment voucher is not waiting for approval.');
    const refusal = releasedByWorkflow(ctx) || (await writerMayApprove(tx, ctx.companyId, 'vouchers')) ? null : approvalRefusal(ctx.actor.id ?? '', v.createdBy);
    if (refusal !== null) throw new FinanceError('FOUR_EYES', refusal);
    await this.recheck(tx, ctx.companyId, v);
    await this.method(tx, ctx.companyId, v.methodId);
    const three = !(await writerMayApprove(tx, ctx.companyId, 'payments')) && needsThreePeople(toCents(v.amount), await this.threshold(tx, ctx.companyId));
    const number = v.number ?? (await this.numbering.assign('vendor_payment', { companyId: ctx.companyId, branchId: null, date: businessDate(now), document: { kind: 'vendor_payment', id: v.id } }, tx)).number;
    await tx.update(vendorPaymentVouchers).set({ status: 'approved', number, approvedBy: ctx.actor.id, approvedAt: now, needsThree: three, updatedAt: now }).where(eq(vendorPaymentVouchers.id, v.id));
    await this.event(tx, ctx, v.id, 'approved', 'pending_approval', 'approved', { data: { number, needsThree: three } });
    if (three) {
      const route = await vendorApprovals.submit(tx, { companyId: ctx.companyId, trigger: 'vendor.payment_release', documentId: v.id, requestedBy: ctx.actor.id ?? '', amount: Number(v.amount), snapshot: { payee: { type: v.payeeType, name: v.payeeName }, voucherKind: v.kind, currency: v.currency } });
      if (route === 'waiting') await this.event(tx, ctx, v.id, 'release_asked', 'approved', 'approved', { data: { workflow: true } });
    }
    return { number };
  }

  async payIn(tx: Tx, ctx: FinanceContext, v: VendorPaymentVoucherRow, input: { reference: string; paidOn: string }, now: Date): Promise<PayeePaid> {
    const reference = trimToNull(input.reference);
    const today = businessDate(now);
    if (!has(reference)) throw new FinanceError('REFERENCE_REQUIRED', 'Enter the reference of the payment: the transfer, cheque or receipt number.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.paidOn) || input.paidOn > today) throw new FinanceError('INVALID', 'Enter the date the money was paid, not in the future.');
    if (v.status !== 'approved') throw new FinanceError('WRONG_STATE', v.status === 'paid' ? 'This voucher has already been paid.' : 'Only an approved voucher can be paid.');
    await vendorApprovals.refuseIfReleaseBlocked(tx, ctx.companyId, v.id);
    const refusal = releaseRefusal(ctx.actor.id ?? '', v.createdBy, v.approvedBy, await vendorApprovals.needsThreeNow(tx, ctx.companyId, v.id, v.needsThree));
    if (refusal !== null) throw new FinanceError('THREE_PEOPLE', refusal);
    const { method, base } = await this.method(tx, ctx.companyId, v.methodId);
    if (v.currency !== base) throw new FinanceError('FOREIGN_CURRENCY', `That way of paying is in ${v.currency}. Only payments in ${base} can be made to these payees for now.`);
    const rows = await this.linesOf(tx, v.id);
    const claims: PayableLineClaim[] = rows.map((l) => ({ sourceType: l.sourceType, sourceId: l.sourceId, description: l.description, amount: l.amount, glAccountId: l.glAccountId }));
    const verified = await this.verify(tx, ctx.companyId, this.payeeOf(v), claims, v.id);
    const description = `${v.payeeName ?? ''}: ${rows.map((l) => l.description).join('; ')}`.slice(0, 200);
    const journal = [
      ...verified.map((l) => ({ accountId: l.glAccountId, debit: l.amount, credit: '0', description: l.description, ...(l.bankAccountId === undefined ? {} : { sourceLedger: 'bank' as const, sourceEntryId: l.bankAccountId }) })),
      { accountId: method.glAccountId, debit: '0', credit: v.amount, description: `${method.name} ${reference}`, sourceLedger: 'bank' as const, sourceEntryId: method.balancingBankAccountId },
    ];
    const { registerId } = await this.engine.post(
      { companyId: ctx.companyId, idempotencyKey: `payee-payment:${v.id}`, postingDate: input.paidOn, documentType: 'payee_payment', documentNo: v.number ?? '', description, currency: v.currency, rate: '1', rateSource: 'base', lines: journal, chainKey: 'general', origin: ctx.origin, source: { type: 'vendor_payment', id: v.id }, postedBy: 'engine' },
      ENGINE,
      tx,
    );
    await tx.insert(bankLedgerEntries).values({ companyId: ctx.companyId, bankAccountId: method.balancingBankAccountId, glAccountId: method.glAccountId, postingDate: input.paidOn, documentType: 'vendor_payment', documentNo: v.number ?? '', documentId: v.id, description: `${v.payeeName ?? ''}: ${reference}`.slice(0, 200), amount: fromCents(-toCents(v.amount)), currency: v.currency, registerId, createdBy: ctx.actor.id });
    await this.sourcesPaid(tx, ctx.companyId, v.id, rows, { registerId, paidOn: input.paidOn, reference, by: ctx.actor.id, at: now });
    await tx.update(vendorPaymentVouchers).set({ status: 'paid', paidBy: ctx.actor.id, paidAt: now, paidOn: input.paidOn, paymentReference: reference.slice(0, 120), registerId, updatedAt: now }).where(eq(vendorPaymentVouchers.id, v.id));
    await this.event(tx, ctx, v.id, 'paid', 'approved', 'paid', { data: { reference, paidOn: input.paidOn, registerId } });
    return { number: v.number ?? '', registerId, amount: v.amount, currency: v.currency, reference };
  }

  async reverse(tx: Tx, ctx: FinanceContext, v: VendorPaymentVoucherRow, text: string, now: Date): Promise<void> {
    if (v.status !== 'paid' || v.registerId === null) throw new FinanceError('NOT_PAID', 'Only a paid voucher can be reversed.');
    const today = businessDate(now);
    const [sent] = await tx.select().from(bankLedgerEntries).where(and(eq(bankLedgerEntries.documentId, v.id), eq(bankLedgerEntries.documentType, 'vendor_payment')));
    const reversal = await this.engine.reverse({ companyId: ctx.companyId, registerId: v.registerId, postingDate: today, reasonCode: 'vendor_payment_reversed', reasonText: text.slice(0, 500), origin: ctx.origin, permissions: ENGINE, tx });
    if (sent !== undefined) await tx.insert(bankLedgerEntries).values({ companyId: ctx.companyId, bankAccountId: sent.bankAccountId, glAccountId: sent.glAccountId, postingDate: today, documentType: 'vendor_payment_reversal', documentNo: sent.documentNo, documentId: v.id, description: `Reversed: ${sent.description ?? ''}`.slice(0, 200), amount: fromCents(-toCents(sent.amount)), currency: sent.currency, registerId: reversal.registerId, reversesEntryId: sent.id, createdBy: ctx.actor.id });
    await this.sourcesReversed(tx, ctx.companyId, v.id, await this.linesOf(tx, v.id), { registerId: reversal.registerId, on: today, reason: text.slice(0, 500), by: ctx.actor.id, at: now });
    await tx.update(vendorPaymentVouchers).set({ status: 'reversed', reversedBy: ctx.actor.id, reversedAt: now, reverseReason: text.slice(0, 500), reversalRegisterId: reversal.registerId, updatedAt: now }).where(eq(vendorPaymentVouchers.id, v.id));
    await this.event(tx, ctx, v.id, 'reversed', 'paid', 'reversed', { reason: text.slice(0, 500), data: { reversalRegisterId: reversal.registerId } });
  }

  private groups(rows: readonly { sourceType: string; sourceId: string | null; amount: string }[]): [string, SourceLine[]][] {
    const types = [...new Set(rows.map((r) => r.sourceType))];
    return types.map((type) => [type, rows.filter((r) => r.sourceType === type).map((r) => ({ sourceId: r.sourceId, amount: r.amount }))]);
  }

  private async sourcesPaid(tx: Tx, companyId: string, voucherId: string, rows: readonly { sourceType: string; sourceId: string | null; amount: string }[], paid: PaidInfo): Promise<void> {
    for (const [type, lines] of this.groups(rows)) await this.sources.get(type).onPaid?.(tx, companyId, voucherId, lines, paid);
  }

  private async sourcesReversed(tx: Tx, companyId: string, voucherId: string, rows: readonly { sourceType: string; sourceId: string | null; amount: string }[], reversed: ReversedInfo): Promise<void> {
    for (const [type, lines] of this.groups(rows)) await this.sources.get(type).onReversed?.(tx, companyId, voucherId, lines, reversed);
  }

  /** The voucher was cancelled before it was paid: each source lets go of what it held for it. */
  async afterCancelled(tx: Tx, ctx: FinanceContext, v: VendorPaymentVoucherRow, reason: string): Promise<void> {
    for (const [type, lines] of this.groups(await this.linesOf(tx, v.id))) await this.sources.get(type).onCancelled?.(tx, ctx.companyId, v.id, lines, reason);
  }

  /** The lines of a payee voucher, for the page and the printout. */
  async lines(companyId: string, voucherId: string) {
    const [v] = await this.db.select({ id: vendorPaymentVouchers.id }).from(vendorPaymentVouchers).where(and(eq(vendorPaymentVouchers.companyId, companyId), eq(vendorPaymentVouchers.id, voucherId)));
    if (v === undefined) return [];
    return await this.db.select().from(paymentVoucherLines).where(eq(paymentVoucherLines.voucherId, voucherId)).orderBy(asc(paymentVoucherLines.position));
  }
}
