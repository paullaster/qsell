import { and, asc, desc, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import {
  products,
  stockBinAssignments,
  stockBinBalances,
  stockBinRules,
  stockBins,
  stockBinTypes,
  stockLots,
  type StockBinTypeRow,
} from '@/server/db/drizzle/schema';
import {
  isBinRole,
  isMixingRule,
  isStorageClass,
  type BinRole,
  type MixingRule,
  type StorageClass,
} from '@/lib/bins';
import {
  DEFAULT_PUTAWAY_RULES,
  DOCUMENT_KINDS,
  checkPutawayRule,
  isPutawayMethod,
  isTieBreak,
  suggestPutaway,
  type DocumentKind,
  type PutawayBin,
  type PutawayProduct,
  type PutawayResult,
  type PutawayRule,
  type PutawayRuleInput,
} from '@/lib/bins-putaway';
import type { StockMovementType } from '@/lib/stock';
import type { DecisionLog } from '@/server/kernel/decision-log/service';
import { StockError } from './errors';
import type { Queryable } from './ledger';

/** Bins read for a suggestion besides the ones that matter to the product: the best-ranked that could take stock. */
const GENERAL_CANDIDATES = 400;
const PREFIX_CANDIDATES = 200;

type RuleRow = typeof stockBinRules.$inferSelect;

/** What kind of arrival a stock movement is, as the rules know it. */
export const documentKindOf = (type: StockMovementType): DocumentKind => {
  if (type === 'receipt') return 'purchase_receipt';
  if (type === 'sale_return') return 'customer_return';
  if (type === 'transfer_in') return 'transfer_in';
  if (type === 'count_variance') return 'count';
  return 'other';
};

const asRule = (r: RuleRow): PutawayRule => {
  const c = r.conditions as PutawayRule['conditions'];
  const t = r.target as PutawayRule['target'];
  return {
    id: r.id,
    name: r.name,
    conditions: c,
    method: isPutawayMethod(r.method) ? r.method : 'empty_bin',
    target: t,
    tieBreaks: r.tieBreaks.filter(isTieBreak),
    constraints: {
      respectCapacity: r.respectCapacity,
      respectClass: r.respectClass,
      respectMixing: r.respectMixing,
    },
  };
};

/**
 * The active put-away rules that apply to a location (those for every location, and its own), in the order they run, with one
 * draft added in its place when a rule is being tried before it is published.
 */
export async function putawayRulesFor(
  tx: Queryable,
  companyId: string,
  locationId: string,
  tryDraftId: string | null = null,
): Promise<PutawayRule[]> {
  const rows = await tx
    .select()
    .from(stockBinRules)
    .where(
      and(
        eq(stockBinRules.companyId, companyId),
        eq(stockBinRules.kind, 'put_away'),
        or(isNull(stockBinRules.locationId), eq(stockBinRules.locationId, locationId)),
        tryDraftId === null
          ? eq(stockBinRules.state, 'active')
          : or(eq(stockBinRules.state, 'active'), eq(stockBinRules.id, tryDraftId)),
      ),
    )
    .orderBy(asc(stockBinRules.sequence), asc(stockBinRules.createdAt), asc(stockBinRules.id));
  // A draft that replaces an active rule stands in its place while it is tried.
  const replaced = new Set(
    rows.filter((r) => r.id === tryDraftId && r.replacesId !== null).map((r) => r.replacesId),
  );
  return rows.filter((r) => !replaced.has(r.id)).map(asRule);
}

export interface SuggestInput {
  companyId: string;
  locationId: string;
  productId: string;
  lotId: string | null;
  quantity: number;
  documentKind: DocumentKind;
}

/**
 * Where arriving stock would go under these rules. Reads only what the rules can use: the bins that hold the product, the product's
 * own bins, bins the rules name, and the best-ranked bins with room, so a location of twenty thousand bins is not read whole.
 */
export async function suggestPutawayIn(
  tx: Queryable,
  input: SuggestInput,
  rules: readonly PutawayRule[],
): Promise<PutawayResult & { product: PutawayProduct }> {
  const [p] = await tx
    .select({
      id: products.id,
      storageClass: products.storageClass,
      velocity: products.velocityClass,
      tracking: products.tracking,
    })
    .from(products)
    .where(eq(products.id, input.productId))
    .limit(1);
  if (p === undefined) throw new StockError('That product could not be found.', 'NOT_FOUND');
  const product: PutawayProduct = {
    id: p.id,
    storageClass: isStorageClass(p.storageClass) ? p.storageClass : null,
    velocity: p.velocity === 'A' || p.velocity === 'B' || p.velocity === 'C' ? p.velocity : null,
    tracksLots: p.tracking !== 'none',
  };

  const assigned = await tx
    .select({
      binId: stockBinAssignments.binId,
      role: stockBinAssignments.role,
      max: stockBinAssignments.maxQuantity,
    })
    .from(stockBinAssignments)
    .where(
      and(
        eq(stockBinAssignments.locationId, input.locationId),
        eq(stockBinAssignments.productId, input.productId),
      ),
    );
  const holding = await tx
    .select({ binId: stockBinBalances.binId })
    .from(stockBinBalances)
    .where(
      and(
        eq(stockBinBalances.locationId, input.locationId),
        eq(stockBinBalances.productId, input.productId),
        sql`${stockBinBalances.onHand} > 0`,
      ),
    )
    .limit(GENERAL_CANDIDATES);
  const named = rules.flatMap((r) => r.target.binIds ?? []);
  const must = [
    ...new Set([...assigned.map((a) => a.binId), ...holding.map((h) => h.binId), ...named]),
  ];

  const eligible = and(
    eq(stockBins.locationId, input.locationId),
    eq(stockBins.isLeaf, true),
    eq(stockBins.isActive, true),
    eq(stockBins.isSystem, false),
    eq(stockBins.blockInbound, false),
    product.storageClass === null ? undefined : eq(stockBins.storageClass, product.storageClass),
  );
  const general = await tx
    .select({ id: stockBins.id })
    .from(stockBins)
    .innerJoin(stockBinTypes, eq(stockBinTypes.id, stockBins.binTypeId))
    .where(and(eligible, eq(stockBinTypes.allowsPutaway, true)))
    .orderBy(
      desc(stockBins.ranking),
      sql`${stockBins.pickSequence} nulls last`,
      asc(stockBins.fullCode),
    )
    .limit(GENERAL_CANDIDATES);
  const ids = new Set<string>([...must, ...general.map((g) => g.id)]);
  for (const prefix of new Set(
    rules.flatMap((r) => (r.target.pathPrefix === undefined ? [] : [r.target.pathPrefix])),
  )) {
    const more = await tx
      .select({ id: stockBins.id })
      .from(stockBins)
      .innerJoin(stockBinTypes, eq(stockBinTypes.id, stockBins.binTypeId))
      .where(
        and(
          eligible,
          eq(stockBinTypes.allowsPutaway, true),
          sql`(${stockBins.path} = ${prefix} OR (${stockBins.path} >= ${`${prefix}/`} AND ${stockBins.path} < ${`${prefix}0`}))`,
        ),
      )
      .orderBy(
        desc(stockBins.ranking),
        sql`${stockBins.pickSequence} nulls last`,
        asc(stockBins.fullCode),
      )
      .limit(PREFIX_CANDIDATES);
    for (const m of more) ids.add(m.id);
  }
  if (ids.size === 0) return { parts: [], unplaced: input.quantity, trace: [], product };

  const rows = await tx
    .select({ b: stockBins, t: stockBinTypes })
    .from(stockBins)
    .innerJoin(stockBinTypes, eq(stockBinTypes.id, stockBins.binTypeId))
    .where(inArray(stockBins.id, [...ids]));
  const contents = await tx
    .select({
      binId: stockBinBalances.binId,
      productId: stockBinBalances.productId,
      lotId: stockBinBalances.lotId,
      quantity: stockBinBalances.onHand,
    })
    .from(stockBinBalances)
    .where(and(inArray(stockBinBalances.binId, [...ids]), sql`${stockBinBalances.onHand} > 0`));
  const bins: PutawayBin[] = rows.map(
    ({ b, t }: { b: typeof stockBins.$inferSelect; t: StockBinTypeRow }) => {
      const mine = contents.filter((c) => c.binId === b.id);
      const mixing: MixingRule = [b.mixing, t.defaultMixing].find(isMixingRule) ?? 'any';
      const role: BinRole = isBinRole(t.role) ? t.role : 'storage';
      const storageClass: StorageClass = isStorageClass(b.storageClass)
        ? b.storageClass
        : 'ambient';
      return {
        id: b.id,
        fullCode: b.fullCode,
        path: b.path,
        pickSequence: b.pickSequence,
        ranking: b.ranking,
        isSystem: b.isSystem,
        role,
        storageClass,
        mixing,
        allowsPutaway: t.allowsPutaway,
        blockInbound: b.blockInbound,
        capacityUnits: b.capacityUnits,
        usedUnits: mine.reduce((n, c) => n + c.quantity, 0),
        contents: mine.map((c) => ({
          productId: c.productId,
          lotId: c.lotId,
          quantity: c.quantity,
        })),
      };
    },
  );
  const faceRow = assigned.find((a) => a.role === 'pick_face');
  const face =
    faceRow === undefined || faceRow.max === null
      ? null
      : {
          binId: faceRow.binId,
          max: faceRow.max,
          current: contents
            .filter((c) => c.binId === faceRow.binId && c.productId === input.productId)
            .reduce((n, c) => n + c.quantity, 0),
        };
  const result = suggestPutaway(
    {
      product,
      lotId: input.lotId,
      quantity: input.quantity,
      documentKind: input.documentKind,
      pickFace: face,
      defaultBinId: assigned.find((a) => a.role === 'default')?.binId ?? null,
      preferredBinId: assigned.find((a) => a.role === 'preferred')?.binId ?? null,
    },
    bins,
    rules,
  );
  return { ...result, product };
}

export interface RuleView extends PutawayRule {
  state: 'draft' | 'active' | 'retired';
  sequence: number;
  locationId: string | null;
  locationCode: string | null;
  constraintReason: string | null;
  replacesId: string | null;
  version: number;
  publishedAt: string | null;
}

/** Writing, publishing and retiring put-away rules. Only a draft can be edited; every step is in the decision log. */
export class PutawayRuleService {
  constructor(
    private readonly db: DrizzleDb,
    private readonly decisionLog: DecisionLog,
  ) {}

  private view(r: RuleRow, locationCode: string | null): RuleView {
    return {
      ...asRule(r),
      state: r.state as RuleView['state'],
      sequence: r.sequence,
      locationId: r.locationId,
      locationCode,
      constraintReason: r.constraintReason,
      replacesId: r.replacesId,
      version: r.version,
      publishedAt: r.publishedAt?.toISOString() ?? null,
    };
  }

  async list(
    companyId: string,
    locationId: string | null,
    state: string | null,
  ): Promise<RuleView[]> {
    const rows = await this.db
      .select({
        r: stockBinRules,
        code: sql<
          string | null
        >`(SELECT code FROM stock_locations WHERE id = ${stockBinRules.locationId})`,
      })
      .from(stockBinRules)
      .where(
        and(
          eq(stockBinRules.companyId, companyId),
          eq(stockBinRules.kind, 'put_away'),
          locationId === null
            ? undefined
            : or(isNull(stockBinRules.locationId), eq(stockBinRules.locationId, locationId)),
          state === 'draft' || state === 'active' || state === 'retired'
            ? eq(stockBinRules.state, state)
            : sql`${stockBinRules.state} <> 'retired'`,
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
      .where(
        and(
          eq(stockBinRules.companyId, companyId),
          eq(stockBinRules.id, id),
          eq(stockBinRules.kind, 'put_away'),
        ),
      )
      .for('update')
      .limit(1);
    if (r === undefined) throw new StockError('That rule could not be found.', 'NOT_FOUND');
    return r;
  }

  private async checkPlaces(
    tx: Queryable,
    companyId: string,
    locationId: string | null,
    rule: ReturnType<typeof checkPutawayRule>,
  ): Promise<void> {
    if (!rule.ok) throw new StockError(rule.error, 'BAD_RULE');
    if (locationId !== null) {
      const [l] = await tx.execute<{ id: string }>(
        sql`SELECT id FROM stock_locations WHERE id = ${locationId}::uuid AND company_id = ${companyId}::uuid`,
      );
      if (l === undefined) throw new StockError('That location could not be found.', 'NOT_FOUND');
    }
    const binIds = rule.rule.target.binIds ?? [];
    if (binIds.length > 0) {
      const found = await tx
        .select({ id: stockBins.id })
        .from(stockBins)
        .where(
          and(
            inArray(stockBins.id, binIds),
            eq(stockBins.companyId, companyId),
            eq(stockBins.isLeaf, true),
          ),
        );
      if (found.length !== binIds.length)
        throw new StockError('A bin named in the rule could not be found.', 'NOT_FOUND');
      if (locationId === null)
        throw new StockError(
          'A rule that names bins belongs to one location. Choose the location.',
          'BAD_RULE',
        );
    }
    const productIds = rule.rule.conditions.productIds ?? [];
    if (productIds.length > 0) {
      const found = await tx
        .select({ id: products.id })
        .from(products)
        .where(inArray(products.id, [...productIds]));
      if (found.length !== productIds.length)
        throw new StockError('A product named in the rule could not be found.', 'NOT_FOUND');
    }
  }

  /** Writes a new draft, or changes one. An active or retired rule is not edited: copy it to a draft first. */
  async saveDraft(
    companyId: string,
    id: string | null,
    input: PutawayRuleInput,
    actor: string,
  ): Promise<{ id: string }> {
    const checked = checkPutawayRule(input);
    const locationId =
      typeof input.locationId === 'string' && input.locationId !== '' ? input.locationId : null;
    return await this.db.transaction(async (tx) => {
      await this.checkPlaces(tx, companyId, locationId, checked);
      if (!checked.ok) throw new StockError(checked.error, 'BAD_RULE');
      const r = checked.rule;
      const values = {
        locationId,
        name: r.name,
        sequence: r.sequence,
        conditions: r.conditions as Record<string, unknown>,
        method: r.method,
        target: r.target as Record<string, unknown>,
        tieBreaks: r.tieBreaks,
        respectCapacity: r.respectCapacity,
        respectClass: r.respectClass,
        respectMixing: r.respectMixing,
        constraintReason: r.constraintReason,
      };
      if (id === null) {
        const [made] = await tx
          .insert(stockBinRules)
          .values({ companyId, kind: 'put_away', createdBy: actor, ...values })
          .returning({ id: stockBinRules.id });
        if (made === undefined) throw new StockError('The rule could not be saved.', 'NOT_SAVED');
        await this.decisionLog.record(
          {
            companyId,
            subject: { type: 'stock_rule', id: made.id },
            action: 'stock.rule.drafted',
            actor: { type: 'user', id: actor },
            to: 'draft',
            inputs: { name: r.name, method: r.method },
          },
          tx,
        );
        return made;
      }
      const current = await this.load(tx, companyId, id);
      if (current.state !== 'draft')
        throw new StockError(
          'Only a draft can be changed. Copy this rule to a draft, change that, and publish it.',
          'NOT_DRAFT',
        );
      await tx
        .update(stockBinRules)
        .set({ ...values, version: sql`${stockBinRules.version} + 1`, updatedAt: sql`now()` })
        .where(eq(stockBinRules.id, id));
      return { id };
    });
  }

  /** Makes a draft the rule that runs. If it replaces an active rule, that one is retired in the same step. */
  async publish(companyId: string, id: string, actor: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      const r = await this.load(tx, companyId, id);
      if (r.state !== 'draft') throw new StockError('Only a draft can be published.', 'NOT_DRAFT');
      if (r.replacesId !== null) {
        await tx
          .update(stockBinRules)
          .set({
            state: 'retired',
            retiredAt: sql`now()`,
            updatedAt: sql`now()`,
            version: sql`${stockBinRules.version} + 1`,
          })
          .where(and(eq(stockBinRules.id, r.replacesId), eq(stockBinRules.state, 'active')));
      }
      await tx
        .update(stockBinRules)
        .set({
          state: 'active',
          publishedBy: actor,
          publishedAt: sql`now()`,
          updatedAt: sql`now()`,
          version: sql`${stockBinRules.version} + 1`,
        })
        .where(eq(stockBinRules.id, id));
      await this.decisionLog.record(
        {
          companyId,
          subject: { type: 'stock_rule', id },
          action: 'stock.rule.published',
          actor: { type: 'user', id: actor },
          from: 'draft',
          to: 'active',
          inputs: { name: r.name, method: r.method },
          outcome: { replaced: r.replacesId },
        },
        tx,
      );
    });
  }

  async retire(companyId: string, id: string, reason: unknown, actor: string): Promise<void> {
    const why = typeof reason === 'string' ? reason.trim().slice(0, 200) : '';
    if (why === '') throw new StockError('Say why the rule is being stopped.', 'REASON_NEEDED');
    await this.db.transaction(async (tx) => {
      const r = await this.load(tx, companyId, id);
      if (r.state === 'retired') throw new StockError('That rule is already stopped.', 'RETIRED');
      await tx
        .update(stockBinRules)
        .set({
          state: 'retired',
          retiredAt: sql`now()`,
          updatedAt: sql`now()`,
          version: sql`${stockBinRules.version} + 1`,
        })
        .where(eq(stockBinRules.id, id));
      await this.decisionLog.record(
        {
          companyId,
          subject: { type: 'stock_rule', id },
          action: 'stock.rule.retired',
          actor: { type: 'user', id: actor },
          from: r.state,
          to: 'retired',
          reason: { text: why },
          inputs: { name: r.name },
        },
        tx,
      );
    });
  }

  /** A draft with the same settings as an active or stopped rule, which replaces it when published. */
  async copyToDraft(companyId: string, id: string, actor: string): Promise<{ id: string }> {
    return await this.db.transaction(async (tx) => {
      const r = await this.load(tx, companyId, id);
      if (r.state === 'draft') throw new StockError('That rule is already a draft.', 'IS_DRAFT');
      const [made] = await tx
        .insert(stockBinRules)
        .values({
          companyId,
          kind: 'put_away',
          createdBy: actor,
          locationId: r.locationId,
          name: r.name,
          sequence: r.sequence,
          conditions: r.conditions,
          method: r.method,
          target: r.target,
          tieBreaks: r.tieBreaks,
          respectCapacity: r.respectCapacity,
          respectClass: r.respectClass,
          respectMixing: r.respectMixing,
          constraintReason: r.constraintReason,
          replacesId: r.state === 'active' ? r.id : null,
        })
        .returning({ id: stockBinRules.id });
      if (made === undefined) throw new StockError('The copy could not be saved.', 'NOT_SAVED');
      await this.decisionLog.record(
        {
          companyId,
          subject: { type: 'stock_rule', id: made.id },
          action: 'stock.rule.drafted',
          actor: { type: 'user', id: actor },
          to: 'draft',
          inputs: { copiedFrom: id },
        },
        tx,
      );
      return made;
    });
  }

  /** Writes the standard rules (a pick face with room, the same batch, an empty bin that suits it) as active, for every location, if there are none yet. */
  async startStandard(companyId: string, actor: string): Promise<{ made: number }> {
    return await this.db.transaction(async (tx) => {
      const [existing] = await tx
        .select({ id: stockBinRules.id })
        .from(stockBinRules)
        .where(
          and(
            eq(stockBinRules.companyId, companyId),
            eq(stockBinRules.kind, 'put_away'),
            eq(stockBinRules.state, 'active'),
          ),
        )
        .limit(1);
      if (existing !== undefined)
        throw new StockError('There are rules in use already.', 'HAS_RULES');
      let n = 0;
      for (const d of DEFAULT_PUTAWAY_RULES) {
        n += 1;
        await tx.insert(stockBinRules).values({
          companyId,
          kind: 'put_away',
          createdBy: actor,
          name: d.name,
          sequence: n * 10,
          state: 'active',
          conditions: d.conditions,
          method: d.method,
          target: d.target,
          tieBreaks: [...d.tieBreaks],
          respectCapacity: true,
          respectClass: true,
          respectMixing: true,
          publishedBy: actor,
          publishedAt: sql`now()`,
        });
      }
      await this.decisionLog.record(
        {
          companyId,
          subject: { type: 'stock_rules', id: companyId },
          action: 'stock.rule.standard_started',
          actor: { type: 'user', id: actor },
          outcome: { made: n },
        },
        tx,
      );
      return { made: n };
    });
  }

  /** How a product is treated by put-away: the class of bin it needs and how fast it sells. */
  async productSettings(
    productId: string,
  ): Promise<{
    productId: string;
    name: string;
    storageClass: StorageClass | null;
    velocityClass: 'A' | 'B' | 'C' | null;
  }> {
    const [p] = await this.db
      .select({
        id: products.id,
        name: products.name,
        storageClass: products.storageClass,
        velocity: products.velocityClass,
      })
      .from(products)
      .where(eq(products.id, productId))
      .limit(1);
    if (p === undefined) throw new StockError('That product could not be found.', 'NOT_FOUND');
    return {
      productId: p.id,
      name: p.name,
      storageClass: isStorageClass(p.storageClass) ? p.storageClass : null,
      velocityClass:
        p.velocity === 'A' || p.velocity === 'B' || p.velocity === 'C' ? p.velocity : null,
    };
  }

  async setProductSettings(
    companyId: string,
    productId: string,
    input: { storageClass?: unknown; velocityClass?: unknown },
    actor: string,
  ): Promise<void> {
    const cls =
      input.storageClass === undefined || input.storageClass === null || input.storageClass === ''
        ? null
        : input.storageClass;
    if (cls !== null && !isStorageClass(cls))
      throw new StockError('Choose a storage class from the list.', 'BAD_INPUT');
    const speed =
      input.velocityClass === undefined ||
      input.velocityClass === null ||
      input.velocityClass === ''
        ? null
        : input.velocityClass;
    if (speed !== null && speed !== 'A' && speed !== 'B' && speed !== 'C')
      throw new StockError('Sales speed is A, B or C.', 'BAD_INPUT');
    await this.db.transaction(async (tx) => {
      const [before] = await tx
        .select({ s: products.storageClass, v: products.velocityClass })
        .from(products)
        .where(eq(products.id, productId))
        .for('update')
        .limit(1);
      if (before === undefined)
        throw new StockError('That product could not be found.', 'NOT_FOUND');
      await tx
        .update(products)
        .set({ storageClass: cls, velocityClass: speed })
        .where(eq(products.id, productId));
      await this.decisionLog.record(
        {
          companyId,
          subject: { type: 'product', id: productId },
          action: 'stock.putaway.product_settings',
          actor: { type: 'user', id: actor },
          from: `${before.s ?? 'any'}/${before.v ?? '-'}`,
          to: `${cls ?? 'any'}/${speed ?? '-'}`,
        },
        tx,
      );
    });
  }

  /** What the rules would do with an arrival, without moving anything: the answer for the Try it screen. */
  async simulate(
    companyId: string,
    locationId: string,
    input: {
      productId: unknown;
      quantity: unknown;
      lotCode?: unknown;
      documentKind?: unknown;
      tryDraftId?: unknown;
    },
  ) {
    const quantity =
      typeof input.quantity === 'number' || typeof input.quantity === 'string'
        ? Number(input.quantity)
        : Number.NaN;
    if (
      !Number.isFinite(quantity) ||
      quantity <= 0 ||
      Math.abs(quantity * 1000 - Math.round(quantity * 1000)) > 1e-6
    )
      throw new StockError(
        'Enter a quantity above zero, to at most three decimals.',
        'BAD_QUANTITY',
      );
    if (typeof input.productId !== 'string' || input.productId === '')
      throw new StockError('Choose the product.', 'BAD_INPUT');
    const kind = DOCUMENT_KINDS.find((k) => k === input.documentKind) ?? 'purchase_receipt';
    const draft =
      typeof input.tryDraftId === 'string' && input.tryDraftId !== '' ? input.tryDraftId : null;
    return await this.db.transaction(async (tx) => {
      const rules = await putawayRulesFor(tx, companyId, locationId, draft);
      let lotId: string | null = null;
      if (typeof input.lotCode === 'string' && input.lotCode.trim() !== '') {
        const [lot] = await tx
          .select({ id: stockLots.id })
          .from(stockLots)
          .where(
            and(
              eq(stockLots.productId, input.productId as string),
              sql`lower(${stockLots.code}) = lower(${input.lotCode.trim()})`,
            ),
          )
          .limit(1);
        lotId = lot?.id ?? null;
      }
      const result = await suggestPutawayIn(
        tx,
        {
          companyId,
          locationId,
          productId: input.productId as string,
          lotId,
          quantity,
          documentKind: kind,
        },
        rules,
      );
      return { ...result, rules: rules.length };
    });
  }
}
