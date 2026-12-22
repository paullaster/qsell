'use server';

import { canPermission } from '@/server/domains/access-control/guard';
import { separationOf } from '@/server/domains/controls/separation';
import { vendorApprovals } from '@/server/domains/vendors/approval-gate';
import { getContainer } from '@/server/di/container';
import { run } from '@/server/domains/finance/action-runner';
import { FinanceError } from '@/server/domains/finance/errors';
import { businessDate } from '@/server/kernel/numbering/business-date';
import { drizzleDb } from '@/server/db/drizzle/client';
import { readFloatFilter } from '@/lib/petty-float-register';
import { floatTotals, listFloats } from './float-register';
import { readVoucherFilter } from '@/lib/petty-voucher-register';
import { listVouchers, voucherTotals } from './voucher-register';
import type { FloatForm, PettyVoucherForm } from '@/lib/petty-cash';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const id = (value: unknown): string => {
  if (typeof value !== 'string' || !UUID.test(value)) throw new FinanceError('NOT_FOUND', 'That record does not exist.');
  return value;
};
const optionalId = (value: unknown): string => (typeof value === 'string' && value !== '' ? id(value) : '');
const str = (value: unknown, max = 500): string => (typeof value === 'string' ? value.slice(0, max) : '');
const obj = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {});
const PATHS = ['/admin/petty-cash'];

async function flags() {
  const [manage, create, approve, pay, reverse] = await Promise.all([canPermission('petty_cash:manage'), canPermission('petty_cash:create'), canPermission('petty_cash:approve'), canPermission('petty_cash:pay'), canPermission('petty_cash:reverse')]);
  return { manage, create, approve, pay, reverse };
}

export async function pettyFloatsAction() {
  return await run('petty_cash:read', { surface: 'petty_cash/floats', action: 'view' }, async (ctx) => ({ floats: await getContainer().pettyCash.floats(ctx.companyId, businessDate()), can: await flags() }));
}

/** The float register: a page of floats for what was asked (the request is untrusted and read again here), each page with the cursor for the next. */
export async function pettyFloatRegisterAction(input: unknown) {
  return await run('petty_cash:read', { surface: 'petty_cash/floats', action: 'view' }, async (ctx) => {
    const raw = obj(input);
    const cursor = typeof raw.cursor === 'string' && raw.cursor.length > 0 ? raw.cursor.slice(0, 600) : null;
    const page = await listFloats(drizzleDb, ctx.companyId, readFloatFilter(raw), ctx.actor.id ?? '', businessDate(), cursor);
    const [can, exportFiles] = await Promise.all([flags(), canPermission('reports:export')]);
    return { rows: page.rows, nextCursor: page.next, can: { ...can, export: exportFiles } };
  });
}

/** The figures over everything a register request matches: how many floats, the cash they hold in each currency, how many are low or waiting for a top-up. */
export async function pettyFloatTotalsAction(input: unknown) {
  return await run('petty_cash:read', { surface: 'petty_cash/floats', action: 'totals' }, async (ctx) => await floatTotals(drizzleDb, ctx.companyId, readFloatFilter(obj(input)), ctx.actor.id ?? ''));
}

const BULK_MAX = 100;

/** Switches several floats on or off at once. Each is done on its own, so one that cannot be switched off (cash-outs still open) does not stop the rest. */
export async function pettyFloatBulkAction(input: unknown) {
  return await run('petty_cash:manage', { surface: 'petty_cash/floats', action: 'bulk' }, async (ctx) => {
    const raw = obj(input);
    const on = raw.action === 'on';
    if (raw.action !== 'on' && raw.action !== 'off') throw new FinanceError('INVALID', 'Choose switch on or switch off.');
    const ids = [...new Set(Array.isArray(raw.ids) ? raw.ids.map((x) => id(x)) : [])];
    if (ids.length === 0) throw new FinanceError('INVALID', 'Tick at least one float.');
    if (ids.length > BULK_MAX) throw new FinanceError('INVALID', `Tick no more than ${String(BULK_MAX)} floats at a time.`);
    const results: { id: string; ok: boolean; error?: string }[] = [];
    for (const floatId of ids) {
      try {
        await getContainer().pettyCash.setActive(ctx, floatId, on);
        results.push({ id: floatId, ok: true });
      } catch (error) {
        results.push({ id: floatId, ok: false, error: error instanceof FinanceError ? error.message : 'It could not be changed.' });
      }
    }
    return { action: on ? ('on' as const) : ('off' as const), results };
  }, PATHS);
}

