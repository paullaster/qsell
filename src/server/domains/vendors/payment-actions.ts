'use server';

import { vendorApprovals } from './approval-gate';
import { drizzleDb } from '@/server/db/drizzle/client';
import { canPermission } from '@/server/domains/access-control/guard';
import { getContainer } from '@/server/di/container';
import { run } from '@/server/domains/finance/action-runner';
import { FinanceError } from '@/server/domains/finance/errors';
import { businessDate } from '@/server/kernel/numbering/business-date';
import { readVoucherFilter, type AllocationForm, type VoucherHeaderForm } from '@/lib/vendor-payment';
import { voucherTotals } from './payment-register';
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

export async function paymentListAction(filter: Record<string, unknown> & { vendorId?: string; before?: { stamp: string; id: string } | null } = {}) {
  return await run('payment_vouchers:read', { surface: 'vendor_payments/list', action: 'view' }, async (ctx) => {
    const before = filter.before !== undefined && filter.before !== null && UUID.test(filter.before.id) && filter.before.stamp.length <= 40 ? filter.before : null;
    const page = await getContainer().vendorPayments.list(ctx.companyId, { ...readVoucherFilter(filter), vendorId: has(filter.vendorId) && UUID.test(filter.vendorId) ? filter.vendorId : undefined, before });
    return { ...page, can: { export: await canPermission('reports:export'), create: await canPermission('payment_vouchers:create') } };
  });
}

/** Figures over everything a filter matches. */
export async function paymentTotalsAction(filter: Record<string, unknown> = {}) {
  return await run('payment_vouchers:read', { surface: 'vendor_payments/list', action: 'totals' }, async (ctx) => await voucherTotals(drizzleDb, ctx.companyId, readVoucherFilter(filter)));
}

