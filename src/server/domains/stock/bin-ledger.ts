import { randomUUID } from 'node:crypto';
import { and, asc, eq, gt, inArray, or, sql } from 'drizzle-orm';
import {
  stockBalances,
  stockBinAssignments,
  stockBinBalances,
  stockBinMovements,
  stockBins,
  customers,
  stockBinTypes,
  stockCategoryBins,
  products,
  stockLots,
  productUnits,
  type StockLocationRow,
} from '@/server/db/drizzle/schema';
import { addsUpTo, chooseReceiptBin, SELLABLE_ONLY_TYPES, type ResolverBin } from '@/lib/bins-resolver';
import { planRemoval, type RemovalStock, type RemovalTake } from '@/lib/bins-removal';
import { chooseRemoval } from '@/lib/bins-removal-rules';
import { removalRulesFor } from './removal-rules';
import { isBinRole } from '@/lib/bins';
import { checkLot, isExpired, type TrackingKind } from '@/lib/lots';
import { businessDate } from '@/server/kernel/numbering/business-date';
import { documentKindOf, putawayRulesFor, suggestPutawayIn } from './putaway';
import type { StockMovementType } from '@/lib/stock';
import { StockError } from './errors';
import { shrinkUnitLines } from './handling-unit-lines';
import type { MovementInput, Queryable } from './ledger';

const ZERO_LOT = '00000000-0000-0000-0000-000000000000';
const SCALE = 1000;
const milli = (n: number): number => Math.round(n * SCALE);
/** The most bins one product is read from at once when stock is taken out. */
const MAX_BINS_PER_ISSUE = 500;

type BinMovementKind = (typeof stockBinMovements.$inferInsert)['kind'];

/** The batch a receipt belongs to, made if it is new. */
interface ReceivedLot {
  id: string;
  code: string;
  expiresOn: string | null;
  /** Good, and not past its date: stock in it can be sold. */
  sellable: boolean;
}

/** One change of what is in one bin, signed. */
export interface BinLine {
  binId: string;
  lotId: string | null;
  expiresOn: string | null;
  quantity: number;
  /** The bin's stock cannot be sold, so the change counts in the location's `unavailable`. */
  unavailable: boolean;
  /** Of what is taken out, how much was held for a pick, so the hold is let go with it. */
  releasesAllocated?: number;
}

export interface BinPlan {
  lines: BinLine[];
  kind: BinMovementKind;
  /** In words, for the person looking at a movement afterwards. */
  why: string;
  unavailableDelta: number;
}

/** A bin a caller names for a movement. They must add up to the quantity of the movement. */
export interface GivenBin {
  binId: string;
  lotId?: string | null;
  quantity: number;
  /** This is stock a pick task holds: its hold is let go as it goes out. */
  fromAllocation?: boolean;
}

interface LoadedBin extends ResolverBin {
  countsAsAvailable: boolean;
  allowsPutaway: boolean;
  isActive: boolean;
  isLeaf: boolean;
  locationId: string;
}

const kindOf = (type: StockMovementType, quantity: number): BinMovementKind => {
  if (type === 'count_variance') return 'count_variance';
  if (type === 'opening') return 'opening';
  if (type === 'adjustment' || type === 'delete_adjust') return 'adjust';
  return quantity > 0 ? 'receipt' : 'issue';
};

/**
 * The bin side of the stock ledger. For a location switched on for bins, each stock movement is split over the bins it goes into
 * or comes out of, in the same transaction, and the location's `unavailable` moves with it. A move between bins of one location is
 * written here too; it changes no figure the books read. Locks are always taken in the same order: the location's balance row
 * first (by the stock ledger), then bin rows by bin and lot. Design: docs/architecture/bins-and-putaway.md §5.
 */
export class BinLedger {
  private async loadBins(
    tx: Queryable,
    companyId: string,
    locationId: string,
    where: ReturnType<typeof or>,
  ): Promise<LoadedBin[]> {
    const rows = await tx
      .select({ b: stockBins, t: stockBinTypes })
      .from(stockBins)
      .innerJoin(stockBinTypes, eq(stockBinTypes.id, stockBins.binTypeId))
      .where(
        and(
          eq(stockBins.companyId, companyId),
          eq(stockBins.locationId, locationId),
          eq(stockBins.isLeaf, true),
          where,
        ),
      );
    return rows.map(({ b, t }) => ({
      id: b.id,
      fullCode: b.fullCode,
      pickSequence: b.pickSequence,
      isSystem: b.isSystem,
      role: isBinRole(t.role) ? t.role : 'storage',
      blockInbound: b.blockInbound,
      blockOutbound: b.blockOutbound,
      countsAsAvailable: t.countsAsAvailable,
      allowsPutaway: t.allowsPutaway,
      isActive: b.isActive,
      isLeaf: b.isLeaf,
      locationId: b.locationId,
    }));
  }

