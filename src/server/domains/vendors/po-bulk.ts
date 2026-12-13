import { and, eq, inArray } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { purchaseOrders } from '@/server/db/drizzle/schema';
import { FinanceError, type FinanceContext } from '@/server/domains/finance/errors';
import type { PurchaseOrderService } from './po-service';

export const BULK_STEPS = {
  approve: { permission: 'purchase_orders:approve', words: 'approved' },
  send: { permission: 'purchase_orders:release', words: 'sent to the vendor' },
  cancel: { permission: 'purchase_orders:cancel', words: 'cancelled' },
} as const;
export type BulkStep = keyof typeof BULK_STEPS;
export const isBulkStep = (v: unknown): v is BulkStep => typeof v === 'string' && Object.hasOwn(BULK_STEPS, v);
export const BULK_MAX = 50;

export interface BulkResult {
  id: string;
  number: string;
  ok: boolean;
  error?: string;
}

/**
 * The same step on several orders at once. Each order goes through the very method the single-order screen uses, in its own transaction, so
 * every rule holds as it does there (the writer cannot approve their own order, a status that does not allow the step is refused). One order
 * refused never stops the others; each order's answer comes back in words. `held` are orders an approval workflow covers: they are approved
 * in the Approvals inbox, never here.
 */
export async function runBulkStep(db: DrizzleDb, orders: Pick<PurchaseOrderService, 'approve' | 'send' | 'cancel'>, ctx: FinanceContext, step: BulkStep, ids: readonly string[], reason: string, held: ReadonlySet<string>): Promise<BulkResult[]> {
  const numbers = new Map((ids.length === 0 ? [] : await db.select({ id: purchaseOrders.id, number: purchaseOrders.number }).from(purchaseOrders).where(and(eq(purchaseOrders.companyId, ctx.companyId), inArray(purchaseOrders.id, [...ids])))).map((r) => [r.id, r.number ?? 'a draft']));
  const results: BulkResult[] = [];
  for (const poId of ids) {
    const number = numbers.get(poId);
    if (number === undefined) {
      results.push({ id: poId, number: 'an order', ok: false, error: 'That order does not exist.' });
      continue;
    }
    if (step === 'approve' && held.has(poId)) {
      results.push({ id: poId, number, ok: false, error: 'An approval workflow covers this order, so it is approved in the Approvals inbox.' });
      continue;
    }
    try {
      if (step === 'approve') await orders.approve(ctx, poId);
      else if (step === 'send') await orders.send(ctx, poId);
      else await orders.cancel(ctx, poId, reason);
      results.push({ id: poId, number, ok: true });
    } catch (error) {
      if (!(error instanceof FinanceError)) throw error;
      results.push({ id: poId, number, ok: false, error: error.message });
    }
  }
  return results;
}
