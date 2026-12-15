'use server';

import { vendorApprovals } from './approval-gate';
import { drizzleDb } from '@/server/db/drizzle/client';
import { canPermission } from '@/server/domains/access-control/guard';
import { getContainer } from '@/server/di/container';
import { run } from '@/server/domains/finance/action-runner';
import { FinanceError } from '@/server/domains/finance/errors';
import { businessDate } from '@/server/kernel/numbering/business-date';
import type { AllocationForm, VoucherHeaderForm } from '@/lib/vendor-payment';
import { has } from '@/lib/values';
import { buildSupplierStatementCsv, supplierStatementAddsUp, supplierStatementFileName } from '@/lib/vendor-statement';
import { renderSupplierStatementPdf } from '@/server/adapters/pdf/pdfkit-supplier-statement.adapter';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const id = (value: unknown): string => {
  if (typeof value !== 'string' || !UUID.test(value)) throw new FinanceError('NOT_FOUND', 'That record does not exist.');
  return value;
};
const str = (value: unknown, max = 500): string => (typeof value === 'string' ? value.slice(0, max) : '');
const obj = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {});
const PATHS = ['/admin/vendors/payments', '/admin/vendors/invoices', '/admin/vendors/payables'];

export async function paymentListAction(filter: { status?: string; vendorId?: string; before?: { stamp: string; id: string } | null } = {}) {
  return await run('vendor_payments:read', { surface: 'vendor_payments/list', action: 'view' }, async (ctx) => {
    const before = filter.before !== undefined && filter.before !== null && UUID.test(filter.before.id) && filter.before.stamp.length <= 40 ? filter.before : null;
    return await getContainer().vendorPayments.list(ctx.companyId, { status: has(filter.status) ? str(filter.status, 20) : undefined, vendorId: has(filter.vendorId) && UUID.test(filter.vendorId) ? filter.vendorId : undefined, before });
  });
}

/** What the vendor owes a person choosing invoices or an advance to pay: open invoices (less what other vouchers hold) and approved advances. */
export async function paymentCandidatesAction(vendorId: string, exceptVoucherId: string | null = null) {
  return await run('vendor_payments:read', { surface: 'vendor_payments/edit', action: 'candidates' }, async (ctx) => {
    const container = getContainer();
    const vendor = id(vendorId);
    const [items, advances] = await Promise.all([
      container.vendorPayments.openItems(ctx.companyId, vendor, exceptVoucherId === null ? null : id(exceptVoucherId)),
      container.vendorPayments.advancesToPay(ctx.companyId, vendor),
    ]);
    return { items, advances };
  });
}

/** One voucher for reading or editing; with no id, what a new one starts from. */
export async function paymentAction(voucherId: string | null, fromInvoiceId: string | null = null) {
  return await run('vendor_payments:read', { surface: 'vendor_payments/view', action: 'view' }, async (ctx) => {
    const container = getContainer();
    const found = voucherId === null ? null : await container.vendorPayments.get(ctx.companyId, id(voucherId));
    if (voucherId !== null && found === null) throw new FinanceError('NOT_FOUND', 'That payment voucher does not exist.');
    const [create, approve, release, reverse, apply, onAccount] = await Promise.all([
      canPermission('vendor_payments:create'),
      canPermission('vendor_payments:approve'),
      canPermission('vendor_payments:release'),
      canPermission('vendor_payments:reverse'),
      canPermission('vendor_payments:apply_advance'),
      canPermission('vendor_payments:on_account'),
    ]);
    const me = ctx.actor.id;
    const prefill = voucherId === null && fromInvoiceId !== null && UUID.test(fromInvoiceId) ? await container.vendorPayments.prefill(ctx.companyId, fromInvoiceId) : null;
    const threshold = await container.vendorPayments.threshold(ctx.companyId);
    const forVendor = found !== null && found.voucher.status === 'draft' ? found.voucher.vendorId : (prefill?.vendorId ?? null);
    const candidates = forVendor === null
      ? { items: [], advances: [] }
      : { items: await container.vendorPayments.openItems(ctx.companyId, forVendor, found?.voucher.id ?? null), advances: await container.vendorPayments.advancesToPay(ctx.companyId, forVendor) };
    const inWorkflow = found !== null && (await vendorApprovals.heldSet(drizzleDb, ctx.companyId, 'vendor_payment', [found.voucher.id])).has(found.voucher.id);
    return {
      found,
      inWorkflow,
      candidates,
      prefill,
      today: businessDate(),
      thresholdCents: threshold,
      can: { create, approve, release, reverse, apply, onAccount },
      me,
    };
  });
}

