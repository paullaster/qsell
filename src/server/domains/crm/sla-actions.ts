'use server';

import { drizzleDb } from '@/server/db/drizzle/client';
import { runSetting, type SettingsContext } from '@/server/domains/settings/action-runner';
import { SettingsError } from '@/server/domains/settings/errors';
import { isUuid } from '@/lib/crm';
import { isSlaKind, readCalendarName, readEscalation, readHoliday, readHours, readPolicy, readTarget } from '@/lib/crm-sla';
import { CrmError } from './contacts';
import { addCalendar, addEscalation, addHoliday, addPolicy, complianceReport, listCalendars, listPolicies, makeDefaultCalendar, removeEscalation, removeHoliday, removeTarget, setCalendarActive, setCalendarAlwaysOpen, setCalendarHours, setPolicyActive, setTarget } from './sla';
import { canPermission } from '@/server/domains/access-control/guard';

const PATHS = ['/admin/settings/crm', '/admin/crm/service-levels'];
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
const manage = async <T>(work: (ctx: SettingsContext, raw: Record<string, unknown>) => Promise<T>, input: unknown) =>
  await runSetting('crm_sla:manage', async (ctx) => await asked(async () => await work(ctx, obj(input))), { paths: PATHS, friendly });

export async function slaSetupAction() {
  return await runSetting('crm_sla:manage', async ({ companyId }) => ({ calendars: await listCalendars(drizzleDb, companyId), policies: await listPolicies(drizzleDb, companyId) }));
}

export const addCalendarAction = async (input: unknown) => await manage(async (c, r) => { await addCalendar(drizzleDb, c.companyId, checked(readCalendarName(r.name)), r.alwaysOpen === true); return { ok: true }; }, input);
export const setCalendarAlwaysOpenAction = async (input: unknown) => await manage(async (c, r) => { await setCalendarAlwaysOpen(drizzleDb, c.companyId, idOf(r.id), r.alwaysOpen === true); return { ok: true }; }, input);
export const setCalendarHoursAction = async (input: unknown) => await manage(async (c, r) => { await setCalendarHours(drizzleDb, c.companyId, idOf(r.id), checked(readHours(r.hours))); return { ok: true }; }, input);
export const addHolidayAction = async (input: unknown) => await manage(async (c, r) => { await addHoliday(drizzleDb, c.companyId, idOf(r.id), checked(readHoliday(r))); return { ok: true }; }, input);
export const removeHolidayAction = async (input: unknown) => await manage(async (c, r) => { await removeHoliday(drizzleDb, c.companyId, idOf(r.id), idOf(r.holidayId)); return { ok: true }; }, input);
export const setCalendarActiveAction = async (input: unknown) => await manage(async (c, r) => { await setCalendarActive(drizzleDb, c.companyId, idOf(r.id), r.active === true); return { ok: true }; }, input);
export const makeDefaultCalendarAction = async (input: unknown) => await manage(async (c, r) => { await makeDefaultCalendar(drizzleDb, c.companyId, idOf(r.id)); return { ok: true }; }, input);
export const addPolicyAction = async (input: unknown) => await manage(async (c, r) => { await addPolicy(drizzleDb, c.companyId, checked(readPolicy(r))); return { ok: true }; }, input);
export const setPolicyActiveAction = async (input: unknown) => await manage(async (c, r) => { await setPolicyActive(drizzleDb, c.companyId, idOf(r.id), r.active === true); return { ok: true }; }, input);
export const setTargetAction = async (input: unknown) => await manage(async (c, r) => { await setTarget(drizzleDb, c.companyId, idOf(r.id), checked(readTarget(r))); return { ok: true }; }, input);
export const removeTargetAction = async (input: unknown) => await manage(async (c, r) => { if (!isSlaKind(r.kind)) throw new SettingsError('Choose which time.', 'INVALID'); await removeTarget(drizzleDb, c.companyId, idOf(r.id), r.kind); return { ok: true }; }, input);
export const addEscalationAction = async (input: unknown) => await manage(async (c, r) => { await addEscalation(drizzleDb, c.companyId, idOf(r.id), checked(readEscalation(r))); return { ok: true }; }, input);
export const removeEscalationAction = async (input: unknown) => await manage(async (c, r) => { await removeEscalation(drizzleDb, c.companyId, idOf(r.id), idOf(r.escalationId)); return { ok: true }; }, input);

/** How the promises were kept in a period (`from` and `to` are days, `YYYY-MM-DD`, the last day included). Over every case, so it needs the wide right. */
export async function complianceAction(input: unknown) {
  return await runSetting('crm_cases:read', async ({ companyId }) => {
    if (!(await canPermission('crm_cases:read_all'))) throw new SettingsError('You may not see the figures for every case.', 'FORBIDDEN');
    const raw = obj(input);
    const day = (v: unknown): string | null => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v ? v : null);
    const to = day(raw.to) ?? new Date().toISOString().slice(0, 10);
    const from = day(raw.from) ?? new Date(Date.parse(`${to}T00:00:00Z`) - 29 * 86_400_000).toISOString().slice(0, 10);
    if (from > to) throw new SettingsError('The first day comes after the last day.', 'INVALID');
    const { businessTimeZone } = await import('@/server/kernel/numbering/business-date');
    const startOf = (d: string): Date => new Date(new Date(`${d}T00:00:00Z`).getTime() - offsetOf(d, businessTimeZone()));
    const report = await complianceReport(drizzleDb, companyId, startOf(from), new Date(startOf(to).getTime() + 86_400_000));
    return { from, to, ...report };
  });
}

/** How far a zone is ahead of UTC on a day, so a typed day means the company's day. */
function offsetOf(day: string, tz: string): number {
  const probe = new Date(`${day}T12:00:00Z`);
  const wall = new Date(probe.toLocaleString('en-US', { timeZone: tz }));
  const utc = new Date(probe.toLocaleString('en-US', { timeZone: 'UTC' }));
  return wall.getTime() - utc.getTime();
}
