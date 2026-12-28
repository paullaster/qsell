'use server';

import { and, eq } from 'drizzle-orm';
import { drizzleDb } from '@/server/db/drizzle/client';
import { crmCases, users } from '@/server/db/drizzle/schema';
import { applyActivityRules } from './activities';
import { sendSurveysForResolvedCase } from './survey-actions';
import { canPermission } from '@/server/domains/access-control/guard';
import { getContainer } from '@/server/di/container';
import { ACTIVE_STAFF_ACCOUNT } from '@/server/domains/auth/staff-accounts';
import { runSetting, type SettingsContext } from '@/server/domains/settings/action-runner';
import { SettingsError } from '@/server/domains/settings/errors';
import { businessDate } from '@/server/kernel/numbering/business-date';
import { isUuid } from '@/lib/crm';
import { readCase, readCaseChange, readCaseFilter, readNote } from '@/lib/crm-cases';
import { CrmError } from './contacts';
import { addCaseNote, assignCases, caseDetail, caseTotals, changeCaseStatus, createCase, linkCaseDocument, listCases, transferCase, updateCase } from './cases';
import { addCaseType, addPriority, addQueue, addQueueMember, addResolutionCode, listCaseTypes, listPriorities, listQueues, listResolutionCodes, makeDefaultPriority, makeDefaultQueue, removeQueueMember, setCaseTypeActive, setPriorityActive, setQueueActive, setResolutionCodeActive } from './case-setup';
import { readSettings } from './settings';
import { ownerNames, type Viewer } from './leads';

const PATHS = ['/admin/crm/cases', '/admin/settings/crm'];
const obj = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {});
const friendly = (error: unknown): string | null => (error instanceof CrmError ? error.message : null);

async function asked<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof CrmError) throw new SettingsError(error.message, error.code);
    throw error;
  }
}
const checked = <T>(r: { ok: true; value: T } | { ok: false; error: string }): T => {
  if (!r.ok) throw new SettingsError(r.error, 'INVALID');
  return r.value;
};
const idOf = (v: unknown): string => {
  if (!isUuid(v)) throw new SettingsError('That record could not be found.', 'NOT_FOUND');
  return v;
};
async function viewer(ctx: SettingsContext): Promise<Viewer> {
  const [settings, all] = await Promise.all([readSettings(drizzleDb, ctx.companyId), canPermission('crm_cases:read_all')]);
  return { userId: ctx.userId, scope: settings.recordScope, canSeeAll: all };
}

export async function caseListAction(input: unknown) {
  return await runSetting('crm_cases:read', async (ctx) => {
    const raw = obj(input);
    const cursor = typeof raw.cursor === 'string' && raw.cursor.length > 0 ? raw.cursor.slice(0, 600) : null;
    const [page, create, update, resolve] = await Promise.all([
      viewer(ctx).then((v) => listCases(drizzleDb, ctx.companyId, readCaseFilter(raw), v, cursor)),
      canPermission('crm_cases:create'),
      canPermission('crm_cases:update'),
      canPermission('crm_cases:resolve'),
    ]);
    // The starting lists are made on first use, so a screen opened before any case exists still has types, priorities and queues to choose from.
    await Promise.all([listCaseTypes(drizzleDb, ctx.companyId), listPriorities(drizzleDb, ctx.companyId), listQueues(drizzleDb, ctx.companyId), listResolutionCodes(drizzleDb, ctx.companyId)]);
    return { rows: page.rows, nextCursor: page.next, me: ctx.userId, can: { create, update, resolve } };
  });
}

export async function caseTotalsAction(input: unknown) {
  return await runSetting('crm_cases:read', async (ctx) => await caseTotals(drizzleDb, ctx.companyId, readCaseFilter(obj(input)), await viewer(ctx)));
}

export async function caseDetailAction(id: unknown) {
  return await runSetting('crm_cases:read', async ({ companyId }) => await asked(async () => await caseDetail(drizzleDb, companyId, idOf(id))));
}

