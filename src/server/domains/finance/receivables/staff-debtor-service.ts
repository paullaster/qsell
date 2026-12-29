import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { requireBaseCurrency } from '@/server/domains/currencies/base';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { bankAccounts, bankLedgerEntries, glAccounts, paymentMethods, staffAccounts, staffLedgerEntries, staffPostingGroups, users, type StaffEntryKind } from '@/server/db/drizzle/schema';
import { businessDate } from '@/server/kernel/numbering/business-date';
import { fromCents, toCents } from '../domain/receivables';
import type { PostingRequest } from '../domain/types';
import type { PostingEngine, Tx } from '../engine';
import { FinanceError, type FinanceContext } from '../errors';
import { orElse } from '@/lib/values';

const ENGINE = { canPostSoftClosed: false, canPostControlAccounts: true };
/** The control account staff debts go to when no group names another. Made the first time it is needed. */
const DEFAULT_ACCOUNT = { no: '1250', name: 'Staff debtors (control)' };
const DEFAULT_GROUP = { code: 'STAFF', name: 'Staff' };

type Reader = DrizzleDb | Tx;

export interface StaffGroup {
  id: string;
  code: string;
  name: string;
  debtorsAccountId: string;
  isDefault: boolean;
}

export interface StaffBalance {
  userId: string;
  name: string;
  groupCode: string;
  balance: number;
}

export interface StaffEntryView {
  id: string;
  kind: StaffEntryKind;
  amount: number;
  description: string;
  postingDate: string;
  createdAt: string;
}

/**
 * What staff owe the business, kept as Business Central keeps what customers owe. A staff posting group names the one control account
 * that its members' debts post to; each staff member belongs to a group (the company's default group when none was chosen). The
 * general ledger sees only the control account's total; who owes what is here, one entry for each debt and each repayment.
 */
export class StaffDebtorService {
  constructor(
    private readonly db: DrizzleDb,
    private readonly engine: PostingEngine,
  ) {}

  /** The control account for staff debts, made when the company has none yet. */
  private async ensureControlAccount(companyId: string, reader: Reader): Promise<string> {
    const [found] = await reader.select({ id: glAccounts.id }).from(glAccounts).where(and(eq(glAccounts.companyId, companyId), eq(glAccounts.no, DEFAULT_ACCOUNT.no))).limit(1);
    if (found !== undefined) return found.id;
    const [made] = await reader
      .insert(glAccounts)
      .values({ companyId, no: DEFAULT_ACCOUNT.no, name: DEFAULT_ACCOUNT.name, type: 'posting', category: 'assets', normalBalance: 'debit', directPosting: true, postingSource: 'engine_only' })
      .onConflictDoNothing()
      .returning({ id: glAccounts.id });
    if (made !== undefined) return made.id;
    const [raced] = await reader.select({ id: glAccounts.id }).from(glAccounts).where(and(eq(glAccounts.companyId, companyId), eq(glAccounts.no, DEFAULT_ACCOUNT.no))).limit(1);
    if (raced === undefined) throw new FinanceError('NO_CONTROL_ACCOUNT', 'The staff debtors account could not be made.');
    return raced.id;
  }

  /** The company's default staff group, made with its control account the first time it is needed. */
  async defaultGroup(companyId: string, reader: Reader = this.db): Promise<StaffGroup> {
    const [found] = await reader.select().from(staffPostingGroups).where(and(eq(staffPostingGroups.companyId, companyId), eq(staffPostingGroups.isDefault, true))).limit(1);
    if (found !== undefined) return found;
    const accountId = await this.ensureControlAccount(companyId, reader);
    await reader.insert(staffPostingGroups).values({ companyId, code: DEFAULT_GROUP.code, name: DEFAULT_GROUP.name, debtorsAccountId: accountId, isDefault: true }).onConflictDoNothing();
    const [made] = await reader.select().from(staffPostingGroups).where(and(eq(staffPostingGroups.companyId, companyId), eq(staffPostingGroups.isDefault, true))).limit(1);
    if (made === undefined) throw new FinanceError('NO_STAFF_GROUP', 'The default staff posting group could not be made.');
    return made;
  }

