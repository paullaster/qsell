import { and, asc, desc, eq, inArray, isNull, lte, ne, sql } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import {
  bankAccounts,
  customerLedgerEntries,
  customerPostingGroups,
  customers,
  financeSettings,
  paymentMethods,
  postingGroupAssignments,
  productPostingGroups,
  products,
  staffAccounts,
  staffLedgerEntries,
  users,
  vendorLedgerEntries,
  vendorPostingGroups,
  vendors,
  type PostingGroupKind,
} from '@/server/db/drizzle/schema';
import { businessDate } from '@/server/kernel/numbering/business-date';
import { isPostingGroupKind } from '@/lib/posting-groups';
import { FinanceError, type FinanceContext } from '../errors';
import { SettingsError } from '@/server/domains/settings/errors';
import type { StaffDebtorService } from '../receivables/staff-debtor-service';
import type { ItemPostingGroupService } from '@/server/domains/item-card/posting-group';
import type { BankGroupService } from './bank-groups';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface GroupOption {
  /** What names the group in an assignment: its code for a customer, its id for the others. */
  key: string;
  code: string;
  name: string;
  isDefault: boolean;
  /** Who is in it by choice; whoever was never given a group is in the default one. */
  members: number;
}

export interface AssignmentView {
  id: string;
  kind: PostingGroupKind;
  entityId: string;
  entityName: string;
  groupName: string;
  effectiveFrom: string;
  /** Carried out: the group postings use is now this one. */
  applied: boolean;
  /** Why a change that has reached its date has not been carried out yet. */
  waiting: string | null;
  by: string;
  at: string;
}

export interface AssignInput {
  kind: unknown;
  entityId: unknown;
  /** Empty: back to the default group. */
  groupKey: unknown;
  effectiveFrom: unknown;
  reason?: unknown;
}

interface Adapter {
  groups(companyId: string): Promise<GroupOption[]>;
  currentKey(companyId: string, entityId: string): Promise<string | null | undefined>;
  names(companyId: string, ids: string[]): Promise<Map<string, string>>;
  /** Why this one cannot change group now (money open under the old group, stock in the books); null when it can. */
  held(companyId: string, entityId: string): Promise<string | null>;
  apply(ctx: FinanceContext, entityId: string, key: string | null): Promise<void>;
}

const sum = (rows: { n: string }[]): number => Number(rows[0]?.n ?? 0);

/**
 * Who is in which posting group, and when that changes. A group decides which ledger accounts a customer, vendor, item or staff member posts to, so a
 * change is made as a new dated row, never an edit, and takes effect on its date (at once when it is today); anything posted before keeps the accounts it
 * posted to. A customer, vendor or staff member with money open under the old group cannot move: the control account would no longer match what is owed
 * (an item's own rules for stock in the books apply). A date in the past is refused, because it would not change what was already posted.
 */
export class PostingGroupService {
  private readonly adapters: Record<PostingGroupKind, Adapter>;
  private readonly bank: BankGroupService;

