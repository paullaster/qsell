import { and, eq, gte, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { counterPrompts, customerReceipts, orderTenders, paymentMethods, paymentProviderConfigs, providerTransactions, type ProviderTransactionRow } from '@/server/db/drizzle/schema';
import { readStatusAnswer } from '@/server/domains/payments/daraja/verify';
import { cents, paymentProblem, type AmountRule } from '@/lib/till-mpesa';
import { has, isRecord } from '@/lib/values';

/** An M-Pesa way of paying that goes through a Daraja provider: its payments can be confirmed with Safaricom, so they must be. */
export interface MpesaSetup {
  methodId: string;
  providerId: string;
  /** The paybill or till the method takes payments on. Without it no payment can be told to be meant for this till. */
  shortcode: string | null;
  /** The bank account its payments land in: the statement to look in. */
  bankAccountId: string;
}

/** Which of these methods are M-Pesa through Daraja, and where. A method that is not in the answer is not checked this way. */
export async function mpesaSetups(db: DrizzleDb, companyId: string, methodIds: string[]): Promise<Map<string, MpesaSetup>> {
  if (methodIds.length === 0) return new Map();
  const rows = await db
    .select({ id: paymentMethods.id, providerId: paymentMethods.providerId, shortcode: paymentMethods.channelNumber, bankAccountId: paymentMethods.balancingBankAccountId })
    .from(paymentMethods)
    .innerJoin(paymentProviderConfigs, eq(paymentProviderConfigs.id, paymentMethods.providerId))
    .where(and(eq(paymentMethods.companyId, companyId), inArray(paymentMethods.id, methodIds), eq(paymentMethods.kind, 'mobile_money'), eq(paymentProviderConfigs.providerCode, 'mpesa_daraja')));
  const out = new Map<string, MpesaSetup>();
  for (const r of rows) out.set(r.id, { methodId: r.id, providerId: r.providerId, shortcode: has(r.shortcode?.trim()) ? r.shortcode.trim() : null, bankAccountId: r.bankAccountId });
  return out;
}

/** Whether an M-Pesa code has been used for anything in the system: a sale, a customer's receipt, a prompt, or any payment already counted. */
export async function codeInUse(db: DrizzleDb, code: string): Promise<boolean> {
  const [tender] = await db.select({ id: orderTenders.id }).from(orderTenders).where(sql`upper(${orderTenders.externalReference}) = ${code}`).limit(1);
  if (tender !== undefined) return true;
  const [receipt] = await db.select({ id: customerReceipts.id }).from(customerReceipts).where(and(sql`upper(${customerReceipts.externalReference}) = ${code}`, inArray(customerReceipts.status, ['draft', 'posted']))).limit(1);
  if (receipt !== undefined) return true;
  const [prompt] = await db.select({ id: counterPrompts.id }).from(counterPrompts).where(sql`upper(${counterPrompts.receipt}) = ${code}`).limit(1);
  if (prompt !== undefined) return true;
  const [counted] = await db.select({ id: providerTransactions.id }).from(providerTransactions).where(and(sql`upper(${providerTransactions.platformReference}) = ${code}`, isNotNull(providerTransactions.consumedAt))).limit(1);
  return counted !== undefined;
}

/**
 * What Safaricom's own record says was paid, in cents, for a payment the till asked about by its code (the amount typed is only the claim);
 * null when Safaricom has not said. A payment Safaricom announced already carries Safaricom's amount.
 */
export function confirmedCents(tx: Pick<ProviderTransactionRow, 'evidence' | 'amount'>): number | null {
  const entries = Array.isArray(tx.evidence) ? tx.evidence : [];
  if (!entries.some((e) => isRecord(e) && e.origin === 'till')) return cents(tx.amount);
  for (const e of entries) {
    if (!isRecord(e)) continue;
    const status = isRecord(e.transactionStatus) ? readStatusAnswer(e.transactionStatus) : null;
    if (status?.ok === true) return status.amountCents;
    if (isRecord(e.pull) && typeof e.pull.amountCents === 'number') return e.pull.amountCents;
  }
  return null;
}

/** What was really paid, in KES: Safaricom's figure where there is one, else the amount on the record. */
export const paidAmount = (tx: Pick<ProviderTransactionRow, 'evidence' | 'amount'>): number => (confirmedCents(tx) ?? cents(tx.amount)) / 100;

/**
 * A payment Safaricom's own record agrees with, for the amount it says. A payment the till asked about by its code takes its amount from
 * the cashier, so Safaricom's answer must carry that amount (a sale), or at least that amount (money received against invoices, where more
 * may be paid); one announced by Safaricom already took its amount from Safaricom.
 */
export function amountConfirmed(tx: Pick<ProviderTransactionRow, 'evidence' | 'amount'>, rule: AmountRule = 'exact'): boolean {
  const entries = Array.isArray(tx.evidence) ? tx.evidence : [];
  if (!entries.some((e) => isRecord(e) && e.origin === 'till')) return true;
  const said = confirmedCents(tx);
  const claimed = cents(tx.amount);
  if (said === null) return false;
  return rule === 'atLeast' ? said >= claimed : said === claimed;
}

/** Why this payment cannot stand for a tender of this method and amount; null when it can. */
export function whyNotThisPayment(tx: ProviderTransactionRow, setup: MpesaSetup, amount: number, rule: AmountRule = 'exact'): string | null {
  const paid = confirmedCents(tx) ?? cents(tx.amount);
  return paymentProblem({
    state: tx.state,
    consumed: tx.consumedAt !== null,
    confirmed: amountConfirmed(tx, rule),
    rightShortcode: setup.shortcode !== null && tx.shortcode === setup.shortcode,
    rightAmount: rule === 'atLeast' ? paid >= cents(amount) : cents(tx.amount) === cents(amount),
    rule,
    rightProvider: tx.providerId === setup.providerId && tx.kind === 'c2b',
  });
}

/** The received payment with this id, if it is the company's. */
export async function receivedPayment(db: DrizzleDb, companyId: string, id: string): Promise<ProviderTransactionRow | null> {
  const [row] = await db.select().from(providerTransactions).where(and(eq(providerTransactions.id, id), eq(providerTransactions.companyId, companyId))).limit(1);
  return row ?? null;
}

/** Received payments of this provider and shortcode for exactly this amount, not used, confirmed, newest first. */
export async function availablePayments(db: DrizzleDb, setup: MpesaSetup, amount: number, since: Date, limit: number, rule: AmountRule = 'exact'): Promise<ProviderTransactionRow[]> {
  if (setup.shortcode === null) return [];
  const rows = await db
    .select()
    .from(providerTransactions)
    .where(and(eq(providerTransactions.providerId, setup.providerId), eq(providerTransactions.kind, 'c2b'), eq(providerTransactions.shortcode, setup.shortcode), rule === 'atLeast' ? gte(providerTransactions.amount, (cents(amount) / 100).toFixed(4)) : eq(providerTransactions.amount, (cents(amount) / 100).toFixed(4)), inArray(providerTransactions.state, ['verified', 'review']), isNull(providerTransactions.consumedAt), sql`coalesce(${providerTransactions.occurredAt}, ${providerTransactions.createdAt}) >= ${since.toISOString()}::timestamptz`))
    .orderBy(sql`coalesce(${providerTransactions.occurredAt}, ${providerTransactions.createdAt}) desc`)
    .limit(limit * 3);
  return rows.filter((r) => whyNotThisPayment(r, setup, amount, rule) === null).slice(0, limit);
}
