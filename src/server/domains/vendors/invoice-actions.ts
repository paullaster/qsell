'use server';

import { vendorApprovals } from './approval-gate';
import { drizzleDb } from '@/server/db/drizzle/client';
import { canPermission } from '@/server/domains/access-control/guard';
import { getContainer } from '@/server/di/container';
import { run } from '@/server/domains/finance/action-runner';
import { FinanceError } from '@/server/domains/finance/errors';
import type { LinksInput } from './invoice-service';
import { has } from '@/lib/values';
import { PROCESS_CALL_MAX, PROCESS_IMPORT_MAX, type ProcessSelector } from './invoice-processing-service';
import { workflowEnabled } from '@/server/domains/controls/separation';
import { isRelaxed } from '@/server/domains/controls/controls';
import { separationParts } from '@/lib/supplier-invoice';
import { readInvoiceFilter } from '@/lib/supplier-invoice-register';
import { businessDate } from '@/server/kernel/numbering/business-date';
import { listSupplierInvoices, supplierInvoiceTotals } from './invoice-register';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const id = (value: unknown): string => {
  if (typeof value !== 'string' || !UUID.test(value)) throw new FinanceError('NOT_FOUND', 'That record does not exist.');
  return value;
};
const str = (value: unknown, max = 500): string => (typeof value === 'string' ? value.slice(0, max) : '');
const obj = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {});
const list = (value: unknown, max = 300): unknown[] => (Array.isArray(value) ? value.slice(0, max) : []);
const PATHS = ['/admin/vendors/invoices'];

export async function invoiceQueueAction(filter: { state?: string; vendorId?: string; mine?: boolean; before?: { stamp: string; id: string } | null } = {}) {
  return await run('supplier_invoices:read', { surface: 'invoices/queue', action: 'view' }, async (ctx) => {
    const before = filter.before !== undefined && filter.before !== null && UUID.test(filter.before.id) && filter.before.stamp.length <= 40 ? filter.before : null;
    return await getContainer().supplierInvoices.queue(ctx.companyId, {
      state: has(filter.state) ? str(filter.state, 20) : undefined,
      vendorId: has(filter.vendorId) && UUID.test(filter.vendorId) ? filter.vendorId : undefined,
      assignedTo: filter.mine === true ? (ctx.actor.id ?? undefined) : undefined,
      before,
    });
  });
}

/** The supplier invoice register: a page of invoices for what was asked (the request is untrusted and read again here), each page with the cursor for the next. */
export async function invoiceRegisterAction(input: unknown) {
  return await run('supplier_invoices:read', { surface: 'invoices/register', action: 'view' }, async (ctx) => {
    const raw = obj(input);
    const page = await listSupplierInvoices(drizzleDb, ctx.companyId, readInvoiceFilter(raw), ctx.actor.id ?? '', businessDate(), typeof raw.cursor === 'string' && raw.cursor.length > 0 ? raw.cursor.slice(0, 600) : null);
    const [create, exportFiles, process] = await Promise.all([canPermission('supplier_invoices:create'), canPermission('reports:export'), canPermission('supplier_invoices:process')]);
    return { rows: page.rows, nextCursor: page.next, can: { create, export: exportFiles, process } };
  });
}

/** The figures over everything a register request matches: how many invoices, what they come to in each currency, how many are not picked up, waiting or past due. */
export async function invoiceRegisterTotalsAction(input: unknown) {
  return await run('supplier_invoices:read', { surface: 'invoices/register', action: 'totals' }, async (ctx) => await supplierInvoiceTotals(drizzleDb, ctx.companyId, readInvoiceFilter(obj(input)), ctx.actor.id ?? '', businessDate()));
}