  /** The group a staff member is in: the one they were put in, else the default. */
  async groupOf(companyId: string, userId: string, reader: Reader = this.db): Promise<StaffGroup> {
    const [row] = await reader.select({ g: staffPostingGroups }).from(staffAccounts).innerJoin(staffPostingGroups, eq(staffPostingGroups.id, staffAccounts.postingGroupId)).where(and(eq(staffAccounts.companyId, companyId), eq(staffAccounts.userId, userId))).limit(1);
    return row?.g ?? (await this.defaultGroup(companyId, reader));
  }

  async groups(companyId: string): Promise<StaffGroup[]> {
    await this.defaultGroup(companyId);
    return await this.db.select().from(staffPostingGroups).where(eq(staffPostingGroups.companyId, companyId)).orderBy(desc(staffPostingGroups.isDefault), asc(staffPostingGroups.code));
  }

  /**
   * Makes a staff posting group. Its account is the control account the members' debts post to: one closed to manual posting, so only the staff
   * ledger can write to it. With none chosen the standard staff debtors account is used.
   */
  async createGroup(ctx: FinanceContext, input: { code: string; name: string; debtorsAccountId: string | null }): Promise<StaffGroup> {
    const code = input.code.trim().toUpperCase();
    const name = input.name.trim().replace(/\s+/g, ' ');
    if (!/^[A-Z0-9][A-Z0-9._-]{0,19}$/.test(code)) throw new FinanceError('CODE_INVALID', 'The code is up to 20 letters, numbers, dots, dashes or underscores, like OFFICE.');
    if (name.length < 2 || name.length > 80) throw new FinanceError('NAME_INVALID', 'Give the group a name of 2 to 80 characters.');
    await this.defaultGroup(ctx.companyId);
    let accountId: string;
    if (input.debtorsAccountId === null) {
      accountId = await this.ensureControlAccount(ctx.companyId, this.db);
    } else {
      const [account] = await this.db.select({ id: glAccounts.id, source: glAccounts.postingSource, type: glAccounts.type }).from(glAccounts).where(and(eq(glAccounts.id, input.debtorsAccountId), eq(glAccounts.companyId, ctx.companyId))).limit(1);
      if (account === undefined) throw new FinanceError('NOT_FOUND', 'That account could not be found.');
      if (account.type !== 'posting' || account.source !== 'engine_only') throw new FinanceError('ACCOUNT_OPEN', 'Choose an account that is closed to manual posting, so only the staff ledger can write to it. Leave it empty to use the standard staff debtors account.');
      accountId = account.id;
    }
    const [taken] = await this.db.select({ id: staffPostingGroups.id }).from(staffPostingGroups).where(and(eq(staffPostingGroups.companyId, ctx.companyId), eq(staffPostingGroups.code, code))).limit(1);
    if (taken !== undefined) throw new FinanceError('CODE_TAKEN', `There is already a staff group with the code ${code}.`);
    const [made] = await this.db.insert(staffPostingGroups).values({ companyId: ctx.companyId, code, name, debtorsAccountId: accountId, isDefault: false }).returning();
    if (made === undefined) throw new FinanceError('NOT_MADE', 'The group could not be made.');
    return made;
  }

  /** Puts a staff member in a group (or back in the default group when none is given). */
  async assign(ctx: FinanceContext, userId: string, groupId: string | null): Promise<void> {
    const [person] = await this.db.select({ id: users.id }).from(users).where(eq(users.id, userId)).limit(1);
    if (person === undefined) throw new FinanceError('NOT_FOUND', 'That staff member could not be found.');
    if (groupId === null) {
      await this.db.delete(staffAccounts).where(and(eq(staffAccounts.companyId, ctx.companyId), eq(staffAccounts.userId, userId)));
      return;
    }
    const [group] = await this.db.select({ id: staffPostingGroups.id }).from(staffPostingGroups).where(and(eq(staffPostingGroups.id, groupId), eq(staffPostingGroups.companyId, ctx.companyId))).limit(1);
    if (group === undefined) throw new FinanceError('NOT_FOUND', 'That staff group could not be found.');
    await this.db.insert(staffAccounts).values({ companyId: ctx.companyId, userId, postingGroupId: group.id }).onConflictDoUpdate({ target: [staffAccounts.companyId, staffAccounts.userId], set: { postingGroupId: group.id } });
  }

