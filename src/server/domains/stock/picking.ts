import { namedBatchesFor } from './sale-batches';
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { deliveries, deliveryLines, orders, stockDocumentLines, stockDocuments, stockLocations, stockReservations } from '@/server/db/drizzle/schema';
import { businessDate } from '@/server/kernel/numbering/business-date';
import { StockError } from './errors';
import type { ListContext, StockTaskService } from './tasks';

const SCALE = 1000;
const milli = (n: number): number => Math.round(n * SCALE);

type Made = Awaited<ReturnType<StockTaskService['createPickList']>>;

/**
 * Pick lists for the three things that take stock out of a location with job lists on: a sales order, a delivery and a transfer.
 * It reads what is owed from each document, works out who it is for and when it goes, and asks the task service to cover it from
 * the bins. A location that works in Track mode makes no list: the system chooses the bins when the stock is issued.
 */
export class StockPickingService {
  constructor(
    private readonly db: DrizzleDb,
    private readonly tasks: StockTaskService,
  ) {}

  private async directed(locationId: string): Promise<boolean> {
    const [l] = await this.db.select({ mode: stockLocations.binMode }).from(stockLocations).where(eq(stockLocations.id, locationId)).limit(1);
    return l?.mode === 'directed';
  }

  /**
   * A line split by the batches the order asks for: the part named for a batch is picked from that batch, the rest as the removal rules
   * choose. A line that names no batch comes back as it is.
   */
  private async byBatch(orderId: string, line: { productId: string; quantity: number; lineId: string }): Promise<{ productId: string; quantity: number; lineId: string; lot?: string }[]> {
    const out: { productId: string; quantity: number; lineId: string; lot?: string }[] = [];
    let rest = line.quantity;
    for (const named of await namedBatchesFor(this.db, orderId, line.productId)) {
      const take = Math.min(named.quantity, rest);
      if (take <= 0) continue;
      out.push({ productId: line.productId, quantity: take, lineId: `${line.lineId}:batch:${named.code}`, lot: named.code });
      rest = Math.round((rest - take) * 1000) / 1000;
    }
    return rest > 0 ? [...out, { ...line, quantity: rest }] : out;
  }

  /** The order's open holds, by place and product: what is still to leave. */
  async createForOrder(companyId: string, orderId: string, actor: string): Promise<{ lists: Made[] }> {
    if (orderId.trim() === '') throw new StockError('Choose the order.', 'BAD_INPUT');
    const [order] = await this.db.select({ id: orders.id, customerId: orders.tradeCustomerId, module: orders.salesModule }).from(orders).where(eq(orders.id, orderId)).limit(1);
    if (order === undefined) throw new StockError('That order could not be found.', 'NOT_FOUND');
    const holds = await this.db
      .select({ locationId: stockReservations.locationId, productId: stockReservations.productId, line: stockReservations.refLineId, left: sql<number>`(${stockReservations.quantity} - ${stockReservations.consumed} - ${stockReservations.released})::float8` })
      .from(stockReservations)
      .where(and(eq(stockReservations.companyId, companyId), eq(stockReservations.refType, 'order'), eq(stockReservations.refId, orderId), inArray(stockReservations.state, ['held', 'partly_consumed'])));
    const byPlace = new Map<string, { productId: string; quantity: number; lineId: string; lot?: string }[]>();
    for (const h of holds) if (h.left > 0) byPlace.set(h.locationId, [...(byPlace.get(h.locationId) ?? []), ...(await this.byBatch(orderId, { productId: h.productId, quantity: h.left, lineId: h.line }))]);
    if (byPlace.size === 0) throw new StockError('This order holds no stock that is still to leave.', 'NOTHING_TO_PICK');
    const context: ListContext = { customerId: order.customerId, channel: order.module, deliveryOn: businessDate() };
    const lists: Made[] = [];
    for (const [locationId, lines] of byPlace) {
      if (!(await this.directed(locationId))) continue;
      lists.push(await this.tasks.createPickList(companyId, locationId, actor, { type: 'order', id: orderId }, lines, context));
    }
    if (lists.length === 0) throw new StockError('The place holding this order does not work from job lists, so the system chooses the bins when the stock is issued.', 'NOT_DIRECTED');
    return { lists };
  }