export async function saveVoucherAction(voucherId: string | null, header: unknown, allocations: unknown) {
  return await run('vendor_payments:create', { surface: 'vendor_payments/edit', action: voucherId === null ? 'create' : 'update' }, async (ctx) => {
    const h = obj(header);
    let kind: VoucherHeaderForm['kind'] = 'invoices';
    if (h.kind === 'advance') kind = 'advance';
    if (h.kind === 'on_account') {
      // A payment with no invoice behind it has a permission of its own.
      if (!(await canPermission('vendor_payments:on_account'))) throw new FinanceError('FORBIDDEN', 'You are not allowed to prepare a payment on account.');
      kind = 'on_account';
    }
    const clean: VoucherHeaderForm = { kind, vendorId: str(h.vendorId, 40), methodId: str(h.methodId, 40), narration: str(h.narration, 600), advanceId: str(h.advanceId, 40), amount: str(h.amount, 20) };
    for (const [k, v] of [['vendor', clean.vendorId], ['way of paying', clean.methodId]] as const) if (v !== '' && !UUID.test(v)) throw new FinanceError('INVALID', `Choose the ${k} again.`);
    const rows: AllocationForm[] = (Array.isArray(allocations) ? allocations.slice(0, 200) : []).map((a) => ({ purchaseInvoiceId: str(obj(a).purchaseInvoiceId, 40), amount: str(obj(a).amount, 20), closeRemainder: obj(a).closeRemainder === true }));
    return await getContainer().vendorPayments.saveDraft(ctx, voucherId === null ? null : id(voucherId), clean, rows);
  }, PATHS);
}

export async function submitVoucherAction(voucherId: string) {
  return await run('vendor_payments:create', { surface: 'vendor_payments/edit', action: 'submit' }, async (ctx) => {
    await getContainer().vendorPayments.submit(ctx, id(voucherId));
  }, PATHS);
}

export async function approveVoucherAction(voucherId: string) {
  return await run('vendor_payments:approve', { surface: 'vendor_payments/edit', action: 'approve' }, async (ctx) => await getContainer().vendorPayments.approve(ctx, id(voucherId)), PATHS);
}

export async function sendBackVoucherAction(voucherId: string, reason: string) {
  return await run('vendor_payments:approve', { surface: 'vendor_payments/edit', action: 'send_back' }, async (ctx) => {
    await getContainer().vendorPayments.sendBack(ctx, id(voucherId), str(reason));
  }, PATHS);
}

export async function cancelVoucherAction(voucherId: string, reason: string) {
  return await run('vendor_payments:create', { surface: 'vendor_payments/edit', action: 'cancel' }, async (ctx) => {
    await getContainer().vendorPayments.cancel(ctx, id(voucherId), str(reason));
  }, PATHS);
}

export async function payVoucherAction(voucherId: string, reference: string, paidOn: string) {
  return await run('vendor_payments:release', { surface: 'vendor_payments/edit', action: 'pay' }, async (ctx) => await getContainer().vendorPayments.pay(ctx, id(voucherId), { reference: str(reference, 120), paidOn: str(paidOn, 12) }), PATHS);
}

/** Sends an approved voucher to the vendor's M-Pesa destination through the platform. The voucher's own approval is the approval for the money. */
export async function payVoucherThroughMpesaAction(voucherId: string) {
  return await run('vendor_payments:release', { surface: 'vendor_payments/edit', action: 'pay_through_mpesa' }, async (ctx) => {
    const c = getContainer();
    const plan = await c.vendorPayments.prepareMpesaPayout(ctx, id(voucherId));
    const { OperationRefused } = await import('@/server/domains/payments/daraja/operations');
    try {
      const r = await c.paymentEngine.disbursements.request({
        companyId: ctx.companyId,
        providerId: plan.providerId,
        methodId: plan.methodId,
        operation: plan.operation,
        preApproved: true,
        input: plan.input,
        requestedBy: ctx.actor.id ?? 'system',
        subject: { type: 'vendor_payment', id: id(voucherId) },
        idempotencyKey: `vendor-payment:${id(voucherId)}:payout:${String(plan.attempt)}`,
        origin: ctx.origin,
      });
      return { operationId: r.op.id, status: r.status };
    } catch (error) {
      if (error instanceof OperationRefused) throw new FinanceError(error.code, error.message);
      throw error;
    }
  }, PATHS);
}

export async function reverseVoucherAction(voucherId: string, reason: string) {
  return await run('vendor_payments:reverse', { surface: 'vendor_payments/edit', action: 'reverse' }, async (ctx) => {
    await getContainer().vendorPayments.reverse(ctx, id(voucherId), str(reason));
  }, PATHS);
}

export async function applyAdvanceAction(purchaseInvoiceId: string) {
  return await run('vendor_payments:apply_advance', { surface: 'vendor_payments/invoice', action: 'apply_advance' }, async (ctx) => await getContainer().vendorPayments.applyAdvance(ctx, id(purchaseInvoiceId)), PATHS);
}

export async function applyCreditAction(purchaseInvoiceId: string) {
  return await run('vendor_payments:apply_advance', { surface: 'vendor_payments/invoice', action: 'apply_credit' }, async (ctx) => await getContainer().vendorPayments.applyCredit(ctx, id(purchaseInvoiceId)), PATHS);
}

