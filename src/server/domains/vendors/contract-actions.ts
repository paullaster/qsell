'use server';

import { canPermission } from '@/server/domains/access-control/guard';
import { drizzleDb } from '@/server/db/drizzle/client';
import { separationOf } from '@/server/domains/controls/separation';
import { stepStanding } from '@/server/domains/controls/step-approval';
import { getContainer } from '@/server/di/container';
import { run } from '@/server/domains/finance/action-runner';
import { FinanceError } from '@/server/domains/finance/errors';
import { businessDate } from '@/server/kernel/numbering/business-date';
import type { ContractHeaderForm, ContractLineForm } from '@/lib/vendor-contract';
import type { ImportRow } from '@/lib/line-import';
import { CONTRACT_CALL_MAX, CONTRACT_IMPORT_MAX, ContractLinesService, type ContractLinePatch, type ContractSelector } from './contract-lines-service';
import { DOCUMENT_LINES_MAX } from './chunks';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const id = (value: unknown): string => {
  if (typeof value !== 'string' || !UUID.test(value)) throw new FinanceError('NOT_FOUND', 'That record does not exist.');
  return value;
};
const str = (value: unknown, max = 500): string => (typeof value === 'string' ? value.slice(0, max) : '');
const obj = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {});
const PATHS = ['/admin/vendors/contracts'];

async function flags() {
  const [create, approve, close, order] = await Promise.all([canPermission('contracts:create'), canPermission('contracts:approve'), canPermission('contracts:close'), canPermission('purchase_orders:create')]);
  return { create, approve, close, callOff: create && order };
}

export async function contractsAction(status?: string) {
  return await run('contracts:read', { surface: 'contracts', action: 'list' }, async (ctx) => ({ rows: await getContainer().contracts.list(ctx.companyId, { status: ['draft', 'pending_approval', 'active', 'closed', 'cancelled'].includes(status ?? '') ? status : undefined }), can: await flags() }));
}

export async function contractAction(contractId: string | null) {
  return await run('contracts:read', { surface: 'contracts', action: 'view' }, async (ctx) => {
    const found = contractId === null ? null : await getContainer().contracts.get(ctx.companyId, id(contractId));
    if (contractId !== null && found === null) throw new FinanceError('NOT_FOUND', 'That contract does not exist.');
    const separation = found === null ? null : await separationOf(drizzleDb, ctx.companyId, { concern: 'purchasing', control: 'contract_writer_approves', own: found.contract.createdBy !== null && found.contract.createdBy === ctx.actor.id, step: 'contract.approve', documentId: found.contract.id });
    const standing = found === null ? null : await stepStanding(drizzleDb, ctx.companyId, 'contract.approve', found.contract.id, ctx.actor.id);
    return { found, can: await flags(), me: ctx.actor.id, today: businessDate(), separation, standing };
  });
}

const headerOf = (header: unknown): ContractHeaderForm => {
  const h = obj(header);
  return { vendorId: str(h.vendorId, 40), categoryId: str(h.categoryId, 40), title: str(h.title, 200), currency: str(h.currency, 8), validFrom: str(h.validFrom, 12), validTo: str(h.validTo, 12), maxValue: str(h.maxValue, 20), terms: str(h.terms, 4100) };
};

/** The details of a contract only; its lines are written separately, a page at a time. */
export async function saveContractHeaderAction(contractId: string | null, header: unknown) {
  return await run('contracts:create', { surface: 'contracts', action: contractId === null ? 'create' : 'update' }, async (ctx) => await getContainer().contracts.saveHeader(ctx, contractId === null ? null : id(contractId), headerOf(header)), PATHS);
}

const lines = () => new ContractLinesService(drizzleDb);
const lineOf = (x: unknown): ContractLineForm & { id?: string } => {
  const o = obj(x);
  return { ...(typeof o.id === 'string' ? { id: o.id.slice(0, 40) } : {}), productId: str(o.productId, 80), description: str(o.description, 400), specification: str(o.specification, 800), unit: str(o.unit, 24), unitPrice: str(o.unitPrice, 20), discountPercent: str(o.discountPercent, 8), taxRate: str(o.taxRate, 8), maxQuantity: str(o.maxQuantity, 20) };
};

/** A page of a contract's lines (50 by default), optionally only those a search finds, each with what has been ordered on it. */
export async function contractLinesAction(contractId: string, input: unknown) {
  return await run('contracts:read', { surface: 'contracts/lines', action: 'view' }, async (ctx) => {
    const i = obj(input);
    return await lines().page(ctx.companyId, id(contractId), { query: str(i.query, 100), offset: Number.isFinite(Number(i.offset)) ? Number(i.offset) : 0, limit: Number.isFinite(Number(i.limit)) ? Number(i.limit) : 50 });
  });
}

/** Lines changed or added (500 at most in one call). Nothing is written unless every one is right; the answer names those that are not. */
export async function saveContractLinesAction(contractId: string, input: unknown) {
  return await run('contracts:create', { surface: 'contracts/lines', action: 'save' }, async (ctx) => await lines().upsert(ctx, id(contractId), (Array.isArray(input) ? input.slice(0, CONTRACT_CALL_MAX + 1) : []).map(lineOf)), PATHS);
}

