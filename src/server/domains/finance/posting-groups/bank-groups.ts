import { and, asc, desc, eq, isNull, lte, sql } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { bankAccounts, bankPostingGroupChanges, bankPostingGroups, glAccounts, paymentMethods, type BankPostingGroupRow } from '@/server/db/drizzle/schema';
import { businessDate } from '@/server/kernel/numbering/business-date';
import { FinanceError, type FinanceContext } from '../errors';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CODE = /^[A-Z0-9][A-Z0-9._-]{0,19}$/;

type Db = DrizzleDb | Parameters<Parameters<DrizzleDb['transaction']>[0]>[0];

export interface BankGroupAccounts {
  bankGlAccountId: string | null;
  feeGlAccountId: string | null;
  varianceGlAccountId: string | null;
  clearingGlAccountId: string | null;
  unreconciledGlAccountId: string | null;
  exchangeGlAccountId: string | null;
}

export interface BankGroupView extends BankGroupAccounts {
  id: string;
  code: string;
  name: string;
  isDefault: boolean;
  accounts: { bank: string | null; fee: string | null; variance: string | null; clearing: string | null; unreconciled: string | null; exchange: string | null };
  /** Bank and cash accounts in it by choice, and payment methods in it by choice. */
  bankAccounts: number;
  methods: number;
  /** The change planned for the group's accounts, if any. */
  planned: { id: string; effectiveFrom: string; waiting: boolean }[];
}

const FIELDS = ['bankGlAccountId', 'feeGlAccountId', 'varianceGlAccountId', 'clearingGlAccountId', 'unreconciledGlAccountId', 'exchangeGlAccountId'] as const;
const WORDS: Record<(typeof FIELDS)[number], string> = {
  bankGlAccountId: 'The cash or bank account',
  feeGlAccountId: 'The charges account',
  varianceGlAccountId: 'The differences account',
  clearingGlAccountId: 'The cheques-in-clearing account',
  unreconciledGlAccountId: 'The unreconciled receipts account',
  exchangeGlAccountId: 'The exchange differences account',
};

/**
 * Posting groups for bank and cash accounts and payment methods. A group names the ledger accounts (cash or bank, charges, count differences, cheques
 * in clearing). The accounts on the records in it are replaced by the group's: the method's account and the bank account's charges account are
 * rewritten when a record joins a group or the group's accounts change, so everything that already posts through them follows the group. A group
 * account left empty changes nothing for the records in it. A method with no group of its own follows the group of the bank account it pays into,
 * and a bank account with none is in the default group. Past entries keep the account they were posted to.
 */
export class BankGroupService {
  constructor(private readonly db: DrizzleDb) {}

  /** The company's default group, made when first needed, with no accounts so that nothing changes for anyone until a group is given accounts. */
  async ensureDefault(companyId: string, db: Db = this.db): Promise<BankPostingGroupRow> {
    const [found] = await db.select().from(bankPostingGroups).where(and(eq(bankPostingGroups.companyId, companyId), eq(bankPostingGroups.isDefault, true))).limit(1);
    if (found !== undefined) return found;
    const [made] = await db.insert(bankPostingGroups).values({ companyId, code: 'DEFAULT', name: 'Default', isDefault: true, createdBy: 'system' }).onConflictDoNothing().returning();
    if (made !== undefined) return made;
    const [again] = await db.select().from(bankPostingGroups).where(and(eq(bankPostingGroups.companyId, companyId), eq(bankPostingGroups.isDefault, true))).limit(1);
    if (again === undefined) throw new FinanceError('NO_DEFAULT_GROUP', 'The default posting group could not be made.');
    return again;
  }