  /**
   * Charges a staff member for money the till's books say came in and did not. The books move from the account the money was said to be
   * in (the method's G/L account and its bank ledger) to the staff control account, and the person's ledger gets the debt. Repeating
   * it with the same source charges once.
   */
  async chargeIn(tx: Tx, ctx: FinanceContext, input: { userId: string; amountCents: number; kind: StaffEntryKind; description: string; sourceType: string; sourceId: string; methodId: string; documentNo: string }): Promise<{ entryId: string; registerId: string }> {
    const [dup] = await tx.select({ id: staffLedgerEntries.id, registerId: staffLedgerEntries.registerId }).from(staffLedgerEntries).where(and(eq(staffLedgerEntries.kind, input.kind), eq(staffLedgerEntries.sourceType, input.sourceType), eq(staffLedgerEntries.sourceId, input.sourceId))).limit(1);
    if (dup !== undefined) return { entryId: dup.id, registerId: dup.registerId ?? '' };
    const group = await this.groupOf(ctx.companyId, input.userId, tx);
    const [method] = await tx.select({ glAccountId: paymentMethods.glAccountId, bankAccountId: paymentMethods.balancingBankAccountId }).from(paymentMethods).where(eq(paymentMethods.id, input.methodId)).limit(1);
    if (method === undefined) throw new FinanceError('NO_METHOD', 'The way of paying has no account to take the money from.');
    const base = await requireBaseCurrency(tx, ctx.companyId);
    const [account] = await tx.select({ currency: bankAccounts.currency }).from(bankAccounts).where(eq(bankAccounts.id, method.bankAccountId)).limit(1);
    const today = businessDate(new Date());
    const entryId = crypto.randomUUID();
    const amount = fromCents(input.amountCents);
    const req: PostingRequest = {
      companyId: ctx.companyId,
      idempotencyKey: `staff_debt:${input.kind}:${input.sourceId}`,
      postingDate: today,
      documentType: 'staff_debt',
      documentNo: input.documentNo,
      description: input.description.slice(0, 200),
      currency: account?.currency ?? base,
      rate: '1',
      rateSource: 'base',
      lines: [
        { accountId: group.debtorsAccountId, debit: amount, credit: '0', description: input.description.slice(0, 200), sourceLedger: 'staff', sourceEntryId: entryId },
        { accountId: method.glAccountId, debit: '0', credit: amount, description: input.description.slice(0, 200), sourceLedger: 'bank', sourceEntryId: method.bankAccountId },
      ],
      chainKey: 'general',
      origin: ctx.origin,
      source: { type: input.sourceType, id: input.sourceId },
      postedBy: 'engine',
    };
    const registerId = (await this.engine.post(req, ENGINE, tx)).registerId;
    await tx.insert(bankLedgerEntries).values({ companyId: ctx.companyId, bankAccountId: method.bankAccountId, glAccountId: method.glAccountId, postingDate: today, documentType: 'staff_debt', documentNo: input.documentNo, description: input.description.slice(0, 300), amount: `-${amount}`, currency: account?.currency ?? base, registerId, createdBy: ctx.actor.id });
    await tx.insert(staffLedgerEntries).values({ companyId: ctx.companyId, id: entryId, userId: input.userId, postingGroupId: group.id, kind: input.kind, amount, description: input.description, postingDate: today, sourceType: input.sourceType, sourceId: input.sourceId, registerId, createdBy: ctx.actor.id ?? ctx.actor.type });
    return { entryId, registerId };
  }

