'use server';

import { canPermission } from '@/server/domains/access-control/guard';
import { separationOf } from '@/server/domains/controls/separation';
import { stepStanding } from '@/server/domains/controls/step-approval';
import { getContainer } from '@/server/di/container';
import { run } from '@/server/domains/finance/action-runner';
import { FinanceError } from '@/server/domains/finance/errors';
import { businessDate } from '@/server/kernel/numbering/business-date';
import type { RequisitionHeaderForm, RequisitionLineForm } from '@/lib/purchase-requisition';
import { drizzleDb } from '@/server/db/drizzle/client';
import { and, eq } from 'drizzle-orm';
import { branches, products } from '@/server/db/drizzle/schema';
import { unitsOfItem } from './po-units';
import { listRequisitions, requisitionTotals } from './requisition-register';
import { RequisitionLinesService, type Selector } from './requisition-lines-service';
import type { ImportRow } from '@/lib/line-import';
import { readReqFilter } from '@/lib/requisition-register';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const id = (value: unknown): string => {
  if (typeof value !== 'string' || !UUID.test(value)) throw new FinanceError('NOT_FOUND', 'That record does not exist.');
  return value;
};
const str = (value: unknown, max = 500): string => (typeof value === 'string' ? value.slice(0, max) : '');
const obj = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {});
const PATHS = ['/admin/vendors/requisitions'];

async function flags() {
  const [create, approve, convert, rfq, order] = await Promise.all([canPermission('requisitions:create'), canPermission('requisitions:approve'), canPermission('requisitions:convert'), canPermission('rfq:create'), canPermission('purchase_orders:create')]);
  return { create, approve, convert, toRfq: convert && rfq, toOrder: convert && order };
}

export async function requisitionsAction(status?: string) {
  return await run('requisitions:read', { surface: 'requisitions', action: 'list' }, async (ctx) => ({ rows: await getContainer().requisitions.list(ctx.companyId, { status: ['draft', 'submitted', 'approved', 'rejected', 'converted', 'cancelled'].includes(status ?? '') ? status : undefined }), can: await flags() }));
}

/** One requisition for reading or editing; with no id, a blank one. */
export async function requisitionAction(requisitionId: string | null) {
  return await run('requisitions:read', { surface: 'requisitions', action: 'view' }, async (ctx) => {
    const found = requisitionId === null ? null : await getContainer().requisitions.get(ctx.companyId, id(requisitionId));
    if (requisitionId !== null && found === null) throw new FinanceError('NOT_FOUND', 'That requisition does not exist.');
    const separation = found === null ? null : await separationOf(drizzleDb, ctx.companyId, { concern: 'purchasing', control: 'requisition_writer_approves', own: found.req.requesterId !== null && found.req.requesterId === ctx.actor.id, step: 'requisition.approve', documentId: found.req.id });
    const standing = found === null ? null : await stepStanding(drizzleDb, ctx.companyId, 'requisition.approve', found.req.id, ctx.actor.id);
    return { found, can: await flags(), me: ctx.actor.id, today: businessDate(), separation, standing };
  });
}

export async function saveRequisitionAction(requisitionId: string | null, header: unknown, lines: unknown) {
  return await run('requisitions:create', { surface: 'requisitions', action: requisitionId === null ? 'create' : 'update' }, async (ctx) => {
    const h = obj(header);
    const clean: RequisitionHeaderForm = { title: str(h.title, 200), purpose: str(h.purpose, 1200), categoryId: str(h.categoryId, 40), currency: str(h.currency, 8), neededBy: str(h.neededBy, 12), branchId: str(h.branchId, 40) === '' ? '' : id(h.branchId) };
    const rows: RequisitionLineForm[] = (Array.isArray(lines) ? lines : []).slice(0, 101).map((l) => {
      const o = obj(l);
      return { productId: str(o.productId, 80), description: str(o.description, 400), specification: str(o.specification, 800), quantity: str(o.quantity, 20), unit: str(o.unit, 24), estimatedUnitPrice: str(o.estimatedUnitPrice, 20) };
    });
    return await getContainer().requisitions.saveDraft(ctx, requisitionId === null ? null : id(requisitionId), clean, rows);
  }, PATHS);
}

export async function submitRequisitionAction(requisitionId: string) {
  return await run('requisitions:create', { surface: 'requisitions', action: 'submit' }, async (ctx) => await getContainer().requisitions.submit(ctx, id(requisitionId)), PATHS);
}

/** The sender takes a requisition back to a draft, with nothing to explain, until the first approver has approved it. */
export async function recallRequisitionAction(requisitionId: string) {
  return await run('requisitions:create', { surface: 'requisitions', action: 'recall' }, async (ctx) => {
    await getContainer().requisitions.recall(ctx, id(requisitionId));
  }, PATHS);
}

