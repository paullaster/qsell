'use server';

import { baseUnitCodes } from '@/server/domains/units/product-units';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { drizzleDb } from '@/server/db/drizzle/client';
import { orderItems, stockLocations, stockLots, stockReservations, stockTaskLists } from '@/server/db/drizzle/schema';
import { getContainer } from '@/server/di/container';
import { canPermission } from '@/server/domains/access-control/guard';
import { idOf, runStock } from './action-support';
import { StockError } from './errors';

export interface OrderStockHold {
  id: string;
  locationId: string;
  locationCode: string;
  locationName: string;
  quantity: number;
  consumed: number;
  released: number;
  state: string;
  createdAt: string;
  stateChangedAt: string;
  expiresAt: string | null;
  reason: string | null;
  /** Why this location, in words. */
  why: string | null;
}

export interface OrderStockLine {
  productId: string;
  productName: string;
  ordered: number;
  /** The unit the line was ordered in. */
  unit: string;
  /** The unit the holds are counted in: the item's own. */
  holdUnit: string;
  /** The batch the line asked for, when it did. */
  batch: string | null;
  holds: OrderStockHold[];
}

export interface OrderPickList {
  id: string;
  number: string;
  state: string;
}

export interface OrderStockView {
  /** Whether the new stock ledger is the truth: without it nothing is held per location and there is nothing to show. */
  ledgerOn: boolean;
  lines: OrderStockLine[];
  /** The pick lists already made for the order. */
  lists: OrderPickList[];
  /** Some stock of the order is still held, at a place that works from job lists, so a pick list can be made. */
  canMakeList: boolean;
  may: { resource: boolean; pick: boolean };
}

const WHY: Record<string, string> = {
  whole_order_at_one_location: 'The whole order could come from here',
  line_at_one_location: 'This product could come from here',
  line_split_across_locations: 'No single place had enough, so it was split',
  re_sourced: 'Moved here by a person',
};

function whyOf(sourcing: Record<string, unknown>): string | null {
  const rule = typeof sourcing.rule === 'string' ? sourcing.rule : '';
  const base = WHY[rule] ?? null;
  const from = Array.isArray(sourcing.from) ? sourcing.from.filter((x): x is string => typeof x === 'string') : [];
  const why = typeof sourcing.reason === 'string' ? sourcing.reason : '';
  if (rule === 're_sourced') return `${base ?? ''}${from.length > 0 ? `, from ${from.join(', ')}` : ''}${why === '' ? '' : `: ${why}`}`;
  return base;
}

/** Where each line of an order is held, and the life of each hold. */
export async function orderStockAction(orderId: unknown) {
  return await runStock('stock:read', async (ctx): Promise<OrderStockView> => {
    if (typeof orderId !== 'string' || orderId === '' || orderId.length > 100) throw new StockError('That order could not be found.', 'NOT_FOUND');
    const ledgerOn = (await getContainer().stockSettings.get()).ledgerMode;
    const items = await drizzleDb.select({ productId: orderItems.productId, name: orderItems.productName, quantity: orderItems.quantity, unitCode: orderItems.unitCode, batch: stockLots.code }).from(orderItems).leftJoin(stockLots, eq(stockLots.id, orderItems.lotId)).where(eq(orderItems.orderId, orderId));
    const baseOf = await baseUnitCodes(drizzleDb, items.map((i) => i.productId));
    const holds = await drizzleDb
      .select({ h: stockReservations, code: stockLocations.code, name: stockLocations.name })
      .from(stockReservations)
      .innerJoin(stockLocations, eq(stockLocations.id, stockReservations.locationId))
      .where(and(eq(stockReservations.companyId, ctx.companyId), eq(stockReservations.refType, 'order'), eq(stockReservations.refId, orderId)))
      .orderBy(asc(stockReservations.createdAt), asc(stockReservations.id));
    const resource = await canPermission('orders:update');
    const pick = await canPermission('stock:tasks_manage');
    const open = holds.filter((x) => x.h.state === 'held' || x.h.state === 'partly_consumed');
    const directed = open.length === 0 ? [] : await drizzleDb.select({ id: stockLocations.id }).from(stockLocations).where(and(inArray(stockLocations.id, [...new Set(open.map((x) => x.h.locationId))]), eq(stockLocations.binMode, 'directed')));
    const lists = await drizzleDb.select({ id: stockTaskLists.id, number: stockTaskLists.number, state: stockTaskLists.state }).from(stockTaskLists).where(and(eq(stockTaskLists.companyId, ctx.companyId), eq(stockTaskLists.kind, 'pick'), eq(stockTaskLists.sourceType, 'order'), eq(stockTaskLists.sourceId, orderId))).orderBy(asc(stockTaskLists.createdAt));
    const lines: OrderStockLine[] = items.map((i) => ({
      productId: i.productId,
      productName: i.name,
      ordered: i.quantity,
      unit: i.unitCode ?? baseOf.get(i.productId) ?? '',
      holdUnit: baseOf.get(i.productId) ?? '',
      batch: i.batch,
      holds: holds
        .filter((x) => x.h.productId === i.productId)
        .map((x) => ({
          id: x.h.id,
          locationId: x.h.locationId,
          locationCode: x.code,
          locationName: x.name,
          quantity: x.h.quantity,
          consumed: x.h.consumed,
          released: x.h.released,
          state: x.h.state,
          createdAt: x.h.createdAt.toISOString(),
          stateChangedAt: x.h.stateChangedAt.toISOString(),
          expiresAt: x.h.expiresAt?.toISOString() ?? null,
          reason: x.h.reason,
          why: whyOf(x.h.sourcing),
        })),
    }));
    return { ledgerOn, lines, lists, canMakeList: directed.length > 0 && lists.every((l) => l.state === 'cancelled' || l.state === 'done'), may: { resource, pick } };
  });
}

/** Takes an order's stock for one product from another location, before it is picked. Needs the right to change the order. */
export async function resourceOrderStockAction(orderId: unknown, productId: unknown, toLocationId: unknown, reason: unknown) {
  return await runStock('orders:update', async (ctx) => {
    if (typeof orderId !== 'string' || orderId === '' || orderId.length > 100) throw new StockError('That order could not be found.', 'NOT_FOUND');
    if (typeof productId !== 'string' || productId === '' || productId.length > 100) throw new StockError('That product is not on the order.', 'NOT_FOUND');
    return await getContainer().stockReservations.resource({
      companyId: ctx.companyId,
      refType: 'order',
      refId: orderId,
      productId,
      toLocationId: idOf(toLocationId, 'location'),
      reason: typeof reason === 'string' ? reason : '',
      actor: ctx.userId,
    });
  }, ['/admin/orders']);
}

