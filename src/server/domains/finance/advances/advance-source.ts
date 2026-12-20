import { and, eq, sql } from 'drizzle-orm';
import { vendorAdvancePayments, vendorPaymentVouchers, vendorSettings } from '@/server/db/drizzle/schema';
import { retireBy } from '@/lib/advance-payment';
import { FinanceError } from '@/server/domains/finance/errors';
import type { PayableSource, VerifiedLine } from '@/server/domains/finance/payables/payable-source';

export const ADVANCE_SOURCE = 'advance_payment';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const cents = (v: string): number => Math.round(Number(v) * 100);

/**
 * A staff advance is paid by a payment voucher like any other money going out. This is what the advance tells the voucher: it must exist,
 * be approved, belong to the person named as the payee, be on no other live voucher, be for exactly its amount, and be charged to the
 * company's staff advances account (an asset). Paying the voucher marks the advance paid and starts the clock for accounting for an expense
 * advance; reversing the voucher puts the advance back to approved, as long as nothing has been recovered from it yet.
 */
export const advancePaymentSource: PayableSource = {
  type: ADVANCE_SOURCE,
  label: 'An advance payment',
  payeeTypes: ['employee'],

  async verify(tx, companyId, payee, lines, voucherId) {
    const out: VerifiedLine[] = [];
    const [rules] = await tx.select({ account: vendorSettings.staffAdvanceAccountId }).from(vendorSettings).where(eq(vendorSettings.companyId, companyId));
    for (const [n, line] of lines.entries()) {
      const at = `Line ${String(n + 1)}`;
      if (line.sourceId === null || !UUID.test(line.sourceId)) throw new FinanceError('INVALID', `${at}: name the advance it pays.`);
      const [a] = await tx.select().from(vendorAdvancePayments).where(and(eq(vendorAdvancePayments.companyId, companyId), eq(vendorAdvancePayments.id, line.sourceId)));
      if (a === undefined) throw new FinanceError('NOT_FOUND', `${at}: that advance does not exist.`);
      if (a.kind === 'supplier') throw new FinanceError('INVALID', `${at}: a supplier advance is paid with the supplier payment screen.`);
      if (a.status !== 'approved') throw new FinanceError('WRONG_STATE', `${at}: advance ${a.number ?? ''} is not approved and waiting to be paid.`);
      if (payee.ref !== a.payeeRef) throw new FinanceError('INVALID', `${at}: advance ${a.number ?? ''} is for someone else.`);
      if (cents(line.amount) !== cents(a.amount)) throw new FinanceError('INVALID', `${at}: an advance is paid for exactly ${a.amount}.`);
      if (rules?.account == null) throw new FinanceError('NOT_SET_UP', `${at}: choose the account staff advances are kept in, under Advance rules.`);
      const [other] = await tx
        .select({ id: vendorPaymentVouchers.id, number: vendorPaymentVouchers.number })
        .from(vendorPaymentVouchers)
        .where(and(sql`${vendorPaymentVouchers.status} in ('draft','pending_approval','approved')`, sql`exists (select 1 from payment_voucher_lines l where l.voucher_id = ${vendorPaymentVouchers.id} and l.source_type = ${ADVANCE_SOURCE} and l.source_id = ${a.id})`, voucherId === null ? undefined : sql`${vendorPaymentVouchers.id} <> ${voucherId}`));
      if (other !== undefined) throw new FinanceError('ALREADY', `${at}: advance ${a.number ?? ''} is already on payment voucher ${other.number ?? 'a draft'}.`);
      out.push({ description: `Advance ${a.number ?? ''}: ${a.reason}`.slice(0, 300), amount: a.amount, glAccountId: rules.account });
    }
    return out;
  },

  async onPaid(tx, companyId, voucherId, lines, paid) {
    const [rules] = await tx.select({ days: vendorSettings.advanceRetireDays }).from(vendorSettings).where(eq(vendorSettings.companyId, companyId));
    for (const line of lines) {
      if (line.sourceId === null) continue;
      const [a] = await tx.select().from(vendorAdvancePayments).where(and(eq(vendorAdvancePayments.companyId, companyId), eq(vendorAdvancePayments.id, line.sourceId))).for('update');
      if (a?.status !== 'approved') throw new FinanceError('NOT_APPROVED', 'The advance is no longer waiting to be paid.');
      await tx.update(vendorAdvancePayments).set({ status: 'paid', voucherId, paidAt: paid.at, deadline: a.kind === 'expense' ? retireBy(paid.paidOn, rules?.days ?? 14) : null, updatedAt: paid.at }).where(eq(vendorAdvancePayments.id, a.id));
    }
  },

  async onReversed(tx, companyId, _voucherId, lines, reversed) {
    for (const line of lines) {
      if (line.sourceId === null) continue;
      const [a] = await tx.select().from(vendorAdvancePayments).where(and(eq(vendorAdvancePayments.companyId, companyId), eq(vendorAdvancePayments.id, line.sourceId))).for('update');
      if (a === undefined) continue;
      if (cents(a.recovered) > 0) throw new FinanceError('ALREADY_RECOVERED', `Advance ${a.number ?? ''} has already been partly recovered, so its payment cannot be reversed. Write off or recover what is left instead.`);
      await tx.update(vendorAdvancePayments).set({ status: 'approved', voucherId: null, paidAt: null, deadline: null, decisionNote: `The payment was reversed: ${reversed.reason}`.slice(0, 500), updatedAt: reversed.at }).where(eq(vendorAdvancePayments.id, a.id));
    }
  },
};
