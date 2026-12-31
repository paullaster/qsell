import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { baseCurrencyOf } from '@/server/domains/currencies/base';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { orderItems, salesReps, vanCommissionRules, vanCommissionSettings, vanCommissions, vanDayOrders } from '@/server/db/drizzle/schema';
import type { Actor } from '@/server/kernel/context';
import type { DecisionLog } from '@/server/kernel/decision-log/service';
import type { ReasonCodes, ReasonInput } from '@/server/kernel/reason-codes/service';
import {
  MAX_STEP_LINES,
  earnedOn,
  readRule,
  ruleFor,
  ruleWords,
  workPeriodProblem,
  type CommissionMethod,
  type CommissionRule,
  type CommissionStatus,
  type StatementLine,
} from '@/lib/van-sales/commission';
import { isId } from '@/lib/van-sales/people';
import { VanSalesError } from './errors';
import type { VanReportService } from './report';

export interface CommissionRuleRow extends CommissionRule {
  id: string;
  repName: string | null;
  words: string;
}

export interface CommissionScreen {
  enabled: boolean;
  version: number;
  updatedBy: string | null;
  updatedAt: string | null;
  rules: CommissionRuleRow[];
}

export interface CommissionLine extends StatementLine {
  dayId: string;
  sales: number;
  strikeRate: number | null;
  base: number;
  bonus: number;
  rule: string;
  paidReference: string | null;
  setAsideReason: string | null;
}

export interface CommissionList {
  lines: CommissionLine[];
  truncated: boolean;
}

export interface WorkResult {
  worked: number;
  amount: number;
  /** Closed days with no rule to pay them by. */
  withoutRule: number;
  /** Closed days that already had their commission. */
  alreadyDone: number;
  truncated: boolean;
}

const n = (v: string | null | undefined): number => Number(v ?? 0);
/** The most lines one list shows; the filters narrow it, and it says when it was cut. */
const LIST_LIMIT = 1000;

/**
 * Commission for reps (docs/architecture/van-sales.md §8): off until switched on; a rule per rep or for everyone; worked out once for each
 * **closed** day from the day's own records; then approved by a person and marked paid with the reference of the payment. The office pays
 * through payroll or M-Pesa as it does for other staff; this records what was earned and what was paid.
 */
export class VanCommissionService {
  constructor(
    private readonly db: DrizzleDb,
    private readonly decisions: DecisionLog,
    private readonly reasons: ReasonCodes,
    private readonly report: VanReportService,
  ) {}

  // ── The switch and the rules ───────────────────────────────────────────

  async screen(companyId: string): Promise<CommissionScreen> {
    const [[settings], rules] = await Promise.all([
      this.db.select().from(vanCommissionSettings).where(eq(vanCommissionSettings.companyId, companyId)).limit(1),
      this.rules(companyId),
    ]);
    return { enabled: settings?.enabled ?? false, version: settings?.version ?? 0, updatedBy: settings?.updatedBy ?? null, updatedAt: settings?.updatedAt.toISOString() ?? null, rules };
  }

  private async rules(companyId: string): Promise<CommissionRuleRow[]> {
    const rows = await this.db
      .select({ r: vanCommissionRules, repName: salesReps.name })
      .from(vanCommissionRules)
      .leftJoin(salesReps, eq(salesReps.id, vanCommissionRules.repId))
      .where(eq(vanCommissionRules.companyId, companyId))
      .orderBy(sql`${vanCommissionRules.repId} IS NOT NULL`, salesReps.name);
    const currency = await baseCurrencyOf(this.db, companyId);
    return rows.map(({ r, repName }) => {
      const rule: CommissionRule = { repId: r.repId, method: r.method as CommissionMethod, rate: n(r.rate), bonusStrikeRate: r.bonusStrikeRate === null ? null : n(r.bonusStrikeRate), bonusAmount: r.bonusAmount === null ? null : n(r.bonusAmount) };
      return { ...rule, id: r.id, repName, words: ruleWords(rule, currency) };
    });
  }

