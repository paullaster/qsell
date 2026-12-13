import { and, asc, desc, eq, gte, sql } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { bankStatementImports, bankStatementLines, customerReceipts, orders, paymentMethods, unverifiedMpesaPayments, users, type ProviderTransactionRow, type UnverifiedMpesaRow } from '@/server/db/drizzle/schema';
import { cents, cleanMpesaCode, MPESA_CODE, type AmountRule, type CodeCheck } from '@/lib/till-mpesa';
import { businessDate } from '@/server/kernel/numbering/business-date';
import type { PaymentEngine } from '@/server/domains/payments/engine';
import type { StaffDebtorService } from '@/server/domains/finance/receivables/staff-debtor-service';
import { addDays } from '@/server/domains/finance/domain/periods';
import type { FinanceContext } from '@/server/domains/finance/errors';
import { codeInUse, mpesaSetups, whyNotThisPayment, type MpesaSetup } from './mpesa-payments';

export interface UnverifiedView {
  id: string;
  /** The sale's number, or the receipt's for money collected against an account. */
  orderNumber: string;
  code: string;
  amount: number;
  cashier: string;
  closedAt: string;
  state: UnverifiedMpesaRow['state'];
  /** Where it stands, in words, for an open one. */
  note: string | null;
}

export interface SettleResult {
  verified: number;
  debited: number;
  /** Still open: not on a statement that covers its day, or Safaricom has not answered yet. */
  waiting: number;
}

/**
 * M-Pesa payments a cashier closed a sale with on a code nothing could confirm. The sale stands and the shift cannot close while one is
 * open. The till's own bank statement settles it: the code and amount must be on the statement, and the payment must then be found among
 * the till's payments received (not used) or confirmed by Safaricom, and it is counted against this sale. If the statement covers the
 * day and does not have it, or the payment cannot be found or does not agree, its value is charged to the cashier who closed the sale,
 * through their staff posting group.
 */
export class UnverifiedMpesa {
  constructor(
    private readonly db: DrizzleDb,
    private readonly engine: () => PaymentEngine,
    private readonly staff: StaffDebtorService,
  ) {}

  /** Confirms a typed code against the payments received or Safaricom: set by the container, as the till's M-Pesa checks need the cash sale service. */
  proof: ((companyId: string, userId: string, setup: MpesaSetup, amount: number, code: string, limited: boolean, rule?: AmountRule) => Promise<CodeCheck>) | null = null;

  /**
   * The check on an M-Pesa receipt a person records by hand. A way of paying through Safaricom needs a payment Safaricom confirmed, to this
   * method's number, for exactly this amount, never used before; any other M-Pesa way needs the code on this account's imported bank statement, for
   * exactly this amount, and never used before. A typed code is never believed on its own.
   */
  async gate(companyId: string, userId: string, methodId: string, amount: number, reference: string | null): Promise<{ ok: true; paymentId: string | null; amount: number | null } | { ok: false; error: string }> {
    const [method] = await this.db.select({ kind: paymentMethods.kind, channels: paymentMethods.channels, bankAccountId: paymentMethods.balancingBankAccountId }).from(paymentMethods).where(and(eq(paymentMethods.companyId, companyId), eq(paymentMethods.id, methodId))).limit(1);
    // A way of paying not marked for staff is refused for that reason by the receipt itself, before this code is looked at.
    if (method?.kind !== 'mobile_money' || !method.channels.includes('back_office')) return { ok: true, paymentId: null, amount: null };
    const code = cleanMpesaCode(reference ?? '');
    if (!MPESA_CODE.test(code)) return { ok: false, error: 'An M-Pesa receipt needs the ten letters and numbers of the code in the customer\'s message, like QGH7K2L9XT.' };
    const setup = (await mpesaSetups(this.db, companyId, [methodId])).get(methodId);
    if (setup !== undefined) {
      const proven = this.proof === null ? null : await this.proof(companyId, userId, setup, amount, code, true, 'atLeast');
      if (proven?.state === 'ready') return { ok: true, paymentId: proven.paymentId, amount: proven.amount };
      if (proven?.state === 'checking') return { ok: false, error: 'Safaricom is still being asked about that code. Try again in a minute.' };
      return { ok: false, error: proven?.state === 'refused' ? proven.message : 'That code cannot be checked with Safaricom from here.' };
    }
    if (await codeInUse(this.db, code)) return { ok: false, error: 'That code was already used.' };
    const [line] = await this.db
      .select({ id: bankStatementLines.id, amount: bankStatementLines.amount })
      .from(bankStatementLines)
      .where(and(eq(bankStatementLines.bankAccountId, method.bankAccountId), gte(bankStatementLines.amount, amount.toFixed(4)), sql`${bankStatementLines.status} <> 'ignored'`, sql`(${bankStatementLines.reference} ilike ${`%${code}%`} or ${bankStatementLines.description} ilike ${`%${code}%`})`))
      .orderBy(asc(bankStatementLines.amount))
      .limit(1);
    return line === undefined ? { ok: false, error: 'That code is not on the imported bank statement of this account for this amount or more. Import the statement first, or record the receipt from the statement line.' } : { ok: true, paymentId: null, amount: Number(line.amount) };
  }