export async function createCaseAction(input: unknown) {
  return await runSetting('crm_cases:create', async ({ companyId, userId }) => {
    const assign = async (tx: Parameters<Parameters<typeof createCase>[1]>[0], caseId: string) =>
      (await getContainer().numbering.assign('crm_case', { companyId, date: businessDate(), document: { kind: 'crm_case', id: caseId } }, tx as never)).number;
    return await asked(async () => await createCase(drizzleDb, assign, companyId, userId, checked(readCase(input))));
  }, { paths: PATHS, friendly });
}

export async function updateCaseAction(input: unknown) {
  return await runSetting('crm_cases:update', async ({ companyId, userId }) => {
    const raw = obj(input);
    await asked(async () => await updateCase(drizzleDb, companyId, userId, idOf(raw.id), checked(readCase(raw)), typeof raw.expectedVersion === 'number' ? raw.expectedVersion : undefined));
    return { id: raw.id };
  }, { paths: PATHS, friendly });
}

/** Moves a case. Resolving, closing and opening again need the resolve permission; the other moves need update. */
export async function changeCaseStatusAction(input: unknown) {
  const raw = obj(input);
  const needsResolve = raw.to === 'resolved' || raw.to === 'closed' || raw.from === 'resolved' || raw.from === 'closed';
  return await runSetting(needsResolve ? 'crm_cases:resolve' : 'crm_cases:update', async ({ companyId, userId, company }) => {
    await asked(async () => await changeCaseStatus(drizzleDb, companyId, userId, idOf(raw.id), checked(readCaseChange(raw))));
    if (raw.to === 'resolved') {
      const [kase] = await drizzleDb.select({ ownerId: crmCases.ownerId, customerId: crmCases.customerId }).from(crmCases).where(eq(crmCases.id, idOf(raw.id))).limit(1);
      await sendSurveysForResolvedCase(companyId, userId, idOf(raw.id), company.publicBaseUrl ?? null);
      await applyActivityRules(drizzleDb, companyId, 'case_resolved', { ownerId: kase?.ownerId ?? userId, customerId: kase?.customerId ?? null, caseId: idOf(raw.id) }, businessDate());
    }
    return { id: raw.id };
  }, { paths: PATHS, friendly });
}

export async function addCaseNoteAction(input: unknown) {
  return await runSetting('crm_cases:update', async ({ companyId, userId }) => {
    const raw = obj(input);
    await asked(async () => await addCaseNote(drizzleDb, companyId, userId, idOf(raw.id), checked(readNote(raw))));
    return { id: raw.id };
  }, { paths: PATHS, friendly });
}

export async function assignCasesAction(input: unknown) {
  return await runSetting('crm_cases:update', async ({ companyId, userId }) => {
    const raw = obj(input);
    const ids = Array.isArray(raw.ids) ? raw.ids.filter((x): x is string => typeof x === 'string') : [];
    return { moved: await asked(async () => await assignCases(drizzleDb, companyId, userId, ids, raw.take === true ? userId : null)) };
  }, { paths: PATHS, friendly });
}

export async function transferCaseAction(input: unknown) {
  return await runSetting('crm_cases:update', async ({ companyId, userId }) => {
    const raw = obj(input);
    await asked(async () => await transferCase(drizzleDb, companyId, userId, idOf(raw.id), idOf(raw.queueId)));
    return { id: raw.id };
  }, { paths: PATHS, friendly });
}

export async function linkCaseDocumentAction(input: unknown) {
  return await runSetting('crm_cases:update', async ({ companyId, userId }) => {
    const raw = obj(input);
    if (raw.kind !== 'return_request' && raw.kind !== 'credit_note') throw new SettingsError('Choose what to tie to the case.', 'INVALID');
    await asked(async () => await linkCaseDocument(drizzleDb, companyId, userId, idOf(raw.id), raw.kind as 'return_request' | 'credit_note', idOf(raw.refId)));
    return { id: raw.id };
  }, { paths: PATHS, friendly });
}

