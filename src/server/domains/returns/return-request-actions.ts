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
export async function approveReturnRequestAction(requestId: unknown): Promise<Result<{ status: 'issued' | 'pending_approval'; creditNoteNo: string | null; message: string | null }>> {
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