  /**
   * Records what the customer paid beyond what a collection's receipt was for, once the statement shows it: set by the container (it needs the receipts).
   * A posted receipt is never edited, so the difference is a second receipt backed by the statement line.
   */
  topUp: ((ctx: FinanceContext, item: UnverifiedMpesaRow, extra: number, statementLineId: string) => Promise<void>) | null = null;

  /** Why a sale may not be closed on this code without checking; null when it may be closed unverified. Only a code nothing knows qualifies. */
  async refusal(code: string, setup: MpesaSetup, amount: number): Promise<string | null> {
    if (!MPESA_CODE.test(code)) return 'An M-Pesa code is ten letters and numbers, like QGH7K2L9XT.';
    if (await codeInUse(this.db, code)) return 'That code was already used.';
    const known = await this.engine().txs.byReference(setup.providerId, code);
    if (known !== null && known.consumedAt === null && whyNotThisPayment(known, setup, amount) === null) return 'That payment has come in. Choose it from the payments received.';
    return null;
  }

  /** How many are still open in a shift: the shift cannot close while there are any. */
  async openIn(shiftId: string): Promise<number> {
    const [row] = await this.db.select({ n: sql<string>`count(*)::text` }).from(unverifiedMpesaPayments).where(and(eq(unverifiedMpesaPayments.shiftId, shiftId), eq(unverifiedMpesaPayments.state, 'open')));
    return Number(row?.n ?? 0);
  }

  async list(companyId: string, state: 'open' | 'settled'): Promise<UnverifiedView[]> {
    const rows = await this.db
      .select({ u: unverifiedMpesaPayments, orderNumber: orders.orderNumber, receiptNumber: customerReceipts.number, cashier: users.name })
      .from(unverifiedMpesaPayments)
      .leftJoin(orders, eq(orders.id, unverifiedMpesaPayments.orderId))
      .leftJoin(customerReceipts, eq(customerReceipts.id, unverifiedMpesaPayments.receiptId))
      .innerJoin(users, eq(users.id, unverifiedMpesaPayments.closedBy))
      .where(and(eq(unverifiedMpesaPayments.companyId, companyId), state === 'open' ? eq(unverifiedMpesaPayments.state, 'open') : sql`${unverifiedMpesaPayments.state} <> 'open'`))
      .orderBy(state === 'open' ? asc(unverifiedMpesaPayments.closedAt) : desc(unverifiedMpesaPayments.resolvedAt))
      .limit(200);
    return rows.map((r) => ({ id: r.u.id, orderNumber: r.orderNumber ?? r.receiptNumber ?? '', code: r.u.code, amount: Number(r.u.amount), cashier: r.cashier, closedAt: r.u.closedAt.toISOString(), state: r.u.state, note: typeof r.u.evidence.note === 'string' ? r.u.evidence.note : null }));
  }

