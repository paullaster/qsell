'use server';

import { canPermission } from '@/server/domains/access-control/guard';
import { getContainer } from '@/server/di/container';
import { run } from '@/server/domains/finance/action-runner';
import { FinanceError } from '@/server/domains/finance/errors';
import { isStaffKind, readAdvanceFilter, readAgeingFilter, type AdvanceForm } from '@/lib/advance-payment';
import { businessDate } from '@/server/kernel/numbering/business-date';
import { has } from '@/lib/values';

const ROOT = '/admin/finance/advances';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const id = (value: unknown): string => {
  if (typeof value !== 'string' || !UUID.test(value)) throw new FinanceError('NOT_FOUND', 'That advance payment does not exist.');
  return value;
};
const str = (value: unknown, max = 500): string => (typeof value === 'string' ? value.slice(0, max) : '');
const obj = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {});
const paths = (advanceId?: string): string[] => (advanceId === undefined ? [ROOT] : [ROOT, `${ROOT}/${advanceId}`]);

/** What the person may do with advances, for the screen to show only those steps. */
async function can(companyId: string) {
  const [create, approve, pay, recover, writeOff, settings, exporting, refund] = await Promise.all([
    canPermission('advance_payments:create'),
    canPermission('advance_payments:approve'),
    canPermission('payment_vouchers:create'),
    canPermission('advance_payments:recover'),
    canPermission('advance_payments:write_off'),
    canPermission('advance_payments:settings'),
    canPermission('reports:export'),
    canPermission('vendor_refunds:create'),
  ]);
  const approveOwn = (await getContainer().advanceDocs.rules(companyId)).writerMayApprove;
  return { create, approve, pay, recover, writeOff, settings, export: exporting, refund, approveOwn };
}

/** One page of the register, with how many each view holds. */
export async function advanceListAction(filter: Record<string, unknown> & { before?: { stamp: string; id: string } | null } = {}) {
  return await run('advance_payments:read', { surface: 'finance/advances/list', action: 'view' }, async (ctx) => {
    const before = filter.before !== undefined && filter.before !== null && UUID.test(filter.before.id) && typeof filter.before.stamp === 'string' && filter.before.stamp.length <= 40 ? filter.before : null;
    const page = await getContainer().advanceDocs.list(ctx.companyId, readAdvanceFilter(filter), before);
    return { ...page, can: await can(ctx.companyId), me: ctx.actor.id };
  });
}

/** Figures over everything a filter matches. */
export async function advanceTotalsAction(filter: Record<string, unknown> = {}) {
  return await run('advance_payments:read', { surface: 'finance/advances/list', action: 'totals' }, async (ctx) => await getContainer().advanceDocs.totals(ctx.companyId, readAdvanceFilter(filter)));
}

/** One advance for its page. */
export async function advanceAction(advanceId: string) {
  return await run('advance_payments:read', { surface: 'finance/advances/view', action: 'view' }, async (ctx) => {
    const c = getContainer();
    const found = await c.advanceDocs.get(ctx.companyId, id(advanceId));
    if (found === null) throw new FinanceError('NOT_FOUND', 'That advance payment does not exist.');
    const rules = await c.advanceDocs.rules(ctx.companyId);
    return { ...found, can: await can(ctx.companyId), me: ctx.actor.id, retireDays: rules.retireDays };
  });
}

/** What a new advance starts from: the company's limits, and, when it starts from an order, the order. */
export async function advanceStartAction(source: string | null) {
  return await run('advance_payments:create', { surface: 'finance/advances/new', action: 'view' }, async (ctx) => {
    const c = getContainer();
    const rules = await c.advanceDocs.rules(ctx.companyId);
    const parts = source === null ? [] : source.split(':');
    const orderId = parts[0] === 'purchase_order' ? parts[1] : undefined;
    const order = orderId === undefined ? null : await c.advanceDocs.orderPrefill(ctx.companyId, orderId);
    return { limits: { salary: rules.salaryLimit, expense: rules.expenseLimit }, retireDays: rules.retireDays, ready: rules.accountId !== null, order };
  });
}

