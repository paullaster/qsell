import { and, eq, sql } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { stockBinBalances, stockBins, stockLocations } from '@/server/db/drizzle/schema';
import type { DecisionLog } from '@/server/kernel/decision-log/service';
import { StockError } from './errors';

export interface GoLiveCheck {
  /** Each thing that stops the switch, in words. Empty when it can be switched on. */
  blockers: string[];
  /** Products with stock at the location now: each goes into the unassigned bin to start with. */
  productsWithStock: number;
  /** Bins made (not counting the unassigned bin). */
  bins: number;
}

/**
 * Switching a location on for bins, and off again. Switching on puts everything the location holds into its unassigned bin, in one
 * step, so the bins add up to the location from that moment; people then move stock to its real place. Neither direction changes any
 * quantity, cost or figure in the books. Design: docs/architecture/bins-and-putaway.md §12.1.
 */
export class BinModeService {
  constructor(
    private readonly db: DrizzleDb,
    private readonly decisionLog: DecisionLog,
  ) {}

  private async location(companyId: string, id: string, w: Pick<DrizzleDb, 'select'> = this.db) {
    const [row] = await w
      .select()
      .from(stockLocations)
      .where(and(eq(stockLocations.companyId, companyId), eq(stockLocations.id, id)))
      .limit(1);
    if (row === undefined || row.kind === 'transit')
      throw new StockError('That location could not be found.', 'NOT_FOUND');
    return row;
  }

  /** What stands in the way of switching a location on, and what the switch would do. Nothing is changed. */
  async check(
    companyId: string,
    locationId: string,
    w: Pick<DrizzleDb, 'select' | 'execute'> = this.db,
  ): Promise<GoLiveCheck> {
    const location = await this.location(companyId, locationId, w);
    const blockers: string[] = [];
    if (location.binMode !== 'off') blockers.push('This location already uses bins.');
    if (!location.isActive) blockers.push('The location is stopped.');
    if (location.binLevels === null) blockers.push('Name the levels of the location first.');
    if (location.allowNegative)
      blockers.push(
        'The location may go below zero, which bins cannot follow. Turn that off first.',
      );
    const [bins] = await w
      .select({ n: sql<number>`count(*)::int` })
      .from(stockBins)
      .where(
        and(
          eq(stockBins.locationId, locationId),
          eq(stockBins.isLeaf, true),
          eq(stockBins.isActive, true),
          eq(stockBins.isSystem, false),
        ),
      );
    if ((bins?.n ?? 0) === 0) blockers.push('Make at least one bin first.');
    const [held] = await w.execute<{ negative: number; withStock: number }>(sql`
      SELECT count(*) FILTER (WHERE q < 0)::int AS negative, count(*) FILTER (WHERE q > 0)::int AS "withStock"
      FROM (SELECT sum(on_hand) AS q FROM stock_balances WHERE location_id = ${locationId}::uuid GROUP BY product_id) t`);
    if ((held?.negative ?? 0) > 0)
      blockers.push(
        `${String(held?.negative ?? 0)} product(s) show less than zero here. Correct them with a count first.`,
      );
    return { blockers, productsWithStock: held?.withStock ?? 0, bins: bins?.n ?? 0 };
  }

  /** Switches a location on for bins (Track mode) and puts what it holds in the unassigned bin. Refused with the reasons from `check`. */
  async goLive(companyId: string, locationId: string, actor: string): Promise<{ placed: number }> {
    return await this.db.transaction(async (tx) => {
      // Stock movements read the location with a key-share lock; this waits for the ones in flight and holds off new ones.
      await tx
        .select({ id: stockLocations.id })
        .from(stockLocations)
        .where(eq(stockLocations.id, locationId))
        .for('update');
      const check = await this.check(companyId, locationId, tx);
      if (check.blockers.length > 0)
        throw new StockError(check.blockers.join(' '), 'CANNOT_GO_LIVE');
      const [system] = await tx
        .select({ id: stockBins.id })
        .from(stockBins)
        .where(and(eq(stockBins.locationId, locationId), eq(stockBins.isSystem, true)))
        .limit(1);
      if (system === undefined)
        throw new StockError(
          'This location has no unassigned bin. Save its setup again.',
          'NO_SYSTEM_BIN',
        );
      // Hold every balance of the location still while its figures are copied.
      await tx.execute(
        sql`SELECT 1 FROM stock_balances WHERE location_id = ${locationId}::uuid FOR UPDATE`,
      );
      const placed = [
        ...(await tx.execute<{ product_id: string }>(sql`
          WITH s AS (SELECT product_id, sum(on_hand) AS q FROM stock_balances WHERE location_id = ${locationId}::uuid GROUP BY product_id HAVING sum(on_hand) > 0),
          b AS (
            INSERT INTO stock_bin_balances (company_id, location_id, product_id, bin_id, on_hand, unavailable)
            SELECT ${companyId}::uuid, ${locationId}::uuid, product_id, ${system.id}::uuid, q, false FROM s
            RETURNING product_id, on_hand
          )
          INSERT INTO stock_bin_movements (company_id, location_id, product_id, bin_id, quantity, kind, actor_type, actor_id, note)
          SELECT ${companyId}::uuid, ${locationId}::uuid, product_id, ${system.id}::uuid, on_hand, 'opening', 'user', ${actor}, 'Everything the location held when bins were switched on'
          FROM b RETURNING product_id`)),
      ].length;
      await tx
        .update(stockLocations)
        .set({ binMode: 'track', binsWentLiveAt: sql`now()`, updatedAt: sql`now()` })
        .where(eq(stockLocations.id, locationId));
      await this.decisionLog.record(
        {
          companyId,
          subject: { type: 'stock_location', id: locationId },
          action: 'stock.bins.went_live',
          actor: { type: 'user', id: actor },
          from: 'off',
          to: 'track',
          outcome: { productsPlaced: placed, bins: check.bins },
        },
        tx,
      );
      return { placed };
    });
  }

