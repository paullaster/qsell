'use server';

import { drizzleDb } from '@/server/db/drizzle/client';
import { canPermission } from '@/server/domains/access-control/guard';
import { runSetting, type SettingsContext } from '@/server/domains/settings/action-runner';
import { SettingsError } from '@/server/domains/settings/errors';
import { businessDate } from '@/server/kernel/numbering/business-date';
import { isUuid } from '@/lib/crm';
import { readActivity, readActivityFilter, readRule } from '@/lib/crm-activities';
import { CrmError } from './contacts';
import { activityTotals, addActivityRule, cancelActivity, completeActivity, createActivity, listActivities, listActivityRules, openActivitiesAbout, removeActivityRule, rescheduleActivity, setActivityRuleActive, updateActivity, type ActivityViewer, type Clock } from './activities';
import { timeOfDayIn } from './inbox';

const PATHS = ['/admin/crm/my-day'];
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
const clock = (now: Date = new Date()): Clock => {
  const t = timeOfDayIn(now);
  return { today: businessDate(now), nowMinute: Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5)) };
};
async function viewer(ctx: SettingsContext): Promise<ActivityViewer> {
  return { userId: ctx.userId, wide: await canPermission('crm_activities:read_all') };
}

export async function activityListAction(input: unknown) {
  return await runSetting('crm_activities:read', async (ctx) => {
    const raw = obj(input);
    const cursor = typeof raw.cursor === 'string' && raw.cursor.length > 0 ? raw.cursor.slice(0, 600) : null;
    const v = await viewer(ctx);
    const [page, create, update] = await Promise.all([listActivities(drizzleDb, ctx.companyId, readActivityFilter(raw), v, clock(), cursor), canPermission('crm_activities:create'), canPermission('crm_activities:update')]);
    return { rows: page.rows, nextCursor: page.next, me: ctx.userId, today: clock().today, can: { create, update, wide: v.wide } };
  });
}

export async function activityTotalsAction(input: unknown) {
  return await runSetting('crm_activities:read', async (ctx) => await activityTotals(drizzleDb, ctx.companyId, readActivityFilter(obj(input)), await viewer(ctx), clock()));
}

/** What is still to do about one lead, deal, case or customer, for the screens that show them. */
export async function activitiesAboutAction(input: unknown) {
  return await runSetting('crm_activities:read', async ({ companyId }) => {
    const raw = obj(input);
    return await openActivitiesAbout(drizzleDb, companyId, { ...(isUuid(raw.leadId) ? { leadId: raw.leadId } : {}), ...(isUuid(raw.opportunityId) ? { opportunityId: raw.opportunityId } : {}), ...(isUuid(raw.caseId) ? { caseId: raw.caseId } : {}), ...(isUuid(raw.customerId) ? { customerId: raw.customerId } : {}) });
  });
}

export async function createActivityAction(input: unknown) {
  return await runSetting('crm_activities:create', async ({ companyId, userId }) => {
    const wide = await canPermission('crm_activities:read_all');
    return { id: await asked(async () => await createActivity(drizzleDb, companyId, { id: userId, canAssign: wide }, checked(readActivity(input)))) };
  }, { paths: PATHS, friendly });
}

export async function updateActivityAction(input: unknown) {
  return await runSetting('crm_activities:update', async (ctx) => {
    const raw = obj(input);
    await asked(async () => await updateActivity(drizzleDb, ctx.companyId, await viewer(ctx), idOf(raw.id), checked(readActivity(raw)), typeof raw.expectedVersion === 'number' ? raw.expectedVersion : undefined));
    return { id: raw.id };
  }, { paths: PATHS, friendly });
}

export async function completeActivityAction(input: unknown) {
  return await runSetting('crm_activities:update', async (ctx) => {
    const raw = obj(input);
    return await asked(async () => await completeActivity(drizzleDb, ctx.companyId, await viewer(ctx), idOf(raw.id), typeof raw.outcome === 'string' ? raw.outcome : null, clock()));
  }, { paths: PATHS, friendly });
}

export async function cancelActivityAction(input: unknown) {
  return await runSetting('crm_activities:update', async (ctx) => {
    await asked(async () => await cancelActivity(drizzleDb, ctx.companyId, await viewer(ctx), idOf(obj(input).id)));
    return { id: obj(input).id };
  }, { paths: PATHS, friendly });
}

export async function rescheduleActivityAction(input: unknown) {
  return await runSetting('crm_activities:update', async (ctx) => {
    const raw = obj(input);
    const read = readActivity({ kind: 'task', subject: 'x', dueOn: raw.dueOn, dueTime: raw.dueTime });
    if (!read.ok) throw new SettingsError(read.error, 'INVALID');
    const day = read.value.dueOn;
    if (day === null) throw new SettingsError('Choose the new day.', 'INVALID');
    await asked(async () => await rescheduleActivity(drizzleDb, ctx.companyId, await viewer(ctx), idOf(raw.id), day, read.value.dueMinute));
    return { id: raw.id };
  }, { paths: PATHS, friendly });
}

// ── The company's follow-up rules (CRM settings) ──────────────────────────

export async function activityRulesAction() {
  return await runSetting('crm_settings:manage', async ({ companyId }) => await listActivityRules(drizzleDb, companyId));
}

export async function addActivityRuleAction(input: unknown) {
  return await runSetting('crm_settings:manage', async ({ companyId }) => {
    await addActivityRule(drizzleDb, companyId, checked(readRule(input)));
    return { ok: true };
  }, { paths: ['/admin/settings/crm'], friendly });
}

export async function setActivityRuleActiveAction(input: unknown) {
  return await runSetting('crm_settings:manage', async ({ companyId }) => {
    const raw = obj(input);
    await asked(async () => await setActivityRuleActive(drizzleDb, companyId, idOf(raw.id), raw.active === true));
    return { ok: true };
  }, { paths: ['/admin/settings/crm'], friendly });
}

export async function removeActivityRuleAction(input: unknown) {
  return await runSetting('crm_settings:manage', async ({ companyId }) => {
    await removeActivityRule(drizzleDb, companyId, idOf(obj(input).id));
    return { ok: true };
  }, { paths: ['/admin/settings/crm'] });
}
