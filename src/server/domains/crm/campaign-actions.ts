'use server';

import { drizzleDb } from '@/server/db/drizzle/client';
import { canPermission } from '@/server/domains/access-control/guard';
import { getContainer } from '@/server/di/container';
import { runSetting } from '@/server/domains/settings/action-runner';
import { SettingsError } from '@/server/domains/settings/errors';
import { isUuid } from '@/lib/crm';
import { readAudience, readCampaign, readCampaignFilter, isCampaignChannel } from '@/lib/crm-campaigns';
import { CrmError } from './contacts';
import { campaignProblems, cancelCampaign, createCampaign, listCampaigns, previewAudience, requestLaunch, updateCampaign } from './campaigns';
import { listTemplates } from './whatsapp';

const PATHS = ['/admin/crm/campaigns'];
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
const idOf = (v: unknown): string => {
  if (!isUuid(v)) throw new SettingsError('That campaign could not be found.', 'NOT_FOUND');
  return v;
};
const invalid = (error: string): never => {
  throw new SettingsError(error, 'INVALID');
};

export async function campaignListAction(input: unknown) {
  return await runSetting('crm_campaigns:read', async ({ companyId }) => {
    const raw = obj(input);
    const cursor = typeof raw.cursor === 'string' && raw.cursor.length > 0 ? raw.cursor.slice(0, 600) : null;
    const [page, write, launch, templates] = await Promise.all([listCampaigns(drizzleDb, companyId, readCampaignFilter(raw), cursor), canPermission('crm_campaigns:write'), canPermission('crm_campaigns:launch'), listTemplates(drizzleDb, companyId, true)]);
    return { rows: page.rows, nextCursor: page.next, can: { write, launch }, hasTemplates: templates.length > 0 };
  }, { paths: PATHS, friendly });
}

export async function createCampaignAction(input: unknown) {
  return await runSetting('crm_campaigns:write', async ({ companyId, userId }) => {
    const read = readCampaign(input);
    if (!read.ok) return invalid(read.error);
    return { id: await asked(async () => await createCampaign(drizzleDb, companyId, userId, read.value)) };
  }, { paths: PATHS, friendly });
}

export async function updateCampaignAction(input: unknown) {
  return await runSetting('crm_campaigns:write', async ({ companyId }) => {
    const raw = obj(input);
    const read = readCampaign(raw);
    if (!read.ok) return invalid(read.error);
    await asked(async () => await updateCampaign(drizzleDb, companyId, idOf(raw.id), read.value, typeof raw.expectedVersion === 'number' ? raw.expectedVersion : undefined));
    return { id: raw.id };
  }, { paths: PATHS, friendly });
}

export async function previewAudienceAction(input: unknown) {
  return await runSetting('crm_campaigns:write', async ({ companyId }) => {
    const raw = obj(input);
    if (!isCampaignChannel(raw.channel)) return invalid('Choose how it is sent.');
    const audience = readAudience(raw.audience);
    if (!audience.ok) return invalid(audience.error);
    return await previewAudience(drizzleDb, companyId, raw.channel, audience.value);
  }, { paths: PATHS, friendly });
}

export async function launchCampaignAction(input: unknown) {
  return await runSetting('crm_campaigns:launch', async ({ companyId, userId }) => {
    const gate = getContainer().approvalGate.gate.bind(getContainer().approvalGate);
    return await asked(async () => await requestLaunch(drizzleDb, gate, companyId, userId, idOf(obj(input).id)));
  }, { paths: PATHS, friendly });
}

export async function cancelCampaignAction(input: unknown) {
  return await runSetting('crm_campaigns:launch', async ({ companyId }) => {
    await asked(async () => await cancelCampaign(drizzleDb, companyId, idOf(obj(input).id)));
    return { id: obj(input).id };
  }, { paths: PATHS, friendly });
}

export async function campaignProblemsAction(input: unknown) {
  return await runSetting('crm_campaigns:read', async ({ companyId }) => await campaignProblems(drizzleDb, companyId, idOf(obj(input).id)), { paths: PATHS, friendly });
}

export async function approvedTemplatesAction() {
  return await runSetting('crm_campaigns:write', async ({ companyId }) => await listTemplates(drizzleDb, companyId, true), { paths: PATHS, friendly });
}