  /**
   * The batch a receipt belongs to, for a product that is followed by batch: found by its number, or made. A batch that already
   * exists keeps its date; a receipt that gives another date is refused, since the date is a fact about the batch.
   */
  private async lotFor(
    tx: Queryable,
    m: MovementInput,
    product: { tracking: TrackingKind; shelfLifeDays: number | null },
  ): Promise<ReceivedLot | null> {
    if (product.tracking === 'none') return null;
    if (m.lot === undefined)
      throw new StockError(
        'This product is followed by batch. Enter the batch number of what is received.',
        'LOT_NEEDED',
      );
    const checked = checkLot(m.lot, product);
    if (!checked.ok) throw new StockError(checked.error, 'BAD_LOT');
    const today = businessDate();
    const find = async () =>
      (
        await tx
          .select()
          .from(stockLots)
          .where(
            and(
              eq(stockLots.productId, m.productId),
              sql`lower(${stockLots.code}) = lower(${checked.lot.code})`,
            ),
          )
          .limit(1)
          // Held lightly while the movement runs, so changing a batch's state waits for it and cannot slip between.
          .for('key share')
      )[0];
    let row = await find();
    if (row === undefined) {
      await tx
        .insert(stockLots)
        .values({
          companyId: m.companyId,
          productId: m.productId,
          code: checked.lot.code,
          manufacturedOn: checked.lot.manufacturedOn,
          expiresOn: checked.lot.expiresOn,
          receivedOn: today,
          supplierLot: checked.lot.supplierLot,
          state: isExpired(checked.lot.expiresOn, today) ? 'expired' : 'ok',
          createdBy: m.actor.id ?? null,
        })
        .onConflictDoNothing();
      row = await find();
    } else if (checked.lot.expiresOn !== null && row.expiresOn !== checked.lot.expiresOn) {
      throw new StockError(
        `Batch ${row.code} already has the expiry date ${row.expiresOn ?? 'none'}, and a batch keeps its date.`,
        'LOT_DATE',
      );
    }
    if (row === undefined) throw new StockError('The batch could not be saved.', 'NOT_SAVED');
    return {
      id: row.id,
      code: row.code,
      expiresOn: row.expiresOn,
      sellable: row.state === 'ok' && !isExpired(row.expiresOn, today),
    };
  }

  /** The bins a receipt may land in: the system bin, the product's assigned bins, and the first receiving and returns bins. */
  private async receiptCandidates(
    tx: Queryable,
    m: MovementInput,
  ): Promise<{ bins: LoadedBin[]; defaultBinId: string | null; preferredBinId: string | null; categoryBinId: string | null }> {
    const assigned = await tx
      .select({ binId: stockBinAssignments.binId, role: stockBinAssignments.role })
      .from(stockBinAssignments)
      .where(
        and(
          eq(stockBinAssignments.locationId, m.locationId),
          eq(stockBinAssignments.productId, m.productId),
        ),
      );
    const firstOf = async (role: string) =>
      await tx
        .select({ id: stockBins.id })
        .from(stockBins)
        .innerJoin(stockBinTypes, eq(stockBinTypes.id, stockBins.binTypeId))
        .where(
          and(
            eq(stockBins.locationId, m.locationId),
            eq(stockBins.isLeaf, true),
            eq(stockBins.isActive, true),
            eq(stockBins.blockInbound, false),
            eq(stockBins.isSystem, false),
            eq(stockBinTypes.role, role),
          ),
        )
        .orderBy(sql`${stockBins.pickSequence} nulls last`, asc(stockBins.fullCode))
        .limit(1);
    const [receiving, returns] = await Promise.all([firstOf('receiving'), firstOf('returns')]);
    const [fromCategory] = await tx
      .select({ binId: stockCategoryBins.binId })
      .from(stockCategoryBins)
      .innerJoin(products, eq(products.categoryId, stockCategoryBins.categoryId))
      .where(and(eq(stockCategoryBins.locationId, m.locationId), eq(products.id, m.productId)))
      .limit(1);
    const ids = [
      ...(fromCategory === undefined ? [] : [fromCategory.binId]),
      ...assigned.map((a) => a.binId),
      ...receiving.map((r) => r.id),
      ...returns.map((r) => r.id),
    ];
    const bins = await this.loadBins(
      tx,
      m.companyId,
      m.locationId,
      or(eq(stockBins.isSystem, true), ids.length === 0 ? undefined : inArray(stockBins.id, ids)),
    );
    const live = bins.filter((b) => b.isActive);
    return {
      bins: live,
      defaultBinId:
        assigned.find((a) => a.role === 'default' || a.role === 'pick_face')?.binId ?? null,
      preferredBinId: assigned.find((a) => a.role === 'preferred')?.binId ?? null,
      categoryBinId: fromCategory?.binId ?? null,
    };
  }