export async function approveRequisitionAction(requisitionId: string) {
  return await run('requisitions:approve', { surface: 'requisitions', action: 'approve' }, async (ctx) => {
    await getContainer().requisitions.approve(ctx, id(requisitionId));
  }, PATHS);
}

export async function rejectRequisitionAction(requisitionId: string, reason: string, sendBack: boolean) {
  return await run('requisitions:approve', { surface: 'requisitions', action: sendBack ? 'send_back' : 'reject' }, async (ctx) => {
    await getContainer().requisitions.reject(ctx, id(requisitionId), str(reason), sendBack);
  }, PATHS);
}

export async function cancelRequisitionAction(requisitionId: string, reason: string) {
  return await run('requisitions:create', { surface: 'requisitions', action: 'cancel' }, async (ctx) => {
    await getContainer().requisitions.cancel(ctx, id(requisitionId), str(reason));
  }, PATHS);
}

export async function convertToRfqAction(requisitionId: string, deadline: string) {
  return await run('requisitions:convert', { surface: 'requisitions', action: 'to_rfq' }, async (ctx) => {
    if (!(await canPermission('rfq:create'))) throw new FinanceError('CANNOT_CREATE_RFQ', 'Making a request for quotation also needs the permission to create them.');
    return await getContainer().requisitions.convertToRfq(ctx, id(requisitionId), { deadline: str(deadline, 20) });
  }, [...PATHS, '/admin/vendors/rfqs']);
}

export async function convertToOrderAction(requisitionId: string, vendorId: string) {
  return await run('requisitions:convert', { surface: 'requisitions', action: 'to_order' }, async (ctx) => {
    if (!(await canPermission('purchase_orders:create'))) throw new FinanceError('CANNOT_CREATE_ORDER', 'Making an order also needs the permission to create orders.');
    return await getContainer().requisitions.convertToOrder(ctx, id(requisitionId), { vendorId: id(vendorId) });
  }, [...PATHS, '/admin/vendors/orders']);
}

/** What a requisition line takes from the stock item chosen: its name, the unit it is usually bought in and a price to start from (its cost, for one of that unit). */
export async function requisitionLineDefaultsAction(productId: unknown) {
  return await run('requisitions:create', { surface: 'requisitions', action: 'line_defaults' }, async () => {
    const wanted = str(productId, 60);
    const [p] = await drizzleDb.select({ name: products.name, cost: products.costPrice }).from(products).where(eq(products.id, wanted));
    if (p === undefined) throw new FinanceError('NOT_FOUND', 'That item does not exist.');
    const units = (await unitsOfItem(drizzleDb, wanted)) ?? [];
    const chosen = units.find((u) => u.usual) ?? units[0];
    const price = Number(p.cost) * (chosen?.perBase ?? 1);
    return { description: p.name, unit: chosen?.code ?? '', perBase: String(chosen?.perBase ?? 1), estimatedUnitPrice: price > 0 ? price.toFixed(2) : null };
  });
}

/** The name of a branch for a requisition that carries one (read for the screen; the branch is the company's own). */
export async function requisitionBranchAction(branchId: unknown) {
  return await run('requisitions:read', { surface: 'requisitions', action: 'branch' }, async (ctx) => {
    const [b] = await drizzleDb.select({ id: branches.id, name: branches.name }).from(branches).where(and(eq(branches.companyId, ctx.companyId), eq(branches.id, id(branchId))));
    return b ?? null;
  });
}

/** A page of the register of requisitions for what was asked (the request is untrusted and read again here). */
export async function requisitionRegisterAction(input: unknown) {
  return await run('requisitions:read', { surface: 'requisitions', action: 'register' }, async (ctx) => {
    const raw = obj(input);
    const cursor = typeof raw.cursor === 'string' && raw.cursor.length > 0 ? raw.cursor.slice(0, 600) : null;
    const page = await listRequisitions(drizzleDb, ctx.companyId, readReqFilter(raw), ctx.actor.id ?? '', businessDate(), cursor);
    return { rows: page.rows, nextCursor: page.next, can: await flags(), exportFiles: await canPermission('reports:export'), today: businessDate() };
  });
}

/** The figures over everything a register request matches. */
export async function requisitionRegisterTotalsAction(input: unknown) {
  return await run('requisitions:read', { surface: 'requisitions', action: 'totals' }, async (ctx) => await requisitionTotals(drizzleDb, ctx.companyId, readReqFilter(obj(input)), ctx.actor.id ?? '', businessDate()));
}

const lines = () => new RequisitionLinesService(drizzleDb);