  /**
   * Switches a location off for bins. The bin ledger keeps its history; what each bin held is written out with a closing line and the
   * bin balances are removed, since they are not kept up to date for a location with bins off. Stock that sat in bins that are not for
   * sale becomes available to sell again, so the reason is asked for and the count of such products is returned.
   */
  async windDown(
    companyId: string,
    locationId: string,
    reasonInput: unknown,
    actor: string,
  ): Promise<{ released: number }> {
    const reason = typeof reasonInput === 'string' ? reasonInput.trim().slice(0, 200) : '';
    if (reason === '')
      throw new StockError('Say why bins are being switched off.', 'REASON_NEEDED');
    return await this.db.transaction(async (tx) => {
      await tx
        .select({ id: stockLocations.id })
        .from(stockLocations)
        .where(eq(stockLocations.id, locationId))
        .for('update');
      const location = await this.location(companyId, locationId, tx);
      if (location.binMode === 'off')
        throw new StockError('This location does not use bins.', 'NOT_ON');
      if (location.binMode === 'directed')
        throw new StockError(
          'Switch tasks off first: this location is in directed mode.',
          'DIRECTED',
        );
      const [openLists] = await tx.execute<{ n: number }>(
        sql`SELECT count(*)::int AS n FROM stock_task_lists WHERE location_id = ${locationId}::uuid AND state IN ('open','assigned','in_progress')`,
      );
      if ((openLists?.n ?? 0) > 0)
        throw new StockError(
          `Finish or cancel the ${String(openLists?.n)} open job list${openLists?.n === 1 ? '' : 's'} of this location first.`,
          'TASKS_OPEN',
        );
      await tx.execute(
        sql`SELECT 1 FROM stock_balances WHERE location_id = ${locationId}::uuid FOR UPDATE`,
      );
      const [unsellable] = await tx.execute<{ n: number }>(
        sql`SELECT count(DISTINCT product_id)::int AS n FROM stock_bin_balances WHERE location_id = ${locationId}::uuid AND unavailable AND on_hand > 0`,
      );
      await tx.execute(sql`
        INSERT INTO stock_bin_movements (company_id, location_id, product_id, lot_id, bin_id, quantity, kind, actor_type, actor_id, note)
        SELECT company_id, location_id, product_id, lot_id, bin_id, -on_hand, 'wind_down', 'user', ${actor}, ${reason}
        FROM stock_bin_balances WHERE location_id = ${locationId}::uuid AND on_hand > 0`);
      await tx.delete(stockBinBalances).where(eq(stockBinBalances.locationId, locationId));
      await tx.execute(
        sql`UPDATE stock_balances SET unavailable = 0, version = version + 1, updated_at = now() WHERE location_id = ${locationId}::uuid AND unavailable <> 0`,
      );
      await tx
        .update(stockLocations)
        .set({ binMode: 'off', updatedAt: sql`now()` })
        .where(eq(stockLocations.id, locationId));
      await this.decisionLog.record(
        {
          companyId,
          subject: { type: 'stock_location', id: locationId },
          action: 'stock.bins.wound_down',
          actor: { type: 'user', id: actor },
          from: location.binMode,
          to: 'off',
          reason: { text: reason },
          outcome: { productsReleased: unsellable?.n ?? 0 },
        },
        tx,
      );
      return { released: unsellable?.n ?? 0 };
    });
  }

  /**
   * Switches a location between Track (the system chooses bins) and Directed (job lists tell people where to put and take stock).
   * No stock moves and nothing in the books changes. Going back to Track needs every job list finished or cancelled.
   */
  async setDirected(companyId: string, locationId: string, on: boolean, reasonInput: unknown, actor: string): Promise<{ mode: 'track' | 'directed' }> {
    const reason = typeof reasonInput === 'string' ? reasonInput.trim().slice(0, 200) : '';
    if (reason === '') throw new StockError('Say why, so the next person knows.', 'REASON_NEEDED');
    return await this.db.transaction(async (tx) => {
      await tx.select({ id: stockLocations.id }).from(stockLocations).where(eq(stockLocations.id, locationId)).for('update');
      const location = await this.location(companyId, locationId, tx);
      if (location.binMode === 'off') throw new StockError('Switch bins on first. Job lists need a location that uses bins.', 'NOT_ON');
      if (on && location.binMode === 'directed') throw new StockError('This location already works from job lists.', 'ALREADY');
      if (!on && location.binMode === 'track') throw new StockError('This location is not working from job lists.', 'ALREADY');
      if (!on) {
        const [openLists] = await tx.execute<{ n: number }>(
          sql`SELECT count(*)::int AS n FROM stock_task_lists WHERE location_id = ${locationId}::uuid AND state IN ('open','assigned','in_progress')`,
        );
        if ((openLists?.n ?? 0) > 0) throw new StockError(`Finish or cancel the ${String(openLists?.n)} open job list${openLists?.n === 1 ? '' : 's'} first.`, 'TASKS_OPEN');
      }
      const mode = on ? 'directed' : 'track';
      await tx.update(stockLocations).set({ binMode: mode, updatedAt: sql`now()` }).where(eq(stockLocations.id, locationId));
      await this.decisionLog.record(
        { companyId, subject: { type: 'stock_location', id: locationId }, action: on ? 'stock.bins.directed_on' : 'stock.bins.directed_off', actor: { type: 'user', id: actor }, from: location.binMode, to: mode, reason: { text: reason } },
        tx,
      );
      return { mode };
    });
  }
}
