'use server';

import { requirePermission } from '@/server/domains/access-control/guard';
import { getContainer } from '@/server/di/container';
import { isSalesReturnKind } from '@/lib/returns/sales-return-kinds';
import type { ReturnStatusFilter, SalesReturnFilter, SalesReturnRow, SalesReturnTotals } from './sales-returns-register';

const DAY = /^\d{4}-\d{2}-\d{2}$/;

function filterOf(raw: unknown): SalesReturnFilter | null {
  const input = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
  if (!isSalesReturnKind(input.kind)) return null;
  const status: ReturnStatusFilter = input.status === 'open' || input.status === 'finished' ? input.status : 'all';
  return {
    kind: input.kind,
    status,
    ...(typeof input.from === 'string' && DAY.test(input.from) ? { from: input.from } : {}),
    ...(typeof input.to === 'string' && DAY.test(input.to) ? { to: input.to } : {}),
    ...(typeof input.query === 'string' ? { query: input.query } : {}),
    cursor: typeof input.cursor === 'string' ? input.cursor : null,
  };
}

/** Staff: one page of the returns of one kind of sale, newest first. The request is untrusted. */
export async function salesReturnsPageAction(raw: unknown): Promise<{ ok: true; data: { rows: SalesReturnRow[]; nextCursor: string | null } } | { ok: false; error: string }> {
  await requirePermission('sales_returns:read');
  const filter = filterOf(raw);
  if (filter === null) return { ok: false, error: 'That list of returns does not exist.' };
  try {
    const c = getContainer();
    return { ok: true, data: await c.salesReturns.page((await c.companySettings.ensureSeeded()).id, filter) };
  } catch (error) {
    console.error('[sales returns] list', error);
    return { ok: false, error: 'The returns could not be loaded. Please try again.' };
  }
}

/** Staff: what the whole filter adds up to (not one page): how many returns, how much, how many damaged, how many still open. */
export async function salesReturnsTotalsAction(raw: unknown): Promise<{ ok: true; data: SalesReturnTotals } | { ok: false; error: string }> {
  await requirePermission('sales_returns:read');
  const filter = filterOf(raw);
  if (filter === null) return { ok: false, error: 'That list of returns does not exist.' };
  try {
    const c = getContainer();
    return { ok: true, data: await c.salesReturns.totals((await c.companySettings.ensureSeeded()).id, filter) };
  } catch (error) {
    console.error('[sales returns] totals', error);
    return { ok: false, error: 'The totals could not be worked out. Please try again.' };
  }
}