  async list(companyId: string): Promise<BankGroupView[]> {
    await this.ensureDefault(companyId);
    const [rows, accountsInUse, methodsInUse, planned, chart] = await Promise.all([
      this.db.select().from(bankPostingGroups).where(eq(bankPostingGroups.companyId, companyId)).orderBy(desc(bankPostingGroups.isDefault), asc(bankPostingGroups.code)),
      this.db.select({ id: bankAccounts.postingGroupId, n: sql<string>`count(*)::text` }).from(bankAccounts).where(and(eq(bankAccounts.companyId, companyId), sql`${bankAccounts.postingGroupId} IS NOT NULL`)).groupBy(bankAccounts.postingGroupId),
      this.db.select({ id: paymentMethods.postingGroupId, n: sql<string>`count(*)::text` }).from(paymentMethods).where(and(eq(paymentMethods.companyId, companyId), sql`${paymentMethods.postingGroupId} IS NOT NULL`)).groupBy(paymentMethods.postingGroupId),
      this.db.select().from(bankPostingGroupChanges).where(and(eq(bankPostingGroupChanges.companyId, companyId), isNull(bankPostingGroupChanges.appliedAt))).orderBy(asc(bankPostingGroupChanges.effectiveFrom)),
      this.db.select({ id: glAccounts.id, no: glAccounts.no, name: glAccounts.name }).from(glAccounts).where(eq(glAccounts.companyId, companyId)),
    ]);
    const label = (id: string | null): string | null => {
      const a = id === null ? undefined : chart.find((c) => c.id === id);
      return a === undefined ? null : `${a.no} ${a.name}`;
    };
    const today = businessDate();
    return rows.map((g) => ({
      id: g.id,
      code: g.code,
      name: g.name,
      isDefault: g.isDefault,
      bankGlAccountId: g.bankGlAccountId,
      feeGlAccountId: g.feeGlAccountId,
      varianceGlAccountId: g.varianceGlAccountId,
      clearingGlAccountId: g.clearingGlAccountId,
      unreconciledGlAccountId: g.unreconciledGlAccountId,
      exchangeGlAccountId: g.exchangeGlAccountId,
      accounts: { bank: label(g.bankGlAccountId), fee: label(g.feeGlAccountId), variance: label(g.varianceGlAccountId), clearing: label(g.clearingGlAccountId), unreconciled: label(g.unreconciledGlAccountId), exchange: label(g.exchangeGlAccountId) },
      bankAccounts: Number(accountsInUse.find((r) => r.id === g.id)?.n ?? 0),
      methods: Number(methodsInUse.find((r) => r.id === g.id)?.n ?? 0),
      planned: planned.filter((p) => p.groupId === g.id).map((p) => ({ id: p.id, effectiveFrom: p.effectiveFrom, waiting: p.effectiveFrom <= today })),
    }));
  }

  /** Every account in a group is checked here, whatever the screen said: this company's, open to posting, and of the right kind. */
  private async checkAccounts(db: Db, companyId: string, a: BankGroupAccounts): Promise<void> {
    for (const field of FIELDS) {
      const id = a[field];
      if (id === null) continue;
      if (!UUID.test(id)) throw new FinanceError('ACCOUNT_INVALID', `${WORDS[field]} could not be found.`);
      const [gl] = await db.select().from(glAccounts).where(and(eq(glAccounts.companyId, companyId), eq(glAccounts.id, id))).limit(1);
      if (gl === undefined) throw new FinanceError('ACCOUNT_INVALID', `${WORDS[field]} could not be found.`);
      if (gl.type !== 'posting') throw new FinanceError('ACCOUNT_NOT_POSTING', `${gl.no} ${gl.name} is a heading. ${WORDS[field]} must be one that can be posted to.`);
      if (gl.blocked) throw new FinanceError('ACCOUNT_BLOCKED', `${gl.no} ${gl.name} is blocked.`);
      if ((field === 'bankGlAccountId' || field === 'clearingGlAccountId' || field === 'unreconciledGlAccountId') && gl.category !== 'assets') {
        throw new FinanceError('ACCOUNT_NOT_ASSET', `${gl.no} ${gl.name} is not an asset account. ${WORDS[field]} holds money, so it must be one.`);
      }
    }
  }

