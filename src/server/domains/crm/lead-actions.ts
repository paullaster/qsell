'use server';

import { drizzleDb } from '@/server/db/drizzle/client';
import { canPermission } from '@/server/domains/access-control/guard';
import { getContainer } from '@/server/di/container';
import { runSetting, type SettingsContext } from '@/server/domains/settings/action-runner';
import { SettingsError } from '@/server/domains/settings/errors';
import { IMPORT_MAX, MOVABLE_STATUSES, isLeadStatus, parseLeadPaste, readLead, readLeadFilter, readScoreRule } from '@/lib/crm-leads';
import { isUuid } from '@/lib/crm';
import { CrmError } from './contacts';
import { addRule, addSource, assignLeads, convertLead, createLead, importLeads, leadTotals, listLeads, listRules, listSources, removeRule, setLeadStatus, updateLead, updateSource, type Viewer } from './leads';
import { openDealFromLead } from './opportunities';
import { applyActivityRules } from './activities';
import { businessDate } from '@/server/kernel/numbering/business-date';
import { readSettings } from './settings';

const PATHS = ['/admin/crm/leads', '/admin/settings/crm'];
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
  const [settings, all] = await Promise.all([readSettings(drizzleDb, ctx.companyId), canPermission('crm_leads:read_all')]);
  return { userId: ctx.userId, scope: settings.recordScope, canSeeAll: all };
}

export async function leadListAction(input: unknown) {
  return await runSetting('crm_leads:read', async (ctx) => {
    const raw = obj(input);
    const cursor = typeof raw.cursor === 'string' && raw.cursor.length > 0 ? raw.cursor.slice(0, 600) : null;
    const [page, sources, create, update, convert, imp] = await Promise.all([
      viewer(ctx).then((v) => listLeads(drizzleDb, ctx.companyId, readLeadFilter(raw), v, cursor)),
      listSources(drizzleDb, ctx.companyId),
      canPermission('crm_leads:create'),
      canPermission('crm_leads:update'),
      canPermission('crm_leads:convert'),
      canPermission('crm_leads:import'),
    ]);
    return { rows: page.rows, nextCursor: page.next, sources: sources.filter((s) => s.isActive), me: ctx.userId, can: { create, update, convert, import: imp } };
  });
}

export async function leadTotalsAction(input: unknown) {
  return await runSetting('crm_leads:read', async (ctx) => await leadTotals(drizzleDb, ctx.companyId, readLeadFilter(obj(input)), await viewer(ctx)));
}

export async function createLeadAction(input: unknown) {
  return await runSetting('crm_leads:create', async ({ companyId, userId }) => {
    const owner = obj(input).takeIt === true ? userId : null;
    return await asked(async () => await createLead(drizzleDb, companyId, userId, checked(readLead(input)), owner));
  }, { paths: PATHS, friendly });
}

export async function updateLeadAction(input: unknown) {
  return await runSetting('crm_leads:update', async ({ companyId, userId }) => {
    const raw = obj(input);
    await asked(async () => await updateLead(drizzleDb, companyId, userId, idOf(raw.id), checked(readLead(raw)), typeof raw.expectedVersion === 'number' ? raw.expectedVersion : undefined));
    return { id: raw.id };
  }, { paths: PATHS, friendly });
}

export async function setLeadStatusAction(input: unknown) {
  return await runSetting('crm_leads:update', async ({ companyId, userId }) => {
    const raw = obj(input);
    if (!isLeadStatus(raw.status) || !MOVABLE_STATUSES.includes(raw.status)) throw new SettingsError('Choose where to move the lead.', 'INVALID');
    await asked(async () => await setLeadStatus(drizzleDb, companyId, userId, idOf(raw.id), raw.status as never, typeof raw.reason === 'string' ? raw.reason : null));
    return { id: raw.id };
  }, { paths: PATHS, friendly });
}

/** Gives the ticked leads to the person asking (`take`), or to nobody. Handing leads to someone else is not offered: a person takes work, a manager changes it from the lead. */
export async function assignLeadsAction(input: unknown) {
  return await runSetting('crm_leads:update', async ({ companyId, userId }) => {
    const raw = obj(input);
    const ids = Array.isArray(raw.ids) ? raw.ids.filter((x): x is string => typeof x === 'string') : [];
    const moved = await asked(async () => await assignLeads(drizzleDb, companyId, userId, ids, raw.take === true ? userId : null));
    return { moved };
  }, { paths: PATHS, friendly });
}