  async setEnabled(companyId: string, actor: Actor, enabled: unknown, expectedVersion: unknown, reason: ReasonInput): Promise<CommissionScreen> {
    if (typeof enabled !== 'boolean') throw new VanSalesError('Say whether commission is on or off.');
    if (typeof expectedVersion !== 'number' || !Number.isInteger(expectedVersion) || expectedVersion < 0) throw new VanSalesError('Reload the page and try again: the version of the setting is missing.');
    const why = await this.reasons.require(companyId, reason, 'van_sales_configuration');
    await this.db.transaction(async (tx) => {
      const [before] = await tx.select().from(vanCommissionSettings).where(eq(vanCommissionSettings.companyId, companyId)).limit(1).for('update');
      if ((before?.version ?? 0) !== expectedVersion) throw new VanSalesError('Someone else changed this while you were looking at it. Reload the page to see the latest and make your change again.');
      const values = { enabled, updatedBy: actor.id ?? 'system', updatedAt: new Date() };
      if (before === undefined) await tx.insert(vanCommissionSettings).values({ companyId, ...values });
      else await tx.update(vanCommissionSettings).set({ ...values, version: before.version + 1 }).where(eq(vanCommissionSettings.companyId, companyId));
      await this.decisions.record({ companyId, actor, subject: { type: 'van_commission_settings', id: companyId }, action: 'van_commission.switched', reason: why, inputs: { enabled: before?.enabled ?? false }, outcome: { enabled } }, tx);
    });
    return await this.screen(companyId);
  }

  /** Sets the rule for a rep, or for everyone when no rep is given; one rule each, so saving again replaces it. */
  async saveRule(companyId: string, actor: Actor, raw: unknown, reason: ReasonInput): Promise<CommissionScreen> {
    const read = readRule(raw);
    if (!read.ok) throw new VanSalesError(read.error);
    const rule = read.rule;
    const why = await this.reasons.require(companyId, reason, 'van_sales_configuration');
    await this.db.transaction(async (tx) => {
      if (rule.repId !== null) {
        if (!isId(rule.repId)) throw new VanSalesError('Choose the rep the rule is for.');
        const [rep] = await tx.select({ id: salesReps.id }).from(salesReps).where(and(eq(salesReps.id, rule.repId), eq(salesReps.companyId, companyId))).limit(1);
        if (rep === undefined) throw new VanSalesError('That rep could not be found.');
      }
      const where = and(eq(vanCommissionRules.companyId, companyId), rule.repId === null ? isNull(vanCommissionRules.repId) : eq(vanCommissionRules.repId, rule.repId));
      const [before] = await tx.select().from(vanCommissionRules).where(where).limit(1).for('update');
      const values = { method: rule.method, rate: String(rule.rate), bonusStrikeRate: rule.bonusStrikeRate === null ? null : rule.bonusStrikeRate.toFixed(2), bonusAmount: rule.bonusAmount === null ? null : rule.bonusAmount.toFixed(2), updatedBy: actor.id ?? 'system', updatedAt: new Date() };
      if (before === undefined) await tx.insert(vanCommissionRules).values({ companyId, repId: rule.repId, ...values });
      else await tx.update(vanCommissionRules).set(values).where(eq(vanCommissionRules.id, before.id));
      await this.decisions.record({ companyId, actor, subject: { type: 'van_commission_rule', id: rule.repId ?? companyId }, action: 'van_commission.rule_saved', reason: why, inputs: before === undefined ? {} : { method: before.method, rate: n(before.rate), bonusStrikeRate: before.bonusStrikeRate, bonusAmount: before.bonusAmount }, outcome: { ...rule } }, tx);
    });
    return await this.screen(companyId);
  }

  async removeRule(companyId: string, actor: Actor, id: unknown, reason: ReasonInput): Promise<CommissionScreen> {
    if (typeof id !== 'string' || !isId(id)) throw new VanSalesError('That rule could not be found.');
    const why = await this.reasons.require(companyId, reason, 'van_sales_configuration');
    await this.db.transaction(async (tx) => {
      const [row] = await tx.delete(vanCommissionRules).where(and(eq(vanCommissionRules.id, id), eq(vanCommissionRules.companyId, companyId))).returning();
      if (row === undefined) throw new VanSalesError('That rule could not be found. It may already have been removed.');
      await this.decisions.record({ companyId, actor, subject: { type: 'van_commission_rule', id: row.repId ?? companyId }, action: 'van_commission.rule_removed', reason: why, inputs: { method: row.method, rate: n(row.rate) }, outcome: {} }, tx);
    });
    return await this.screen(companyId);
  }

  // ── Working out ────────────────────────────────────────────────────────