/** Picks up several submitted invoices at once; each is tried on its own and the answer says which could not be. */
export async function pickUpInvoicesAction(input: unknown) {
  return await run('supplier_invoices:process', { surface: 'invoices/register', action: 'bulk_pick_up' }, async (ctx) => {
    const raw = obj(input);
    const ids = [...new Set((Array.isArray(raw.ids) ? raw.ids : []).filter((x): x is string => typeof x === 'string' && UUID.test(x)))];
    if (ids.length === 0) throw new FinanceError('INVALID', 'Choose at least one invoice.');
    if (ids.length > 200) throw new FinanceError('TOO_MANY', 'Take at most 200 invoices at a time.');
    const results: { id: string; number: string; ok: boolean; error?: string }[] = [];
    for (const one of ids) {
      try {
        await getContainer().supplierInvoices.pickUp(ctx, one);
        results.push({ id: one, number: '', ok: true });
      } catch (error) {
        results.push({ id: one, number: '', ok: false, error: error instanceof FinanceError ? error.message : 'It could not be picked up.' });
      }
    }
    return { action: 'pick_up' as const, words: 'were picked up', results };
  }, PATHS);
}

/** The files of one invoice, for the dialog that lists them. */
export async function invoiceAttachmentsAction(invoiceId: string) {
  return await run('supplier_invoices:read', { surface: 'invoices/files', action: 'list' }, async (ctx) => await getContainer().supplierInvoices.attachments(ctx.companyId, id(invoiceId)));
}

export async function invoiceCountsAction() {
  return await run('supplier_invoices:read', { surface: 'invoices/queue', action: 'counts' }, async (ctx) => await getContainer().supplierInvoices.countsByState(ctx.companyId));
}

/** The workspace for one invoice, with what the viewer is allowed to do with it. */
export async function invoiceAction(invoiceId: string) {
  return await run('supplier_invoices:read', { surface: 'invoices/view', action: 'view' }, async (ctx) => {
    const found = await getContainer().supplierInvoices.get(ctx.companyId, id(invoiceId), false);
    if (found === null) throw new FinanceError('NOT_FOUND', 'That invoice does not exist.');
    const [process, override, ret, reject, approve, post, pay, applyAdvance] = await Promise.all([
      canPermission('supplier_invoices:process'),
      canPermission('supplier_invoices:override_match'),
      canPermission('supplier_invoices:return'),
      canPermission('supplier_invoices:reject'),
      canPermission('supplier_invoices:approve'),
      canPermission('purchase_invoices:post'),
      canPermission('payment_vouchers:create'),
      canPermission('payment_vouchers:apply_advance'),
    ]);
    const me = ctx.actor.id;
    const [linkerMay, entererMay] = await Promise.all([isRelaxed(drizzleDb, ctx.companyId, 'invoice_linker_approves'), isRelaxed(drizzleDb, ctx.companyId, 'invoice_enterer_approves')]);
    const separation = me === null ? [] : separationParts(me, found.invoice, { linker: linkerMay, enterer: entererMay });
    const separate = separation.length === 0;
    const inWorkflow = (await vendorApprovals.heldSet(drizzleDb, ctx.companyId, 'vendor_invoice', [found.invoice.id])).has(found.invoice.id);
    // A workflow is set up for supplier invoices but nothing holds this one yet (it was sent for approval before the workflow existed): it can be sent to the approvers.
    const workflowCovers = !inWorkflow && found.invoice.state === 'pending_approval' && (await workflowEnabled(drizzleDb, ctx.companyId, 'vendor.invoice'));
    return { ...found, inWorkflow, workflowCovers, separation: approve && !inWorkflow ? separation : [], can: { process, override, return: ret, reject, approve: approve && separate && !inWorkflow, approveBlockedBySeparation: approve && !separate, post, pay, applyAdvance } };
  });
}

export async function pickUpInvoiceAction(invoiceId: string) {
  return await run('supplier_invoices:process', { surface: 'invoices/workspace', action: 'pick_up' }, async (ctx) => {
    await getContainer().supplierInvoices.pickUp(ctx, id(invoiceId));
  }, PATHS);
}

