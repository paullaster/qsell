import { and, asc, eq } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { customerReceipts, customers, unverifiedMpesaPayments, vanDayCollections, vanVisits } from '@/server/db/drizzle/schema';
import { cleanMpesaCode } from '@/lib/till-mpesa';
import { codeInUse, mpesaSetups, paidAmount, receivedPayment, whyNotThisPayment, type MpesaSetup } from '@/server/domains/selling/cash-sales/mpesa-payments';
import type { Actor } from '@/server/kernel/context';
import type { DecisionLog } from '@/server/kernel/decision-log/service';
import type { CashSaleService } from '@/server/domains/selling/cash-sales/cash-sale-service';
import type { ShiftService } from '@/server/domains/selling/shifts/shift-service';
import type { FinanceServices } from '@/server/domains/finance';
import { FinanceError } from '@/server/domains/finance/errors';
import { collectProblem, goesIntoTill, readCollect, surplusOf } from '@/lib/van-sales/collect';
import { isId } from '@/lib/van-sales/people';
import { recordDayEvent } from './day-events';
import { VanSalesError } from './errors';
import { ownDay } from './own-day';
import type { VanSalesSettingsService } from './settings-service';
import type { VanCashService } from './cash';

export interface OwingItem {
  documentNo: string;
  dueDate: string | null;
  remaining: number;
}

export interface OwingView {
  visitId: string;
  customerName: string;
  total: number;
  items: OwingItem[];
}

export interface CollectionView {
  id: string;
  visitId: string;
  customerName: string;
  receiptNumber: string;
  amount: number;
  methodKind: string;
  at: string;
}

const round = (n: number): number => Math.round(n * 100) / 100;

/**
 * Money a customer pays the rep at a visit against what they owe (docs/architecture/van-sales.md §7). The payment is an ordinary customer receipt,
 * posted and applied to the customer's open invoices oldest first, and counted in the day: cash goes into the van's till shift as a paid-in, mobile
 * money and card go to the company's account. A retry with the same key finds the receipt already made and never takes the money twice.
 */
export class VanCollectionService {
  constructor(
    private readonly db: DrizzleDb,
    private readonly decisions: DecisionLog,
    private readonly finance: Pick<FinanceServices, 'receipts' | 'customerLedger'>,
    private readonly shifts: ShiftService,
    private readonly cashSales: CashSaleService,
    private readonly settings: VanSalesSettingsService,
    private readonly cash: VanCashService,
  ) {}

  /** What the customers at visits the rep has arrived at owe: the open invoices, oldest first. */
  async owing(companyId: string, dayId: string): Promise<OwingView[]> {
    if (!isId(dayId)) return [];
    const visits = await this.db.select({ id: vanVisits.id, customerId: vanVisits.customerId, name: customers.name }).from(vanVisits).innerJoin(customers, eq(customers.id, vanVisits.customerId)).where(and(eq(vanVisits.dayId, dayId), eq(vanVisits.status, 'arrived')));
    const out: OwingView[] = [];
    for (const v of visits) {
      const open = (await this.finance.customerLedger.openItems(companyId, v.customerId)).filter((e) => Number(e.remainingAmount) > 0);
      out.push({ visitId: v.id, customerName: v.name, total: round(open.reduce((n, e) => n + Number(e.remainingAmount), 0)), items: open.map((e) => ({ documentNo: e.documentNo, dueDate: e.dueDate?.toISOString().slice(0, 10) ?? null, remaining: Number(e.remainingAmount) })) });
    }
    return out;
  }

  /** The money collected on the day, in order. */
  async forDay(companyId: string, dayId: string): Promise<CollectionView[]> {
    if (!isId(dayId)) return [];
    const rows = await this.db
      .select({ c: vanDayCollections, number: customerReceipts.number, customer: customers.name })
      .from(vanDayCollections)
      .innerJoin(customerReceipts, eq(customerReceipts.id, vanDayCollections.receiptId))
      .innerJoin(vanVisits, eq(vanVisits.id, vanDayCollections.visitId))
      .innerJoin(customers, eq(customers.id, vanVisits.customerId))
      .where(and(eq(vanDayCollections.companyId, companyId), eq(vanDayCollections.dayId, dayId)))
      .orderBy(asc(vanDayCollections.createdAt), asc(vanDayCollections.id))
      .limit(500);
    return rows.map((r) => ({ id: r.c.id, visitId: r.c.visitId, customerName: r.customer, receiptNumber: r.number, amount: Number(r.c.amount), methodKind: r.c.methodKind, at: r.c.createdAt.toISOString() }));
  }