  /**
   * Works out the commission of every closed day in the period that has none yet. Sending it again changes nothing: a day is worked out once,
   * with the rule of that moment, and a day with no rule is left for when there is one.
   */
  async work(companyId: string, actor: Actor, from: unknown, to: unknown): Promise<WorkResult> {
    if (typeof from !== 'string' || typeof to !== 'string') throw new VanSalesError('Give the first and last day.');
    const problem = workPeriodProblem(from, to);
    if (problem !== null) throw new VanSalesError(problem);
    const [screen, facts] = await Promise.all([this.screen(companyId), this.report.days(companyId, from, to)]);
    if (!screen.enabled) throw new VanSalesError('Commission is switched off. Switch it on before working it out.');
    const closed = facts.days.filter((d) => d.closed);
    if (closed.length === 0) return { worked: 0, amount: 0, withoutRule: 0, alreadyDone: 0, truncated: facts.truncated };
    const ids = closed.map((d) => d.dayId);
    const [have, unitRows] = await Promise.all([
      this.db.select({ dayId: vanCommissions.dayId }).from(vanCommissions).where(inArray(vanCommissions.dayId, ids)),
      this.db
        .select({ dayId: vanDayOrders.dayId, units: sql<string>`COALESCE(SUM(${orderItems.quantity}), 0)` })
        .from(vanDayOrders)
        .innerJoin(orderItems, eq(orderItems.orderId, vanDayOrders.orderId))
        .where(inArray(vanDayOrders.dayId, ids))
        .groupBy(vanDayOrders.dayId),
    ]);
    const done = new Set(have.map((h) => h.dayId));
    const units = new Map(unitRows.map((u) => [u.dayId, n(u.units)]));
    let withoutRule = 0;
    const currency = await baseCurrencyOf(this.db, companyId);
    const values: (typeof vanCommissions.$inferInsert)[] = [];
    for (const d of closed) {
      if (done.has(d.dayId)) continue;
      const rule = ruleFor(screen.rules, d.repId);
      if (rule === null) {
        withoutRule += 1;
        continue;
      }
      const sales = Math.round((d.cashSales + d.creditSales + d.orderValue - d.returns) * 100) / 100;
      const got = earnedOn(rule, { sales, units: units.get(d.dayId) ?? 0, visitsMade: d.visitsMade, visitsWithSale: d.visitsWithSale });
      values.push({
        companyId,
        dayId: d.dayId,
        repId: d.repId,
        dayDate: d.dayDate,
        sales: sales.toFixed(2),
        units: (units.get(d.dayId) ?? 0).toFixed(3),
        visitsMade: d.visitsMade,
        visitsWithSale: d.visitsWithSale,
        strikeRate: got.strikeRate === null ? null : got.strikeRate.toFixed(2),
        ruleWords: ruleWords(rule, currency),
        baseAmount: got.base.toFixed(2),
        bonusAmount: got.bonus.toFixed(2),
        amount: got.amount.toFixed(2),
        createdBy: actor.id ?? 'system',
      });
    }
    // A second person working out the same period at the same moment loses the race on the day's unique key, not on the amounts.
    const inserted = values.length === 0 ? [] : await this.db.insert(vanCommissions).values(values).onConflictDoNothing({ target: vanCommissions.dayId }).returning({ amount: vanCommissions.amount });
    return { worked: inserted.length, amount: Math.round(inserted.reduce((s, r) => s + n(r.amount), 0) * 100) / 100, withoutRule, alreadyDone: done.size, truncated: facts.truncated };
  }

  // ── The statement and its steps ────────────────────────────────────────

  /** The commission lines of a period, newest day first; narrowed to one rep or one stage when asked. */
  async list(companyId: string, filter: { from?: unknown; to?: unknown; repId?: unknown; status?: unknown }): Promise<CommissionList> {
    const conditions = [eq(vanCommissions.companyId, companyId)];
    const date = /^\d{4}-\d{2}-\d{2}$/;
    if (typeof filter.from === 'string' && date.test(filter.from)) conditions.push(sql`${vanCommissions.dayDate} >= ${filter.from}`);
    if (typeof filter.to === 'string' && date.test(filter.to)) conditions.push(sql`${vanCommissions.dayDate} <= ${filter.to}`);
    if (typeof filter.repId === 'string' && isId(filter.repId)) conditions.push(eq(vanCommissions.repId, filter.repId));
    if (typeof filter.status === 'string' && ['earned', 'approved', 'paid', 'set_aside'].includes(filter.status)) conditions.push(eq(vanCommissions.status, filter.status));
    const rows = await this.db
      .select({ c: vanCommissions, repName: salesReps.name })
      .from(vanCommissions)
      .innerJoin(salesReps, eq(salesReps.id, vanCommissions.repId))
      .where(and(...conditions))
      .orderBy(desc(vanCommissions.dayDate), vanCommissions.id)
      .limit(LIST_LIMIT + 1);
    const lines = rows.slice(0, LIST_LIMIT).map(({ c, repName }): CommissionLine => ({
      id: c.id,
      dayId: c.dayId,
      repId: c.repId,
      repName,
      dayDate: c.dayDate,
      amount: n(c.amount),
      status: c.status as CommissionStatus,
      sales: n(c.sales),
      strikeRate: c.strikeRate === null ? null : n(c.strikeRate),
      base: n(c.baseAmount),
      bonus: n(c.bonusAmount),
      rule: c.ruleWords,
      paidReference: c.paidReference,
      setAsideReason: c.setAsideReason,
    }));
    return { lines, truncated: rows.length > LIST_LIMIT };
  }

