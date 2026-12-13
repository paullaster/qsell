import { and, asc, eq, gt, type SQL } from 'drizzle-orm';
import { baseUnitCodes } from '@/server/domains/units/product-units';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { products, stockBinBalances, stockBins, stockLocations, stockLots } from '@/server/db/drizzle/schema';
import { afterCursor, matching, pageOf, PAGE_SIZE } from '@/server/domains/settings/paging';
import { StockError } from './errors';
import { BinLedger } from './bin-ledger';

export interface BinStockView {
  id: string;
  productId: string;
  productName: string;
  sku: string;
  unit: string;
  binId: string;
  binCode: string;
  labelCode: string;
  onHand: number;
  allocated: number;
  /** In a bin that is not for sale, so it is held out of what can be sold. */
  unavailable: boolean;
  expiresOn: string | null;
  /** The batch this stock belongs to, for a product followed by batch. */
  lotId: string | null;
  lotCode: string | null;
}

/**
 * What is in the bins of a location, and moving it between them. A search by product answers "where is it"; a search by bin code
 * answers "what is in it". Design: docs/architecture/bins-and-putaway.md §15.
 */
export class BinStockService {
  private readonly ledger = new BinLedger();

  constructor(private readonly db: DrizzleDb) {}

  async page(
    companyId: string,
    locationId: string,
    input: { query?: string; cursor?: string | null },
  ): Promise<{ rows: BinStockView[]; nextCursor: string | null }> {
    const query = (input.query ?? '').trim().slice(0, 60);
    const conditions: (SQL | undefined)[] = [
      eq(stockBinBalances.companyId, companyId),
      eq(stockBinBalances.locationId, locationId),
      gt(stockBinBalances.onHand, 0),
      matching(query, [products.name, products.sku, stockBins.fullCode, stockBins.labelCode]),
      afterCursor(input.cursor, stockBins.fullCode, stockBinBalances.id),
    ];
    const rows = await this.db
      .select({
        b: stockBinBalances,
        name: products.name,
        sku: products.sku,
        binCode: stockBins.fullCode,
        labelCode: stockBins.labelCode,
        lotCode: stockLots.code,
      })
      .from(stockBinBalances)
      .innerJoin(products, eq(products.id, stockBinBalances.productId))
      .innerJoin(stockBins, eq(stockBins.id, stockBinBalances.binId))
      .leftJoin(stockLots, eq(stockLots.id, stockBinBalances.lotId))
      .where(and(...conditions))
      .orderBy(asc(stockBins.fullCode), asc(stockBinBalances.id))
      .limit(PAGE_SIZE + 1);
    const page = pageOf(rows, PAGE_SIZE, (r) => ({ k: r.binCode, id: r.b.id }));
    const unitOf = await baseUnitCodes(this.db, page.rows.map((r) => r.b.productId));
    return {
      rows: page.rows.map(({ b, name, sku, binCode, labelCode, lotCode }) => ({
        id: b.id,
        productId: b.productId,
        productName: name,
        sku,
        unit: unitOf.get(b.productId) ?? '',
        binId: b.binId,
        binCode,
        labelCode,
        onHand: b.onHand,
        allocated: b.allocated,
        unavailable: b.unavailable,
        expiresOn: b.expiresOn,
        lotId: b.lotId ?? null,
        lotCode: lotCode ?? null,
      })),
      nextCursor: page.nextCursor,
    };
  }

  /** Moves stock between two bins of a location that uses bins. One transaction; nothing reaches the books. */
  async move(
    companyId: string,
    locationId: string,
    input: {
      productId: unknown;
      fromBinId: unknown;
      toBinId: unknown;
      quantity: unknown;
      lotId?: unknown;
      note?: unknown;
    },
    actor: string,
  ): Promise<{ pairId: string }> {
    const [location] = await this.db
      .select({ id: stockLocations.id, binMode: stockLocations.binMode })
      .from(stockLocations)
      .where(and(eq(stockLocations.companyId, companyId), eq(stockLocations.id, locationId)))
      .limit(1);
    if (location === undefined)
      throw new StockError('That location could not be found.', 'NOT_FOUND');
    if (location.binMode === 'off')
      throw new StockError(
        'This location is not using bins yet. Switch bins on first.',
        'BINS_OFF',
      );
    if (
      typeof input.productId !== 'string' ||
      typeof input.fromBinId !== 'string' ||
      typeof input.toBinId !== 'string'
    )
      throw new StockError('Choose the product and both bins.', 'BAD_INPUT');
    const quantity =
      typeof input.quantity === 'number' || typeof input.quantity === 'string'
        ? Number(input.quantity)
        : Number.NaN;
    const note = typeof input.note === 'string' ? input.note.trim().slice(0, 200) : '';
    return await this.db.transaction(
      async (tx) =>
        await this.ledger.move(tx, {
          companyId,
          locationId,
          productId: input.productId as string,
          fromBinId: input.fromBinId as string,
          toBinId: input.toBinId as string,
          quantity,
          ...(typeof input.lotId === 'string' ? { lotId: input.lotId } : {}),
          actor: { type: 'user', id: actor },
          reasonCode: 'bin_move',
          note,
        }),
    );
  }
}