  /** A staff member pays back some of what they owe, into the account of the way of paying chosen. */
  async repay(ctx: FinanceContext, input: { userId: string; amount: string; methodId: string; reference: string }): Promise<{ entryId: string }> {
    const cents = toCents(input.amount);
    if (!(cents > 0)) throw new FinanceError('INVALID', 'Give an amount of more than nothing.');
    return await this.db.transaction(async (tx) => {
      const owed = await this.balanceIn(tx, ctx.companyId, input.userId);
      if (cents > owed) throw new FinanceError('OVER_REPAYMENT', `This person owes ${fromCents(owed)}, so that is the most that can be paid back.`);
      const group = await this.groupOf(ctx.companyId, input.userId, tx);
      const [method] = await tx.select({ glAccountId: paymentMethods.glAccountId, bankAccountId: paymentMethods.balancingBankAccountId, enabled: paymentMethods.enabled }).from(paymentMethods).where(and(eq(paymentMethods.id, input.methodId), eq(paymentMethods.companyId, ctx.companyId))).limit(1);
      if (method?.enabled !== true) throw new FinanceError('NO_METHOD', 'That way of paying is not available.');
      const base = await requireBaseCurrency(tx, ctx.companyId);
    const [account] = await tx.select({ currency: bankAccounts.currency }).from(bankAccounts).where(eq(bankAccounts.id, method.bankAccountId)).limit(1);
      const today = businessDate(new Date());
      const entryId = crypto.randomUUID();
      const amount = fromCents(cents);
      const note = `Repaid by ${orElse(input.reference.trim(), 'the staff member')}`.slice(0, 200);
      const registerId = (
        await this.engine.post(
          {
            companyId: ctx.companyId,
            idempotencyKey: `staff_debt:repayment:${entryId}`,
            postingDate: today,
            documentType: 'staff_repayment',
            documentNo: entryId.slice(0, 8).toUpperCase(),
            description: note,
            currency: account?.currency ?? base,
            rate: '1',
            rateSource: 'base',
            lines: [
              { accountId: method.glAccountId, debit: amount, credit: '0', description: note, sourceLedger: 'bank', sourceEntryId: method.bankAccountId },
              { accountId: group.debtorsAccountId, debit: '0', credit: amount, description: note, sourceLedger: 'staff', sourceEntryId: entryId },
            ],
            chainKey: 'general',
            origin: ctx.origin,
            source: { type: 'staff_repayment', id: entryId },
            postedBy: 'engine',
          },
          ENGINE,
          tx,
        )
      ).registerId;
      await tx.insert(bankLedgerEntries).values({ companyId: ctx.companyId, bankAccountId: method.bankAccountId, glAccountId: method.glAccountId, postingDate: today, documentType: 'staff_repayment', documentNo: entryId.slice(0, 8).toUpperCase(), description: note, amount, currency: account?.currency ?? base, registerId, createdBy: ctx.actor.id });
      await tx.insert(staffLedgerEntries).values({ id: entryId, companyId: ctx.companyId, userId: input.userId, postingGroupId: group.id, kind: 'repayment', amount: `-${amount}`, description: note, postingDate: today, sourceType: 'staff_repayment', sourceId: entryId, registerId, createdBy: ctx.actor.id ?? ctx.actor.type });
      return { entryId };
    });
  }

  private async balanceIn(reader: Reader, companyId: string, userId: string): Promise<number> {
    const [row] = await reader.select({ total: sql<string>`coalesce(sum(${staffLedgerEntries.amount}), 0)::text` }).from(staffLedgerEntries).where(and(eq(staffLedgerEntries.companyId, companyId), eq(staffLedgerEntries.userId, userId)));
    return toCents(row?.total ?? '0');
  }

  /** Everyone who owes something, largest debt first, with the group they are in. */
  async balances(companyId: string): Promise<StaffBalance[]> {
    const rows = await this.db
      .select({ userId: staffLedgerEntries.userId, name: users.name, groupCode: staffPostingGroups.code, total: sql<string>`sum(${staffLedgerEntries.amount})::text` })
      .from(staffLedgerEntries)
      .innerJoin(users, eq(users.id, staffLedgerEntries.userId))
      .innerJoin(staffPostingGroups, eq(staffPostingGroups.id, staffLedgerEntries.postingGroupId))
      .where(eq(staffLedgerEntries.companyId, companyId))
      .groupBy(staffLedgerEntries.userId, users.name, staffPostingGroups.code)
      .having(sql`sum(${staffLedgerEntries.amount}) <> 0`);
    return rows.map((r) => ({ userId: r.userId, name: r.name, groupCode: r.groupCode, balance: Number(r.total) })).sort((a, b) => b.balance - a.balance);
  }

  /** One person's entries, newest first. */
  async entries(companyId: string, userId: string): Promise<StaffEntryView[]> {
    const rows = await this.db.select().from(staffLedgerEntries).where(and(eq(staffLedgerEntries.companyId, companyId), eq(staffLedgerEntries.userId, userId))).orderBy(desc(staffLedgerEntries.createdAt)).limit(200);
    return rows.map((r) => ({ id: r.id, kind: r.kind, amount: Number(r.amount), description: r.description, postingDate: r.postingDate, createdAt: r.createdAt.toISOString() }));
  }
}