  /**
   * Works out which bins a stock movement of a bin-controlled location changes, and locks the bin rows it will take stock from.
   * Nothing is written. Throws in words when the bins cannot cover the movement.
   */
  async plan(
    tx: Queryable,
    location: StockLocationRow,
    m: MovementInput,
    given: readonly GivenBin[] | undefined,
    product: { tracking: TrackingKind; shelfLifeDays: number | null; categoryId?: string | null },
  ): Promise<BinPlan | null> {
    if (m.quantity === 0) return null;
    const kind = kindOf(m.type, m.quantity);
    const lot = m.quantity > 0 ? await this.lotFor(tx, m, product) : null;
    if (given !== undefined && given.length > 0)
      return await this.planGiven(tx, location, m, kind, given, lot);
    if (m.quantity > 0) {
      // The company's put-away rules decide first, if it has written or started any; what they find no place for goes where it
      // went before they existed (the product's own bin, a receiving bin, or the unassigned bin).
      const placed: { binId: string; quantity: number; why: string }[] = [];
      let rest = m.quantity;
      // In directed mode arriving goods wait in the receiving bin for a put-away list; the rules are used when that list is made.
      const directed = location.binMode === 'directed';
      const rules = directed ? [] : await putawayRulesFor(tx, m.companyId, m.locationId);
      if (rules.length > 0) {
        const suggestion = await suggestPutawayIn(
          tx,
          {
            companyId: m.companyId,
            locationId: m.locationId,
            productId: m.productId,
            lotId: lot?.id ?? null,
            quantity: m.quantity,
            documentKind: documentKindOf(m.type),
          },
          rules,
        );
        for (const part of suggestion.parts)
          placed.push({ binId: part.binId, quantity: part.quantity, why: part.why });
        rest = suggestion.unplaced;
      }
      const found = await this.receiptCandidates(tx, m);
      if (rest > 0) {
        const chosen = chooseReceiptBin({
          type: m.type,
          bins: found.bins,
          defaultBinId: directed ? null : found.defaultBinId,
          preferredBinId: directed ? null : found.preferredBinId,
          categoryBinId: directed ? null : found.categoryBinId,
        });
        if (chosen === null)
          throw new StockError(
            `${location.code} has no bin that can take stock. Check its layout.`,
            'NO_BIN',
          );
        placed.push({ binId: chosen.binId, quantity: rest, why: chosen.why });
      }
      const types = await this.loadBins(
        tx,
        m.companyId,
        m.locationId,
        inArray(stockBins.id, [...new Set(placed.map((x) => x.binId))]),
      );
      const lines: BinLine[] = placed.map((x) => {
        const bin = types.find((b) => b.id === x.binId) ?? found.bins.find((b) => b.id === x.binId);
        return {
          binId: x.binId,
          lotId: lot?.id ?? null,
          expiresOn: lot?.expiresOn ?? null,
          quantity: x.quantity,
          unavailable: !(bin?.countsAsAvailable ?? true) || (lot !== null && !lot.sellable),
        };
      });
      const why = placed
        .map((x) => (placed.length > 1 ? `${String(x.quantity)} to ${x.why}` : x.why))
        .join('; ');
      return {
        lines,
        kind,
        why: lot === null ? why : `${why}, batch ${lot.code}`,
        unavailableDelta: lines.reduce((n, l) => (l.unavailable ? n + l.quantity : n), 0),
      };
    }
    const sel = await this.selectTakes(tx, location, m, product, -m.quantity);
    if (sel.short > 0) {
      let why = sel.there >= -m.quantity ? 'The rest is in bins that cannot be sold from, or is blocked.' : '';
      if (sel.shortForShelfLife > 0) why = `${String(sel.shortForShelfLife)} more is held in batches with too little shelf life left for this customer.`;
      throw new StockError(
        `The bins of ${location.name} cannot supply ${String(-m.quantity)}: ${String(sel.short)} too few. ${why}`.trim(),
        'INSUFFICIENT',
      );
    }
    return this.fromTakes(sel.takes, sel.byId, sel.stockRows, kind, m, location, sel.choice.why);
  }