export async function saveFloatAction(floatId: string | null, form: unknown) {
  return await run('petty_cash:manage', { surface: 'petty_cash/floats', action: floatId === null ? 'create' : 'update' }, async (ctx) => {
    const f = obj(form);
    const clean: FloatForm = { code: str(f.code, 30), name: str(f.name, 150), bankAccountId: optionalId(f.bankAccountId), glAccountId: optionalId(f.glAccountId), custodianId: optionalId(f.custodianId), floatAmount: str(f.floatAmount, 20), perVoucherLimit: str(f.perVoucherLimit, 20), dailyLimit: str(f.dailyLimit, 20), minimumBalance: str(f.minimumBalance, 20) };
    return await getContainer().pettyCash.saveFloat(ctx, floatId === null ? null : id(floatId), clean);
  }, PATHS);
}

export async function setFloatActiveAction(floatId: string, active: boolean) {
  return await run('petty_cash:manage', { surface: 'petty_cash/floats', action: active ? 'switch_on' : 'switch_off' }, async (ctx) => {
    await getContainer().pettyCash.setActive(ctx, id(floatId), active);
  }, PATHS);
}

export async function pettyFloatAction(floatId: string) {
  return await run('petty_cash:read', { surface: 'petty_cash/float', action: 'view' }, async (ctx) => {
    const found = await getContainer().pettyCash.floatDetail(ctx.companyId, id(floatId));
    if (found === null) throw new FinanceError('NOT_FOUND', 'That float does not exist.');
    return { ...found, can: await flags(), me: ctx.actor.id };
  });
}

/** A voucher for reading or editing; with no id, the float a new one is written for. */
export async function pettyVoucherAction(voucherId: string | null, floatId: string | null) {
  return await run('petty_cash:read', { surface: 'petty_cash/voucher', action: 'view' }, async (ctx) => {
    const container = getContainer();
    const found = voucherId === null ? null : await container.pettyCash.voucherDetail(ctx.companyId, id(voucherId));
    if (voucherId !== null && found === null) throw new FinanceError('NOT_FOUND', 'That voucher does not exist.');
    const wanted = found?.voucher.floatId ?? (floatId === null ? null : id(floatId));
    const float = wanted === null ? null : ((await container.pettyCash.floats(ctx.companyId, businessDate())).find((f) => f.id === wanted) ?? null);
    const attachments = await Promise.all((found?.attachments ?? []).map(async (a) => ({ ...a, url: await container.media.deliveryUrlById(a.mediaAssetId).catch(() => null) })));
    const held = found !== null && (await vendorApprovals.heldSet(drizzleDb, ctx.companyId, 'petty_cash_voucher', [found.voucher.id])).has(found.voucher.id);
    const separation = found === null ? null : await separationOf(drizzleDb, ctx.companyId, { concern: 'petty_cash', control: 'petty_voucher_writer_approves', own: found.voucher.createdBy !== null && found.voucher.createdBy === ctx.actor.id, workflow: held ? 'held' : 'none' });
    return { found: found === null ? null : { ...found, attachments }, float, can: await flags(), me: ctx.actor.id, today: businessDate(), separation };
  });
}

export async function savePettyVoucherAction(voucherId: string | null, form: unknown) {
  return await run('petty_cash:create', { surface: 'petty_cash/voucher', action: voucherId === null ? 'create' : 'update' }, async (ctx) => {
    const f = obj(form);
    const clean: PettyVoucherForm = { floatId: id(f.floatId), kind: f.kind === 'vendor_invoice' ? 'vendor_invoice' : 'expense', payeeName: str(f.payeeName, 150), description: str(f.description, 350), receiptRef: str(f.receiptRef, 80), amount: str(f.amount, 20), expenseAccountId: optionalId(f.expenseAccountId), purchaseInvoiceId: optionalId(f.purchaseInvoiceId) };
    return await getContainer().pettyCash.saveDraft(ctx, voucherId === null ? null : id(voucherId), clean);
  }, PATHS);
}

export async function submitPettyVoucherAction(voucherId: string) {
  return await run('petty_cash:create', { surface: 'petty_cash/voucher', action: 'submit' }, async (ctx) => {
    await getContainer().pettyCash.submit(ctx, id(voucherId));
  }, PATHS);
}

export async function approvePettyVoucherAction(voucherId: string) {
  return await run('petty_cash:approve', { surface: 'petty_cash/voucher', action: 'approve' }, async (ctx) => await getContainer().pettyCash.approve(ctx, id(voucherId)), PATHS);
}

