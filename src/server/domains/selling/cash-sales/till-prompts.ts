import { and, count, desc, eq, isNull } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { counterPrompts, orders, paymentAttempts, shifts } from '@/server/db/drizzle/schema';
import { toKenyanMsisdn } from '@/lib/phone';
import type { RateRuleName } from '@/lib/rate-limit';
import type { PaymentChannel } from '@/lib/payment-channels';
import { tillPromptFailure, tillPromptProblem, tillPromptState, type TillPromptState } from '@/lib/till-prompt';
import { orElse } from '@/lib/values';
import type { StartedPayment } from '@/server/domains/payments/start-payment';
import type { SalesOrderService } from '../sales-order-service';
import type { CashSaleService } from './cash-sale-service';
import type { ParsedTillPrompt } from './cash-sale-input';
import type { ShiftService } from '../shifts/shift-service';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface TillPromptView {
  promptId: string;
  methodId: string;
  amount: number;
  phoneEnding: string;
  state: TillPromptState;
  /** Why it did not go through, for a failed one. */
  message: string | null;
  /** Counted into the finished sale already. */
  counted: boolean;
}

export interface TillPromptStatus {
  /** The sale has been rung up (a prompt makes it exist, unpaid). */
  orderId: string | null;
  /** The sale is paid and finished: the receipt can be shown. */
  paid: boolean;
  prompts: TillPromptView[];
}

export type TillPromptResult = { ok: true; status: TillPromptStatus; message: string } | { ok: false; error: string };

export interface TillPromptDeps {
  /** Starts the payment through the branch's Daraja set-up, for this amount. Loaded when used: it reads the container. */
  start: (input: { orderId: string; providerCode: 'mpesa_daraja'; payerPhone: string; amount: number; branchId: string; channel: PaymentChannel; source: 'pos' }) => Promise<StartedPayment>;
  /** A limit hit: null when allowed, else the words to show. */
  limit: (rule: RateRuleName, subject: string) => Promise<string | null>;
}

/**
 * M-Pesa prompts from the till. The sale is rung up first, unpaid and with its goods held, because a prompt needs something to be paid
 * for; the customer enters their PIN; and when the platform (never the till screen) confirms the payment, it stands for that tender of the
 * sale. A prompt that fails or times out leaves the sale open for another try. If the whole sale was asked for and the cashier has moved
 * away, the confirmed payment finishes the sale by itself.
 */
export class TillPrompts {
  constructor(
    private readonly db: DrizzleDb,
    private readonly shifts: ShiftService,
    private readonly cashSales: CashSaleService,
    private readonly salesOrders: SalesOrderService,
    private readonly deps: TillPromptDeps,
  ) {}

  /** The sale this person rang up with this key, or null. */
  private async sale(saleKey: string, userId: string) {
    const [row] = await this.db.select({ order: orders, openedBy: shifts.openedBy }).from(orders).innerJoin(shifts, eq(shifts.id, orders.shiftId)).where(eq(orders.idempotencyKey, saleKey)).limit(1);
    return row?.openedBy === userId ? row.order : null;
  }

  private async views(orderId: string): Promise<TillPromptView[]> {
    const rows = await this.db
      .select({ p: counterPrompts, status: paymentAttempts.status, error: paymentAttempts.errorMessage })
      .from(counterPrompts)
      .innerJoin(paymentAttempts, eq(paymentAttempts.id, counterPrompts.attemptId))
      .where(eq(counterPrompts.orderId, orderId))
      .orderBy(desc(counterPrompts.createdAt));
    return rows.map((r) => {
      const state = tillPromptState(r.status);
      return { promptId: r.p.id, methodId: r.p.methodId, amount: Number(r.p.amount), phoneEnding: r.p.phoneEnding, state, message: state === 'failed' ? tillPromptFailure(r.status, r.error) : null, counted: r.p.consumedAt !== null };
    });
  }

  /** Where the prompts of this sale stand. Only the person whose shift the sale is in can ask. */
  async status(companyId: string, userId: string, saleKey: unknown): Promise<TillPromptStatus> {
    if (typeof saleKey !== 'string' || !UUID.test(saleKey)) return { orderId: null, paid: false, prompts: [] };
    const order = await this.sale(saleKey, userId);
    if (order === null) return { orderId: null, paid: false, prompts: [] };
    return { orderId: order.id, paid: await this.cashSales.isPaid(order.id), prompts: await this.views(order.id) };
  }