  private async note(id: string, text: string): Promise<void> {
    await this.db.update(unverifiedMpesaPayments).set({ evidence: sql`${unverifiedMpesaPayments.evidence} || ${JSON.stringify({ note: text })}::jsonb` }).where(and(eq(unverifiedMpesaPayments.id, id), eq(unverifiedMpesaPayments.state, 'open')));
  }

  /** The statement line that carries this code, for exactly this amount paid in. */
  private async statementLine(item: UnverifiedMpesaRow) {
    const [line] = await this.db
      .select({ id: bankStatementLines.id, lineDate: bankStatementLines.lineDate, amount: bankStatementLines.amount })
      .from(bankStatementLines)
      .where(and(eq(bankStatementLines.bankAccountId, item.bankAccountId), item.orderId === null ? gte(bankStatementLines.amount, Number(item.amount).toFixed(4)) : eq(bankStatementLines.amount, Number(item.amount).toFixed(4)), sql`${bankStatementLines.status} <> 'ignored'`, sql`(${bankStatementLines.reference} ilike ${`%${item.code}%`} or ${bankStatementLines.description} ilike ${`%${item.code}%`})`))
      .limit(1);
    return line ?? null;
  }

  /** Whether some imported statement of the till's account covers the day of the sale and the day after. */
  private async covered(item: UnverifiedMpesaRow): Promise<boolean> {
    const day = businessDate(item.closedAt);
    const [row] = await this.db.select({ id: bankStatementImports.id }).from(bankStatementImports).where(and(eq(bankStatementImports.bankAccountId, item.bankAccountId), sql`${bankStatementImports.dateFrom} <= ${day}::date`, sql`${bankStatementImports.dateTo} >= ${addDays(day, 1)}::date`)).limit(1);
    return row !== undefined;
  }

  /** Confirms the payment on the statement against the till's payments received or Safaricom. 'agreed' is counted against the sale. */
  private async confirm(item: UnverifiedMpesaRow, setup: MpesaSetup): Promise<{ result: 'agreed'; via: string; paymentId: string } | { result: 'waiting'; note: string } | { result: 'no'; reason: string }> {
    const engine = this.engine();
    const known = await engine.txs.byReference(item.providerId, item.code);
    const claimed = known ?? (await engine.c2b.claimByCode({ companyId: item.companyId, providerId: item.providerId, methodId: item.methodId, code: item.code, amountCents: cents(item.amount), shortcode: setup.shortcode ?? '' }));
    if (claimed === null) return { result: 'waiting', note: 'Found on the statement, but there is no way to confirm it with Safaricom yet. Set up the API operator or Pull Transactions.' };
    let tx: ProviderTransactionRow = claimed;
    if (tx.consumedAt !== null) return { result: 'no', reason: 'The payment was already used for something else.' };
    if (tx.state === 'claimed') {
      const done = await engine.c2b.verify(tx.id);
      if (done.state === 'waiting' || done.state === 'claimed') return { result: 'waiting', note: 'Found on the statement. Waiting for Safaricom to confirm it.' };
      tx = (await engine.txs.get(tx.id)) ?? tx;
    }
    const problem = whyNotThisPayment(tx, setup, Number(item.amount), item.orderId === null ? 'atLeast' : 'exact');
    if (problem !== null) return { result: 'no', reason: problem };
    if (!(await engine.txs.consume(tx.id, item.orderId === null ? 'customer_receipt' : 'counter_sale', item.orderId ?? item.receiptId ?? '')))  return { result: 'no', reason: 'The payment was already used for something else.' };
    return { result: 'agreed', via: tx.verifiedBy === 'transaction_status' || tx.verifiedBy === 'pull' ? 'safaricom' : 'received', paymentId: tx.id };
  }

  private async verify(item: UnverifiedMpesaRow, evidence: Record<string, unknown>): Promise<void> {
    await this.db.update(unverifiedMpesaPayments).set({ state: 'verified', resolvedAt: new Date(), evidence: { ...item.evidence, ...evidence } }).where(and(eq(unverifiedMpesaPayments.id, item.id), eq(unverifiedMpesaPayments.state, 'open')));
  }

