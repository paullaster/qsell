import { and, asc, eq, sql } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { products, stockLots } from '@/server/db/drizzle/schema';
import {
  canChangeState,
  DEFAULT_NEAR_EXPIRY_DAYS,
  daysToExpiry,
  expiryBand,
  isLotState,
  isTrackingKind,
  type ExpiryBand,
  type LotState,
  type TrackingKind,
} from '@/lib/lots';
import { businessDate } from '@/server/kernel/numbering/business-date';
import type { DecisionLog } from '@/server/kernel/decision-log/service';
import { decodeCursor, encodeCursor, escapeLike } from '@/server/domains/lookups/request';
import { PAGE_SIZE } from '@/server/domains/settings/paging';
import { StockError } from './errors';

export const LOT_BANDS = ['all', 'near', 'expired', 'hold', 'recalled'] as const;
export type LotBand = (typeof LOT_BANDS)[number];

export interface LotView {
  id: string;
  productId: string;
  productName: string;
  sku: string;
  code: string;
  manufacturedOn: string | null;
  expiresOn: string | null;
  state: LotState;
  stateReason: string | null;
  /** What is in bins now, in all locations. */
  onHand: number;
  daysLeft: number | null;
  band: ExpiryBand;
}

export interface LotHolding {
  locationCode: string;
  binCode: string;
  onHand: number;
  unavailable: boolean;
}

export interface TrackingView {
  productId: string;
  productName: string;
  sku: string;
  tracking: TrackingKind;
  shelfLifeDays: number | null;
  nearExpiryDays: number | null;
}

const MAX_TRIES = 3;
class Retry extends Error {}

/**
 * Batches and their dates: what is held, what is near its date, and putting a batch on hold, releasing it, recalling it, or marking
 * it expired. A batch that is not good cannot be sold, so changing it moves the stock in its bins in and out of what can be sold.
 * Design: docs/architecture/bins-and-putaway.md §8.
 */
export class StockLotService {
  constructor(
    private readonly db: DrizzleDb,
    private readonly decisionLog: DecisionLog,
  ) {}

  async page(
    companyId: string,
    input: { query?: string; band?: string; withStock?: boolean; cursor?: string | null },
  ): Promise<{ rows: LotView[]; nextCursor: string | null }> {
    const today = businessDate();
    const band: LotBand = (LOT_BANDS as readonly string[]).includes(input.band ?? '')
      ? (input.band as LotBand)
      : 'all';
    const query = (input.query ?? '').trim().slice(0, 60);
    const after =
      typeof input.cursor === 'string' && input.cursor !== '' ? decodeCursor(input.cursor) : null;
    const filters = [
      sql`l.company_id = ${companyId}::uuid`,
      query === ''
        ? sql`true`
        : sql`(p.name ILIKE ${`%${escapeLike(query)}%`} OR p.sku ILIKE ${`%${escapeLike(query)}%`} OR l.code ILIKE ${`%${escapeLike(query)}%`})`,
      input.withStock === false
        ? sql`true`
        : sql`EXISTS (SELECT 1 FROM stock_bin_balances sb WHERE sb.lot_id = l.id AND sb.on_hand > 0)`,
      band === 'near'
        ? sql`(l.state IN ('ok','hold') AND l.expires_on >= ${today}::date AND l.expires_on <= ${today}::date + coalesce(p.near_expiry_days, ${DEFAULT_NEAR_EXPIRY_DAYS}))`
        : sql`true`,
      band === 'expired' ? sql`l.state = 'expired'` : sql`true`,
      band === 'hold' ? sql`l.state = 'hold'` : sql`true`,
      band === 'recalled' ? sql`l.state = 'recalled'` : sql`true`,
      after === null
        ? sql`true`
        : sql`(coalesce(l.expires_on::text, '9999-12-31'), l.id::text) > (${after.k}, ${after.id})`,
    ];
    const rows = [
      ...(await this.db.execute<{
        id: string;
        product_id: string;
        name: string;
        sku: string;
        code: string;
        manufactured_on: string | null;
        expires_on: string | null;
        state: string;
        state_reason: string | null;
        near_expiry_days: number | null;
        on_hand: string;
        k: string;
      }>(sql`
        SELECT l.id, l.product_id, p.name, p.sku, l.code, l.manufactured_on::text AS manufactured_on, l.expires_on::text AS expires_on,
               l.state, l.state_reason, p.near_expiry_days,
               coalesce((SELECT sum(sb.on_hand) FROM stock_bin_balances sb WHERE sb.lot_id = l.id), 0) AS on_hand,
               coalesce(l.expires_on::text, '9999-12-31') AS k
        FROM stock_lots l JOIN products p ON p.id = l.product_id
        WHERE ${sql.join(filters, sql` AND `)}
        ORDER BY k, l.id::text
        LIMIT ${PAGE_SIZE + 1}`)),
    ];
    const page = rows.slice(0, PAGE_SIZE);
    const last = page.at(-1);
    return {
      rows: page.map((r) => ({
        id: r.id,
        productId: r.product_id,
        productName: r.name,
        sku: r.sku,
        code: r.code,
        manufacturedOn: r.manufactured_on,
        expiresOn: r.expires_on,
        state: isLotState(r.state) ? r.state : 'ok',
        stateReason: r.state_reason,
        onHand: Number(r.on_hand),
        daysLeft: r.expires_on === null ? null : daysToExpiry(r.expires_on, today),
        band: expiryBand(r.expires_on, today, r.near_expiry_days),
      })),
      nextCursor:
        rows.length > PAGE_SIZE && last !== undefined
          ? encodeCursor({ k: last.k, id: last.id })
          : null,
    };
  }