  constructor(
    private readonly db: DrizzleDb,
    deps: { staff: StaffDebtorService; items: ItemPostingGroupService; bank: BankGroupService },
  ) {
    this.bank = deps.bank;
    const bankOptions = async (companyId: string, by: 'bank' | 'method'): Promise<GroupOption[]> => {
      const rows = await deps.bank.list(companyId);
      return rows.map((g) => ({ key: g.id, code: g.code, name: g.name, isDefault: g.isDefault, members: by === 'bank' ? g.bankAccounts : g.methods }));
    };
    this.adapters = {
      customer: {
        groups: async (companyId) => {
          const [fs] = await db.select({ g: financeSettings.defaultCustomerGroup }).from(financeSettings).where(eq(financeSettings.companyId, companyId));
          const rows = await db.select().from(customerPostingGroups).where(eq(customerPostingGroups.companyId, companyId)).orderBy(asc(customerPostingGroups.code));
          const counts = await db.select({ code: customers.postingGroupCode, n: sql<string>`count(*)::text` }).from(customers).where(and(eq(customers.companyId, companyId), sql`${customers.postingGroupCode} IS NOT NULL`)).groupBy(customers.postingGroupCode);
          return rows.map((r) => ({ key: r.code, code: r.code, name: r.name, isDefault: r.code === fs?.g, members: Number(counts.find((c) => c.code === r.code)?.n ?? 0) }));
        },
        currentKey: async (companyId, id) => (await db.select({ g: customers.postingGroupCode }).from(customers).where(and(eq(customers.id, id), eq(customers.companyId, companyId))).limit(1))[0]?.g,
        names: async (companyId, ids) => new Map((await db.select({ id: customers.id, name: customers.name }).from(customers).where(and(eq(customers.companyId, companyId), inArray(customers.id, ids)))).map((r) => [r.id, r.name])),
        held: async (companyId, id) => {
          const open = sum(await db.select({ n: sql<string>`count(*)::text` }).from(customerLedgerEntries).where(and(eq(customerLedgerEntries.companyId, companyId), eq(customerLedgerEntries.customerId, id), ne(customerLedgerEntries.remainingAmount, '0'))));
          return open > 0 ? 'This customer has money open on their account. Settle it first: it is held under the old group, and a new group would split what is owed between two control accounts.' : null;
        },
        apply: async (ctx, id, key) => {
          await db.update(customers).set({ postingGroupCode: key }).where(and(eq(customers.id, id), eq(customers.companyId, ctx.companyId)));
        },
      },
      vendor: {
        groups: async (companyId) => {
          const rows = await db.select().from(vendorPostingGroups).where(eq(vendorPostingGroups.companyId, companyId)).orderBy(asc(vendorPostingGroups.code));
          const counts = await db.select({ id: vendors.postingGroupId, n: sql<string>`count(*)::text` }).from(vendors).where(and(eq(vendors.companyId, companyId), sql`${vendors.postingGroupId} IS NOT NULL`)).groupBy(vendors.postingGroupId);
          return rows.map((r, i) => ({ key: r.id, code: r.code, name: r.name, isDefault: i === 0 && rows.length === 1, members: Number(counts.find((c) => c.id === r.id)?.n ?? 0) }));
        },
        currentKey: async (companyId, id) => (await db.select({ g: vendors.postingGroupId }).from(vendors).where(and(eq(vendors.id, id), eq(vendors.companyId, companyId))).limit(1))[0]?.g,
        names: async (companyId, ids) => new Map((await db.select({ id: vendors.id, name: vendors.legalName }).from(vendors).where(and(eq(vendors.companyId, companyId), inArray(vendors.id, ids)))).map((r) => [r.id, r.name])),
        held: async (companyId, id) => {
          const open = sum(await db.select({ n: sql<string>`count(*)::text` }).from(vendorLedgerEntries).where(and(eq(vendorLedgerEntries.companyId, companyId), eq(vendorLedgerEntries.vendorId, id), ne(vendorLedgerEntries.remainingAmount, '0'))));
          return open > 0 ? 'This vendor has money open on their account. Settle it first: it is held under the old group, and a new group would split what is owed between two control accounts.' : null;
        },
        apply: async (ctx, id, key) => {
          if (key === null) throw new FinanceError('VENDOR_GROUP_REQUIRED', 'A vendor always has a posting group. Choose one.');
          await db.update(vendors).set({ postingGroupId: key }).where(and(eq(vendors.id, id), eq(vendors.companyId, ctx.companyId)));
        },
      },
      item: {
        groups: async (companyId) => {
          const [fs] = await db.select({ g: financeSettings.defaultProductGroup }).from(financeSettings).where(eq(financeSettings.companyId, companyId));
          const rows = await db.select().from(productPostingGroups).where(eq(productPostingGroups.companyId, companyId)).orderBy(asc(productPostingGroups.code));
          const counts = await db.select({ id: products.productPostingGroupId, n: sql<string>`count(*)::text` }).from(products).where(and(sql`${products.productPostingGroupId} IS NOT NULL`, isNull(products.deletedAt))).groupBy(products.productPostingGroupId);
          return rows.map((r) => ({ key: r.id, code: r.code, name: r.name, isDefault: r.code === fs?.g, members: Number(counts.find((c) => c.id === r.id)?.n ?? 0) }));
        },
        currentKey: async (_companyId, id) => (await db.select({ g: products.productPostingGroupId }).from(products).where(and(eq(products.id, id), isNull(products.deletedAt))).limit(1))[0]?.g,
        names: async (_companyId, ids) => new Map((await db.select({ id: products.id, name: products.name }).from(products).where(inArray(products.id, ids))).map((r) => [r.id, r.name])),
        held: async (companyId, id) => (await deps.items.view(companyId, id)).lockedBecause,
        apply: async (ctx, id, key) => {
          // The item's own rules (accounts the group still lacks, stock in the books) refuse in their own words; they are passed on as they are.
          await deps.items.set(ctx.companyId, id, key, ctx.actor.id ?? 'system').catch((error: unknown) => {
            throw error instanceof SettingsError ? new FinanceError('ITEM_GROUP', error.message) : error;
          });
        },
      },
      bank_account: {
        groups: async (companyId) => await bankOptions(companyId, 'bank'),
        currentKey: async (companyId, id) => (await db.select({ g: bankAccounts.postingGroupId }).from(bankAccounts).where(and(eq(bankAccounts.id, id), eq(bankAccounts.companyId, companyId))).limit(1))[0]?.g,
        names: async (companyId, ids) => new Map((await db.select({ id: bankAccounts.id, code: bankAccounts.code, name: bankAccounts.name }).from(bankAccounts).where(and(eq(bankAccounts.companyId, companyId), inArray(bankAccounts.id, ids)))).map((r) => [r.id, `${r.code} ${r.name}`])),
        // Entries already posted keep the account they were posted to, so nothing holds a bank account back.
        held: () => Promise.resolve(null),
        apply: async (ctx, id, key) => {
          await db.update(bankAccounts).set({ postingGroupId: key, updatedAt: new Date() }).where(and(eq(bankAccounts.id, id), eq(bankAccounts.companyId, ctx.companyId)));
          await deps.bank.sync(db, ctx.companyId);
        },
      },
      payment_method: {
        groups: async (companyId) => await bankOptions(companyId, 'method'),
        currentKey: async (companyId, id) => (await db.select({ g: paymentMethods.postingGroupId }).from(paymentMethods).where(and(eq(paymentMethods.id, id), eq(paymentMethods.companyId, companyId))).limit(1))[0]?.g,
        names: async (companyId, ids) => new Map((await db.select({ id: paymentMethods.id, name: paymentMethods.name }).from(paymentMethods).where(and(eq(paymentMethods.companyId, companyId), inArray(paymentMethods.id, ids)))).map((r) => [r.id, r.name])),
        held: () => Promise.resolve(null),
        apply: async (ctx, id, key) => {
          await db.update(paymentMethods).set({ postingGroupId: key }).where(and(eq(paymentMethods.id, id), eq(paymentMethods.companyId, ctx.companyId)));
          await deps.bank.sync(db, ctx.companyId);
        },
      },
      staff: {
        groups: async (companyId) => {
          const rows = await deps.staff.groups(companyId);
          const counts = await db.select({ id: staffAccounts.postingGroupId, n: sql<string>`count(*)::text` }).from(staffAccounts).where(eq(staffAccounts.companyId, companyId)).groupBy(staffAccounts.postingGroupId);
          return rows.map((r) => ({ key: r.id, code: r.code, name: r.name, isDefault: r.isDefault, members: Number(counts.find((c) => c.id === r.id)?.n ?? 0) }));
        },
        currentKey: async (companyId, id) => (await db.select({ g: staffAccounts.postingGroupId }).from(staffAccounts).where(and(eq(staffAccounts.companyId, companyId), eq(staffAccounts.userId, id))).limit(1))[0]?.g,
        names: async (_companyId, ids) => new Map((await db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, ids))).map((r) => [r.id, r.name])),
        held: async (companyId, id) => {
          const [row] = await db.select({ n: sql<string>`COALESCE(SUM(${staffLedgerEntries.amount}), 0)::text` }).from(staffLedgerEntries).where(and(eq(staffLedgerEntries.companyId, companyId), eq(staffLedgerEntries.userId, id)));
          return Number(row?.n ?? 0) !== 0 ? 'This person owes money to the company. Settle it first: it is held under the old group, and a new group would split it between two control accounts.' : null;
        },
        apply: async (ctx, id, key) => await deps.staff.assign(ctx, id, key),
      },
    };
  }

  private kindOf(raw: unknown): PostingGroupKind {
    if (!isPostingGroupKind(raw)) throw new FinanceError('KIND', 'Choose what the group is for.');
    return raw;
  }

  /** The groups of one kind, with how many are in each. */
  async groups(companyId: string, kind: PostingGroupKind): Promise<GroupOption[]> {
    return await this.adapters[kind].groups(companyId);
  }

  /** The group this one is in now: its key and name, or the default group's when none was chosen. */
  async currentOf(companyId: string, kind: PostingGroupKind, entityId: string): Promise<{ key: string | null; name: string; isDefault: boolean } | null> {
    const adapter = this.adapters[kind];
    if (entityId === '' || (kind !== 'item' && !UUID.test(entityId))) return null;
    if (!(await adapter.names(companyId, [entityId])).has(entityId)) return null;
    const [key, groups] = await Promise.all([adapter.currentKey(companyId, entityId), adapter.groups(companyId)]);
    const chosen = key === null || key === undefined ? undefined : groups.find((g) => g.key === key);
    const shown = chosen ?? groups.find((g) => g.isDefault);
    return { key: chosen?.key ?? null, name: shown?.name ?? 'The default group', isDefault: chosen === undefined };
  }

  /** Changes planned or made, newest first. */
  async recent(companyId: string, kind: PostingGroupKind, entityId?: string, limit = 40): Promise<AssignmentView[]> {
    const rows = await this.db
      .select()
      .from(postingGroupAssignments)
      .where(and(eq(postingGroupAssignments.companyId, companyId), eq(postingGroupAssignments.kind, kind), entityId === undefined ? undefined : eq(postingGroupAssignments.entityId, entityId)))
      .orderBy(desc(postingGroupAssignments.effectiveFrom), desc(postingGroupAssignments.createdAt))
      .limit(limit);
    if (rows.length === 0) return [];
    const adapter = this.adapters[kind];
    const [names, groups, authors] = await Promise.all([adapter.names(companyId, [...new Set(rows.map((r) => r.entityId))]), adapter.groups(companyId), this.db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, [...new Set(rows.map((r) => r.createdBy))].filter((id) => UUID.test(id))))]);
    const today = businessDate();
    const out: AssignmentView[] = [];
    for (const r of rows) {
      const waiting = r.appliedAt === null && r.effectiveFrom <= today ? await adapter.held(companyId, r.entityId) : null;
      out.push({
        id: r.id,
        kind,
        entityId: r.entityId,
        entityName: names.get(r.entityId) ?? r.entityId,
        groupName: r.groupKey === null ? 'The default group' : (groups.find((g) => g.key === r.groupKey)?.name ?? r.groupKey),
        effectiveFrom: r.effectiveFrom,
        applied: r.appliedAt !== null,
        waiting,
        by: authors.find((a) => a.id === r.createdBy)?.name ?? '',
        at: r.createdAt.toISOString(),
      });
    }
    return out;
  }

  /**
   * Puts one customer, vendor, item or staff member in a group from a date. Today carries it out at once; a later date is kept and carried out
   * when it arrives. Refused: a date in the past, a group that is not this company's, no change, and anything held under the old group.
   */
  async assign(ctx: FinanceContext, input: AssignInput): Promise<{ appliedNow: boolean }> {
    const kind = this.kindOf(input.kind);
    const adapter = this.adapters[kind];
    const entityId = typeof input.entityId === 'string' ? input.entityId : '';
    if (entityId === '' || (kind !== 'item' && !UUID.test(entityId))) throw new FinanceError('NOT_FOUND', 'Choose who this is for.');
    const effectiveFrom = typeof input.effectiveFrom === 'string' ? input.effectiveFrom : '';
    if (!DATE.test(effectiveFrom) || Number.isNaN(Date.parse(`${effectiveFrom}T00:00:00Z`))) throw new FinanceError('DATE_INVALID', 'Give the date the change takes effect.');
    const today = businessDate();
    if (effectiveFrom < today) throw new FinanceError('DATE_PAST', 'A change cannot start in the past: what was posted before keeps the accounts it was posted to. Choose today or a later date.');
    const groupKey = input.groupKey === null || input.groupKey === undefined || input.groupKey === '' ? null : input.groupKey;
    if (groupKey !== null && typeof groupKey !== 'string') throw new FinanceError('NOT_FOUND', 'That posting group could not be found.');
    if (kind === 'vendor' && groupKey === null) throw new FinanceError('VENDOR_GROUP_REQUIRED', 'A vendor always has a posting group. Choose one.');
    const [names, groups] = await Promise.all([adapter.names(ctx.companyId, [entityId]), adapter.groups(ctx.companyId)]);
    if (!names.has(entityId)) throw new FinanceError('NOT_FOUND', 'That could not be found.');
    if (groupKey !== null && !groups.some((g) => g.key === groupKey)) throw new FinanceError('NOT_FOUND', 'That posting group could not be found.');
    const reason = typeof input.reason === 'string' && input.reason.trim() !== '' ? input.reason.trim().slice(0, 200) : null;

    const [same] = await this.db.select({ id: postingGroupAssignments.id }).from(postingGroupAssignments).where(and(eq(postingGroupAssignments.companyId, ctx.companyId), eq(postingGroupAssignments.kind, kind), eq(postingGroupAssignments.entityId, entityId), eq(postingGroupAssignments.effectiveFrom, effectiveFrom))).limit(1);
    if (same !== undefined) throw new FinanceError('DATE_TAKEN', 'A change is already planned for that date. Choose another date.');

    const now = effectiveFrom === today;
    if (now) {
      const current = (await adapter.currentKey(ctx.companyId, entityId)) ?? null;
      if (current === groupKey) throw new FinanceError('NO_CHANGE', 'It is already in that group.');
      const held = await adapter.held(ctx.companyId, entityId);
      if (held !== null) throw new FinanceError('HELD', held);
      await adapter.apply(ctx, entityId, groupKey);
    }
    await this.db.insert(postingGroupAssignments).values({ companyId: ctx.companyId, kind, entityId, groupKey, effectiveFrom, appliedAt: now ? new Date() : null, reason, createdBy: ctx.actor.id ?? 'system' });
    return { appliedNow: now };
  }

  /**
   * Carries out the changes that have reached their date, oldest first, so the latest one stands. A change held for money open under the old group
   * waits and is tried again. Safe to run as often as wanted.
   */
  async applyDue(companyId?: string): Promise<number> {
    const today = businessDate();
    const bankChanges = await this.bank.applyDue(companyId);
    const due = await this.db
      .select()
      .from(postingGroupAssignments)
      .where(and(isNull(postingGroupAssignments.appliedAt), lte(postingGroupAssignments.effectiveFrom, today), companyId === undefined ? undefined : eq(postingGroupAssignments.companyId, companyId)))
      .orderBy(asc(postingGroupAssignments.effectiveFrom), asc(postingGroupAssignments.createdAt))
      .limit(500);
    let done = bankChanges;
    for (const row of due) {
      const adapter = this.adapters[row.kind];
      const ctx: FinanceContext = { companyId: row.companyId, actor: { type: 'user', id: row.createdBy }, origin: { surface: 'posting_groups', action: 'apply_due' } };
      try {
        if ((await adapter.held(row.companyId, row.entityId)) !== null) continue;
        await adapter.apply(ctx, row.entityId, row.groupKey);
        await this.db.update(postingGroupAssignments).set({ appliedAt: new Date() }).where(and(eq(postingGroupAssignments.id, row.id), isNull(postingGroupAssignments.appliedAt)));
        done += 1;
      } catch (error) {
        console.error('[posting groups] a change could not be carried out', row.id, error);
      }
    }
    return done;
  }

}