export async function addContractItemsAction(contractId: string, input: unknown) {
  return await run('contracts:create', { surface: 'contracts/lines', action: 'add_items' }, async (ctx) => await lines().addItems(ctx, id(contractId), (Array.isArray(input) ? input.slice(0, CONTRACT_CALL_MAX + 1) : []).map((x) => ({ productId: str(obj(x).productId, 80), unitPrice: str(obj(x).unitPrice, 20), maxQuantity: str(obj(x).maxQuantity, 20) }))), PATHS);
}

/** Rows of a pasted list or a spreadsheet (2,000 at most in one call): code, the most to order (may be empty), the agreed price and optionally the unit. */
export async function importContractRowsAction(contractId: string, input: unknown) {
  return await run('contracts:create', { surface: 'contracts/lines', action: 'import' }, async (ctx) => {
    const rows: ImportRow[] = (Array.isArray(input) ? input.slice(0, CONTRACT_IMPORT_MAX + 1) : []).map((x) => ({ row: Number.isFinite(Number(obj(x).row)) ? Number(obj(x).row) : 0, code: str(obj(x).code, 80), quantity: str(obj(x).quantity, 20), price: str(obj(x).price, 20), unit: str(obj(x).unit, 24) }));
    return await lines().importRows(ctx, id(contractId), rows);
  }, PATHS);
}

const selectorOf = (raw: unknown): ContractSelector => {
  const o = obj(raw);
  if (Array.isArray(o.ids)) return { ids: o.ids.filter((x): x is string => typeof x === 'string').slice(0, 1001).map((x) => x.slice(0, 40)) };
  if (typeof o.query === 'string') return { query: o.query.slice(0, 100) };
  if (o.all === true) return { all: true };
  throw new FinanceError('INVALID', 'Say which lines.');
};

export async function removeContractLinesAction(contractId: string, selector: unknown) {
  return await run('contracts:create', { surface: 'contracts/lines', action: 'remove' }, async (ctx) => await lines().remove(ctx, id(contractId), selectorOf(selector)), PATHS);
}

/** One change on many lines at once: the unit, one price, a rise or fall of the price, a discount, a tax rate or the most to order. */
export async function changeContractLinesAction(contractId: string, selector: unknown, patch: unknown) {
  return await run('contracts:create', { surface: 'contracts/lines', action: 'change' }, async (ctx) => {
    const p = obj(patch);
    const clean: ContractLinePatch = {};
    for (const key of ['unit', 'unitPrice', 'priceChangePercent', 'discountPercent', 'taxRate', 'maxQuantity'] as const) if (typeof p[key] === 'string') clean[key] = str(p[key], 24);
    return await lines().change(ctx, id(contractId), selectorOf(selector), clean);
  }, PATHS);
}

export async function submitContractAction(contractId: string) {
  return await run('contracts:create', { surface: 'contracts', action: 'submit' }, async (ctx) => {
    await getContainer().contracts.submit(ctx, id(contractId));
  }, PATHS);
}

/** The writer takes a contract back to a draft, with nothing to explain, until the first approver has approved it. */
export async function recallContractAction(contractId: string) {
  return await run('contracts:create', { surface: 'contracts', action: 'recall' }, async (ctx) => {
    await getContainer().contracts.recall(ctx, id(contractId));
  }, PATHS);
}

export async function approveContractAction(contractId: string) {
  return await run('contracts:approve', { surface: 'contracts', action: 'approve' }, async (ctx) => await getContainer().contracts.approve(ctx, id(contractId)), PATHS);
}

export async function sendBackContractAction(contractId: string, reason: string) {
  return await run('contracts:approve', { surface: 'contracts', action: 'send_back' }, async (ctx) => {
    await getContainer().contracts.sendBack(ctx, id(contractId), str(reason));
  }, PATHS);
}

export async function closeContractAction(contractId: string, reason: string) {
  return await run('contracts:close', { surface: 'contracts', action: 'close' }, async (ctx) => {
    await getContainer().contracts.close(ctx, id(contractId), str(reason));
  }, PATHS);
}

export async function cancelContractAction(contractId: string, reason: string) {
  return await run('contracts:create', { surface: 'contracts', action: 'cancel' }, async (ctx) => {
    await getContainer().contracts.cancel(ctx, id(contractId), str(reason));
  }, PATHS);
}

/** An order called off a contract: lines and quantities only; prices, vendor and currency are the contract's. */
export async function callOffAction(contractId: string, lines: unknown, expectedDate: string, notes: string) {
  return await run('contracts:create', { surface: 'contracts', action: 'call_off' }, async (ctx) => {
    if (!(await canPermission('purchase_orders:create'))) throw new FinanceError('CANNOT_CREATE_ORDER', 'Calling off an order also needs the permission to create orders.');
    const asked = (Array.isArray(lines) ? lines : []).slice(0, DOCUMENT_LINES_MAX + 1).map((l) => ({ contractLineId: id(obj(l).contractLineId), quantity: str(obj(l).quantity, 20) }));
    return await getContainer().purchaseOrders.createFromContract(ctx, id(contractId), asked, { expectedDate: str(expectedDate, 12), notes: str(notes, 300) });
  }, [...PATHS, '/admin/vendors/orders']);
}
