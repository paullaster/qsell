import { and, eq, inArray, sql } from 'drizzle-orm';
import { bankAccounts, bankLedgerEntries, unreconciledReceipts } from '@/server/db/drizzle/schema';
import { businessDate } from '@/server/kernel/numbering/business-date';
import { NO_SPECIAL_PERMISSIONS, type PostingEngine, type Tx } from '../engine';
import type { FinanceContext } from '../errors';
import type { PostingRequest } from '../domain/types';

export interface HeldReceipt {
  companyId: string;
  bankEntryId: number;
  bankAccountId: string;
  heldGlAccountId: string;
  bankGlAccountId: string;
  amount: string;
  currency: string;
  rate: string;
  sourceType: string;
  sourceId: string;
  postingDate: string;
}

/**
 * Money received through a bank or mobile-money account waits in the unreconciled receipts account of the account's bank group until the bank
 * statement shows it: matching the statement line moves it to the cash or bank account, undoing the match moves it back. Without that account in the
 * group nothing is held and money goes straight to the cash or bank account, as before. Cash drawers and clearing accounts have no statement, so they
 * never hold. The moves are posted under the document that took the money, so reversing the document reverses them too.
 */
export class UnreconciledReceipts {
  constructor(private readonly engine: PostingEngine) {}

  /** The account a receipt into this bank account is booked to until the statement shows it; null when it goes straight to the bank account. */
  async holdAccount(tx: Tx, companyId: string, bankAccountId: string): Promise<string | null> {
    const [row] = await tx.execute<{ gl: string | null }>(sql`
      SELECT g.unreconciled_gl_account_id::text AS gl
      FROM bank_accounts b
      JOIN bank_posting_groups g ON g.id = COALESCE(b.posting_group_id, (SELECT d.id FROM bank_posting_groups d WHERE d.company_id = b.company_id AND d.is_default))
      WHERE b.company_id = ${companyId}::uuid AND b.id = ${bankAccountId}::uuid AND b.kind IN ('bank', 'mobile_money')`);
    return row?.gl ?? null;
  }

  async record(tx: Tx, h: HeldReceipt): Promise<void> {
    await tx.insert(unreconciledReceipts).values({ ...h, state: 'held' }).onConflictDoNothing();
  }

  private async move(tx: Tx, ctx: FinanceContext, row: typeof unreconciledReceipts.$inferSelect, direction: 'clear' | 'undo'): Promise<void> {
    const [entry] = await tx.select({ no: bankLedgerEntries.documentNo }).from(bankLedgerEntries).where(eq(bankLedgerEntries.id, row.bankEntryId)).limit(1);
    const [account] = await tx.select({ code: bankAccounts.code }).from(bankAccounts).where(eq(bankAccounts.id, row.bankAccountId)).limit(1);
    const into = direction === 'clear' ? row.bankGlAccountId : row.heldGlAccountId;
    const out = direction === 'clear' ? row.heldGlAccountId : row.bankGlAccountId;
    const words = direction === 'clear' ? 'Shown on the statement' : 'Statement match undone';
    const req: PostingRequest = {
      companyId: row.companyId,
      idempotencyKey: `unreconciled:${row.id}:${String(row.cycle)}:${direction}`,
      postingDate: businessDate(),
      documentType: 'bank_clearing',
      documentNo: entry?.no ?? row.sourceId,
      description: `${words} (${entry?.no ?? ''} ${account?.code ?? ''})`.replace(/\s+/g, ' ').trim().slice(0, 200),
      currency: row.currency,
      rate: row.rate,
      rateSource: Number(row.rate) === 1 ? 'base' : 'manual',
      lines: [
        { accountId: into, debit: row.amount, credit: '0', description: words, sourceLedger: 'bank', sourceEntryId: row.bankAccountId },
        { accountId: out, debit: '0', credit: row.amount, description: words },
      ],
      chainKey: 'general',
      origin: ctx.origin,
      source: { type: row.sourceType, id: row.sourceId },
      postedBy: 'engine',
    };
    await this.engine.post(req, NO_SPECIAL_PERMISSIONS, tx);
  }

  /** The statement showed these entries: whatever of them is held moves to the cash or bank account. */
  async clear(tx: Tx, ctx: FinanceContext, entryIds: number[]): Promise<void> {
    if (entryIds.length === 0) return;
    const rows = await tx.select().from(unreconciledReceipts).where(and(inArray(unreconciledReceipts.bankEntryId, entryIds), eq(unreconciledReceipts.state, 'held'))).for('update');
    for (const row of rows) {
      await this.move(tx, ctx, row, 'clear');
      await tx.update(unreconciledReceipts).set({ state: 'cleared', clearedAt: new Date() }).where(eq(unreconciledReceipts.id, row.id));
    }
  }

  /** A match was undone: whatever of these entries had moved goes back to the unreconciled receipts account. */
  async undo(tx: Tx, ctx: FinanceContext, entryIds: number[]): Promise<void> {
    if (entryIds.length === 0) return;
    const rows = await tx.select().from(unreconciledReceipts).where(and(inArray(unreconciledReceipts.bankEntryId, entryIds), eq(unreconciledReceipts.state, 'cleared'))).for('update');
    for (const row of rows) {
      await this.move(tx, ctx, row, 'undo');
      await tx.update(unreconciledReceipts).set({ state: 'held', clearedAt: null, cycle: row.cycle + 1 }).where(eq(unreconciledReceipts.id, row.id));
    }
  }

  /** The document was reversed (the engine reverses its moves with it), so what is left of it is no longer waiting for a statement. */
  async void(tx: Tx, sourceType: string, sourceId: string): Promise<void> {
    await tx.update(unreconciledReceipts).set({ state: 'voided' }).where(and(eq(unreconciledReceipts.sourceType, sourceType), eq(unreconciledReceipts.sourceId, sourceId), sql`${unreconciledReceipts.state} <> 'voided'`));
  }
}

/** What is booked to the unreconciled receipts account for this bank account up to a date: money the books have and the statement has not shown. */
export async function heldUnreconciled(db: Pick<Tx, 'execute'>, bankAccountId: string, upTo: string): Promise<string> {
  const [row] = await db.execute<{ n: string }>(sql`
    SELECT COALESCE(SUM(amount), 0)::text AS n FROM unreconciled_receipts
    WHERE bank_account_id = ${bankAccountId}::uuid AND state = 'held' AND posting_date <= ${upTo}::date`);
  return row?.n ?? '0';
}