export async function sendBackPettyVoucherAction(voucherId: string, reason: string) {
  return await run('petty_cash:approve', { surface: 'petty_cash/voucher', action: 'send_back' }, async (ctx) => {
    await getContainer().pettyCash.sendBack(ctx, id(voucherId), str(reason));
  }, PATHS);
}

export async function cancelPettyVoucherAction(voucherId: string, reason: string) {
  return await run('petty_cash:create', { surface: 'petty_cash/voucher', action: 'cancel' }, async (ctx) => {
    await getContainer().pettyCash.cancel(ctx, id(voucherId), str(reason));
  }, PATHS);
}

export async function payPettyVoucherAction(voucherId: string) {
  return await run('petty_cash:pay', { surface: 'petty_cash/voucher', action: 'pay' }, async (ctx) => await getContainer().pettyCash.pay(ctx, id(voucherId)), [...PATHS, '/admin/vendors/payables']);
}

export async function reversePettyVoucherAction(voucherId: string, reason: string) {
  return await run('petty_cash:reverse', { surface: 'petty_cash/voucher', action: 'reverse' }, async (ctx) => {
    await getContainer().pettyCash.reverse(ctx, id(voucherId), str(reason));
  }, [...PATHS, '/admin/vendors/payables']);
}

export async function requestTopUpAction(input: unknown) {
  return await run('petty_cash:create', { surface: 'petty_cash/float', action: 'request_top_up' }, async (ctx) => {
    const i = obj(input);
    return await getContainer().pettyCash.requestReplenishment(ctx, { floatId: id(i.floatId), fromMethodId: id(i.fromMethodId), amount: str(i.amount, 20), countNote: str(i.countNote, 400) });
  }, PATHS);
}

export async function cancelTopUpAction(topUpId: string, reason: string) {
  return await run('petty_cash:create', { surface: 'petty_cash/float', action: 'cancel_top_up' }, async (ctx) => {
    await getContainer().pettyCash.cancelReplenishment(ctx, id(topUpId), str(reason));
  }, PATHS);
}


/** Every petty cash voucher, newest first, optionally of one float or one status. Read from an untrusted request. */
/** The cash-out register: a page of cash-outs for what was asked (the request is untrusted and read again here), each page with the cursor for the next. */
export async function pettyVoucherRegisterAction(input: unknown) {
  return await run('petty_cash:read', { surface: 'petty_cash/vouchers', action: 'view' }, async (ctx) => {
    const raw = obj(input);
    const cursor = typeof raw.cursor === 'string' && raw.cursor.length > 0 ? raw.cursor.slice(0, 600) : null;
    const page = await listVouchers(drizzleDb, ctx.companyId, readVoucherFilter(raw), ctx.actor.id ?? '', cursor);
    const [can, exportFiles] = await Promise.all([flags(), canPermission('reports:export')]);
    return { rows: page.rows, nextCursor: page.next, can: { ...can, export: exportFiles } };
  });
}

/** The figures over everything a register request matches: how many cash-outs, what was paid out in each currency, how many wait for approval or for the cash. */
export async function pettyVoucherTotalsAction(input: unknown) {
  return await run('petty_cash:read', { surface: 'petty_cash/vouchers', action: 'totals' }, async (ctx) => await voucherTotals(drizzleDb, ctx.companyId, readVoucherFilter(obj(input)), ctx.actor.id ?? ''));
}

/** Approves several cash-outs at once. Each is done on its own, so one the person may not approve (their own, or one not waiting) is named and the rest go through. */
export async function pettyVoucherBulkAction(input: unknown) {
  return await run('petty_cash:approve', { surface: 'petty_cash/vouchers', action: 'bulk_approve' }, async (ctx) => {
    const raw = obj(input);
    const ids = [...new Set(Array.isArray(raw.ids) ? raw.ids.map((x) => id(x)) : [])];
    if (ids.length === 0) throw new FinanceError('INVALID', 'Tick at least one cash-out.');
    if (ids.length > BULK_MAX) throw new FinanceError('INVALID', `Tick no more than ${String(BULK_MAX)} cash-outs at a time.`);
    const results: { id: string; ok: boolean; error?: string }[] = [];
    for (const voucherId of ids) {
      try {
        await getContainer().pettyCash.approve(ctx, voucherId);
        results.push({ id: voucherId, ok: true });
      } catch (error) {
        results.push({ id: voucherId, ok: false, error: error instanceof FinanceError ? error.message : 'It could not be approved.' });
      }
    }
    return { results };
  }, PATHS);
}

