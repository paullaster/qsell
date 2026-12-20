import { and, eq } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { glAccounts, type PayeeType } from '@/server/db/drizzle/schema';
import { FinanceError } from '../errors';

type Tx = Parameters<Parameters<DrizzleDb['transaction']>[0]>[0];

/** What a person (or a module) says a voucher line pays. Nothing here is believed until the source has checked it. */
export interface PayableLineClaim {
  sourceType: string;
  sourceId: string | null;
  description: string;
  /** Money, two decimals. */
  amount: string;
  glAccountId: string | null;
}

/** A line as it will be paid: what the source says it is, and the account debited. */
export interface VerifiedLine {
  description: string;
  amount: string;
  glAccountId: string;
  /** When the account debited is a bank or cash account, the one whose own ledger it belongs to, so the two stay equal. */
  bankAccountId?: string;
}

/** What the voucher did when its money went out, for the source to record. */
export interface PaidInfo {
  registerId: string;
  paidOn: string;
  reference: string;
  by: string | null;
  at: Date;
}

/** What the reversal did, for the source to undo its own record. */
export interface ReversedInfo {
  registerId: string;
  on: string;
  reason: string;
  by: string | null;
  at: Date;
}

export interface SourceLine { sourceId: string | null; amount: string }

export interface PayeeOfVoucher {
  type: PayeeType;
  ref: string | null;
  name: string;
}

/**
 * A module that asks Finance to pay money out. Finance holds no knowledge of the module: the module registers one of these, and the
 * payment voucher asks it three things: is this line real and open, what account does paying it debit, and (when the money has gone or
 * been reversed) the module's own state to move. Supplier invoices, staff claims, payroll, petty cash replenishment and Finance's own
 * manual payments are all sources.
 */
export interface PayableSource {
  readonly type: string;
  /** The words a person sees for it on a voucher. */
  readonly label: string;
  /** The kinds of payee this source may pay. */
  readonly payeeTypes: readonly PayeeType[];
  /**
   * Reads each claimed line against what the source really holds, and answers the lines as they will be paid, in the same order.
   * Refuses (FinanceError) with the number of the line to fix.
   */
  verify(tx: Tx, companyId: string, payee: PayeeOfVoucher, lines: readonly PayableLineClaim[], voucherId: string | null): Promise<VerifiedLine[]>;
  /** The money has gone: the module moves its own record (a claim becomes settled, a float is topped up). Runs in the payment's transaction. */
  onPaid?(tx: Tx, companyId: string, voucherId: string, lines: readonly SourceLine[], paid: PaidInfo): Promise<void>;
  /** The payment was reversed: the module reopens what it closed. Runs in the reversal's transaction. */
  onReversed?(tx: Tx, companyId: string, voucherId: string, lines: readonly SourceLine[], reversed: ReversedInfo): Promise<void>;
  /** The voucher was cancelled before it was paid: the module lets go of what it had claimed for it. Runs in the cancellation's transaction. */
  onCancelled?(tx: Tx, companyId: string, voucherId: string, lines: readonly SourceLine[], reason: string): Promise<void>;
}

/** The sources this installation knows. Registered once, at the composition root. */
export type { Tx as PayableTx };

export class PayableSourceRegistry {
  private readonly sources = new Map<string, PayableSource>();

  register(source: PayableSource): this {
    if (this.sources.has(source.type)) throw new Error(`A payable source named "${source.type}" is already registered.`);
    this.sources.set(source.type, source);
    return this;
  }

  get(type: string): PayableSource {
    const found = this.sources.get(type);
    if (found === undefined) throw new FinanceError('UNKNOWN_SOURCE', 'That kind of payment is not set up.');
    return found;
  }

  /** The sources that may pay a kind of payee, for the screen to offer. */
  forPayee(type: PayeeType): PayableSource[] {
    return [...this.sources.values()].filter((s) => s.payeeTypes.includes(type));
  }
}

const NON_SUPPLIER: readonly PayeeType[] = ['employee', 'authority', 'custodian', 'other'];

/**
 * Finance's own: a payment typed by someone in Finance to an employee, an authority or anyone else, with the account it debits chosen
 * from the company's own chart. The account is checked here: it must be an open posting account that people may post to, not a control
 * account only a sub-ledger may use.
 */
export const manualSource: PayableSource = {
  type: 'manual',
  label: 'A payment written by Finance',
  payeeTypes: NON_SUPPLIER,
  async verify(tx, companyId, _payee, lines) {
    const out: VerifiedLine[] = [];
    for (const [n, line] of lines.entries()) {
      const at = `Line ${String(n + 1)}`;
      if (line.glAccountId === null) throw new FinanceError('INVALID', `${at}: choose the account this payment is charged to.`);
      const [account] = await tx.select({ type: glAccounts.type, blocked: glAccounts.blocked, direct: glAccounts.directPosting, source: glAccounts.postingSource }).from(glAccounts).where(and(eq(glAccounts.companyId, companyId), eq(glAccounts.id, line.glAccountId)));
      if (account?.type !== 'posting' || account.blocked || !account.direct || account.source !== 'manual') throw new FinanceError('INVALID', `${at}: that account cannot be charged directly. Choose another.`);
      if (line.description.trim().length < 3) throw new FinanceError('INVALID', `${at}: say what the payment is for.`);
      out.push({ description: line.description.trim().slice(0, 300), amount: line.amount, glAccountId: line.glAccountId });
    }
    return out;
  },
};
