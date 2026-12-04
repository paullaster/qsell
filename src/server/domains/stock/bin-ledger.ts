import { randomUUID } from 'node:crypto';
import { and, asc, eq, gt, inArray, or, sql } from 'drizzle-orm';
import {
  stockBalances,
  stockBinAssignments,
  stockBinBalances,
  stockBinMovements,
  stockBins,
  stockBinTypes,
  stockLots,
  type StockLocationRow,
} from '@/server/db/drizzle/schema';
import {
  addsUpTo,
  chooseReceiptBin,
  planIssue,
  type ResolverBin,
  type StockInBin,
  type Take,
} from '@/lib/bins-resolver';
import { isBinRole } from '@/lib/bins';
import { checkLot, isExpired, type TrackingKind } from '@/lib/lots';
import { businessDate } from '@/server/kernel/numbering/business-date';
import { documentKindOf, putawayRulesFor, suggestPutawayIn } from './putaway';
import type { StockMovementType } from '@/lib/stock';
import { StockError } from './errors';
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
  ): Promise<{ bins: LoadedBin[]; defaultBinId: string | null; preferredBinId: string | null }> {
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
    const ids = [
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
    product: { tracking: TrackingKind; shelfLifeDays: number | null },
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
      const rules = await putawayRulesFor(tx, m.companyId, m.locationId);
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
          defaultBinId: found.defaultBinId,
          preferredBinId: found.preferredBinId,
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
    // Taking stock out: read what is in the bins, locking those rows in a fixed order.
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
    const stock: StockInBin[] = stockRows.map((r) => ({
      binId: r.binId,
      lotId: r.lotId,
      onHand: r.onHand,
      allocated: r.allocated,
      unavailable: r.unavailable,
      expiresOn: r.expiresOn,
    }));
    const { takes, short } = planIssue({
      quantity: -m.quantity,
      stock,
      bins: byId,
      type: m.type,
      systemFirst: location.binPicking === 'manual',
      today: businessDate(),
    });
    if (short > 0) {
      const there = stock.reduce((n, s) => n + s.onHand, 0);
      const why =
        there >= -m.quantity ? 'The rest is in bins that cannot be sold from, or is blocked.' : '';
      throw new StockError(
        `The bins of ${location.name} cannot supply ${String(-m.quantity)}: ${String(short)} too few. ${why}`.trim(),
        'INSUFFICIENT',
      );
    }
    return this.fromTakes(takes, byId, stockRows, kind, m, location);
  }

  private fromTakes(
    takes: Take[],
    bins: Map<string, LoadedBin>,
    rows: (typeof stockBinBalances.$inferSelect)[],
    kind: BinMovementKind,
    m: MovementInput,
    location: StockLocationRow,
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
          : `taken from ${names}, the earliest expiry and the earliest place in the walk first`,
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
        if (row === undefined || milli(row.onHand) - milli(row.allocated) < milli(-l.quantity))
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
    const rows = await tx
      .select()
      .from(stockBinBalances)
      .where(
        and(
          eq(stockBinBalances.locationId, input.locationId),
          eq(stockBinBalances.productId, input.productId),
          inArray(stockBinBalances.binId, [from.id, to.id]),
          sql`${stockBinBalances.lotId} IS NULL`,
        ),
      )
      .orderBy(asc(stockBinBalances.binId))
      .for('update');
    const source = rows.find((r) => r.binId === from.id);
    if (source === undefined || milli(source.onHand) - milli(source.allocated) < q) {
      throw new StockError(
        `${from.fullCode} holds ${String(source === undefined ? 0 : source.onHand)}, which is less than ${String(input.quantity)}.`,
        'INSUFFICIENT',
      );
    }
    const delta = (to.countsAsAvailable ? 0 : q) - (from.countsAsAvailable ? 0 : q);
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
    await tx.execute(sql`
      INSERT INTO stock_bin_balances (company_id, location_id, product_id, bin_id, lot_id, expires_on, on_hand, unavailable)
      VALUES (${input.companyId}::uuid, ${input.locationId}::uuid, ${input.productId}, ${to.id}::uuid, NULL, ${source.expiresOn}::date, ${input.quantity}, ${!to.countsAsAvailable})
      ON CONFLICT (location_id, product_id, bin_id, (coalesce(lot_id, ${ZERO_LOT}::uuid)))
      DO UPDATE SET on_hand = stock_bin_balances.on_hand + EXCLUDED.on_hand, unavailable = EXCLUDED.unavailable,
                    version = stock_bin_balances.version + 1, updated_at = now(), last_moved_at = now()`);
    const pairId = randomUUID();
    const common = {
      companyId: input.companyId,
      locationId: input.locationId,
      productId: input.productId,
      lotId: null,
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