/** Writes or changes a draft: a salary or expense advance, or a supplier advance on an order. */
export async function saveAdvanceAction(advanceId: string | null, input: unknown) {
  return await run('advance_payments:create', { surface: 'finance/advances/new', action: 'save' }, async (ctx) => {
    const i = obj(input);
    const c = getContainer();
    const kind = str(i.kind, 12);
    if (kind === 'supplier') {
      if (advanceId !== null) throw new FinanceError('NOT_ALLOWED', 'A supplier advance is not changed once written. Cancel it and write another.');
      const purpose = str(i.purpose, 10);
      return await c.advances.create(ctx, id(i.orderId), { amount: str(i.amount, 20), dueDate: str(i.dueDate, 12), reason: str(i.reason), purpose: purpose === 'service' || purpose === 'capital' ? purpose : 'goods', months: str(i.months, 4), startsOn: str(i.startsOn, 12), expenseAccountId: has(str(i.expenseAccountId, 40)) ? id(i.expenseAccountId) : '' });
    }
    const form: AdvanceForm = { kind: kind === 'salary' ? 'salary' : 'expense', payeeRef: str(i.payeeRef, 40), amount: str(i.amount, 20), reason: str(i.reason), dueDate: str(i.dueDate, 12), instalments: str(i.instalments, 3) };
    if (kind !== 'salary' && kind !== 'expense') throw new FinanceError('INVALID', 'Choose the kind of advance.');
    const saved = await c.advanceDocs.saveStaffDraft(ctx, advanceId === null ? null : id(advanceId), form);
    return { id: saved.id };
  }, paths());
}

type Step = 'submit' | 'approve' | 'send_back' | 'cancel';

async function step(advanceId: string, which: Step, reason: string) {
  const permission = which === 'approve' || which === 'send_back' ? 'advance_payments:approve' : 'advance_payments:create';
  return await run(permission, { surface: 'finance/advances/view', action: which }, async (ctx) => {
    const c = getContainer();
    const target = id(advanceId);
    const kind = await c.advanceDocs.kindOf(ctx.companyId, target);
    if (!isStaffKind(kind)) {
      if (which === 'submit') await c.advances.submit(ctx, target);
      else if (which === 'approve') await c.advances.approve(ctx, target);
      else if (which === 'send_back') await c.advances.reject(ctx, target, reason);
      else await c.advances.cancel(ctx, target, reason);
      return;
    }
    if (which === 'submit') await c.advanceDocs.submit(ctx, target);
    else if (which === 'approve') await c.advanceDocs.approve(ctx, target);
    else if (which === 'send_back') await c.advanceDocs.sendBack(ctx, target, reason);
    else await c.advanceDocs.cancel(ctx, target, reason);
  }, paths(id(advanceId)));
}

export async function submitAdvanceDocAction(advanceId: string) {
  return await step(advanceId, 'submit', '');
}
export async function approveAdvanceDocAction(advanceId: string) {
  return await step(advanceId, 'approve', '');
}
export async function sendBackAdvanceDocAction(advanceId: string, reason: string) {
  return await step(advanceId, 'send_back', str(reason));
}
export async function cancelAdvanceDocAction(advanceId: string, reason: string) {
  return await step(advanceId, 'cancel', str(reason));
}

/** Writes the payment voucher that pays an approved staff advance; the person goes on to it. */
export async function payAdvanceAction(advanceId: string, methodId: string) {
  return await run('payment_vouchers:create', { surface: 'finance/advances/view', action: 'pay' }, async (ctx) => await getContainer().advanceDocs.pay(ctx, id(advanceId), id(methodId)), paths(id(advanceId)));
}

/** Takes part of a paid staff advance back. */
export async function recoverAdvanceAction(advanceId: string, input: unknown) {
  return await run('advance_payments:recover', { surface: 'finance/advances/view', action: 'recover' }, async (ctx) => {
    const i = obj(input);
    const kind = str(i.kind, 12);
    if (kind !== 'instalment' && kind !== 'receipt' && kind !== 'cash') throw new FinanceError('INVALID', 'Choose how it was cleared.');
    const accountId = has(str(i.accountId, 40)) ? id(i.accountId) : null;
    const methodId = has(str(i.methodId, 40)) ? id(i.methodId) : null;
    return await getContainer().advanceDocs.recover(ctx, id(advanceId), { kind, amount: str(i.amount, 20), accountId, methodId, description: str(i.description, 300), reference: str(i.reference, 120), on: str(i.on, 10) });
  }, paths(id(advanceId)));
}