  private idsOf(raw: unknown): string[] {
    if (!Array.isArray(raw) || raw.length === 0) throw new VanSalesError('Choose the days to do this for.');
    if (raw.length > MAX_STEP_LINES) throw new VanSalesError(`Do this for up to ${String(MAX_STEP_LINES)} days at a time.`);
    const ids = [...new Set(raw)];
    if (!ids.every((i): i is string => typeof i === 'string' && isId(i))) throw new VanSalesError('Some of the chosen days could not be found.');
    return ids;
  }

  /** Moves lines from one stage to the next, all or none: a line that is no longer in the stage it was chosen in stops the whole step. */
  private async step(companyId: string, ids: string[], from: CommissionStatus, set: Record<string, unknown>): Promise<number> {
    return await this.db.transaction(async (tx) => {
      const moved = await tx.update(vanCommissions).set(set).where(and(eq(vanCommissions.companyId, companyId), inArray(vanCommissions.id, ids), eq(vanCommissions.status, from))).returning({ id: vanCommissions.id });
      if (moved.length !== ids.length) throw new VanSalesError('Some of the chosen days are no longer where they were, perhaps because someone else just dealt with them. Reload the list and choose again.');
      return moved.length;
    });
  }

  async approve(companyId: string, actor: Actor, raw: unknown): Promise<number> {
    return await this.step(companyId, this.idsOf(raw), 'earned', { status: 'approved', approvedBy: actor.id ?? 'system', approvedAt: new Date() });
  }

  /** Records that the chosen approved days were paid, with the reference of the payment (an M-Pesa code or a payroll number). */
  async markPaid(companyId: string, actor: Actor, raw: unknown, reference: unknown): Promise<number> {
    const ids = this.idsOf(raw);
    const ref = typeof reference === 'string' ? reference.trim() : '';
    if (ref === '') throw new VanSalesError('Give the reference of the payment, such as the M-Pesa code or the payroll number.');
    if (ref.length > 80) throw new VanSalesError('The reference is too long. Use up to 80 characters.');
    const reps = await this.db.selectDistinct({ repId: vanCommissions.repId }).from(vanCommissions).where(and(eq(vanCommissions.companyId, companyId), inArray(vanCommissions.id, ids)));
    if (reps.length > 1) throw new VanSalesError('Mark one rep\'s days paid at a time, with the reference of that payment.');
    return await this.step(companyId, ids, 'approved', { status: 'paid', paidBy: actor.id ?? 'system', paidAt: new Date(), paidReference: ref });
  }

  /** Leaves one earned or approved day out, with a reason that is kept; it is not worked out again. */
  async setAside(companyId: string, actor: Actor, id: unknown, reason: unknown): Promise<void> {
    if (typeof id !== 'string' || !isId(id)) throw new VanSalesError('That day could not be found.');
    const why = typeof reason === 'string' ? reason.trim() : '';
    if (why === '') throw new VanSalesError('Say why this day is being set aside.');
    await this.db.transaction(async (tx) => {
      const moved = await tx
        .update(vanCommissions)
        .set({ status: 'set_aside', setAsideBy: actor.id ?? 'system', setAsideAt: new Date(), setAsideReason: why })
        .where(and(eq(vanCommissions.companyId, companyId), eq(vanCommissions.id, id), inArray(vanCommissions.status, ['earned', 'approved'])))
        .returning({ id: vanCommissions.id });
      if (moved.length === 0) throw new VanSalesError('That day could not be set aside. It may already be paid or set aside.');
    });
  }
}