/** Reads a pasted list on the server (the browser's reading is for convenience) and takes in what is good, reporting the rest by line. */
export async function importLeadsAction(input: unknown) {
  return await runSetting('crm_leads:import', async ({ companyId, userId }) => {
    const raw = obj(input);
    const pasted = typeof raw.text === 'string' ? raw.text.slice(0, 2_000_000) : '';
    const read = parseLeadPaste(pasted);
    if (read.tooMany) throw new SettingsError(`A list can hold at most ${String(IMPORT_MAX)} leads at a time. Split it and paste the parts one by one.`, 'INVALID');
    if (read.rows.length === 0 && read.problems.length === 0) throw new SettingsError('Paste at least one lead.', 'INVALID');
    const report = await asked(async () => await importLeads(drizzleDb, companyId, userId, read.rows, raw.takeThem === true ? userId : null));
    return { added: report.added, skipped: [...read.problems, ...report.skipped].sort((a, b) => a.line - b.line) };
  }, { paths: PATHS, friendly });
}

/** Turns a lead into a customer: a new card, or the existing customer the person chose (by id). */
export async function convertLeadAction(input: unknown) {
  return await runSetting('crm_leads:convert', async ({ companyId, userId }) => {
    const raw = obj(input);
    if (raw.customerId !== undefined && raw.customerId !== null && raw.customerId !== '' && !isUuid(raw.customerId)) throw new SettingsError('That customer could not be found.', 'NOT_FOUND');
    if (!(await canPermission('customers:create')) && !isUuid(raw.customerId)) throw new SettingsError('You may link a lead to an existing customer but not create a new one.', 'FORBIDDEN');
    const make = async (d: { name: string; email: string | null; phone: string | null }) => {
      const c = await getContainer().customers.createFromDetails(companyId, d);
      return { id: c.id, name: c.name };
    };
    const made = await asked(async () => await convertLead(drizzleDb, make, companyId, userId, idOf(raw.id), isUuid(raw.customerId) ? raw.customerId : null));
    await applyActivityRules(drizzleDb, companyId, 'lead_converted', { ownerId: userId, customerId: made.customerId, leadId: idOf(raw.id) }, businessDate());
    // The customer is made and the lead is closed whatever happens next; a deal that could not be opened is said so, never hidden.
    let dealId: string | null = null;
    let dealError: string | null = null;
    if (raw.openDeal === true) {
      if (!(await canPermission('crm_opportunities:create'))) dealError = 'The customer was made, but you may not open deals.';
      else {
        try {
          dealId = await openDealFromLead(drizzleDb, companyId, userId, idOf(raw.id));
        } catch (error) {
          dealError = error instanceof CrmError ? error.message : 'The customer was made, but the deal could not be opened.';
        }
      }
    }
    return { ...made, dealId, dealError };
  }, { paths: [...PATHS, '/admin/crm/contacts', '/admin/crm/opportunities', '/admin/customers'], friendly });
}

// ── Sources and scoring (the CRM settings screen) ─────────────────────────

export async function leadSettingsAction() {
  return await runSetting('crm_settings:manage', async ({ companyId }) => ({ sources: await listSources(drizzleDb, companyId), rules: await listRules(drizzleDb, companyId) }));
}

export async function addLeadSourceAction(input: unknown) {
  return await runSetting('crm_settings:manage', async ({ companyId }) => await asked(async () => await addSource(drizzleDb, companyId, typeof obj(input).name === 'string' ? (obj(input).name as string) : '')), { paths: PATHS, friendly });
}

export async function updateLeadSourceAction(input: unknown) {
  return await runSetting('crm_settings:manage', async ({ companyId }) => {
    const raw = obj(input);
    await asked(async () => await updateSource(drizzleDb, companyId, idOf(raw.id), { ...(typeof raw.name === 'string' ? { name: raw.name } : {}), ...(typeof raw.isActive === 'boolean' ? { isActive: raw.isActive } : {}) }));
    return { id: raw.id };
  }, { paths: PATHS, friendly });
}

export async function addScoreRuleAction(input: unknown) {
  return await runSetting('crm_settings:manage', async ({ companyId }) => {
    await asked(async () => await addRule(drizzleDb, companyId, checked(readScoreRule(input))));
    return { ok: true };
  }, { paths: PATHS, friendly });
}

export async function removeScoreRuleAction(input: unknown) {
  return await runSetting('crm_settings:manage', async ({ companyId }) => {
    await removeRule(drizzleDb, companyId, idOf(obj(input).id));
    return { id: obj(input).id };
  }, { paths: PATHS });
}
