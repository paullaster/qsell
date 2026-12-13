import { and, asc, eq, isNull, or, sql } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { stockBinRules, stockLocations } from '@/server/db/drizzle/schema';
import { checkRemovalRule, type RemovalRule, type RemovalRuleInput } from '@/lib/bins-removal-rules';
import type { RemovalMethod } from '@/lib/bins-removal';
import type { DecisionLog } from '@/server/kernel/decision-log/service';
import { StockError } from './errors';
import type { Queryable } from './ledger';

type RuleRow = typeof stockBinRules.$inferSelect;

export interface RemovalRuleView extends RemovalRule {
  state: 'draft' | 'active' | 'retired';
  sequence: number;
  locationId: string | null;
  locationCode: string | null;
  replacesId: string | null;
  version: number;
  publishedAt: string | null;
}

const asRule = (r: RuleRow): RemovalRule => ({
  id: r.id,
  name: r.name,
  conditions: r.conditions,
  method: r.method as RemovalMethod,
  oneLot: (r.target as { oneLot?: unknown }).oneLot === true,
});

/** The active removal rules that apply to a location (those for every location, and its own), in the order they run. */
export async function removalRulesFor(tx: Queryable, companyId: string, locationId: string): Promise<RemovalRule[]> {
  const rows = await tx
    .select()
    .from(stockBinRules)
    .where(
      and(
        eq(stockBinRules.companyId, companyId),
        eq(stockBinRules.kind, 'removal'),
        eq(stockBinRules.state, 'active'),
        or(isNull(stockBinRules.locationId), eq(stockBinRules.locationId, locationId)),
      ),
    )
    .orderBy(asc(stockBinRules.sequence), asc(stockBinRules.createdAt), asc(stockBinRules.id));
  return rows.map(asRule);
}

/** Which stock goes first, as the company's rules, written as data: draft, try, publish, stop. Design: §4.9, §11.1. */
export class RemovalRuleService {
  constructor(
    private readonly db: DrizzleDb,
    private readonly decisionLog: DecisionLog,
  ) {}

  private view(r: RuleRow, locationCode: string | null): RemovalRuleView {
    return {
      ...asRule(r),
      state: r.state as RemovalRuleView['state'],
      sequence: r.sequence,
      locationId: r.locationId,
      locationCode,
      replacesId: r.replacesId,
      version: r.version,
      publishedAt: r.publishedAt?.toISOString() ?? null,
    };
  }

  async list(companyId: string, state: string | null): Promise<RemovalRuleView[]> {
    const rows = await this.db
      .select({ r: stockBinRules, code: sql<string | null>`(SELECT code FROM stock_locations WHERE id = ${stockBinRules.locationId})` })
      .from(stockBinRules)
      .where(
        and(
          eq(stockBinRules.companyId, companyId),
          eq(stockBinRules.kind, 'removal'),
          state === 'draft' || state === 'active' || state === 'retired' ? eq(stockBinRules.state, state) : sql`${stockBinRules.state} <> 'retired'`,
        ),
      )
      .orderBy(asc(stockBinRules.state), asc(stockBinRules.sequence), asc(stockBinRules.id))
      .limit(200);
    return rows.map(({ r, code }) => this.view(r, code));
  }

  private async load(tx: Queryable, companyId: string, id: string): Promise<RuleRow> {
    const [r] = await tx
      .select()
      .from(stockBinRules)
      .where(and(eq(stockBinRules.companyId, companyId), eq(stockBinRules.id, id), eq(stockBinRules.kind, 'removal')))
      .for('update')
      .limit(1);
    if (r === undefined) throw new StockError('That rule could not be found.', 'NOT_FOUND');
    return r;
  }