  /**
   * A delivery's lines, picked from the place that holds the order's stock. The list belongs to the order (the stock leaves against
   * the order), so what is picked for one delivery is not picked again for the next.
   */
  async createForDelivery(companyId: string, deliveryId: string, actor: string): Promise<{ lists: Made[] } | null> {
    const [d] = await this.db.select({ id: deliveries.id, orderId: deliveries.orderId, number: deliveries.number }).from(deliveries).where(and(eq(deliveries.id, deliveryId), eq(deliveries.companyId, companyId))).limit(1);
    if (d === undefined) throw new StockError('That delivery could not be found.', 'NOT_FOUND');
    const lines = await this.db.select({ productId: deliveryLines.productId, quantity: sql<number>`${deliveryLines.quantity}::float8` }).from(deliveryLines).where(eq(deliveryLines.deliveryId, deliveryId));
    const holds = await this.db
      .select({ locationId: stockReservations.locationId, productId: stockReservations.productId })
      .from(stockReservations)
      .where(and(eq(stockReservations.companyId, companyId), eq(stockReservations.refType, 'order'), eq(stockReservations.refId, d.orderId), inArray(stockReservations.state, ['held', 'partly_consumed'])));
    const placeOf = new Map(holds.map((h) => [h.productId, h.locationId]));
    const [order] = await this.db.select({ customerId: orders.tradeCustomerId, module: orders.salesModule }).from(orders).where(eq(orders.id, d.orderId)).limit(1);
    const byPlace = new Map<string, { productId: string; quantity: number; lineId: string; lot?: string }[]>();
    for (const l of lines) {
      const at = placeOf.get(l.productId);
      if (at !== undefined && l.quantity > 0) byPlace.set(at, [...(byPlace.get(at) ?? []), ...(await this.byBatch(d.orderId, { productId: l.productId, quantity: l.quantity, lineId: `${d.number}:${l.productId}` }))]);
    }
    const context: ListContext = { customerId: order?.customerId ?? null, channel: order?.module ?? null, deliveryOn: businessDate() };
    const lists: Made[] = [];
    for (const [locationId, picked] of byPlace) {
      if (!(await this.directed(locationId))) continue;
      lists.push(await this.tasks.createPickList(companyId, locationId, actor, { type: 'order', id: d.orderId }, picked, context));
    }
    return lists.length === 0 ? null : { lists };
  }

  /** A transfer's lines, picked from the place the stock leaves. */
  async createForTransfer(companyId: string, documentId: string, actor: string): Promise<{ lists: Made[] } | null> {
    const [doc] = await this.db.select({ id: stockDocuments.id, from: stockDocuments.fromLocationId, kind: stockDocuments.kind }).from(stockDocuments).where(and(eq(stockDocuments.id, documentId), eq(stockDocuments.companyId, companyId))).limit(1);
    const from = doc?.kind === 'transfer' ? doc.from : null;
    if (doc === undefined || from === null) throw new StockError('That transfer could not be found.', 'NOT_FOUND');
    if (!(await this.directed(from))) return null;
    const lines = await this.db.select({ productId: stockDocumentLines.productId, quantity: sql<number>`${stockDocumentLines.quantity}::float8`, shipped: sql<number>`${stockDocumentLines.shippedQuantity}::float8`, id: stockDocumentLines.id }).from(stockDocumentLines).where(eq(stockDocumentLines.documentId, documentId));
    const owed = lines.filter((l) => milli(l.quantity) > milli(l.shipped)).map((l) => ({ productId: l.productId, quantity: (milli(l.quantity) - milli(l.shipped)) / SCALE, lineId: l.id }));
    if (owed.length === 0) return null;
    return { lists: [await this.tasks.createPickList(companyId, from, actor, { type: 'stock_transfer', id: documentId }, owed, { channel: 'transfer', deliveryOn: businessDate() })] };
  }
}
