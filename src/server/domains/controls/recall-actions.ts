'use server';

import { drizzleDb } from '@/server/db/drizzle/client';
import { canPermission } from '@/server/domains/access-control/guard';
import { run } from '@/server/domains/finance/action-runner';
import { FinanceError } from '@/server/domains/finance/errors';
import type { PermissionKey } from '@/server/domains/access-control/permissions';
import { isRecallKey, recallDocument, recallStanding, type RecallKey } from './recall';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** The permission to read each kind, and to write it (a recall is taking back one's own writing). */
const READ: Record<RecallKey, PermissionKey> = { payment_run: 'payment_vouchers:read', supplier_invoice: 'supplier_invoices:read', sales_order: 'orders:read', sales_quote: 'quotes:read', refund: 'refunds:read', credit_adjustment: 'credit_adjustments:read', purchase_order: 'purchase_orders:read', vendor_payment: 'payment_vouchers:read', petty_cash_voucher: 'petty_cash:read', vendor_advance: 'advance_payments:read', po_amendment: 'purchase_orders:read', stock_transfer: 'stock:read', stock_count: 'stock:read' };
const WRITE: Record<RecallKey, PermissionKey> = { payment_run: 'payment_vouchers:create', supplier_invoice: 'supplier_invoices:process', sales_order: 'orders:update', sales_quote: 'quotes:create', refund: 'refunds:submit', credit_adjustment: 'credit_adjustments:request', purchase_order: 'purchase_orders:create', vendor_payment: 'payment_vouchers:create', petty_cash_voucher: 'petty_cash:create', vendor_advance: 'advance_payments:create', po_amendment: 'purchase_orders:create', stock_transfer: 'stock:transfer_request', stock_count: 'stock:count' };
const PATHS = ['/admin/vendors/orders', '/admin/vendors/payments', '/admin/petty-cash', '/admin/finance/advances', '/admin/inventory', '/admin/orders', '/admin/sales', '/admin/finance', '/admin/vendors/invoices'];

function check(kind: unknown, id: unknown): { key: RecallKey; id: string } {
  if (!isRecallKey(kind) || typeof id !== 'string' || !UUID.test(id)) throw new FinanceError('NOT_FOUND', 'That record does not exist.');
  return { key: kind, id };
}

/** Whether a document is waiting for approval, who for, and whether the signed-in person may take it back. */
export async function documentStandingAction(kind: unknown, documentId: unknown) {
  const { key, id } = check(kind, documentId);
  return await run(READ[key], { surface: 'approvals/standing', action: 'view' }, async (ctx) => {
    const canWrite = await canPermission(WRITE[key]);
    const found = await recallStanding(drizzleDb, ctx.companyId, key, id, ctx.actor.id);
    return { standing: found.standing, canRecall: found.canRecall && canWrite };
  });
}

/** The person who sent a document takes it back to a draft, with nothing to explain, until the first approver has approved it. */
export async function recallDocumentAction(kind: unknown, documentId: unknown) {
  const { key, id } = check(kind, documentId);
  return await run(WRITE[key], { surface: 'approvals/standing', action: 'recall' }, async (ctx) => {
    await recallDocument(drizzleDb, ctx, key, id);
  }, PATHS);
}