export async function saveInvoiceLinksAction(invoiceId: string, input: unknown) {
  return await run('supplier_invoices:process', { surface: 'invoices/workspace', action: 'link' }, async (ctx) => {
    const x = obj(input);
    const clean: LinksInput = {
      links: list(x.links).map((l) => ({ lineId: id(obj(l).lineId), rgnLineId: id(obj(l).rgnLineId), quantity: str(obj(l).quantity, 20) })),
      accounts: list(x.accounts).map((a) => ({ lineId: id(obj(a).lineId), glAccountId: has(str(obj(a).glAccountId, 40)) ? id(obj(a).glAccountId) : null })),
      notes: list(x.notes, 50).map((n) => ({ noteId: id(obj(n).noteId), rgnId: has(str(obj(n).rgnId, 40)) ? id(obj(n).rgnId) : null })),
    };
    return await getContainer().supplierInvoices.saveLinks(ctx, id(invoiceId), clean);
  }, PATHS);
}

export async function autoLinkInvoiceAction(invoiceId: string) {
  return await run('supplier_invoices:process', { surface: 'invoices/workspace', action: 'auto_link' }, async (ctx) => await getContainer().supplierInvoices.autoLink(ctx, id(invoiceId)), PATHS);
}

/** Checks the invoice against the order and the goods linked. By default only the lines without a result are checked; `full` checks every line again. */
export async function matchInvoiceAction(invoiceId: string, full = false) {
  return await run('supplier_invoices:process', { surface: 'invoices/workspace', action: 'match' }, async (ctx) => await getContainer().supplierInvoices.runMatch(ctx, id(invoiceId), new Date(), full), PATHS);
}

export async function overrideInvoiceMatchAction(invoiceId: string, reason: string) {
  return await run('supplier_invoices:override_match', { surface: 'invoices/workspace', action: 'override' }, async (ctx) => {
    await getContainer().supplierInvoices.override(ctx, id(invoiceId), str(reason));
  }, PATHS);
}

/** Asks the approval workflow about an invoice that is waiting for approval and is not held by it yet. */
export async function sendInvoiceToApproversAction(invoiceId: string) {
  return await run('supplier_invoices:process', { surface: 'invoices/workspace', action: 'send_to_approvers' }, async (ctx) => await getContainer().supplierInvoices.sendToApprovers(ctx, id(invoiceId)), PATHS);
}

export async function sendInvoiceForApprovalAction(invoiceId: string) {
  return await run('supplier_invoices:process', { surface: 'invoices/workspace', action: 'send_for_approval' }, async (ctx) => {
    await getContainer().supplierInvoices.sendForApproval(ctx, id(invoiceId));
  }, PATHS);
}

export async function approveInvoiceAction(invoiceId: string) {
  return await run('supplier_invoices:approve', { surface: 'invoices/workspace', action: 'approve' }, async (ctx) => {
    await getContainer().supplierInvoices.approve(ctx, id(invoiceId));
  }, PATHS);
}

export async function returnInvoiceAction(invoiceId: string, reasonCode: string, note: string) {
  return await run('supplier_invoices:return', { surface: 'invoices/workspace', action: 'return' }, async (ctx) => {
    await getContainer().supplierInvoices.returnToVendor(ctx, id(invoiceId), str(reasonCode, 30), str(note));
  }, PATHS);
}

export async function rejectInvoiceAction(invoiceId: string, reasonCode: string, note: string) {
  return await run('supplier_invoices:reject', { surface: 'invoices/workspace', action: 'reject' }, async (ctx) => {
    await getContainer().supplierInvoices.reject(ctx, id(invoiceId), str(reasonCode, 30), str(note));
  }, PATHS);
}

export async function postInvoiceAction(invoiceId: string) {
  return await run('purchase_invoices:post', { surface: 'invoices/workspace', action: 'post' }, async (ctx) => await getContainer().invoicePosting.post(ctx, id(invoiceId)), [...PATHS, '/admin/vendors/orders']);
}

// ── processing the lines of one invoice, a page at a time ─────────────────────