  /**
   * Which bins and batches a quantity would be taken from, by the removal rule: reads the bin rows (locking them in a fixed order)
   * and decides. Nothing is written. Used when stock leaves and when a pick list holds stock for a pick.
   */
  async selectTakes(
    tx: Queryable,
    location: StockLocationRow,
    m: MovementInput,
    product: { tracking: TrackingKind; shelfLifeDays: number | null; categoryId?: string | null },
    quantity: number,
    excluded: ReadonlySet<string> = new Set(),
  ) {
    let onlyLot: string | null = null;
    if (m.fromLot !== undefined) {
      const [named] = await tx
        .select({ id: stockLots.id })
        .from(stockLots)
        .where(
          and(
            eq(stockLots.productId, m.productId),
            sql`lower(${stockLots.code}) = lower(${m.fromLot})`,
          ),
        )
        .limit(1);
      if (named === undefined)
        throw new StockError(`Batch ${m.fromLot} could not be found.`, 'NO_LOT');
      onlyLot = named.id;
    }
    const stockRows = await tx
      .select()
      .from(stockBinBalances)
      .where(
        and(
          eq(stockBinBalances.locationId, m.locationId),
          eq(stockBinBalances.productId, m.productId),
          gt(stockBinBalances.onHand, 0),
          onlyLot === null ? undefined : eq(stockBinBalances.lotId, onlyLot),
        ),
      )
      .orderBy(asc(stockBinBalances.binId), asc(stockBinBalances.lotId))
      .limit(MAX_BINS_PER_ISSUE)
      .for('update');
    const bins =
      stockRows.length === 0
        ? []
        : await this.loadBins(
            tx,
            m.companyId,
            m.locationId,
            inArray(stockBins.id, [...new Set(stockRows.map((r) => r.binId))]),
          );
    const byId = new Map(bins.map((b) => [b.id, b]));
    const lotIds = [...new Set(stockRows.flatMap((r) => (r.lotId === null ? [] : [r.lotId])))];
    const lotRows =
      lotIds.length === 0
        ? []
        : await tx
            .select({ id: stockLots.id, code: stockLots.code, createdAt: stockLots.createdAt, manufacturedOn: stockLots.manufacturedOn })
            .from(stockLots)
            .where(inArray(stockLots.id, lotIds));
    const lotById = new Map(lotRows.map((l) => [l.id, l]));
    const faces = new Set(
      (
        await tx
          .select({ binId: stockBinAssignments.binId })
          .from(stockBinAssignments)
          .where(and(eq(stockBinAssignments.locationId, m.locationId), eq(stockBinAssignments.productId, m.productId), eq(stockBinAssignments.role, 'pick_face')))
      ).map((f) => f.binId),
    );
    const stock: RemovalStock[] = stockRows.filter((r) => !excluded.has(r.binId)).map((r) => {
      const lot = r.lotId === null ? undefined : lotById.get(r.lotId);
      return {
        binId: r.binId,
        lotId: r.lotId,
        lotCode: lot?.code ?? null,
        onHand: r.onHand,
        allocated: r.allocated,
        unavailable: r.unavailable,
        expiresOn: r.expiresOn,
        manufacturedOn: lot?.manufacturedOn ?? null,
        firstReceivedOn: (lot?.createdAt ?? r.lastMovedAt).toISOString(),
        isPickFace: faces.has(r.binId),
      };
    });
    const rules = await removalRulesFor(tx, m.companyId, m.locationId);
    const choice = chooseRemoval(rules, {
      productId: m.productId,
      categoryId: product.categoryId ?? null,
      tracking: product.tracking,
      channel: m.removal?.channel ?? null,
      customerId: m.removal?.customerId ?? null,
    });
    let bulkPack: number | null = null;
    if (choice.method === 'whole_pallet_first') {
      const [largest] = await tx
        .select({ size: sql<number>`max(${productUnits.qtyPerBase})::float8` })
        .from(productUnits)
        .where(eq(productUnits.productId, m.productId));
      bulkPack = largest?.size !== undefined && largest.size > 1 ? largest.size : null;
    }
    let shelfLife: { percent: number | null; days: number | null } | null = null;
    if (m.removal?.customerId !== undefined && m.removal.customerId !== null) {
      const [c] = await tx
        .select({ percent: customers.minShelfLifePercent, days: customers.minShelfLifeDays })
        .from(customers)
        .where(and(eq(customers.id, m.removal.customerId), eq(customers.companyId, m.companyId)))
        .limit(1);
      if (c !== undefined && (c.percent !== null || c.days !== null)) shelfLife = { percent: c.percent, days: c.days };
    }
    const { takes, short, shortForShelfLife } = planRemoval({
      shelfLife,
      method: choice.method,
      quantity,
      stock,
      bins: byId,
      sellableOnly: SELLABLE_ONLY_TYPES.includes(m.type),
      systemFirst: location.binPicking === 'manual',
      today: businessDate(),
      minDaysLeft: m.removal?.minDaysLeft ?? null,
      deliveryOn: m.removal?.deliveryOn ?? null,
      oneLot: choice.oneLot,
      bulkPack,
    });
    const there = stock.reduce((n, x) => n + x.onHand, 0);
    return { takes, short, shortForShelfLife, byId, stockRows, choice, there };
  }