  /**
   * Takes money from the customer the rep is at. A payment written with no signal (`offline`) is taken in even when the customer owes less by now: the
   * money is already in the rep's hand, so the receipt is made and the extra is held on the customer's account, and the answer says how much.
   */
  async collect(companyId: string, actor: Actor, dayId: string, raw: unknown, maySell: boolean, offline = false, mayCloseUnverified = false): Promise<{ receiptNumber: string; surplus: number }> {
    const own = await ownDay(this.db, companyId, actor, dayId, maySell);
    const read = readCollect(raw);
    if (!read.ok) throw new VanSalesError(read.error);
    const c = read.collect;
    const [visit] = await this.db.select({ id: vanVisits.id, status: vanVisits.status, customerId: customers.id, name: customers.name }).from(vanVisits).innerJoin(customers, eq(customers.id, vanVisits.customerId)).where(and(eq(vanVisits.id, c.visitId), eq(vanVisits.dayId, dayId))).limit(1);
    if (visit === undefined) throw new VanSalesError('That visit could not be found on this day.');
    const method = (await this.cashSales.tenderMethods(companyId, own.d.branchId, 'van_sales')).find((m) => m.id === c.methodId);
    if (method === undefined) throw new VanSalesError('That way of paying is not available here. Choose cash, M-Pesa or card.');
    if (method.requiresReference && c.reference === '' && c.paymentId === undefined) throw new VanSalesError(`${method.name} needs its reference (the M-Pesa code or the slip number).`);

    const [existing] = await this.db.select({ id: customerReceipts.id }).from(customerReceipts).where(and(eq(customerReceipts.companyId, companyId), eq(customerReceipts.idempotencyKey, `van-collect:${c.key}`)));
    const [done] = existing === undefined ? [] : await this.db.select({ id: vanDayCollections.id }).from(vanDayCollections).where(eq(vanDayCollections.receiptId, existing.id));
    const owed = (await this.finance.customerLedger.netOwedCents(companyId, visit.customerId)) / 100;
    if (done !== undefined) return { receiptNumber: await this.numberOf(done.id), surplus: 0 };

    // Money that is already received (M-Pesa, card) is never refused for being more than is owed: it is applied to what is owed and the rest follows the
    // company's overpayment policy. Only cash still in the customer's hand can be refused, so the rep gives change.
    const acceptExtra = (await this.settings.current(companyId)).acceptExtraPayment || method.kind !== 'cash';
    const problem = collectProblem({ dayStatus: own.d.status, visitStatus: visit.status, customerName: visit.name, owed, amount: c.amount, offline, acceptExtra });
    if (problem !== null) throw new VanSalesError(problem);
    const shiftId = own.d.shiftId;
    if (!offline && goesIntoTill(method.kind)) {
      const full = await this.cash.limitProblem(companyId, dayId, c.amount);
      if (full !== null) throw new VanSalesError(full);
    }
    if (goesIntoTill(method.kind) && shiftId === null) throw new VanSalesError('The van\'s till is not open, so cash cannot be collected. Send the day out again, counting the float.');

    // An M-Pesa payment is never taken on the rep's word. Online it is a payment Safaricom confirmed, or (with permission) a code closed unconfirmed;
    // written with no signal it is checked now, as it is brought in, and what cannot be confirmed is unverified and settled from the statement.
    const setup = method.kind === 'mobile_money' ? (await mpesaSetups(this.db, companyId, [method.id])).get(method.id) : undefined;
    let reference = c.reference;
    let paid = c.amount;
    let paymentId: string | null = null;
    let unverified: 'override' | 'offline' | null = null;
    if (setup !== undefined) {
      const code = cleanMpesaCode(c.reference);
      if (offline) {
        if (code === '') throw new VanSalesError('An M-Pesa payment needs its code.');
        const proven = this.cashSales.proof === null ? null : await this.cashSales.proof(companyId, actor.id ?? '', setup, c.amount, code, false, 'atLeast');
        reference = code;
        if (proven?.state === 'ready') {
          paymentId = proven.paymentId;
          paid = Math.max(paid, proven.amount);
        } else {
          unverified = 'offline';
        }
      } else if (c.paymentId !== undefined) {
        const tx = await receivedPayment(this.db, companyId, c.paymentId);
        const why = tx === null ? 'That M-Pesa payment could not be found.' : whyNotThisPayment(tx, setup, c.amount, 'atLeast');
        if (tx === null || why !== null) throw new VanSalesError(why ?? 'That M-Pesa payment could not be found.');
        reference = tx.platformReference;
        paymentId = tx.id;
        paid = Math.max(paid, paidAmount(tx));
      } else if (c.unverified === true) {
        if (!mayCloseUnverified || this.cashSales.unverified === null) throw new VanSalesError('You may not take an M-Pesa payment on a code that could not be confirmed.');
        const refused = await this.cashSales.unverified.refusal(code, setup, c.amount);
        if (refused !== null) throw new VanSalesError(refused);
        reference = code;
        unverified = 'override';
      } else {
        throw new VanSalesError('Choose the M-Pesa payment the customer made, or give its code, so it can be checked.');
      }
    } else if (!offline && method.kind === 'mobile_money' && c.reference !== '' && (await codeInUse(this.db, cleanMpesaCode(c.reference)))) {
      throw new VanSalesError('That M-Pesa code was already used.');
    }

    const ctx = { companyId, actor: { type: 'user' as const, id: actor.id ?? null }, origin: { surface: 'van_sales', action: 'collect' } };
    let receiptId: string;
    let receiptNumber: string;
    try {
      const made = await this.finance.receipts.create(ctx, { customerId: visit.customerId, paymentMethodId: method.id, amount: paid.toFixed(2), externalReference: reference === '' ? null : reference, payerName: visit.name, branchId: own.d.branchId, source: 'pos', narration: `Collected at a van visit (${visit.name})`, idempotencyKey: `van-collect:${c.key}` });
      receiptId = made.id;
      receiptNumber = made.number;
      const [state] = await this.db.select({ status: customerReceipts.status }).from(customerReceipts).where(eq(customerReceipts.id, receiptId));
      if (state?.status === 'draft') await this.finance.receipts.post(ctx, receiptId, { allocate: 'oldest_first' });
    } catch (error) {
      if (error instanceof FinanceError) throw new VanSalesError(error.message);
      throw error;
    }

    const link = async (tx: Parameters<Parameters<DrizzleDb['transaction']>[0]>[0], movementId: string | null) => {
      const made = await tx.insert(vanDayCollections).values({ companyId, dayId, visitId: visit.id, receiptId, amount: paid.toFixed(2), methodKind: method.kind, movementId, createdBy: actor.id ?? 'system' }).onConflictDoNothing().returning({ id: vanDayCollections.id });
      if (made.length === 0) return;
      await recordDayEvent(tx, this.decisions, companyId, dayId, actor, 'day.collected', { detail: { receipt: receiptNumber, amount: paid, customer: visit.name, method: method.kind, ...(surplusOf(owed, paid) > 0 ? { moreThanOwed: surplusOf(owed, paid) } : {}) } });
    };
    if (goesIntoTill(method.kind) && shiftId !== null) {
      const moved = await this.shifts.moveLinked(companyId, { userId: actor.id ?? '', supervisor: false }, shiftId, { kind: 'paid_in', amount: paid, reason: `Collected from ${visit.name} (${receiptNumber})`.slice(0, 200) }, async (tx, movementId) => await link(tx, movementId));
      if (!moved.ok) throw new VanSalesError(moved.error);
    } else {
      await this.db.transaction(async (tx) => await link(tx, null));
    }
    if (setup !== undefined) await this.settleCode({ companyId, actor, dayId, receiptId, setup, methodId: method.id, code: cleanMpesaCode(reference), amount: c.amount, shiftId: null, paymentId, unverified });
    return { receiptNumber, surplus: surplusOf(owed, paid) };
  }