/** Writes off what is left of a staff advance. */
export async function writeOffAdvanceAction(advanceId: string, input: unknown) {
  return await run('advance_payments:write_off', { surface: 'finance/advances/view', action: 'write_off' }, async (ctx) => {
    const i = obj(input);
    const c = getContainer();
    const data = { accountId: has(str(i.accountId, 40)) ? id(i.accountId) : null, reason: str(i.reason) };
    if (isStaffKind(await c.advanceDocs.kindOf(ctx.companyId, id(advanceId)))) await c.advanceDocs.writeOff(ctx, id(advanceId), data);
    else await c.advanceDocs.writeOffSupplier(ctx, id(advanceId), data);
  }, paths(id(advanceId)));
}

/** Asks the supplier to pay back what is left of a paid supplier advance: a refund request on the credit the advance holds. */
export async function refundAdvanceAction(advanceId: string, input: unknown) {
  return await run('vendor_refunds:create', { surface: 'finance/advances/view', action: 'refund' }, async (ctx) => {
    const i = obj(input);
    const c = getContainer();
    const entry = await c.advanceDocs.creditEntryOf(ctx.companyId, id(advanceId));
    if (entry === null) throw new FinanceError('NOT_PAID', 'Only a paid supplier advance can be refunded.');
    return await c.vendorRefunds.request(ctx, { creditEntryId: entry, methodId: id(i.methodId), amount: '', note: str(i.note, 300) });
  }, paths(id(advanceId)));
}

/** The advance rules as they stand. */
export async function advanceRulesAction() {
  return await run('advance_payments:read', { surface: 'finance/advances/rules', action: 'view' }, async (ctx) => ({ rules: await getContainer().advanceDocs.rules(ctx.companyId), can: await can(ctx.companyId) }));
}

export async function saveAdvanceRulesAction(input: unknown) {
  return await run('advance_payments:settings', { surface: 'finance/advances/rules', action: 'save' }, async (ctx) => {
    const i = obj(input);
    const account = str(i.accountId, 40);
    await getContainer().advanceDocs.saveRules(ctx, { accountId: has(account) ? id(account) : null, salaryLimit: str(i.salaryLimit, 20), expenseLimit: str(i.expenseLimit, 20), retireDays: Number(str(i.retireDays, 4)), blockDays: Number(str(i.blockDays, 4) === '' ? '0' : str(i.blockDays, 4)), approvalMode: str(i.approvalMode, 20), writerMayApprove: i.writerMayApprove === true, prepaidAccountId: has(str(i.prepaidAccountId, 40)) ? id(i.prepaidAccountId) : null, capitalAccountId: has(str(i.capitalAccountId, 40)) ? id(i.capitalAccountId) : null });
  }, ["/admin/settings/finance/advance-payments"]);
}

/** What is still out, by holder and age. */
export async function advanceAgeingAction(raw: Record<string, unknown> = {}) {
  return await run('advance_payments:read', { surface: 'finance/advances/ageing', action: 'view' }, async (ctx) => {
    const filter = readAgeingFilter(raw, businessDate());
    return { filter, lines: await getContainer().advanceDocs.ageing(ctx.companyId, filter), can: { export: await canPermission('reports:export') } };
  });
}

/** Charges to expense the months of service advances that have fallen due, for one advance or all. */
export async function amortiseAdvancesAction(advanceId: string | null = null) {
  return await run('advance_payments:recover', { surface: 'finance/advances/view', action: 'amortise' }, async (ctx) => await getContainer().advanceDocs.amortise(ctx, businessDate(), advanceId === null ? null : id(advanceId)), paths(advanceId === null ? undefined : id(advanceId)));
}
