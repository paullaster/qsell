'use server';

import { revalidatePath } from 'next/cache';
import { requirePermission } from '@/server/domains/access-control/guard';
import { getContainer } from '@/server/di/container';
import { ReturnRequestError, type ReturnRequestRow } from './return-request-service';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PATH = '/admin/sales-returns/requests';

type Result<T> = { ok: true; data: T } | { ok: false; error: string };

/** Staff: the customers' requests to send goods back, the waiting ones first. */
export async function returnRequestsAction(status?: unknown): Promise<Result<ReturnRequestRow[]>> {
  await requirePermission('sales_returns:read');
  const which = status === 'requested' || status === 'decided' ? status : 'all';
  try {
    const c = getContainer();
    return { ok: true, data: await c.returnRequests.list((await c.companySettings.ensureSeeded()).id, which) };
  } catch (error) {
    console.error('[return requests] list', error);
    return { ok: false, error: 'The requests could not be loaded. Please try again.' };
  }
}

/** Staff: accept a request. The credit note is issued with the goods expected back; a credit that needs approval waits for it, and this says so. */
export async function approveReturnRequestAction(requestId: unknown): Promise<Result<{ status: 'issued' | 'pending_approval' | 'awaiting_goods'; creditNoteNo: string | null; message: string | null; owedBack?: string }>> {
  const userId = await requirePermission('credit_notes:create');
  if (typeof requestId !== 'string' || !UUID.test(requestId)) return { ok: false, error: 'That request could not be found.' };
  try {
    const c = getContainer();
    const made = await c.returnRequests.approve((await c.companySettings.ensureSeeded()).id, userId, requestId);
    revalidatePath(PATH);
    return { ok: true, data: made };
  } catch (error) {
    if (error instanceof ReturnRequestError) return { ok: false, error: error.message };
    console.error('[return requests] approve', error);
    return { ok: false, error: 'The request could not be accepted just now. Please try again.' };
  }
}

/** Staff: decline a request, with the reason the customer will read. */
export async function declineReturnRequestAction(requestId: unknown, why: unknown): Promise<Result<null>> {
  const userId = await requirePermission('credit_notes:create');
  if (typeof requestId !== 'string' || !UUID.test(requestId)) return { ok: false, error: 'That request could not be found.' };
  try {
    const c = getContainer();
    await c.returnRequests.decline((await c.companySettings.ensureSeeded()).id, userId, requestId, typeof why === 'string' ? why : '');
    revalidatePath(PATH);
    return { ok: true, data: null };
  } catch (error) {
    if (error instanceof ReturnRequestError) return { ok: false, error: error.message };
    console.error('[return requests] decline', error);
    return { ok: false, error: 'The request could not be declined just now. Please try again.' };
  }
}

/** Staff: what can be sent back from an order now, and the requests already made on it. */
export async function returnFormForOrderAction(orderId: unknown): Promise<Result<Awaited<ReturnType<ReturnType<typeof getContainer>['returnRequests']['formFor']>>>> {
  await requirePermission('credit_notes:create');
  if (typeof orderId !== 'string' || orderId === '') return { ok: false, error: 'That order could not be found.' };
  try {
    return { ok: true, data: await getContainer().returnRequests.formFor(orderId, 'staff') };
  } catch (error) {
    console.error('[return requests] form', error);
    return { ok: false, error: 'The order could not be read. Please try again.' };
  }
}

/**
 * Staff: send goods back on the customer's behalf. It is the customer's own kind of request, accepted at once; the credit note goes through
 * the credit-note approval, and what can come back is decided here from what left the store, never from what the page sent.
 */
export async function startReturnAction(input: { orderId: unknown; lines: unknown; reason: unknown; note: unknown }): Promise<Result<{ id: string; status: 'issued' | 'pending_approval' | 'awaiting_goods'; creditNoteNo: string | null; message: string | null; owedBack?: string }>> {
  const userId = await requirePermission('credit_notes:create');
  if (typeof input.orderId !== 'string' || input.orderId === '') return { ok: false, error: 'That order could not be found.' };
  const asked: unknown[] = Array.isArray(input.lines) ? input.lines : [];
  const lines = asked.slice(0, 500).map((raw) => {
    const l = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
    return { productId: typeof l.productId === 'string' ? l.productId.slice(0, 100) : '', quantity: Number(l.quantity) };
  });
  try {
    const c = getContainer();
    const made = await c.returnRequests.startForStaff((await c.companySettings.ensureSeeded()).id, userId, { orderId: input.orderId, lines, reason: input.reason, note: typeof input.note === 'string' ? input.note.slice(0, 500) : '' });
    revalidatePath(PATH);
    revalidatePath('/admin/orders');
    revalidatePath('/admin/inventory');
    return { ok: true, data: made };
  } catch (error) {
    if (error instanceof ReturnRequestError) return { ok: false, error: error.message };
    console.error('[return requests] start', error);
    return { ok: false, error: 'The return could not be started just now. Please try again.' };
  }
}
