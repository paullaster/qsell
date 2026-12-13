import { and, eq, inArray, sql } from 'drizzle-orm';
import { orderItems, products, stockBinBalances, stockBinMovements, stockLots } from '@/server/db/drizzle/schema';
import { LOT_STATE_WORDS, isExpired } from '@/lib/lots';
import type { Queryable } from './ledger';

/**
 * A sale line that names its batch. The person asks for a batch; this checks the claim against the batches themselves (the batch
 * is of that product, is good, has not expired, and has enough in bins that can be sold), and later issues that batch first.
 */

export interface NamedBatch {
  lotId: string;
  code: string;
  quantity: number;
}

export interface WantedBatch {
  productId: string;
  lotId: string;
  quantity: number;
}

const SCALE = 1000;
const milli = (n: number): number => Math.round(n * SCALE);

/** Why the batches asked for cannot be sold, in a sentence, or null when every one can. */
export async function refuseNamedBatches(db: Queryable, companyId: string, wanted: readonly WantedBatch[], today: string, audience: 'staff' | 'shop' = 'staff'): Promise<string | null> {
  if (wanted.length === 0) return null;
  const shop = audience === 'shop';
  const ids = [...new Set(wanted.map((w) => w.lotId))];
  const lots = await db
    .select({ id: stockLots.id, code: stockLots.code, productId: stockLots.productId, state: stockLots.state, expiresOn: stockLots.expiresOn, companyId: stockLots.companyId })
    .from(stockLots)
    .where(inArray(stockLots.id, ids));
  const byId = new Map(lots.map((l) => [l.id, l]));
  const kept = await db
    .select({ id: products.id, name: products.name, tracking: products.tracking })
    .from(products)
    .where(inArray(products.id, [...new Set(wanted.map((w) => w.productId))]));
  const productOf = new Map(kept.map((p) => [p.id, p]));
  for (const w of wanted) {
    const lot = byId.get(w.lotId);
    if (lot?.companyId !== companyId || lot.productId !== w.productId) return shop ? 'The best-before date you chose is not one of this item’s. Please choose again.' : 'That batch is not one of this product’s batches.';
    const product = productOf.get(w.productId);
    if (product === undefined || product.tracking === 'none' || (shop && product.tracking !== 'lot_expiry')) return shop ? `${product?.name ?? 'This item'} cannot be bought by best-before date.` : `${product?.name ?? 'This product'} is not followed by batch.`;
    if (lot.state !== 'ok' || isExpired(lot.expiresOn, today)) {
      if (shop) return `The best-before date you chose for ${product.name} is no longer available. Please choose another.`;
      if (lot.state !== 'ok') return `Batch ${lot.code} is ${LOT_STATE_WORDS[lot.state as keyof typeof LOT_STATE_WORDS].toLowerCase()} and cannot be sold.`;
      return `Batch ${lot.code} has expired and cannot be sold.`;
    }
  }
  // The same batch named on several lines is asked for once, for the total.
  const total = new Map<string, number>();
  for (const w of wanted) total.set(w.lotId, (total.get(w.lotId) ?? 0) + milli(w.quantity));
  const rooms = await db
    .select({ lotId: stockBinBalances.lotId, room: sql<number>`coalesce(sum(${stockBinBalances.onHand} - ${stockBinBalances.allocated}), 0)::float8` })
    .from(stockBinBalances)
    .where(and(inArray(stockBinBalances.lotId, ids), eq(stockBinBalances.unavailable, false)))
    .groupBy(stockBinBalances.lotId);
  const roomOf = new Map(rooms.map((r) => [r.lotId, milli(r.room)]));
  for (const [lotId, need] of total) {
    const have = roomOf.get(lotId) ?? 0;
    if (have < need) {
      const lot = byId.get(lotId);
      if (shop) return `Only ${String(have / SCALE)} of ${productOf.get(lot?.productId ?? '')?.name ?? 'this item'} are left with the best-before date you chose. Please lower the quantity or choose another date.`;
      return `Batch ${lot?.code ?? 'That batch'} has ${String(have / SCALE)} that can be sold, and ${String(need / SCALE)} was asked for.`;
    }
  }
  return null;
}

/**
 * The batches an order's lines name for a product, with how many of each are still to be issued: what the lines ask for, less what has
 * already left from that batch for this order (an earlier delivery, or another place that held part of the product).
 */
export async function namedBatchesFor(tx: Queryable, orderId: string, productId: string): Promise<NamedBatch[]> {
  const rows = await tx
    .select({ lotId: orderItems.lotId, code: stockLots.code, quantity: sql<number>`sum(${orderItems.quantity})::float8` })
    .from(orderItems)
    .innerJoin(stockLots, eq(stockLots.id, orderItems.lotId))
    .where(and(eq(orderItems.orderId, orderId), eq(orderItems.productId, productId)))
    .groupBy(orderItems.lotId, stockLots.code)
    .orderBy(stockLots.code);
  if (rows.length === 0) return [];
  const gone = await tx
    .select({ lotId: stockBinMovements.lotId, quantity: sql<number>`coalesce(sum(-${stockBinMovements.quantity}), 0)::float8` })
    .from(stockBinMovements)
    .where(and(eq(stockBinMovements.documentType, 'order'), eq(stockBinMovements.documentId, orderId), eq(stockBinMovements.productId, productId), sql`${stockBinMovements.quantity} < 0`))
    .groupBy(stockBinMovements.lotId);
  const issued = new Map(gone.map((g) => [g.lotId, g.quantity]));
  return rows.flatMap((r) => {
    if (r.lotId === null) return [];
    const left = (milli(r.quantity) - milli(issued.get(r.lotId) ?? 0)) / SCALE;
    return left > 0 ? [{ lotId: r.lotId, code: r.code, quantity: left }] : [];
  });
}

/** How much of a batch can be sold from a place now: in bins that are for sale, and not held for a pick. */
export async function batchRoomAt(tx: Queryable, locationId: string, productId: string, lotId: string): Promise<number> {
  const [row] = await tx
    .select({ room: sql<number>`coalesce(sum(${stockBinBalances.onHand} - ${stockBinBalances.allocated}), 0)::float8` })
    .from(stockBinBalances)
    .where(and(eq(stockBinBalances.locationId, locationId), eq(stockBinBalances.productId, productId), eq(stockBinBalances.lotId, lotId), eq(stockBinBalances.unavailable, false)));
  return row?.room ?? 0;
}