  /** Where a batch is now: every bin that holds any of it, in every location. */
  async holdings(companyId: string, lotId: string): Promise<LotHolding[]> {
    const rows = [
      ...(await this.db.execute<{
        location_code: string;
        bin_code: string;
        on_hand: string;
        unavailable: boolean;
      }>(sql`
        SELECT loc.code AS location_code, b.full_code AS bin_code, sb.on_hand, sb.unavailable
        FROM stock_bin_balances sb
        JOIN stock_bins b ON b.id = sb.bin_id
        JOIN stock_locations loc ON loc.id = sb.location_id
        WHERE sb.lot_id = ${lotId}::uuid AND sb.company_id = ${companyId}::uuid AND sb.on_hand > 0
        ORDER BY loc.code, b.full_code LIMIT 200`)),
    ];
    return rows.map((r) => ({
      locationCode: r.location_code,
      binCode: r.bin_code,
      onHand: Number(r.on_hand),
      unavailable: r.unavailable,
    }));
  }

  /**
   * Puts a batch on hold, releases it, or recalls it. Needs a reason, which is kept. The stock of the batch in bins is held out of
   * what can be sold (or put back) in the same step, in every location.
   */
  async setState(
    companyId: string,
    lotId: string,
    to: unknown,
    reasonInput: unknown,
    actor: string,
  ): Promise<{ places: number }> {
    if (!isLotState(to)) throw new StockError('Choose what to do with the batch.', 'BAD_STATE');
    const reason = typeof reasonInput === 'string' ? reasonInput.trim().slice(0, 200) : '';
    if (reason === '') throw new StockError('Say why, so the next person knows.', 'REASON_NEEDED');
    return await this.change(companyId, lotId, to, reason, actor);
  }

  /** Marks every batch whose date has passed as expired. Run when the screen opens and by a job; it only ever moves batches one way. */
  async expireDue(companyId: string, limit = 100): Promise<{ expired: number }> {
    const today = businessDate();
    const due = await this.db
      .select({ id: stockLots.id })
      .from(stockLots)
      .where(
        and(
          eq(stockLots.companyId, companyId),
          sql`${stockLots.state} IN ('ok','hold') AND ${stockLots.expiresOn} < ${today}::date`,
        ),
      )
      .orderBy(asc(stockLots.expiresOn))
      .limit(limit);
    let expired = 0;
    for (const { id } of due) {
      await this.change(companyId, id, 'expired', 'The expiry date has passed', 'system', true);
      expired += 1;
    }
    return { expired };
  }

  private async change(
    companyId: string,
    lotId: string,
    to: LotState,
    reason: string,
    actor: string,
    bySystem = false,
  ): Promise<{ places: number }> {
    for (let attempt = 0; attempt < MAX_TRIES; attempt += 1) {
      try {
        return await this.changeOnce(companyId, lotId, to, reason, actor, bySystem);
      } catch (error) {
        if (!(error instanceof Retry)) throw error;
      }
    }
    throw new StockError('Stock of this batch was moving while it was changed. Try again.', 'BUSY');
  }