/** What the vendor owes a person choosing invoices or an advance to pay: open invoices (less what other vouchers hold) and approved advances. */
export async function paymentCandidatesAction(vendorId: string, exceptVoucherId: string | null = null) {
  return await run('payment_vouchers:read', { surface: 'vendor_payments/edit', action: 'candidates' }, async (ctx) => {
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
export async function paymentAction(voucherId: string | null, fromInvoiceId: string | null = null, fromAdvanceId: string | null = null) {
  return await run('payment_vouchers:read', { surface: 'vendor_payments/view', action: 'view' }, async (ctx) => {
    const container = getContainer();
    const found = voucherId === null ? null : await container.vendorPayments.get(ctx.companyId, id(voucherId));
    if (voucherId !== null && found === null) throw new FinanceError('NOT_FOUND', 'That payment voucher does not exist.');
    const [create, approve, release, reverse, apply, onAccount, overrideDuplicate] = await Promise.all([
      canPermission('payment_vouchers:create'),
      canPermission('payment_vouchers:approve'),
      canPermission('payment_vouchers:release'),
      canPermission('payment_vouchers:reverse'),
      canPermission('payment_vouchers:apply_advance'),
      canPermission('payment_vouchers:on_account'),
      canPermission('payment_vouchers:override_duplicate'),
    ]);
    const me = ctx.actor.id;
    const prefill = voucherId === null && fromInvoiceId !== null && UUID.test(fromInvoiceId) ? await container.vendorPayments.prefill(ctx.companyId, fromInvoiceId) : null;
    const advancePrefill = voucherId === null && fromAdvanceId !== null && UUID.test(fromAdvanceId) ? await container.vendorPayments.prefillAdvance(ctx.companyId, fromAdvanceId) : null;
    const threshold = await container.vendorPayments.threshold(ctx.companyId);
    const forVendor = found !== null && found.voucher.status === 'draft' ? found.voucher.vendorId : (prefill?.vendorId ?? advancePrefill?.vendorId ?? null);
    const candidates = forVendor === null
      ? { items: [], advances: [] }
      : { items: await container.vendorPayments.openItems(ctx.companyId, forVendor, found?.voucher.id ?? null), advances: await container.vendorPayments.advancesToPay(ctx.companyId, forVendor) };
    const documents = found === null ? [] : await Promise.all((await container.vendorPayments.documents(ctx.companyId, found.voucher.id)).map(async (d) => ({ id: d.id, fileName: d.fileName, note: d.note, by: d.by, mine: d.uploadedBy === ctx.actor.id, at: d.at, url: await container.media.deliveryUrlById(d.mediaAssetId).catch(() => null) })));
    const inWorkflow = found !== null && (await vendorApprovals.heldSet(drizzleDb, ctx.companyId, 'vendor_payment', [found.voucher.id])).has(found.voucher.id);
    return {
      found,
      inWorkflow,
      candidates,
      prefill,
      advancePrefill,
      documents,
      today: businessDate(),
      thresholdCents: threshold,
      can: { create, approve, release, reverse, apply, onAccount, overrideDuplicate, approveOwn: (await container.paymentTerms.accounts(ctx.companyId)).writerMayApprove },
      me,
    };
  });
}

export async function saveVoucherAction(voucherId: string | null, header: unknown, allocations: unknown) {
  return await run('payment_vouchers:create', { surface: 'vendor_payments/edit', action: voucherId === null ? 'create' : 'update' }, async (ctx) => {
    const h = obj(header);
    let kind: VoucherHeaderForm['kind'] = 'invoices';
    if (h.kind === 'advance') kind = 'advance';
    if (h.kind === 'on_account') {
      // A payment with no invoice behind it has a permission of its own.
      if (!(await canPermission('payment_vouchers:on_account'))) throw new FinanceError('FORBIDDEN', 'You are not allowed to prepare a payment on account.');
      kind = 'on_account';
    }
    const clean: VoucherHeaderForm = { kind, vendorId: str(h.vendorId, 40), methodId: str(h.methodId, 40), narration: str(h.narration, 600), advanceId: str(h.advanceId, 40), amount: str(h.amount, 20) };
    for (const [k, v] of [['vendor', clean.vendorId], ['way of paying', clean.methodId]] as const) if (v !== '' && !UUID.test(v)) throw new FinanceError('INVALID', `Choose the ${k} again.`);
    const rows: AllocationForm[] = (Array.isArray(allocations) ? allocations.slice(0, 200) : []).map((a) => ({ purchaseInvoiceId: str(obj(a).purchaseInvoiceId, 40), amount: str(obj(a).amount, 20), closeRemainder: obj(a).closeRemainder === true }));
    return await getContainer().vendorPayments.saveDraft(ctx, voucherId === null ? null : id(voucherId), clean, rows);
  }, PATHS);
}

/**
 * Sends a voucher for approval. A payment that looks like one already made is refused; `sendAnywayBecause` is the reason of a person allowed
 * to send it regardless, and without that permission it is ignored and the refusal stands.
 */
export async function submitVoucherAction(voucherId: string, sendAnywayBecause?: string) {
  return await run('payment_vouchers:create', { surface: 'vendor_payments/edit', action: 'submit' }, async (ctx) => {
    const reason = typeof sendAnywayBecause === 'string' ? sendAnywayBecause.trim().slice(0, 300) : '';
    const override = reason !== '' && (await canPermission('payment_vouchers:override_duplicate')) ? { reason } : null;
    await getContainer().vendorPayments.submit(ctx, id(voucherId), new Date(), undefined, override);
  }, PATHS);
}

export async function approveVoucherAction(voucherId: string) {
  return await run('payment_vouchers:approve', { surface: 'vendor_payments/edit', action: 'approve' }, async (ctx) => await getContainer().vendorPayments.approve(ctx, id(voucherId)), PATHS);
}

export async function sendBackVoucherAction(voucherId: string, reason: string) {
  return await run('payment_vouchers:approve', { surface: 'vendor_payments/edit', action: 'send_back' }, async (ctx) => {
    await getContainer().vendorPayments.sendBack(ctx, id(voucherId), str(reason));
  }, PATHS);
}

export async function cancelVoucherAction(voucherId: string, reason: string) {
  return await run('payment_vouchers:create', { surface: 'vendor_payments/edit', action: 'cancel' }, async (ctx) => {
    await getContainer().vendorPayments.cancel(ctx, id(voucherId), str(reason));
  }, PATHS);
}

export async function payVoucherAction(voucherId: string, reference: string, paidOn: string) {
  return await run('payment_vouchers:release', { surface: 'vendor_payments/edit', action: 'pay' }, async (ctx) => await getContainer().vendorPayments.pay(ctx, id(voucherId), { reference: str(reference, 120), paidOn: str(paidOn, 12) }), PATHS);
}

/** Sends an approved voucher to the vendor's M-Pesa destination through the platform. The voucher's own approval is the approval for the money. */
export async function payVoucherThroughMpesaAction(voucherId: string) {
  return await run('payment_vouchers:release', { surface: 'vendor_payments/edit', action: 'pay_through_mpesa' }, async (ctx) => {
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
  return await run('payment_vouchers:reverse', { surface: 'vendor_payments/edit', action: 'reverse' }, async (ctx) => {
    await getContainer().vendorPayments.reverse(ctx, id(voucherId), str(reason));
  }, PATHS);
}

export async function applyAdvanceAction(purchaseInvoiceId: string) {
  return await run('payment_vouchers:apply_advance', { surface: 'vendor_payments/invoice', action: 'apply_advance' }, async (ctx) => await getContainer().vendorPayments.applyAdvance(ctx, id(purchaseInvoiceId)), PATHS);
}

export async function applyCreditAction(purchaseInvoiceId: string) {
  return await run('payment_vouchers:apply_advance', { surface: 'vendor_payments/invoice', action: 'apply_credit' }, async (ctx) => await getContainer().vendorPayments.applyCredit(ctx, id(purchaseInvoiceId)), PATHS);
}

export async function ageingAction(asOf?: string, basis?: string, groupBy?: string) {
  return await run('payment_vouchers:read', { surface: 'vendor_payments/payables', action: 'ageing' }, async (ctx) => {
    const date = has(asOf) && /^\d{4}-\d{2}-\d{2}$/.test(asOf) ? asOf : businessDate();
    return await getContainer().payablesReports.ageing(ctx.companyId, date, { basis: basis === 'invoice' ? 'invoice' : 'due', groupBy: groupBy === 'category' || groupBy === 'posting_group' ? groupBy : 'vendor' });
  });
}

export async function advancesOutstandingAction(asOf?: string) {
  return await run('payment_vouchers:read', { surface: 'vendor_payments/payables', action: 'advances_outstanding' }, async (ctx) => {
    const date = has(asOf) && /^\d{4}-\d{2}-\d{2}$/.test(asOf) ? asOf : businessDate();
    return await getContainer().payablesReports.advancesOutstanding(ctx.companyId, date);
  });
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const day = (v: unknown): string | undefined => (typeof v === 'string' && DAY.test(v) && !Number.isNaN(Date.parse(v)) ? v : undefined);
const STATEMENT_DOWNLOAD_LIMIT = 5000;

/** The statement of account with one supplier for a period: figures, ageing and (when the period is not too long) every line. */
export async function supplierStatementAction(vendorId: string, filter: { from?: string; to?: string; currency?: string } = {}) {
  return await run('payment_vouchers:read', { surface: 'vendor_payments/statement', action: 'view' }, async (ctx) => {
    const found = await getContainer().payablesReports.supplierStatement(ctx.companyId, id(vendorId), { from: day(filter.from), to: day(filter.to), currency: has(filter.currency) ? str(filter.currency, 3).toUpperCase() : undefined, asOf: businessDate() });
    if (found === null) throw new FinanceError('NOT_FOUND', 'That vendor does not exist.');
    return found;
  });
}

/** The statement as a PDF or a CSV, exactly as the screen shows it; refused when it does not add up or the period is too long. */
export async function supplierStatementDownloadAction(format: string, vendorId: string, filter: { from?: string; to?: string; currency?: string } = {}) {
  return await run('payment_vouchers:read', { surface: 'vendor_payments/statement', action: 'download' }, async (ctx) => {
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
  return await run('payment_vouchers:read', { surface: 'vendor_payments/payables', action: 'check_view' }, async (ctx) => await getContainer().payablesReports.lastCheck(ctx.companyId));
}

export async function runPayablesCheckAction() {
  return await run('payment_vouchers:read', { surface: 'vendor_payments/payables', action: 'check_run' }, async (ctx) => await getContainer().payablesReports.runCheck(ctx.companyId, ctx.actor.id ?? 'unknown'), ['/admin/vendors/payables']);
}

/** Values what is owed to vendors in other currencies at today's rate; the next day it is undone. */
export async function revalueForeignPayablesAction() {
  return await run('payment_vouchers:revalue', { surface: 'vendor_payments/payables', action: 'revalue' }, async (ctx) => await getContainer().payablesFx.revalue(ctx), ['/admin/vendors/payables']);
}

export async function lastPayablesRevaluationAction() {
  return await run('payment_vouchers:read', { surface: 'vendor_payments/payables', action: 'revaluation_view' }, async (ctx) => ({ last: await getContainer().payablesFx.last(ctx.companyId), can: await canPermission('payment_vouchers:revalue') }));
}

/** Takes a supporting document off a voucher that has not been approved yet; only the person who added it. */
export async function removeVoucherDocumentAction(voucherId: string, documentId: string) {
  return await run('payment_vouchers:create', { surface: 'vendor_payments/documents', action: 'remove' }, async (ctx) => {
    await getContainer().vendorPayments.removeDocument(ctx, id(voucherId), id(documentId));
  }, [`/admin/vendors/payments/${voucherId}`]);
}

const PAYEES = ['employee', 'authority', 'other'] as const;

/**
 * Writes or rewrites the draft of a payment to a payee that is not a supplier. Everything is read here as a claim: the payee type, the
 * lines, the account each is charged to; the source checks each line against what it really holds before anything is saved.
 */
export async function savePayeeVoucherAction(voucherId: string | null, header: unknown, lines: unknown) {
  return await run('payment_vouchers:create', { surface: 'vendor_payments/payee', action: voucherId === null ? 'create' : 'update' }, async (ctx) => {
    const h = obj(header);
    const type = PAYEES.find((t) => t === h.payeeType);
    if (type === undefined) throw new FinanceError('INVALID', 'Choose who is being paid.');
    const claims = (Array.isArray(lines) ? lines.slice(0, 200) : []).map((x) => {
      const l = obj(x);
      return { sourceType: 'manual', sourceId: null, description: str(l.description, 300), amount: str(l.amount, 20), glAccountId: typeof l.glAccountId === 'string' && UUID.test(l.glAccountId) ? l.glAccountId : null };
    });
    return await getContainer().payeeVouchers.saveDraft(ctx, voucherId === null ? null : id(voucherId), { payeeType: type, payeeRef: '', payeeName: str(h.payeeName, 120), methodId: id(h.methodId), destination: str(h.destination, 300), narration: str(h.narration, 500) }, claims);
  }, PATHS);
}