  /**
   * Holds stock for a pick: works out which bins and batches the quantity comes from, by the removal rule, and raises `allocated`
   * on each of those rows so no one else is sent for the same stock. The location's reservation is not touched; that stays with the
   * order. Returns what could not be found as `short`.
   */
  async allocate(
    tx: Queryable,
    location: StockLocationRow,
    input: {
      companyId: string;
      productId: string;
      quantity: number;
      removal?: MovementInput['removal'];
      /** Take from this batch only, by its number. */
      fromLot?: string;
      /** Bins not to take from, as when a picker found a bin empty. */
      excludeBinIds?: readonly string[];
    },
    product: { tracking: TrackingKind; shelfLifeDays: number | null; categoryId?: string | null },
  ): Promise<{ takes: RemovalTake[]; short: number; shortForShelfLife: number; why: string }> {
    const m: MovementInput = {
      companyId: input.companyId,
      productId: input.productId,
      locationId: location.id,
      type: 'sale_issue',
      quantity: -input.quantity,
      actor: { type: 'system' },
      ...(input.removal === undefined ? {} : { removal: input.removal }),
      ...(input.fromLot === undefined ? {} : { fromLot: input.fromLot }),
    };
    const sel = await this.selectTakes(tx, location, m, product, input.quantity, new Set(input.excludeBinIds ?? []));
    for (const t of sel.takes) {
      const done = await tx
        .update(stockBinBalances)
        .set({ allocated: sql`${stockBinBalances.allocated} + ${t.quantity}`, version: sql`${stockBinBalances.version} + 1`, updatedAt: sql`now()` })
        .where(
          and(
            eq(stockBinBalances.locationId, location.id),
            eq(stockBinBalances.productId, input.productId),
            eq(stockBinBalances.binId, t.binId),
            t.lotId === null ? sql`${stockBinBalances.lotId} IS NULL` : eq(stockBinBalances.lotId, t.lotId),
          ),
        )
        .returning({ id: stockBinBalances.id });
      if (done.length === 0) throw new StockError('A bin to hold stock in holds none of it.', 'INSUFFICIENT');
    }
    return { takes: sel.takes, short: sel.short, shortForShelfLife: sel.shortForShelfLife, why: sel.choice.why };
  }

  /** Lets go of stock held for a pick that will not happen (cancelled, or short). Never below zero. */
  async release(tx: Queryable, input: { locationId: string; productId: string; binId: string; lotId: string | null; quantity: number }): Promise<void> {
    await tx
      .update(stockBinBalances)
      .set({ allocated: sql`GREATEST(${stockBinBalances.allocated} - ${input.quantity}, 0)`, version: sql`${stockBinBalances.version} + 1`, updatedAt: sql`now()` })
      .where(
        and(
          eq(stockBinBalances.locationId, input.locationId),
          eq(stockBinBalances.productId, input.productId),
          eq(stockBinBalances.binId, input.binId),
          input.lotId === null ? sql`${stockBinBalances.lotId} IS NULL` : eq(stockBinBalances.lotId, input.lotId),
        ),
      );
  }

  private fromTakes(
    takes: RemovalTake[],
    bins: Map<string, LoadedBin>,
    rows: (typeof stockBinBalances.$inferSelect)[],
    kind: BinMovementKind,
    m: MovementInput,
    location: StockLocationRow,
    ruleWords: string,
  ): BinPlan {
    const lines: BinLine[] = takes.map((t) => {
      const row = rows.find((r) => r.binId === t.binId && r.lotId === t.lotId);
      return {
        binId: t.binId,
        lotId: t.lotId,
        expiresOn: row?.expiresOn ?? null,
        quantity: -t.quantity,
        unavailable: row?.unavailable ?? false,
      };
    });
    const names = takes.map((t) => bins.get(t.binId)?.fullCode ?? '').join(', ');
    return {
      lines,
      kind,
      why:
        location.binPicking === 'manual'
          ? `taken from ${names}; a person can correct the bin afterwards`
          : `taken from ${names}, by ${ruleWords}`,
      unavailableDelta: lines.reduce((n, l) => (l.unavailable ? n + l.quantity : n), 0),
    };
  }