  /** Charges the cashier who closed the sale: the books move from the till's M-Pesa account to the staff control account. */
  private async debit(ctx: FinanceContext, item: UnverifiedMpesaRow, reason: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      const [fresh] = await tx.select().from(unverifiedMpesaPayments).where(eq(unverifiedMpesaPayments.id, item.id)).limit(1).for('update');
      if (fresh?.state !== 'open') return;
      const [order] = item.orderId === null ? [] : await tx.select({ number: orders.orderNumber }).from(orders).where(eq(orders.id, item.orderId)).limit(1);
      const [receipt] = item.receiptId === null ? [] : await tx.select({ number: customerReceipts.number }).from(customerReceipts).where(eq(customerReceipts.id, item.receiptId)).limit(1);
      const number = order?.number ?? receipt?.number ?? item.code;
      const what = item.orderId === null ? 'receipt' : 'sale';
      const charged = await this.staff.chargeIn(tx, ctx, { userId: item.closedBy, amountCents: cents(item.amount), kind: 'unverified_mpesa', description: `M-Pesa ${item.code} on ${what} ${number} could not be verified`, sourceType: 'unverified_mpesa', sourceId: item.id, methodId: item.methodId, documentNo: number });
      await tx.update(unverifiedMpesaPayments).set({ state: 'debited', resolvedAt: new Date(), staffEntryId: charged.entryId, evidence: { ...item.evidence, reason } }).where(eq(unverifiedMpesaPayments.id, item.id));
    });
  }

  /**
   * Settles what can be settled from the statements imported so far, for one till's bank account or for all. Safe to run again and again:
   * a payment settled stays settled, and one that is waiting is looked at again.
   */
  async settle(ctx: FinanceContext, bankAccountId?: string): Promise<SettleResult> {
    const open = await this.db.select().from(unverifiedMpesaPayments).where(and(eq(unverifiedMpesaPayments.companyId, ctx.companyId), eq(unverifiedMpesaPayments.state, 'open'), bankAccountId === undefined ? undefined : eq(unverifiedMpesaPayments.bankAccountId, bankAccountId))).orderBy(asc(unverifiedMpesaPayments.closedAt)).limit(500);
    const out: SettleResult = { verified: 0, debited: 0, waiting: 0 };
    const setups = await mpesaSetups(this.db, ctx.companyId, [...new Set(open.map((i) => i.methodId))]);
    for (const item of open) {
      const setup = setups.get(item.methodId);
      if (setup === undefined) { out.waiting += 1; await this.note(item.id, 'The way of paying is no longer set up as M-Pesa through Safaricom.'); continue; }
      const line = await this.statementLine(item);
      if (line === null) {
        if (await this.covered(item)) { await this.debit(ctx, item, 'It is not on the till\'s bank statement.'); out.debited += 1; } else { await this.note(item.id, 'Waiting for a bank statement of this till that covers the day of the sale.'); out.waiting += 1; }
        continue;
      }
      const said = await this.confirm(item, setup);
      if (said.result === 'agreed') {
        const extra = item.receiptId === null ? 0 : Math.round((Number(line.amount) - Number(item.amount)) * 100) / 100;
        let topUp: Record<string, unknown> = {};
        if (extra > 0 && this.topUp !== null) {
          try {
            await this.topUp(ctx, item, extra, String(line.id));
            topUp = { moreThanCollected: extra };
          } catch (error) {
            // The payment is verified either way; the difference is left for finance to receipt by hand from the statement line.
            console.error('[unverified mpesa] the extra could not be receipted', item.id, error);
            topUp = { moreThanCollected: extra, extraNotReceipted: true };
          }
        }
        await this.verify(item, { statementLineId: line.id, via: said.via, paymentId: said.paymentId, note: null, ...topUp });
        out.verified += 1;
      } else if (said.result === 'no') { await this.debit(ctx, item, said.reason); out.debited += 1; } else { await this.note(item.id, said.note); out.waiting += 1; }
    }
    return out;
  }
}