  async saveDraft(companyId: string, id: string | null, input: RemovalRuleInput, actor: string): Promise<{ id: string }> {
    const checked = checkRemovalRule(input);
    if (!checked.ok) throw new StockError(checked.error, 'BAD_RULE');
    const locationId = typeof input.locationId === 'string' && input.locationId !== '' ? input.locationId : null;
    const r = checked.rule;
    return await this.db.transaction(async (tx) => {
      if (locationId !== null) {
        const [loc] = await tx.select({ id: stockLocations.id }).from(stockLocations).where(and(eq(stockLocations.id, locationId), eq(stockLocations.companyId, companyId))).limit(1);
        if (loc === undefined) throw new StockError('That location could not be found.', 'NOT_FOUND');
      }
      const values = {
        locationId,
        name: r.name,
        sequence: r.sequence,
        conditions: r.conditions as Record<string, unknown>,
        method: r.method,
        target: { oneLot: r.oneLot } as Record<string, unknown>,
      };
      if (id === null) {
        const [made] = await tx.insert(stockBinRules).values({ companyId, kind: 'removal', createdBy: actor, ...values }).returning({ id: stockBinRules.id });
        if (made === undefined) throw new StockError('The rule could not be saved.', 'NOT_SAVED');
        await this.decisionLog.record({ companyId, subject: { type: 'stock_rule', id: made.id }, action: 'stock.removal_rule.drafted', actor: { type: 'user', id: actor }, to: 'draft', inputs: { name: r.name, method: r.method } }, tx);
        return made;
      }
      const current = await this.load(tx, companyId, id);
      if (current.state !== 'draft') throw new StockError('Only a draft can be changed. Copy this rule to a draft, change that, and publish it.', 'NOT_DRAFT');
      await tx.update(stockBinRules).set({ ...values, version: sql`${stockBinRules.version} + 1`, updatedAt: sql`now()` }).where(eq(stockBinRules.id, id));
      return { id };
    });
  }

  async publish(companyId: string, id: string, actor: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      const r = await this.load(tx, companyId, id);
      if (r.state !== 'draft') throw new StockError('Only a draft can be published.', 'NOT_DRAFT');
      if (r.replacesId !== null) {
        await tx
          .update(stockBinRules)
          .set({ state: 'retired', retiredAt: sql`now()`, updatedAt: sql`now()`, version: sql`${stockBinRules.version} + 1` })
          .where(and(eq(stockBinRules.id, r.replacesId), eq(stockBinRules.state, 'active')));
      }
      await tx.update(stockBinRules).set({ state: 'active', publishedBy: actor, publishedAt: sql`now()`, updatedAt: sql`now()`, version: sql`${stockBinRules.version} + 1` }).where(eq(stockBinRules.id, id));
      await this.decisionLog.record({ companyId, subject: { type: 'stock_rule', id }, action: 'stock.removal_rule.published', actor: { type: 'user', id: actor }, from: 'draft', to: 'active', inputs: { name: r.name, method: r.method }, outcome: { replaced: r.replacesId } }, tx);
    });
  }

  async retire(companyId: string, id: string, reason: unknown, actor: string): Promise<void> {
    const why = typeof reason === 'string' ? reason.trim().slice(0, 200) : '';
    if (why === '') throw new StockError('Say why the rule is being stopped.', 'REASON_NEEDED');
    await this.db.transaction(async (tx) => {
      const r = await this.load(tx, companyId, id);
      if (r.state === 'retired') throw new StockError('That rule is already stopped.', 'RETIRED');
      await tx.update(stockBinRules).set({ state: 'retired', retiredAt: sql`now()`, updatedAt: sql`now()`, version: sql`${stockBinRules.version} + 1` }).where(eq(stockBinRules.id, id));
      await this.decisionLog.record({ companyId, subject: { type: 'stock_rule', id }, action: 'stock.removal_rule.retired', actor: { type: 'user', id: actor }, from: r.state, to: 'retired', reason: { text: why }, inputs: { name: r.name } }, tx);
    });
  }

  /** A draft with the same settings as an active or stopped rule, which replaces it when published. */
  async copyToDraft(companyId: string, id: string, actor: string): Promise<{ id: string }> {
    return await this.db.transaction(async (tx) => {
      const r = await this.load(tx, companyId, id);
      if (r.state === 'draft') throw new StockError('That rule is already a draft.', 'IS_DRAFT');
      const [made] = await tx
        .insert(stockBinRules)
        .values({ companyId, kind: 'removal', locationId: r.locationId, name: r.name, sequence: r.sequence, conditions: r.conditions, method: r.method, target: r.target, replacesId: r.state === 'active' ? r.id : null, createdBy: actor })
        .returning({ id: stockBinRules.id });
      if (made === undefined) throw new StockError('The draft could not be made.', 'NOT_SAVED');
      return made;
    });
  }
}