  /** Bins named by the caller: each must be a live bin of the location, and together they must add up to the movement. */
  private async planGiven(
    tx: Queryable,
    location: StockLocationRow,
    m: MovementInput,
    kind: BinMovementKind,
    given: readonly GivenBin[],
    lot: ReceivedLot | null,
  ): Promise<BinPlan> {
    if (given.some((g) => !(g.quantity > 0)) || !addsUpTo(m.quantity, given))
      throw new StockError(
        'The bins named for this movement do not add up to its quantity.',
        'BAD_BINS',
      );
    const ids = [...new Set(given.map((g) => g.binId))];
    const bins = await this.loadBins(tx, m.companyId, m.locationId, inArray(stockBins.id, ids));
    const byId = new Map(bins.map((b) => [b.id, b]));
    const sign = m.quantity > 0 ? 1 : -1;
    const lines: BinLine[] = [];
    for (const g of [...given].sort((a, b) => a.binId.localeCompare(b.binId))) {
      const bin = byId.get(g.binId);
      const missing = new StockError(
        'A bin named for this movement could not be found in the location.',
        'BAD_BINS',
      );
      if (bin === undefined) throw missing;
      if (!bin.isActive) throw missing;
      if (sign > 0 && bin.blockInbound)
        throw new StockError(`${bin.fullCode} is blocked: nothing may be put in.`, 'BLOCKED');
      if (sign < 0 && bin.blockOutbound)
        throw new StockError(`${bin.fullCode} is blocked: nothing may be taken out.`, 'BLOCKED');
      lines.push({
        binId: g.binId,
        lotId: sign > 0 ? (lot?.id ?? null) : (g.lotId ?? null),
        expiresOn: sign > 0 ? (lot?.expiresOn ?? null) : null,
        quantity: sign * g.quantity,
        unavailable: !bin.countsAsAvailable || (sign > 0 && lot !== null && !lot.sellable),
        ...(sign < 0 && g.fromAllocation === true ? { releasesAllocated: g.quantity } : {}),
      });
    }
    if (sign < 0) {
      const rows = await tx
        .select()
        .from(stockBinBalances)
        .where(
          and(
            eq(stockBinBalances.locationId, m.locationId),
            eq(stockBinBalances.productId, m.productId),
            inArray(stockBinBalances.binId, ids),
          ),
        )
        .orderBy(asc(stockBinBalances.binId), asc(stockBinBalances.lotId))
        .for('update');
      for (const l of lines) {
        const row = rows.find((r) => r.binId === l.binId && r.lotId === l.lotId);
        const held = l.releasesAllocated === undefined ? 0 : milli(l.releasesAllocated);
        // Stock a pick task holds is taken from its own hold; anything else has to be free of every hold.
        if (
          row === undefined ||
          milli(row.onHand) - (milli(row.allocated) - held) < milli(-l.quantity) ||
          milli(row.allocated) < held
        )
          throw new StockError(
            `${byId.get(l.binId)?.fullCode ?? 'The bin'} does not hold that much.`,
            'INSUFFICIENT',
          );
        l.expiresOn = row.expiresOn;
        l.unavailable = row.unavailable;
      }
    }
    return {
      lines,
      kind,
      why: 'bins chosen by the person',
      unavailableDelta: lines.reduce((n, l) => (l.unavailable ? n + l.quantity : n), 0),
    };
  }