  private accountsOf(input: Record<string, unknown>): BankGroupAccounts {
    const pick = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v.trim() : null);
    return { bankGlAccountId: pick(input.bankGlAccountId), feeGlAccountId: pick(input.feeGlAccountId), varianceGlAccountId: pick(input.varianceGlAccountId), clearingGlAccountId: pick(input.clearingGlAccountId), unreconciledGlAccountId: pick(input.unreconciledGlAccountId), exchangeGlAccountId: pick(input.exchangeGlAccountId) };
  }

  async create(ctx: FinanceContext, input: Record<string, unknown>): Promise<{ id: string }> {
    const code = typeof input.code === 'string' ? input.code.trim().toUpperCase() : '';
    const name = typeof input.name === 'string' ? input.name.trim() : '';
    if (!CODE.test(code)) throw new FinanceError('CODE_INVALID', 'Give the group a short code of letters, numbers, dots, dashes or underscores.');
    if (name === '' || name.length > 80) throw new FinanceError('NAME_REQUIRED', 'Give the group a name.');
    const accounts = this.accountsOf(input);
    return await this.db.transaction(async (tx) => {
      await this.ensureDefault(ctx.companyId, tx);
      await this.checkAccounts(tx, ctx.companyId, accounts);
      const [same] = await tx.select({ id: bankPostingGroups.id }).from(bankPostingGroups).where(and(eq(bankPostingGroups.companyId, ctx.companyId), eq(bankPostingGroups.code, code))).limit(1);
      if (same !== undefined) throw new FinanceError('CODE_TAKEN', `There is already a group with the code ${code}.`);
      const [made] = await tx.insert(bankPostingGroups).values({ companyId: ctx.companyId, code, name, ...accounts, createdBy: ctx.actor.id ?? 'system' }).returning({ id: bankPostingGroups.id });
      if (made === undefined) throw new FinanceError('NOT_SAVED', 'The group could not be saved.');
      return { id: made.id };
    });
  }

  /**
   * Changes the accounts of a group from a date: today at once, later when the date comes. Past entries keep the accounts they were posted to; the
   * records in the group take the new accounts from the date.
   */
  async changeAccounts(ctx: FinanceContext, input: Record<string, unknown>): Promise<{ appliedNow: boolean }> {
    const groupId = typeof input.groupId === 'string' ? input.groupId : '';
    if (!UUID.test(groupId)) throw new FinanceError('NOT_FOUND', 'That group could not be found.');
    const from = typeof input.effectiveFrom === 'string' ? input.effectiveFrom : '';
    if (!DATE.test(from) || Number.isNaN(Date.parse(`${from}T00:00:00Z`))) throw new FinanceError('DATE_INVALID', 'Give the date the change takes effect.');
    const today = businessDate();
    if (from < today) throw new FinanceError('DATE_PAST', 'A change cannot start in the past: what was posted before keeps the accounts it was posted to. Choose today or a later date.');
    const accounts = this.accountsOf(input);
    return await this.db.transaction(async (tx) => {
      const [group] = await tx.select().from(bankPostingGroups).where(and(eq(bankPostingGroups.companyId, ctx.companyId), eq(bankPostingGroups.id, groupId))).for('update');
      if (group === undefined) throw new FinanceError('NOT_FOUND', 'That group could not be found.');
      await this.checkAccounts(tx, ctx.companyId, accounts);
      const [same] = await tx.select({ id: bankPostingGroupChanges.id }).from(bankPostingGroupChanges).where(and(eq(bankPostingGroupChanges.groupId, groupId), eq(bankPostingGroupChanges.effectiveFrom, from))).limit(1);
      if (same !== undefined) throw new FinanceError('DATE_TAKEN', 'A change is already planned for that date. Choose another date.');
      const now = from === today;
      if (now && FIELDS.every((f) => group[f] === accounts[f])) throw new FinanceError('NO_CHANGE', 'The group already has these accounts.');
      await tx.insert(bankPostingGroupChanges).values({ companyId: ctx.companyId, groupId, effectiveFrom: from, ...accounts, appliedAt: now ? new Date() : null, createdBy: ctx.actor.id ?? 'system' });
      if (now) {
        await tx.update(bankPostingGroups).set(accounts).where(eq(bankPostingGroups.id, groupId));
        await this.sync(tx, ctx.companyId);
      }
      return { appliedNow: now };
    });
  }

  /** Carries out the account changes that have reached their date, oldest first, and brings the records up to date. Safe to repeat. */
  async applyDue(companyId?: string): Promise<number> {
    const due = await this.db
      .select()
      .from(bankPostingGroupChanges)
      .where(and(isNull(bankPostingGroupChanges.appliedAt), lte(bankPostingGroupChanges.effectiveFrom, businessDate()), companyId === undefined ? undefined : eq(bankPostingGroupChanges.companyId, companyId)))
      .orderBy(asc(bankPostingGroupChanges.effectiveFrom), asc(bankPostingGroupChanges.createdAt))
      .limit(200);
    let done = 0;
    for (const row of due) {
      try {
        await this.db.transaction(async (tx) => {
          await tx.update(bankPostingGroups).set({ bankGlAccountId: row.bankGlAccountId, feeGlAccountId: row.feeGlAccountId, varianceGlAccountId: row.varianceGlAccountId, clearingGlAccountId: row.clearingGlAccountId, unreconciledGlAccountId: row.unreconciledGlAccountId, exchangeGlAccountId: row.exchangeGlAccountId }).where(eq(bankPostingGroups.id, row.groupId));
          await tx.update(bankPostingGroupChanges).set({ appliedAt: new Date() }).where(and(eq(bankPostingGroupChanges.id, row.id), isNull(bankPostingGroupChanges.appliedAt)));
          await this.sync(tx, row.companyId);
        });
        done += 1;
      } catch (error) {
        console.error('[posting groups] a bank group change could not be carried out', row.id, error);
      }
    }
    return done;
  }

  /**
   * Brings the accounts on the bank accounts and payment methods in line with their groups. A method takes its own group's account, else its bank
   * account's, else the default's; a method that pays into a clearing account takes the group's cheques-in-clearing account, any other method the
   * group's cash or bank account. A group account left empty leaves the record's own account alone.
   */
  async sync(db: Db, companyId: string): Promise<void> {
    const def = await this.ensureDefault(companyId, db);
    await db.execute(sql`
      UPDATE bank_accounts b SET fee_gl_account_id = g.fee_gl_account_id, updated_at = now()
      FROM bank_posting_groups g
      WHERE b.company_id = ${companyId}::uuid AND g.id = COALESCE(b.posting_group_id, ${def.id}::uuid)
        AND g.fee_gl_account_id IS NOT NULL AND b.fee_gl_account_id IS DISTINCT FROM g.fee_gl_account_id`);
    await db.execute(sql`
      UPDATE payment_methods m SET gl_account_id = CASE WHEN ba.kind = 'clearing' THEN g.clearing_gl_account_id ELSE g.bank_gl_account_id END
      FROM bank_accounts ba, bank_posting_groups g
      WHERE m.company_id = ${companyId}::uuid AND ba.id = m.balancing_bank_account_id
        AND g.id = COALESCE(m.posting_group_id, ba.posting_group_id, ${def.id}::uuid)
        AND CASE WHEN ba.kind = 'clearing' THEN g.clearing_gl_account_id ELSE g.bank_gl_account_id END IS NOT NULL
        AND m.gl_account_id IS DISTINCT FROM CASE WHEN ba.kind = 'clearing' THEN g.clearing_gl_account_id ELSE g.bank_gl_account_id END`);
  }

  /** The group a bank or cash account is in: its own, else the default. */
  async groupOfBankAccount(db: Db, companyId: string, bankAccountId: string): Promise<BankPostingGroupRow> {
    const [row] = await db
      .select({ g: bankPostingGroups })
      .from(bankAccounts)
      .innerJoin(bankPostingGroups, eq(bankPostingGroups.id, bankAccounts.postingGroupId))
      .where(and(eq(bankAccounts.companyId, companyId), eq(bankAccounts.id, bankAccountId)))
      .limit(1);
    return row?.g ?? (await this.ensureDefault(companyId, db));
  }

  /** Who may not change an account of a record directly because its group decides it; null when the record's own account is its own. */
  async decides(db: Db, companyId: string, kind: 'fee' | 'method', id: string): Promise<{ group: string } | null> {
    const def = await this.ensureDefault(companyId, db);
    if (kind === 'fee') {
      const [row] = await db.select({ g: bankPostingGroups }).from(bankAccounts).innerJoin(bankPostingGroups, eq(bankPostingGroups.id, sql`COALESCE(${bankAccounts.postingGroupId}, ${def.id}::uuid)`)).where(and(eq(bankAccounts.companyId, companyId), eq(bankAccounts.id, id))).limit(1);
      return row?.g.feeGlAccountId == null ? null : { group: row.g.name };
    }
    const [row] = await db
      .select({ g: bankPostingGroups, kind: bankAccounts.kind })
      .from(paymentMethods)
      .innerJoin(bankAccounts, eq(bankAccounts.id, paymentMethods.balancingBankAccountId))
      .innerJoin(bankPostingGroups, eq(bankPostingGroups.id, sql`COALESCE(${paymentMethods.postingGroupId}, ${bankAccounts.postingGroupId}, ${def.id}::uuid)`))
      .where(and(eq(paymentMethods.companyId, companyId), eq(paymentMethods.id, id)))
      .limit(1);
    if (row === undefined) return null;
    const account = row.kind === 'clearing' ? row.g.clearingGlAccountId : row.g.bankGlAccountId;
    return account === null ? null : { group: row.g.name };
  }
}