export async function ageingAction(asOf?: string, basis?: string, groupBy?: string) {
  return await run('vendor_payments:read', { surface: 'vendor_payments/payables', action: 'ageing' }, async (ctx) => {
    const date = has(asOf) && /^\d{4}-\d{2}-\d{2}$/.test(asOf) ? asOf : businessDate();
    return await getContainer().payablesReports.ageing(ctx.companyId, date, { basis: basis === 'invoice' ? 'invoice' : 'due', groupBy: groupBy === 'category' || groupBy === 'posting_group' ? groupBy : 'vendor' });
  });
}

export async function advancesOutstandingAction(asOf?: string) {
  return await run('vendor_payments:read', { surface: 'vendor_payments/payables', action: 'advances_outstanding' }, async (ctx) => {
    const date = has(asOf) && /^\d{4}-\d{2}-\d{2}$/.test(asOf) ? asOf : businessDate();
    return await getContainer().payablesReports.advancesOutstanding(ctx.companyId, date);
  });
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const day = (v: unknown): string | undefined => (typeof v === 'string' && DAY.test(v) && !Number.isNaN(Date.parse(v)) ? v : undefined);
const STATEMENT_DOWNLOAD_LIMIT = 5000;

/** The statement of account with one supplier for a period: figures, ageing and (when the period is not too long) every line. */
export async function supplierStatementAction(vendorId: string, filter: { from?: string; to?: string; currency?: string } = {}) {
  return await run('vendor_payments:read', { surface: 'vendor_payments/statement', action: 'view' }, async (ctx) => {
    const found = await getContainer().payablesReports.supplierStatement(ctx.companyId, id(vendorId), { from: day(filter.from), to: day(filter.to), currency: has(filter.currency) ? str(filter.currency, 3).toUpperCase() : undefined, asOf: businessDate() });
    if (found === null) throw new FinanceError('NOT_FOUND', 'That vendor does not exist.');
    return found;
  });
}

/** The statement as a PDF or a CSV, exactly as the screen shows it; refused when it does not add up or the period is too long. */
export async function supplierStatementDownloadAction(format: string, vendorId: string, filter: { from?: string; to?: string; currency?: string } = {}) {
  return await run('vendor_payments:read', { surface: 'vendor_payments/statement', action: 'download' }, async (ctx) => {
    if (format !== 'pdf' && format !== 'csv') throw new FinanceError('INVALID', 'Choose PDF or CSV.');
    const kind: 'pdf' | 'csv' = format;
    const found = await getContainer().payablesReports.supplierStatement(ctx.companyId, id(vendorId), { from: day(filter.from), to: day(filter.to), currency: has(filter.currency) ? str(filter.currency, 3).toUpperCase() : undefined, asOf: businessDate() }, STATEMENT_DOWNLOAD_LIMIT);
    if (found === null) throw new FinanceError('NOT_FOUND', 'That vendor does not exist.');
    if (found.truncated) throw new FinanceError('INVALID', `That period has more than ${String(STATEMENT_DOWNLOAD_LIMIT)} transactions. Choose a shorter period to download it.`);
    const s = found.statement;
    if (!supplierStatementAddsUp(s)) throw new FinanceError('INVALID', 'The statement does not balance. Refresh and try again.');
    const fileName = supplierStatementFileName(s.vendorNumber, kind, s.from, s.to);
    if (kind === 'csv') return { format: kind, fileName, mimeType: 'text/csv; charset=utf-8', content: buildSupplierStatementCsv(s), contentBase64: '' };
    const company = await getContainer().companySettings.getProfile();
    const pdf = await renderSupplierStatementPdf(s, company, new Date().toISOString());
    return { format: kind, fileName, mimeType: 'application/pdf', content: '', contentBase64: pdf.toString('base64') };
  });
}

/** The last comparison of the vendor ledger with the books, and a way to run it now. */
export async function payablesCheckAction() {
  return await run('vendor_payments:read', { surface: 'vendor_payments/payables', action: 'check_view' }, async (ctx) => await getContainer().payablesReports.lastCheck(ctx.companyId));
}

export async function runPayablesCheckAction() {
  return await run('vendor_payments:read', { surface: 'vendor_payments/payables', action: 'check_run' }, async (ctx) => await getContainer().payablesReports.runCheck(ctx.companyId, ctx.actor.id ?? 'unknown'), ['/admin/vendors/payables']);
}

/** Values what is owed to vendors in other currencies at today's rate; the next day it is undone. */
export async function revalueForeignPayablesAction() {
  return await run('vendor_payments:revalue', { surface: 'vendor_payments/payables', action: 'revalue' }, async (ctx) => await getContainer().payablesFx.revalue(ctx), ['/admin/vendors/payables']);
}

export async function lastPayablesRevaluationAction() {
  return await run('vendor_payments:read', { surface: 'vendor_payments/payables', action: 'revaluation_view' }, async (ctx) => ({ last: await getContainer().payablesFx.last(ctx.companyId), can: await canPermission('vendor_payments:revalue') }));
}
