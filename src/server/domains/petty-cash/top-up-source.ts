import { and, eq } from 'drizzle-orm';
import { bankLedgerEntries, pettyCashEvents, pettyCashFloats, pettyCashReplenishments, pettyCashVouchers } from '@/server/db/drizzle/schema';
import { FinanceError } from '@/server/domains/finance/errors';
import type { PayableSource, VerifiedLine } from '@/server/domains/finance/payables/payable-source';
import { cents, fmt } from '@/lib/petty-cash';

export const PETTY_TOP_UP = 'petty_cash_replenishment';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Topping up a float is a payment, so Finance pays it by a payment voucher like any other. This is how the petty cash module tells the
 * voucher what is true: the top-up must exist, be waiting to be paid, belong to the float named as the payee, be on no other voucher, and be
 * for exactly its amount; paying the voucher puts the cash in the float, and reversing or cancelling it puts the top-up back as it was.
 */
export const pettyCashTopUpSource: PayableSource = {
  type: PETTY_TOP_UP,
  label: 'A petty cash top-up',
  payeeTypes: ['custodian'],

  async verify(tx, companyId, payee, lines, voucherId) {
    const out: VerifiedLine[] = [];
    for (const [n, line] of lines.entries()) {
      const at = `Line ${String(n + 1)}`;
      if (line.sourceId === null || !UUID.test(line.sourceId)) throw new FinanceError('INVALID', `${at}: name the top-up it pays.`);
      const [row] = await tx.select({ r: pettyCashReplenishments, f: pettyCashFloats }).from(pettyCashReplenishments).innerJoin(pettyCashFloats, eq(pettyCashFloats.id, pettyCashReplenishments.floatId)).where(and(eq(pettyCashReplenishments.companyId, companyId), eq(pettyCashReplenishments.id, line.sourceId)));
      if (row === undefined) throw new FinanceError('NOT_FOUND', `${at}: that top-up does not exist.`);
      if (row.r.status !== 'pending_approval') throw new FinanceError('WRONG_STATE', `${at}: top-up ${row.r.number} is not waiting to be paid.`);
      if (row.r.voucherId !== null && row.r.voucherId !== voucherId) throw new FinanceError('ALREADY', `${at}: top-up ${row.r.number} is already on another payment voucher.`);
      if (payee.ref !== row.f.id) throw new FinanceError('INVALID', `${at}: top-up ${row.r.number} belongs to another float.`);
      if (cents(line.amount) !== cents(row.r.amount)) throw new FinanceError('INVALID', `${at}: a top-up is paid for exactly ${row.r.amount}.`);
      out.push({ description: `Top-up ${row.r.number} of ${row.f.name}`, amount: row.r.amount, glAccountId: row.f.glAccountId, bankAccountId: row.f.bankAccountId });
    }
    return out;
  },

  async onPaid(tx, companyId, voucherId, lines, paid) {
    for (const line of lines) {
      if (line.sourceId === null) continue;
      const [row] = await tx.select({ r: pettyCashReplenishments, f: pettyCashFloats }).from(pettyCashReplenishments).innerJoin(pettyCashFloats, eq(pettyCashFloats.id, pettyCashReplenishments.floatId)).where(and(eq(pettyCashReplenishments.companyId, companyId), eq(pettyCashReplenishments.id, line.sourceId)));
      if (row === undefined) continue;
      const description = `Petty cash top-up ${row.r.number} ${paid.reference}`.slice(0, 200);
      await tx.insert(bankLedgerEntries).values({ companyId, bankAccountId: row.f.bankAccountId, glAccountId: row.f.glAccountId, postingDate: paid.paidOn, documentType: 'petty_cash_replenishment', documentNo: row.r.number, documentId: row.r.id, description, amount: row.r.amount, currency: row.f.currency, registerId: paid.registerId, createdBy: paid.by });
      await tx.update(pettyCashReplenishments).set({ status: 'paid', voucherId, paidBy: paid.by, paidAt: paid.at, paidOn: paid.paidOn, reference: paid.reference.slice(0, 120), registerId: paid.registerId, updatedAt: paid.at }).where(eq(pettyCashReplenishments.id, row.r.id));
      await tx.insert(pettyCashEvents).values({ companyId, subjectType: 'replenishment', subjectId: row.r.id, event: 'paid', reasonText: null, data: { reference: paid.reference, registerId: paid.registerId, voucherId }, actorType: 'user', actorId: paid.by });
    }
  },

  async onReversed(tx, companyId, voucherId, lines, reversed) {
    for (const line of lines) {
      if (line.sourceId === null) continue;
      const [row] = await tx.select({ r: pettyCashReplenishments, f: pettyCashFloats }).from(pettyCashReplenishments).innerJoin(pettyCashFloats, eq(pettyCashFloats.id, pettyCashReplenishments.floatId)).where(and(eq(pettyCashReplenishments.companyId, companyId), eq(pettyCashReplenishments.id, line.sourceId)));
      if (row === undefined) continue;
      const [put] = await tx.select().from(bankLedgerEntries).where(and(eq(bankLedgerEntries.documentId, row.r.id), eq(bankLedgerEntries.documentType, 'petty_cash_replenishment'), eq(bankLedgerEntries.bankAccountId, row.f.bankAccountId)));
      if (put !== undefined) await tx.insert(bankLedgerEntries).values({ companyId, bankAccountId: put.bankAccountId, glAccountId: put.glAccountId, postingDate: reversed.on, documentType: 'petty_cash_replenishment_reversal', documentNo: put.documentNo, documentId: row.r.id, description: `Reversed: ${put.description ?? ''}`.slice(0, 200), amount: fmt(-cents(put.amount)), currency: put.currency, registerId: reversed.registerId, reversesEntryId: put.id, createdBy: reversed.by });
      await tx.update(pettyCashReplenishments).set({ status: 'cancelled', cancelReason: `The payment was reversed: ${reversed.reason}`.slice(0, 500), updatedAt: reversed.at }).where(eq(pettyCashReplenishments.id, row.r.id));
      await tx.update(pettyCashVouchers).set({ replenishmentId: null }).where(eq(pettyCashVouchers.replenishmentId, row.r.id));
      await tx.insert(pettyCashEvents).values({ companyId, subjectType: 'replenishment', subjectId: row.r.id, event: 'payment_reversed', reasonText: reversed.reason, data: { voucherId, registerId: reversed.registerId }, actorType: 'user', actorId: reversed.by });
    }
  },

  async onCancelled(tx, companyId, voucherId, lines, reason) {
    for (const line of lines) {
      if (line.sourceId === null) continue;
      const [row] = await tx.select({ r: pettyCashReplenishments }).from(pettyCashReplenishments).where(and(eq(pettyCashReplenishments.companyId, companyId), eq(pettyCashReplenishments.id, line.sourceId)));
      if (row?.r.status !== 'pending_approval') continue;
      await tx.update(pettyCashReplenishments).set({ status: 'cancelled', cancelReason: `The payment voucher was cancelled: ${reason}`.slice(0, 500), updatedAt: new Date() }).where(eq(pettyCashReplenishments.id, row.r.id));
      await tx.update(pettyCashVouchers).set({ replenishmentId: null }).where(eq(pettyCashVouchers.replenishmentId, row.r.id));
      await tx.insert(pettyCashEvents).values({ companyId, subjectType: 'replenishment', subjectId: row.r.id, event: 'cancelled', reasonText: reason, data: { voucherId }, actorType: 'user', actorId: null });
    }
  },
};