  private async changeOnce(
    companyId: string,
    lotId: string,
    to: LotState,
    reason: string,
    actor: string,
    bySystem: boolean,
  ): Promise<{ places: number }> {
    return await this.db.transaction(async (tx) => {
      const pairsOf = async () =>
        [
          ...(await tx.execute<{ location_id: string; product_id: string }>(sql`
            SELECT DISTINCT location_id, product_id FROM stock_bin_balances WHERE lot_id = ${lotId}::uuid ORDER BY location_id, product_id`)),
        ].map((r) => `${r.location_id}|${r.product_id}`);
      // The same order as a stock movement takes its locks in: the location's balance first, then the batch.
      const before = await pairsOf();
      for (const pair of before) {
        const [loc, prod] = pair.split('|');
        await tx.execute(
          sql`SELECT 1 FROM stock_balances WHERE location_id = ${loc}::uuid AND product_id = ${prod} ORDER BY shard FOR UPDATE`,
        );
      }
      const [lot] = await tx
        .select()
        .from(stockLots)
        .where(and(eq(stockLots.id, lotId), eq(stockLots.companyId, companyId)))
        .for('update')
        .limit(1);
      if (lot === undefined) throw new StockError('That batch could not be found.', 'NOT_FOUND');
      const now = await pairsOf();
      if (now.some((p) => !before.includes(p))) throw new Retry();
      const from = isLotState(lot.state) ? lot.state : 'ok';
      if (!bySystem) {
        const allowed = canChangeState(from, to);
        if (!allowed.ok) throw new StockError(allowed.error, 'BAD_STATE');
      } else if (from === to || from === 'recalled') {
        return { places: 0 };
      }
      await tx
        .update(stockLots)
        .set({ state: to, stateReason: reason })
        .where(eq(stockLots.id, lotId));
      const notSellable = to !== 'ok';
      await tx.execute(sql`
        UPDATE stock_bin_balances sb
        SET unavailable = (NOT t.counts_as_available) OR ${notSellable}, version = sb.version + 1, updated_at = now()
        FROM stock_bins b JOIN stock_bin_types t ON t.id = b.bin_type_id
        WHERE sb.lot_id = ${lotId}::uuid AND b.id = sb.bin_id`);
      for (const pair of now) {
        const [loc, prod] = pair.split('|');
        await tx.execute(sql`
          UPDATE stock_balances s
          SET unavailable = coalesce((SELECT sum(sb.on_hand) FROM stock_bin_balances sb WHERE sb.location_id = s.location_id AND sb.product_id = s.product_id AND sb.unavailable), 0),
              version = s.version + 1, updated_at = now()
          WHERE s.location_id = ${loc}::uuid AND s.product_id = ${prod} AND s.shard = 0`);
      }
      await this.decisionLog.record(
        {
          companyId,
          subject: { type: 'stock_lot', id: lotId },
          action: 'stock.lot.state_changed',
          actor: bySystem ? { type: 'system', id: 'expiry' } : { type: 'user', id: actor },
          from,
          to,
          reason: { text: reason },
          outcome: { places: now.length, product: lot.productId, batch: lot.code },
        },
        tx,
      );
      return { places: now.length };
    });
  }

  // ---- following a product by batch ----------------------------------------------------------------------------------------------

  async tracking(productId: string): Promise<TrackingView> {
    const [p] = await this.db
      .select({
        id: products.id,
        name: products.name,
        sku: products.sku,
        tracking: products.tracking,
        shelfLifeDays: products.shelfLifeDays,
        nearExpiryDays: products.nearExpiryDays,
      })
      .from(products)
      .where(eq(products.id, productId))
      .limit(1);
    if (p === undefined) throw new StockError('That product could not be found.', 'NOT_FOUND');
    return {
      productId: p.id,
      productName: p.name,
      sku: p.sku,
      tracking: p.tracking,
      shelfLifeDays: p.shelfLifeDays,
      nearExpiryDays: p.nearExpiryDays,
    };
  }