/** The details of a requisition only; its lines are written separately, a page at a time. */
export async function saveRequisitionHeaderAction(requisitionId: string | null, header: unknown) {
  return await run('requisitions:create', { surface: 'requisitions', action: requisitionId === null ? 'create' : 'update' }, async (ctx) => {
    const h = obj(header);
    const clean: RequisitionHeaderForm = { title: str(h.title, 200), purpose: str(h.purpose, 1200), categoryId: str(h.categoryId, 40), currency: str(h.currency, 8), neededBy: str(h.neededBy, 12), branchId: str(h.branchId, 40) === '' ? '' : id(h.branchId) };
    return await getContainer().requisitions.saveHeader(ctx, requisitionId === null ? null : id(requisitionId), clean);
  }, PATHS);
}

/** A page of a requisition's lines (50 by default), optionally only those a search finds. */
export async function requisitionLinesAction(requisitionId: string, input: unknown) {
  return await run('requisitions:read', { surface: 'requisitions', action: 'lines' }, async (ctx) => {
    const i = obj(input);
    return await lines().page(ctx.companyId, id(requisitionId), { query: str(i.query, 100), offset: Number.isFinite(Number(i.offset)) ? Number(i.offset) : 0, limit: Number.isFinite(Number(i.limit)) ? Number(i.limit) : 50 });
  });
}

const lineOf = (x: unknown) => {
  const o = obj(x);
  return { ...(typeof o.id === 'string' ? { id: o.id.slice(0, 40) } : {}), productId: str(o.productId, 80), description: str(o.description, 400), specification: str(o.specification, 800), quantity: str(o.quantity, 20), unit: str(o.unit, 24), estimatedUnitPrice: str(o.estimatedUnitPrice, 20) };
};

/** Lines changed or added (500 at most in one call). Nothing is written unless every one is right; the answer names those that are not. */
export async function saveRequisitionLinesAction(requisitionId: string, input: unknown) {
  return await run('requisitions:create', { surface: 'requisitions', action: 'save_lines' }, async (ctx) => await lines().upsert(ctx, id(requisitionId), (Array.isArray(input) ? input.slice(0, 501) : []).map(lineOf)), PATHS);
}

export async function addRequisitionItemsAction(requisitionId: string, input: unknown) {
  return await run('requisitions:create', { surface: 'requisitions', action: 'add_items' }, async (ctx) => await lines().addItems(ctx, id(requisitionId), (Array.isArray(input) ? input.slice(0, 501) : []).map((x) => ({ productId: str(obj(x).productId, 80), quantity: str(obj(x).quantity, 20) }))), PATHS);
}

/** Rows of a pasted list or a spreadsheet (2,000 at most in one call): code, quantity, and optionally price and unit. */
export async function importRequisitionRowsAction(requisitionId: string, input: unknown) {
  return await run('requisitions:create', { surface: 'requisitions', action: 'import' }, async (ctx) => {
    const rows: ImportRow[] = (Array.isArray(input) ? input.slice(0, 2001) : []).map((x) => ({ row: Number.isFinite(Number(obj(x).row)) ? Number(obj(x).row) : 0, code: str(obj(x).code, 80), quantity: str(obj(x).quantity, 20), price: str(obj(x).price, 20), unit: str(obj(x).unit, 24) }));
    return await lines().importRows(ctx, id(requisitionId), rows);
  }, PATHS);
}

const selectorOf = (raw: unknown): Selector => {
  const o = obj(raw);
  if (Array.isArray(o.ids)) return { ids: o.ids.filter((x): x is string => typeof x === 'string').slice(0, 1001).map((x) => x.slice(0, 40)) };
  if (typeof o.query === 'string') return { query: o.query.slice(0, 100) };
  if (o.all === true) return { all: true };
  throw new FinanceError('INVALID', 'Say which lines.');
};

export async function removeRequisitionLinesAction(requisitionId: string, selector: unknown) {
  return await run('requisitions:create', { surface: 'requisitions', action: 'remove_lines' }, async (ctx) => await lines().remove(ctx, id(requisitionId), selectorOf(selector)), PATHS);
}

/** One change on many lines at once: a unit, a price, or a rise or fall of the price by a percentage. */
export async function changeRequisitionLinesAction(requisitionId: string, selector: unknown, patch: unknown) {
  return await run('requisitions:create', { surface: 'requisitions', action: 'change_lines' }, async (ctx) => {
    const p = obj(patch);
    return await lines().change(ctx, id(requisitionId), selectorOf(selector), { ...(typeof p.unit === 'string' ? { unit: p.unit.slice(0, 24) } : {}), ...(typeof p.estimatedUnitPrice === 'string' ? { estimatedUnitPrice: p.estimatedUnitPrice.slice(0, 20) } : {}), ...(typeof p.priceChangePercent === 'string' ? { priceChangePercent: p.priceChangePercent.slice(0, 10) } : {}) });
  }, PATHS);
}