  /** Writes what `plan` worked out: the bin balances and one bin movement for each, pointing at the stock movement. */
  async write(tx: Queryable, plan: BinPlan, m: MovementInput, movementId: number): Promise<void> {
    for (const line of plan.lines) {
      if (line.quantity > 0) {
        await tx.execute(sql`
          INSERT INTO stock_bin_balances (company_id, location_id, product_id, bin_id, lot_id, expires_on, on_hand, unavailable)
          VALUES (${m.companyId}::uuid, ${m.locationId}::uuid, ${m.productId}, ${line.binId}::uuid, ${line.lotId}::uuid, ${line.expiresOn}::date, ${line.quantity}, ${line.unavailable})
          ON CONFLICT (location_id, product_id, bin_id, (coalesce(lot_id, ${ZERO_LOT}::uuid)))
          DO UPDATE SET on_hand = stock_bin_balances.on_hand + EXCLUDED.on_hand, unavailable = EXCLUDED.unavailable,
                        version = stock_bin_balances.version + 1, updated_at = now(), last_moved_at = now()`);
      } else {
        const done = await tx
          .update(stockBinBalances)
          .set({
            onHand: sql`${stockBinBalances.onHand} + ${line.quantity}`,
            ...(line.releasesAllocated === undefined ? {} : { allocated: sql`${stockBinBalances.allocated} - ${line.releasesAllocated}` }),
            version: sql`${stockBinBalances.version} + 1`,
            updatedAt: sql`now()`,
            lastMovedAt: sql`now()`,
          })
          .where(
            and(
              eq(stockBinBalances.locationId, m.locationId),
              eq(stockBinBalances.productId, m.productId),
              eq(stockBinBalances.binId, line.binId),
              line.lotId === null
                ? sql`${stockBinBalances.lotId} IS NULL`
                : eq(stockBinBalances.lotId, line.lotId),
            ),
          )
          .returning({ id: stockBinBalances.id });
        if (done.length === 0)
          throw new StockError('A bin to take stock from holds none of it.', 'INSUFFICIENT');
        await shrinkUnitLines(tx, line.binId, m.productId, line.lotId);
      }
      await tx.insert(stockBinMovements).values({
        companyId: m.companyId,
        locationId: m.locationId,
        productId: m.productId,
        lotId: line.lotId,
        binId: line.binId,
        quantity: line.quantity,
        kind: plan.kind,
        movementId,
        documentType: m.documentType ?? null,
        documentId: m.documentId ?? null,
        documentLineId: m.documentLineId ?? null,
        reasonCode: m.reasonCode ?? null,
        actorType: m.actor.type,
        actorId: m.actor.id ?? null,
        occurredAt: m.occurredAt ?? sql`now()`,
        correlationId: m.correlationId ?? null,
        note: plan.why.slice(0, 500),
      });
    }
  }