  /**
   * Sets whether a product is followed by batch and expiry date, how long it keeps, and how early it counts as near its date. Stock
   * the product already has in bins goes into one batch called OPENING with no date, so nothing is unaccounted for; it can be split by
   * count. Going back to not following it is refused while any stock sits in a batch.
   */
  async setTracking(
    companyId: string,
    productId: string,
    input: { tracking: unknown; shelfLifeDays?: unknown; nearExpiryDays?: unknown },
    actor: string,
  ): Promise<{ converted: number }> {
    if (!isTrackingKind(input.tracking))
      throw new StockError('Choose how the product is followed.', 'BAD_TRACKING');
    const whole = (v: unknown, what: string, max: number, min: number): number | null => {
      if (v === undefined || v === null || v === '') return null;
      const n = typeof v === 'number' || typeof v === 'string' ? Number(v) : Number.NaN;
      if (!Number.isInteger(n) || n < min || n > max)
        throw new StockError(
          `${what} is a whole number of days from ${String(min)} to ${String(max)}, or left empty.`,
          'BAD_TRACKING',
        );
      return n;
    };
    const shelfLife = whole(input.shelfLifeDays, 'How long it keeps', 36500, 1);
    const near = whole(input.nearExpiryDays, 'The days before expiry that count as near', 3650, 0);
    const tracking = input.tracking;
    return await this.db.transaction(async (tx) => {
      const [p] = await tx
        .select({ id: products.id, tracking: products.tracking, kind: products.inventoryKind })
        .from(products)
        .where(eq(products.id, productId))
        .for('update')
        .limit(1);
      if (p === undefined) throw new StockError('That product could not be found.', 'NOT_FOUND');
      if (tracking !== 'none' && p.kind !== 'inventory')
        throw new StockError(
          'Only products held in stock can be followed by batch.',
          'NOT_INVENTORY',
        );
      let converted = 0;
      if (p.tracking === 'none' && tracking !== 'none') {
        const pairs = [
          ...(await tx.execute<{ location_id: string }>(
            sql`SELECT DISTINCT location_id FROM stock_bin_balances WHERE product_id = ${productId} AND lot_id IS NULL AND on_hand > 0 ORDER BY location_id`,
          )),
        ];
        for (const { location_id: loc } of pairs)
          await tx.execute(
            sql`SELECT 1 FROM stock_balances WHERE location_id = ${loc}::uuid AND product_id = ${productId} ORDER BY shard FOR UPDATE`,
          );
        if (pairs.length > 0) {
          const [lot] = await tx
            .insert(stockLots)
            .values({
              companyId,
              productId,
              code: 'OPENING',
              receivedOn: businessDate(),
              createdBy: actor,
              state: 'ok',
            })
            .onConflictDoNothing()
            .returning({ id: stockLots.id });
          const lotId =
            lot?.id ??
            (
              await tx
                .select({ id: stockLots.id })
                .from(stockLots)
                .where(
                  and(
                    eq(stockLots.productId, productId),
                    sql`lower(${stockLots.code}) = 'opening'`,
                  ),
                )
                .limit(1)
            )[0]?.id;
          if (lotId === undefined)
            throw new StockError('The opening batch could not be made.', 'NOT_SAVED');
          // Each line leaves the no-batch row and enters the opening batch, as two lines in the bin ledger so both views still add up.
          await tx.execute(sql`
            INSERT INTO stock_bin_movements (company_id, location_id, product_id, lot_id, bin_id, quantity, kind, actor_type, actor_id, note)
            SELECT company_id, location_id, product_id, NULL, bin_id, -on_hand, 'status_change', 'user', ${actor}, 'Followed by batch from now on' FROM stock_bin_balances WHERE product_id = ${productId} AND lot_id IS NULL AND on_hand > 0
            UNION ALL
            SELECT company_id, location_id, product_id, ${lotId}::uuid, bin_id, on_hand, 'status_change', 'user', ${actor}, 'Followed by batch from now on' FROM stock_bin_balances WHERE product_id = ${productId} AND lot_id IS NULL AND on_hand > 0`);
          const moved = [
            ...(await tx.execute<{ id: string }>(
              sql`UPDATE stock_bin_balances SET lot_id = ${lotId}::uuid, version = version + 1, updated_at = now() WHERE product_id = ${productId} AND lot_id IS NULL AND on_hand > 0 RETURNING id`,
            )),
          ];
          converted = moved.length;
        }
      } else if (p.tracking !== 'none' && tracking === 'none') {
        const [held] = [
          ...(await tx.execute<{ n: number }>(
            sql`SELECT count(*)::int AS n FROM stock_bin_balances WHERE product_id = ${productId} AND lot_id IS NOT NULL AND on_hand > 0`,
          )),
        ];
        if ((held?.n ?? 0) > 0)
          throw new StockError(
            'Stock of this product still sits in batches. Use it up or write it off before it stops being followed by batch.',
            'HAS_LOTS',
          );
      } else if (p.tracking === 'lot' && tracking === 'lot_expiry') {
        const [undated] = [
          ...(await tx.execute<{ n: number }>(
            sql`SELECT count(*)::int AS n FROM stock_lots l WHERE l.product_id = ${productId} AND l.expires_on IS NULL AND EXISTS (SELECT 1 FROM stock_bin_balances sb WHERE sb.lot_id = l.id AND sb.on_hand > 0)`,
          )),
        ];
        if ((undated?.n ?? 0) > 0)
          throw new StockError(
            'Some batches in stock have no expiry date. Count them in again with dates first.',
            'UNDATED_LOTS',
          );
      }
      await tx
        .update(products)
        .set({ tracking, shelfLifeDays: shelfLife, nearExpiryDays: near })
        .where(eq(products.id, productId));
      await this.decisionLog.record(
        {
          companyId,
          subject: { type: 'product', id: productId },
          action: 'stock.tracking.changed',
          actor: { type: 'user', id: actor },
          from: p.tracking,
          to: tracking,
          outcome: { converted, shelfLifeDays: shelfLife, nearExpiryDays: near },
        },
        tx,
      );
      return { converted };
    });
  }
}
