'use server';

import { requirePermission } from '@/server/domains/access-control/guard';

import { revalidatePath } from 'next/cache';
import { proveOrder } from './order-proof';
import { resubmitOrderForApproval } from './approval';
import { getContainer } from '@/server/di/container';
import { drizzleDb } from '@/server/db/drizzle/client';
import { returnStates, standingOf } from './order-standing';
import type { ReturnState } from '@/lib/order-standing';
import type { Order, OrderStatus } from '@/types/index';
import { ORDER_STATUSES, counterWaitDays } from '@/lib/order-admin';

export async function listOrdersAction(): Promise<Order[]> {
  await requirePermission('orders:read');
  return getContainer().orders.listAll();
}

/** One page of orders for the admin screen, newest first: search by text and narrow by status. Failures come back as data. */
export async function ordersPageAction(input: { query?: string; status?: string | null; counter?: string | null; cursor?: string | null }): Promise<
  { ok: true; data: { rows: Order[]; nextCursor: string | null } } | { ok: false; error: string }
> {
  try {
    await requirePermission('orders:read');
  } catch {
    return { ok: false, error: 'You do not have permission to see orders.' };
  }
  const status = typeof input.status === 'string' && (ORDER_STATUSES as readonly string[]).includes(input.status) ? (input.status as OrderStatus) : null;
  try {
    const c = getContainer();
    const page = await c.orders.page({ origin: 'web_shop', query: input.query, status, leftAtCounterDays: counterWaitDays(input.counter), cursor: input.cursor });
    // Orders left at the counter are flagged on the list, read for the whole page in one query.
    const company = await c.companySettings.ensureSeeded();
    const left = await c.orderCollections.leftAtCounter(company.id, page.rows.map((o) => o.id));
    // Returned goods are marked on the list too, read for the whole page in one query.
    const returned = await returnStates(drizzleDb, page.rows.map((o) => o.id));
    return {
      ok: true,
      data: {
        ...page,
        rows: page.rows.map((o) => {
          const days = left.get(o.id);
          const state = returned.get(o.id);
          return { ...o, ...(days === undefined ? {} : { leftAtCounterDays: days }), ...(state === undefined ? {} : { returnState: state }) };
        }),
      },
    };
  } catch (error) {
    console.error('[orders] page', error);
    return { ok: false, error: 'The orders could not be loaded. Please try again.' };
  }
}

/** What the order screen shows beside the status: whether goods came back, and a cancellation that waits for approval. */
export async function orderStandingAction(orderId: string): Promise<{ ok: true; data: { returnState: ReturnState | null; cancellationWaiting: string | null } } | { ok: false; error: string }> {
  try {
    await requirePermission('orders:read');
  } catch {
    return { ok: false, error: 'You do not have permission to see orders.' };
  }
  if (typeof orderId !== 'string' || orderId === '') return { ok: false, error: 'That order could not be found.' };
  try {
    return { ok: true, data: await standingOf(drizzleDb, orderId) };
  } catch (error) {
    console.error('[orders] standing', error);
    return { ok: false, error: 'The order could not be read. Please try again.' };
  }
}

export async function getOrderAction(id: string): Promise<Order | null> {
  await requirePermission('orders:read');
  return getContainer().orders.getById(id);
}

export async function lookupOrderAction(
  orderNumber: string,
  contact: string,
): Promise<{ ok: true; data: Order | null } | { ok: false; error: string }> {
  if (typeof orderNumber !== 'string' || typeof contact !== 'string' || orderNumber.length > 60 || contact.length > 254) return { ok: true, data: null };
  const proof = await proveOrder(orderNumber, contact);
  return proof.ok ? { ok: true, data: proof.order } : proof;
}

/** Sends a reopened order back for approval. */
export async function resubmitOrderApprovalAction(
  orderId: string,
): Promise<{ ok: true; status: 'pending' | 'approved' } | { ok: false; error: string }> {
  const userId = await requirePermission('orders:update');
  try {
    const status = await resubmitOrderForApproval(orderId, userId);
    revalidatePath('/admin/orders');
    revalidatePath('/admin/approvals', 'layout');
    return { ok: true, status };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : 'Could not send it for approval.',
    };
  }
}