  /**
   * Moves stock from one bin of a location to another. Nothing about the location's stock changes, so nothing reaches the books.
   * Stock moved into a bin that is not for sale becomes unavailable, and the move is refused if that would leave less than orders
   * have been promised.
   */
  async move(
    tx: Queryable,
    input: {
      companyId: string;
      locationId: string;
      productId: string;
      fromBinId: string;
      toBinId: string;
      quantity: number;
      /** The batch being moved. Left out, it is the only batch the source bin holds for the product; with several, it has to be named. */
      lotId?: string | null;
      actor: MovementInput['actor'];
      reasonCode?: string;
      note?: string;
      correlationId?: string;
    },
  ): Promise<{ pairId: string }> {
    const q = milli(input.quantity);
    if (!Number.isFinite(input.quantity) || q <= 0 || Math.abs(input.quantity * SCALE - q) > 1e-6)
      throw new StockError(
        'Enter a quantity above zero, to at most three decimals.',
        'BAD_QUANTITY',
      );
    if (input.fromBinId === input.toBinId)
      throw new StockError('Choose two different bins.', 'BAD_BINS');
    const bins = await this.loadBins(
      tx,
      input.companyId,
      input.locationId,
      inArray(stockBins.id, [input.fromBinId, input.toBinId]),
    );
    const from = bins.find((b) => b.id === input.fromBinId);
    const to = bins.find((b) => b.id === input.toBinId);
    if (from === undefined || to === undefined || !from.isActive || !to.isActive)
      throw new StockError(
        'A bin could not be found in this location, or it is retired.',
        'NOT_FOUND',
      );
    if (from.blockOutbound)
      throw new StockError(`${from.fullCode} is blocked: nothing may be taken out.`, 'BLOCKED');
    if (to.blockInbound)
      throw new StockError(`${to.fullCode} is blocked: nothing may be put in.`, 'BLOCKED');
    if (!to.allowsPutaway)
      throw new StockError(
        `Stock is not put away in ${to.fullCode}, which is a ${to.role.replace('_', ' ')} bin.`,
        'BAD_BIN_TYPE',
      );

    // The location's balance first, as everywhere, then the two bin rows in a fixed order.
    const balances = await tx
      .select()
      .from(stockBalances)
      .where(
        and(
          eq(stockBalances.locationId, input.locationId),
          eq(stockBalances.productId, input.productId),
        ),
      )
      .orderBy(asc(stockBalances.shard))
      .for('update');
    const first = balances[0];
    if (first === undefined)
      throw new StockError('There is no stock of this product here.', 'INSUFFICIENT');
    const onHand = balances.reduce((n, b) => n + milli(b.onHand), 0);
    const reserved = balances.reduce((n, b) => n + milli(b.reserved), 0);
    const unavailable = balances.reduce((n, b) => n + milli(b.unavailable), 0);
    const held = await tx
      .select()
      .from(stockBinBalances)
      .where(
        and(
          eq(stockBinBalances.locationId, input.locationId),
          eq(stockBinBalances.productId, input.productId),
          inArray(stockBinBalances.binId, [from.id, to.id]),
        ),
      )
      .orderBy(asc(stockBinBalances.binId), asc(stockBinBalances.lotId))
      .for('update');
    const inSource = held.filter((r) => r.binId === from.id && milli(r.onHand) > 0);
    let source: (typeof held)[number] | undefined;
    if (input.lotId !== undefined) {
      source = held.find((r) => r.binId === from.id && (r.lotId ?? null) === input.lotId);
    } else if (inSource.length > 1) {
      throw new StockError(
        `${from.fullCode} holds more than one batch of this product. Choose the batch to move.`,
        'LOT_NEEDED',
      );
    } else {
      source = inSource[0];
    }
    if (source === undefined || milli(source.onHand) - milli(source.allocated) < q) {
      throw new StockError(
        `${from.fullCode} holds ${String(source === undefined ? 0 : source.onHand)}, which is less than ${String(input.quantity)}.`,
        'INSUFFICIENT',
      );
    }
    const lotId = source.lotId ?? null;
    let lotSellable = true;
    if (lotId !== null) {
      const [lot] = await tx
        .select({ state: stockLots.state, expiresOn: stockLots.expiresOn })
        .from(stockLots)
        .where(eq(stockLots.id, lotId))
        .limit(1);
      lotSellable = lot?.state === 'ok' && !isExpired(lot.expiresOn, businessDate());
    }
    const toUnavailable = !to.countsAsAvailable || !lotSellable;
    const delta = (toUnavailable ? q : 0) - (source.unavailable ? q : 0);
    if (delta > 0 && onHand - reserved - (unavailable + delta) < 0) {
      throw new StockError(
        'Moving this stock there would leave less to sell than orders have been promised. Release those orders first, or move less.',
        'RESERVED',
      );
    }
    if (delta !== 0) {
      await tx
        .update(stockBalances)
        .set({
          unavailable: sql`${stockBalances.unavailable} + ${delta / SCALE}`,
          version: sql`${stockBalances.version} + 1`,
          updatedAt: sql`now()`,
        })
        .where(
          and(
            eq(stockBalances.productId, input.productId),
            eq(stockBalances.locationId, input.locationId),
            eq(stockBalances.shard, first.shard),
          ),
        );
    }
    await tx
      .update(stockBinBalances)
      .set({
        onHand: sql`${stockBinBalances.onHand} - ${input.quantity}`,
        version: sql`${stockBinBalances.version} + 1`,
        updatedAt: sql`now()`,
        lastMovedAt: sql`now()`,
      })
      .where(eq(stockBinBalances.id, source.id));
    await shrinkUnitLines(tx, from.id, input.productId, lotId);
    await tx.execute(sql`
      INSERT INTO stock_bin_balances (company_id, location_id, product_id, bin_id, lot_id, expires_on, on_hand, unavailable)
      VALUES (${input.companyId}::uuid, ${input.locationId}::uuid, ${input.productId}, ${to.id}::uuid, ${lotId}::uuid, ${source.expiresOn}::date, ${input.quantity}, ${toUnavailable})
      ON CONFLICT (location_id, product_id, bin_id, (coalesce(lot_id, ${ZERO_LOT}::uuid)))
      DO UPDATE SET on_hand = stock_bin_balances.on_hand + EXCLUDED.on_hand, unavailable = EXCLUDED.unavailable,
                    version = stock_bin_balances.version + 1, updated_at = now(), last_moved_at = now()`);
    const pairId = randomUUID();
    const common = {
      companyId: input.companyId,
      locationId: input.locationId,
      productId: input.productId,
      lotId,
      pairId,
      reasonCode: input.reasonCode ?? null,
      actorType: input.actor.type,
      actorId: input.actor.id ?? null,
      correlationId: input.correlationId ?? null,
      note: (input.note ?? '').slice(0, 500),
    };
    await tx.insert(stockBinMovements).values([
      { ...common, binId: from.id, quantity: -input.quantity, kind: 'move_out' },
      { ...common, binId: to.id, quantity: input.quantity, kind: 'move_in' },
    ]);
    return { pairId };
  }
}