  /** Rings the sale up unpaid if it is not yet, then asks the customer's phone for this much. */
  async send(companyId: string, who: { userId: string; branchId: string | null }, input: ParsedTillPrompt, now: Date = new Date(), where: { channel: PaymentChannel; /** A van sale: the stock comes from the van. */ fromLocationId?: string } = { channel: 'cash_sale' }): Promise<TillPromptResult> {
    const shift = await this.shifts.openForSale(companyId, who.userId);
    if (!shift.ok) return { ok: false, error: shift.error };
    const methods = await this.cashSales.tenderMethods(companyId, shift.branchId, where.channel);
    const method = methods.find((m) => m.id === input.methodId);
    if (method === undefined) return { ok: false, error: 'That way of paying is not available at this till.' };

    let order = await this.sale(input.saleKey, who.userId);
    if (order === null) {
      const [taken] = await this.db.select({ id: orders.id }).from(orders).where(eq(orders.idempotencyKey, input.saleKey)).limit(1);
      if (taken !== undefined) return { ok: false, error: 'This sale could not be told apart from another. Start the sale again.' };
    }
    if (order !== null && (await this.cashSales.isPaid(order.id))) return { ok: false, error: 'This sale is already paid.' };

    const phone = toKenyanMsisdn(input.phone === '' ? (order?.paymentPhone ?? order?.customerPhone ?? null) : input.phone);
    const sent = order === null ? 0 : ((await this.db.select({ n: count() }).from(counterPrompts).where(eq(counterPrompts.orderId, order.id)))[0]?.n ?? 0);
    const earlier = order === null ? [] : await this.views(order.id);
    const last = earlier.at(0);
    const [lastAttempt] = last === undefined ? [] : await this.db.select({ status: paymentAttempts.status, at: paymentAttempts.createdAt }).from(paymentAttempts).innerJoin(counterPrompts, eq(counterPrompts.attemptId, paymentAttempts.id)).where(eq(counterPrompts.id, last.promptId));
    const total = order === null ? (await this.cashSales.price(companyId, who, { customerId: input.customerId, lines: input.lines }).then((p) => (p.ok ? p.total : null))) : Number(order.totalAmount);
    if (total === null) return { ok: false, error: 'The total could not be worked out. Check the sale and try again.' };
    const problem = tillPromptProblem({
      methodKind: method.kind,
      amount: input.amount,
      total,
      alreadyPrompted: earlier.filter((p) => p.state === 'paid' && !p.counted).reduce((n, p) => n + p.amount, 0),
      phone,
      promptsSent: sent,
      lastAttempt: lastAttempt === undefined ? null : { status: lastAttempt.status, ageSeconds: Math.max(0, Math.round((now.getTime() - lastAttempt.at.getTime()) / 1000)) },
      paid: false,
    });
    if (problem !== null || phone === null) return { ok: false, error: orElse(problem, 'Type the number the customer will pay from.') };
    for (const [rule, subject] of [['till_prompt_user', who.userId], ['payment_prompt_phone', phone]] as const) {
      const limited = await this.deps.limit(rule, subject);
      if (limited !== null) return { ok: false, error: limited };
    }

    if (order === null) {
      const customerId = input.customerId ?? (await this.cashSales.walkIn(companyId));
      const placed = await this.salesOrders.place(
        companyId,
        who,
        { customerId, lines: input.lines, paymentMethod: 'counter', neededOn: '', holdUntilPaid: false },
        'pos_cash_sale',
        { shiftId: shift.shiftId, idempotencyKey: input.saleKey, ...(where.fromLocationId === undefined ? {} : { fromLocationId: where.fromLocationId }), checkTotal: (totals) => (Math.round(input.amount * 100) > Math.round(totals.totalAmount * 100) ? 'M-Pesa cannot be more than the sale.' : null) },
      );
      if (!placed.ok) return { ok: false, error: placed.error };
      const [made] = await this.db.select().from(orders).where(eq(orders.id, placed.orderId)).limit(1);
      if (made === undefined) return { ok: false, error: 'The sale could not be rung up. Please try again.' };
      order = made;
    }

    let started: StartedPayment;
    try {
      started = await this.deps.start({ orderId: order.id, providerCode: 'mpesa_daraja', payerPhone: phone, amount: input.amount, branchId: shift.branchId, channel: where.channel, source: 'pos' });
    } catch (error) {
      console.error('[till prompt] could not be started', error);
      return { ok: false, error: 'The prompt could not be sent. Take the payment another way, or ask an administrator to check the M-Pesa set-up.' };
    }
    await this.db.insert(counterPrompts).values({ companyId, orderId: order.id, attemptId: started.attemptId, methodId: method.id, amount: input.amount.toFixed(2), phoneEnding: phone.slice(-3), createdBy: who.userId });
    const status: TillPromptStatus = { orderId: order.id, paid: false, prompts: await this.views(order.id) };
    if (started.status === 'failed') return { ok: true, status, message: orElse(started.errorMessage, 'The prompt could not be sent.') };
    return { ok: true, status, message: orElse(started.customerMessage, 'Ask the customer to enter their M-Pesa PIN.') };
  }

  /** The platform confirmed a prompt's payment: the receipt is kept on it, and a sale asked for in full is finished. */
  async paid(attemptId: string, receipt: string | null): Promise<void> {
    const [row] = await this.db.select({ id: counterPrompts.id }).from(counterPrompts).where(eq(counterPrompts.attemptId, attemptId)).limit(1);
    if (row === undefined) return;
    if (receipt !== null) await this.db.update(counterPrompts).set({ receipt }).where(and(eq(counterPrompts.id, row.id), isNull(counterPrompts.receipt)));
    await this.cashSales.finishByPrompt(row.id);
  }
}