const selectorOf = (value: unknown): ProcessSelector => {
  const x = obj(value);
  if (x.all === true) return { all: true };
  if (typeof x.query === 'string') return { query: x.query.slice(0, 80) };
  return { ids: list(x.ids, PROCESS_CALL_MAX).map((i) => id(i)) };
};

export async function processingLinesAction(invoiceId: string, q: unknown) {
  return await run('supplier_invoices:read', { surface: 'invoices/lines', action: 'view' }, async (ctx) => {
    const x = obj(q);
    const n = (v: unknown, d: number): number => (Number.isFinite(Number(v)) ? Math.floor(Number(v)) : d);
    return await getContainer().invoiceProcessing.page(ctx, id(invoiceId), { query: str(x.query, 80), offset: Math.max(0, n(x.offset, 0)), limit: Math.min(200, Math.max(1, n(x.limit, 50))) });
  });
}

export async function processingSummaryAction(invoiceId: string) {
  return await run('supplier_invoices:read', { surface: 'invoices/lines', action: 'summary' }, async (ctx) => await getContainer().invoiceProcessing.summary(ctx, id(invoiceId)));
}

export async function saveProcessingLinesAction(invoiceId: string, items: unknown) {
  return await run('supplier_invoices:process', { surface: 'invoices/lines', action: 'save' }, async (ctx) => await getContainer().invoiceProcessing.save(ctx, id(invoiceId), list(items, PROCESS_CALL_MAX).map((i) => ({ lineId: str(obj(i).lineId, 40), quantity: str(obj(i).quantity, 20), accountId: str(obj(i).accountId, 40) }))));
}

export async function importProcessingRowsAction(invoiceId: string, rows: unknown) {
  return await run('supplier_invoices:process', { surface: 'invoices/lines', action: 'import' }, async (ctx) => await getContainer().invoiceProcessing.importRows(ctx, id(invoiceId), list(rows, PROCESS_IMPORT_MAX).map((r) => ({ row: Number.isFinite(Number(obj(r).row)) ? Math.floor(Number(obj(r).row)) : 0, code: str(obj(r).code, 80), quantity: str(obj(r).quantity, 20), price: str(obj(r).price, 20), unit: str(obj(r).unit, 20) }))));
}

export async function autoLinkLinesAction(invoiceId: string, s: unknown) {
  return await run('supplier_invoices:process', { surface: 'invoices/lines', action: 'auto_link' }, async (ctx) => await getContainer().invoiceProcessing.autoLink(ctx, id(invoiceId), selectorOf(s)), PATHS);
}

export async function clearLinksAction(invoiceId: string, s: unknown) {
  return await run('supplier_invoices:process', { surface: 'invoices/lines', action: 'clear_links' }, async (ctx) => await getContainer().invoiceProcessing.clearLinks(ctx, id(invoiceId), selectorOf(s)), PATHS);
}

export async function lineDeliveriesAction(invoiceId: string, lineId: string) {
  return await run('supplier_invoices:read', { surface: 'invoices/lines', action: 'deliveries' }, async (ctx) => await getContainer().invoiceProcessing.deliveries(ctx, id(invoiceId), id(lineId)));
}

export async function saveLineDeliveriesAction(invoiceId: string, lineId: string, allocations: unknown) {
  return await run('supplier_invoices:process', { surface: 'invoices/lines', action: 'allocate' }, async (ctx) => await getContainer().invoiceProcessing.saveAllocations(ctx, id(invoiceId), id(lineId), list(allocations, 200).map((a) => ({ rgnLineId: str(obj(a).rgnLineId, 40), quantity: str(obj(a).quantity, 20) }))));
}

export async function matchDeliveryNotesAction(invoiceId: string, notes: unknown) {
  return await run('supplier_invoices:process', { surface: 'invoices/lines', action: 'match_notes' }, async (ctx) => await getContainer().invoiceProcessing.matchNotes(ctx, id(invoiceId), list(notes, 30).map((n) => ({ noteId: str(obj(n).noteId, 40), rgnId: typeof obj(n).rgnId === 'string' ? str(obj(n).rgnId, 40) : null }))), PATHS);
}