// ── Case set-up (CRM settings) ────────────────────────────────────────────

export async function caseSetupAction() {
  return await runSetting('crm_settings:manage', async ({ companyId }) => {
    const queues = await listQueues(drizzleDb, companyId);
    const names = await ownerNames(drizzleDb, queues.flatMap((q) => q.members));
    return {
      types: await listCaseTypes(drizzleDb, companyId),
      priorities: await listPriorities(drizzleDb, companyId),
      resolutions: await listResolutionCodes(drizzleDb, companyId),
      queues: queues.map((q) => ({ ...q, members: q.members.map((id) => ({ id, name: names.get(id) ?? 'A person who is no longer staff' })) })),
    };
  });
}

const manage = async <T>(work: (ctx: SettingsContext, raw: Record<string, unknown>) => Promise<T>, input: unknown) =>
  await runSetting('crm_settings:manage', async (ctx) => await asked(async () => await work(ctx, obj(input))), { paths: PATHS, friendly });
const nameOf = (v: unknown): string => (typeof v === 'string' ? v : '');

export const addCaseTypeAction = async (input: unknown) => await manage(async (c, r) => { await addCaseType(drizzleDb, c.companyId, nameOf(r.name)); return { ok: true }; }, input);
export const setCaseTypeActiveAction = async (input: unknown) => await manage(async (c, r) => { await setCaseTypeActive(drizzleDb, c.companyId, idOf(r.id), r.active === true); return { ok: true }; }, input);
export const addResolutionCodeAction = async (input: unknown) => await manage(async (c, r) => { await addResolutionCode(drizzleDb, c.companyId, nameOf(r.name)); return { ok: true }; }, input);
export const setResolutionCodeActiveAction = async (input: unknown) => await manage(async (c, r) => { await setResolutionCodeActive(drizzleDb, c.companyId, idOf(r.id), r.active === true); return { ok: true }; }, input);
export const addPriorityAction = async (input: unknown) => await manage(async (c, r) => { await addPriority(drizzleDb, c.companyId, nameOf(r.name), Number(r.rank)); return { ok: true }; }, input);
export const setPriorityActiveAction = async (input: unknown) => await manage(async (c, r) => { await setPriorityActive(drizzleDb, c.companyId, idOf(r.id), r.active === true); return { ok: true }; }, input);
export const makeDefaultPriorityAction = async (input: unknown) => await manage(async (c, r) => { await makeDefaultPriority(drizzleDb, c.companyId, idOf(r.id)); return { ok: true }; }, input);
export const addQueueAction = async (input: unknown) => await manage(async (c, r) => { await addQueue(drizzleDb, c.companyId, nameOf(r.name)); return { ok: true }; }, input);
export const setQueueActiveAction = async (input: unknown) => await manage(async (c, r) => { await setQueueActive(drizzleDb, c.companyId, idOf(r.id), r.active === true); return { ok: true }; }, input);
export const makeDefaultQueueAction = async (input: unknown) => await manage(async (c, r) => { await makeDefaultQueue(drizzleDb, c.companyId, idOf(r.id)); return { ok: true }; }, input);
export const removeQueueMemberAction = async (input: unknown) => await manage(async (c, r) => { await removeQueueMember(drizzleDb, c.companyId, idOf(r.queueId), nameOf(r.userId)); return { ok: true }; }, input);

/** Adds a person to a queue. Only an active staff account can work a queue, whatever id was sent. */
export const addQueueMemberAction = async (input: unknown) =>
  await manage(async (c, r) => {
    const [u] = await drizzleDb.select({ id: users.id }).from(users).where(and(eq(users.id, idOf(r.userId)), ACTIVE_STAFF_ACCOUNT)).limit(1);
    if (u === undefined) throw new CrmError('Only staff accounts can work a queue.', 'INVALID');
    await addQueueMember(drizzleDb, c.companyId, idOf(r.queueId), u.id);
    return { ok: true };
  }, input);