  /** Counts a confirmed payment against the receipt, once; a payment someone used in between, or a code that could not be confirmed, is kept as unverified and settled from the statement. */
  private async settleCode(i: { companyId: string; actor: Actor; dayId: string; receiptId: string; setup: MpesaSetup; methodId: string; code: string; amount: number; shiftId: string | null; paymentId: string | null; unverified: 'override' | 'offline' | null }): Promise<void> {
    let origin = i.unverified;
    if (i.paymentId !== null && !(await this.cashSales.consumePayment(i.paymentId, 'customer_receipt', i.receiptId))) origin = origin ?? 'offline';
    if (origin === null) return;
    const [kept] = await this.db.select({ id: unverifiedMpesaPayments.id }).from(unverifiedMpesaPayments).where(eq(unverifiedMpesaPayments.receiptId, i.receiptId)).limit(1);
    if (kept !== undefined) return;
    await this.db.insert(unverifiedMpesaPayments).values({ companyId: i.companyId, receiptId: i.receiptId, dayId: i.dayId, shiftId: i.shiftId, origin, methodId: i.methodId, providerId: i.setup.providerId, bankAccountId: i.setup.bankAccountId, shortcode: i.setup.shortcode ?? '', code: i.code, amount: i.amount.toFixed(2), closedBy: i.actor.id ?? '' });
  }

  private async numberOf(collectionId: string): Promise<string> {
    const [row] = await this.db.select({ number: customerReceipts.number }).from(vanDayCollections).innerJoin(customerReceipts, eq(customerReceipts.id, vanDayCollections.receiptId)).where(eq(vanDayCollections.id, collectionId)).limit(1);
    return row?.number ?? '';
  }
}
