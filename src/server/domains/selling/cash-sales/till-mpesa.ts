import type { DrizzleDb } from '@/server/db/drizzle/client';
import type { ProviderTransactionRow } from '@/server/db/drizzle/schema';
import type { PaymentEngine } from '@/server/domains/payments/engine';
import type { RateRuleName } from '@/lib/rate-limit';
import type { PaymentChannel } from '@/lib/payment-channels';
import { cents, cleanMpesaCode, MPESA_CODE, RECEIVED_SHOWN, RECEIVED_WINDOW_MINUTES, type AmountRule, type CodeCheck, type ReceivedView } from '@/lib/till-mpesa';
import { orElse } from '@/lib/values';
import type { CashSaleService } from './cash-sale-service';
import type { ShiftService } from '../shifts/shift-service';
import { availablePayments, codeInUse, mpesaSetups, paidAmount, whyNotThisPayment, type MpesaSetup } from './mpesa-payments';
import type { UnverifiedMpesa } from './unverified-mpesa';

export interface TillMpesaDeps {
  /** A limit hit: null when allowed, else the words to show. */
  limit: (rule: RateRuleName, subject: string) => Promise<string | null>;
}

interface Who {
  userId: string;
  branchId: string | null;
}

/**
 * M-Pesa payments made straight to the till or paybill, taken at the counter. Only a payment Safaricom confirmed, to this method's own
 * shortcode and for exactly the amount being taken, and not used anywhere yet, can stand for a tender; and it can be used once. The
 * cashier either picks it from what has come in or gives the code from the customer's message, which is looked up among what has come
 * in and, if it is not there, asked of Safaricom. What the cashier types is never believed by itself.
 */
export class TillMpesa {
  constructor(
    private readonly db: DrizzleDb,
    private readonly shifts: ShiftService,
    private readonly cashSales: CashSaleService,
    private readonly engine: () => PaymentEngine,
    private readonly deps: TillMpesaDeps,
  ) {}

  /** The method, if this person's till may take it and it is M-Pesa through Daraja. */
  private async setup(companyId: string, userId: string, methodId: string, channel: PaymentChannel): Promise<{ ok: true; setup: MpesaSetup } | { ok: false; error: string }> {
    const shift = await this.shifts.openForSale(companyId, userId);
    if (!shift.ok) return { ok: false, error: shift.error };
    const allowed = (await this.cashSales.tenderMethods(companyId, shift.branchId, channel)).some((m) => m.id === methodId);
    const setup = allowed ? (await mpesaSetups(this.db, companyId, [methodId])).get(methodId) : undefined;
    if (setup === undefined) return { ok: false, error: 'That way of paying is not available at this till.' };
    if (setup.shortcode === null) return { ok: false, error: 'This M-Pesa method has no till or paybill number, so payments to it cannot be told apart. Ask an administrator to add it.' };
    return { ok: true, setup };
  }

  /** Payments that have come in for exactly this amount and are not used yet: what to offer the cashier. Never shows a code or a phone number. */
  async received(companyId: string, who: Who, input: { methodId: string; amount: number }, now: Date = new Date(), channel: PaymentChannel = 'cash_sale', rule: AmountRule = 'exact'): Promise<{ ok: true; payments: ReceivedView[] } | { ok: false; error: string }> {
    if (!Number.isFinite(input.amount) || input.amount <= 0) return { ok: true, payments: [] };
    const found = await this.setup(companyId, who.userId, input.methodId, channel);
    if (!found.ok) return found;
    const rows = await availablePayments(this.db, found.setup, input.amount, new Date(now.getTime() - RECEIVED_WINDOW_MINUTES * 60_000), RECEIVED_SHOWN, rule);
    return { ok: true, payments: rows.map((r) => ({ paymentId: r.id, amount: paidAmount(r), name: r.payerName, at: (r.occurredAt ?? r.createdAt).toISOString() })) };
  }

  /**
   * The cashier gives the code from the customer's message. It must be a code nothing has used; the payment must be one Safaricom
   * confirmed (already announced, or asked of Safaricom now), to this till, for this amount. While Safaricom is being asked the answer
   * is "checking", and the screen asks again.
   */
  /** Closing a sale on a code that could not be confirmed: set by the container. */
  unverified: UnverifiedMpesa | null = null;

