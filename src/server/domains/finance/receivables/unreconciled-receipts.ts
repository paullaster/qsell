import { and, eq, inArray, sql } from 'drizzle-orm';
import { bankAccounts, bankLedgerEntries, financeSettings, unreconciledReceipts } from '@/server/db/drizzle/schema';
import { businessDate } from '@/server/kernel/numbering/business-date';
import { NO_SPECIAL_PERMISSIONS, type PostingEngine, type Tx } from '../engine';
import type { FinanceContext } from '../errors';
import type { PostingRequest } from '../domain/types';
import { formatAmount } from '../domain/amount';
import { baseValue } from '../domain/fx';

/** A stored rate (ten decimals) as the posting engine takes it: no trailing zeros. */
const plain = (rate: string): string => (rate.includes('.') ? rate.replace(/0+$/, '').replace(/\.$/, '') : rate);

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
  async holdAccount(tx: Tx, companyId: string, bankAccountId: string, currency?: string): Promise<string | null> {
    const [row] = await tx.execute<{ gl: string | null }>(sql`
      SELECT g.unreconciled_gl_account_id::text AS gl
      FROM bank_accounts b
      JOIN bank_posting_groups g ON g.id = COALESCE(b.posting_group_id, (SELECT d.id FROM bank_posting_groups d WHERE d.company_id = b.company_id AND d.is_default))
      WHERE b.company_id = ${companyId}::uuid AND b.id = ${bankAccountId}::uuid AND b.kind IN ('bank', 'mobile_money')
        AND (${currency ?? null}::text IS NULL OR b.currency = upper(${currency ?? null}::text))`);
    return row?.gl ?? null;
  }

  async record(tx: Tx, h: HeldReceipt): Promise<void> {
    await tx.insert(unreconciledReceipts).values({ ...h, state: 'held' }).onConflictDoNothing();
  }

  /** The group's account for exchange differences, if it has one. */
  private async exchangeAccount(tx: Tx, companyId: string, bankAccountId: string): Promise<string | null> {
    const [row] = await tx.execute<{ gl: string | null }>(sql`
      SELECT g.exchange_gl_account_id::text AS gl
      FROM bank_accounts b
      JOIN bank_posting_groups g ON g.id = COALESCE(b.posting_group_id, (SELECT d.id FROM bank_posting_groups d WHERE d.company_id = b.company_id AND d.is_default))
      WHERE b.company_id = ${companyId}::uuid AND b.id = ${bankAccountId}::uuid`);
    return row?.gl ?? null;
  }

  /** The rate in force for a currency on a date, or null when none had started. */
  private async rateOn(tx: Tx, companyId: string, currency: string, date: string): Promise<string | null> {
    const [row] = await tx.execute<{ rate: string }>(sql`
      SELECT rate::text AS rate FROM exchange_rates
      WHERE company_id = ${companyId}::uuid AND currency = ${currency.toUpperCase()} AND effective_on <= ${date}::date
      ORDER BY effective_on DESC LIMIT 1`);
    return row === undefined ? null : plain(row.rate);
  }

  /**
   * Money held in another currency is a claim on the bank in that currency. It is cleared at the rate of the day the statement showed it; when that
   * differs from the rate it came in at, the difference goes to the group's exchange differences account. Without that account, or without a rate for
   * the day, it clears at the rate it came in at and there is no difference.
   */
  private async move(tx: Tx, ctx: FinanceContext, row: typeof unreconciledReceipts.$inferSelect, direction: 'clear' | 'undo'): Promise<void> {
    const [entry] = await tx.select({ no: bankLedgerEntries.documentNo }).from(bankLedgerEntries).where(eq(bankLedgerEntries.id, row.bankEntryId)).limit(1);
    const [account] = await tx.select({ code: bankAccounts.code }).from(bankAccounts).where(eq(bankAccounts.id, row.bankAccountId)).limit(1);
    const words = direction === 'clear' ? 'Shown on the statement' : 'Statement match undone';
    const [settings] = await tx.select({ base: financeSettings.baseCurrency }).from(financeSettings).where(eq(financeSettings.companyId, row.companyId)).limit(1);
    const foreign = settings !== undefined && row.currency.toUpperCase() !== settings.base.toUpperCase();
    const description = `${words} (${entry?.no ?? ''} ${account?.code ?? ''})`.replace(/\s+/g, ' ').trim().slice(0, 200);
    const base = {
      companyId: row.companyId,
      idempotencyKey: `unreconciled:${row.id}:${String(row.cycle)}:${direction}`,
      postingDate: businessDate(),
      documentType: 'bank_clearing',
      documentNo: entry?.no ?? row.sourceId,
      description,
      chainKey: 'general',
      origin: ctx.origin,
      source: { type: row.sourceType, id: row.sourceId },
      postedBy: 'engine',
    } as const;

    // What a difference would be: set when clearing, kept on the row so that undoing reverses exactly what was posted.
    let rate: string | null = null;
    let exchange: string | null = null;
    if (direction === 'clear') {
      if (foreign) {
        const today = businessDate();
        const [found, account] = await Promise.all([this.rateOn(tx, row.companyId, row.currency, today), this.exchangeAccount(tx, row.companyId, row.bankAccountId)]);
        if (found !== null && account !== null && Number(found) !== Number(row.rate)) {
          rate = found;
          exchange = account;
        }
      }
    } else {
      rate = row.clearedRate === null ? null : plain(row.clearedRate);
      exchange = row.clearedExchangeGlAccountId;
    }

    if (rate !== null && exchange !== null) {
      // Posted in the books' currency: the held side at the rate it came in at, the bank side at the rate of the day, the difference to its own account.
      const heldBase = baseValue(row.amount, plain(row.rate));
      const bankBase = baseValue(row.amount, rate);
      const diff = bankBase - heldBase;
      const clear = direction === 'clear';
      const bankLine = { accountId: row.bankGlAccountId, description: words, sourceLedger: 'bank' as const, sourceEntryId: row.bankAccountId };
      const heldLine = { accountId: row.heldGlAccountId, description: words };
      const lines: PostingRequest['lines'] = [
        clear ? { ...bankLine, debit: formatAmount(bankBase), credit: '0' } : { ...heldLine, debit: formatAmount(heldBase), credit: '0' },
        clear ? { ...heldLine, debit: '0', credit: formatAmount(heldBase) } : { ...bankLine, debit: '0', credit: formatAmount(bankBase) },
      ];
      if (diff !== 0n) {
        // Clearing at a higher rate than the receipt came in at is a gain: the bank side is worth more than the held side. Undoing gives it back.
        const gain = clear ? diff > 0n : diff < 0n;
        const amount = formatAmount(diff < 0n ? -diff : diff);
        lines.push({ accountId: exchange, debit: gain ? '0' : amount, credit: gain ? amount : '0', description: gain ? 'Exchange gain' : 'Exchange loss' });
      }
      await this.engine.post({ ...base, currency: settings?.base ?? row.currency, rate: '1', rateSource: 'base', lines }, NO_SPECIAL_PERMISSIONS, tx);
      if (clear) await tx.update(unreconciledReceipts).set({ clearedRate: rate, clearedExchangeGlAccountId: exchange }).where(eq(unreconciledReceipts.id, row.id));
      return;
    }

    const into = direction === 'clear' ? row.bankGlAccountId : row.heldGlAccountId;
    const out = direction === 'clear' ? row.heldGlAccountId : row.bankGlAccountId;
    await this.engine.post(
      {
        ...base,
        currency: row.currency,
        rate: plain(row.rate),
        rateSource: Number(row.rate) === 1 ? 'base' : 'manual',
        lines: [
          { accountId: into, debit: row.amount, credit: '0', description: words, sourceLedger: 'bank', sourceEntryId: row.bankAccountId },
          { accountId: out, debit: '0', credit: row.amount, description: words },
        ],
      },
      NO_SPECIAL_PERMISSIONS,
      tx,
    );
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
      await tx.update(unreconciledReceipts).set({ state: 'held', clearedAt: null, clearedRate: null, clearedExchangeGlAccountId: null, cycle: row.cycle + 1 }).where(eq(unreconciledReceipts.id, row.id));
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