  /** The same check, and whether this person may go on to close the sale on the code unconfirmed (they have the permission and nothing rules the code out). */
  async check(companyId: string, who: Who, input: { methodId: string; amount: number; code: string }, mayCloseUnverified = false, channel: PaymentChannel = 'cash_sale', rule: AmountRule = 'exact'): Promise<CodeCheck> {
    const answer = await this.lookUp(companyId, who, input, channel, rule);
    if (answer.state !== 'refused' || !mayCloseUnverified || this.unverified === null) return answer;
    const found = await this.setup(companyId, who.userId, input.methodId, channel);
    if (!found.ok) return answer;
    return (await this.unverified.refusal(cleanMpesaCode(input.code), found.setup, input.amount)) === null ? { ...answer, unverifiedOk: true } : answer;
  }

  private async lookUp(companyId: string, who: Who, input: { methodId: string; amount: number; code: string }, channel: PaymentChannel, rule: AmountRule): Promise<CodeCheck> {
    const found = await this.setup(companyId, who.userId, input.methodId, channel);
    if (!found.ok) return { state: 'refused', message: found.error };
    return await this.proof(companyId, who.userId, found.setup, input.amount, input.code, true, rule);
  }

  /**
   * Whether this code is a payment Safaricom confirmed to this method's shortcode for exactly this amount, and not used. `limited` is false when
   * a document written with no signal is being brought in: the number of questions is then bounded by the documents, not by a person typing.
   */
  async proof(companyId: string, userId: string, setup: MpesaSetup, amount: number, rawCode: string, limited: boolean, rule: AmountRule = 'exact'): Promise<CodeCheck> {
    const refused = (message: string): CodeCheck => ({ state: 'refused', message });
    const code = cleanMpesaCode(rawCode);
    if (!MPESA_CODE.test(code)) return refused('An M-Pesa code is ten letters and numbers, like QGH7K2L9XT.');
    if (!Number.isFinite(amount) || amount <= 0) return refused('Give the amount first.');
    if (setup.shortcode === null) return refused('This M-Pesa method has no till or paybill number, so payments to it cannot be told apart.');
    const input = { amount };
    const who = { userId };

    const engine = this.engine();
    const known = await engine.txs.byReference(setup.providerId, code);
    if (known === null && (await codeInUse(this.db, code))) return refused('That code was already used.');
    let tx: ProviderTransactionRow;
    if (known === null) {
      // Each new code is a question to Safaricom, so each person may only ask so many.
      const held = limited ? await this.deps.limit('till_code_user', who.userId) : null;
      if (held !== null) return refused(held);
      // Not among what has come in: ask Safaricom, which must agree on the code, the amount and the shortcode.
      const claimed = await engine.c2b.claimByCode({ companyId, providerId: setup.providerId, methodId: setup.methodId, code, amountCents: cents(input.amount), shortcode: orElse(setup.shortcode, '') });
      if (claimed === null) return refused('That code has not come in and cannot be checked with Safaricom from here. Ask the customer to wait a minute, or pick the payment from the list.');
      tx = claimed;
    } else {
      tx = known;
    }
    if (tx.consumedAt !== null) return refused('That code was already used.');
    if (tx.state === 'claimed') {
      const done = await engine.c2b.verify(tx.id);
      if (done.state === 'waiting') return { state: 'checking' };
      if (done.state === 'claimed') return refused('That payment has come in, but it cannot be confirmed with Safaricom yet. Ask a manager.');
      tx = (await engine.txs.get(tx.id)) ?? tx;
    }
    const problem = whyNotThisPayment(tx, setup, input.amount, rule);
    if (problem !== null) return refused(tx.state === 'claimed' ? 'Safaricom is still being asked about that code.' : problem);
    return { state: 'ready', paymentId: tx.id, amount: paidAmount(tx), name: tx.payerName, at: (tx.occurredAt ?? tx.createdAt).toISOString() };
  }
}
