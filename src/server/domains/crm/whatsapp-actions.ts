'use server';

import { drizzleDb } from '@/server/db/drizzle/client';
import { runSetting } from '@/server/domains/settings/action-runner';
import { SettingsError } from '@/server/domains/settings/errors';
import { CrmError } from './contacts';
import { listTemplates, readAccount, renewVerifyToken, saveAccount, setAccountActive, syncTemplates, testAccount, whatsappAccount } from './whatsapp';

const PATHS = ['/admin/settings/crm'];
const friendly = (error: unknown): string | null => (error instanceof CrmError ? error.message : null);
async function asked<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof CrmError) throw new SettingsError(error.message, error.code);
    throw error;
  }
}

export async function whatsappSetupAction() {
  return await runSetting('crm_channels:manage', async ({ companyId }) => ({ account: await whatsappAccount(drizzleDb, companyId), templates: await listTemplates(drizzleDb, companyId, false) }));
}

/** Saves the connection. The token Meta checks the address with comes back once, when it is first made, and never again. */
export async function saveWhatsappAction(input: unknown) {
  return await runSetting('crm_channels:manage', async ({ companyId, userId }) => {
    const read = readAccount(input);
    if (!read.ok) throw new SettingsError(read.error, 'INVALID');
    return await asked(async () => await saveAccount(drizzleDb, companyId, userId, read.value));
  }, { paths: PATHS, friendly });
}

export async function testWhatsappAction() {
  return await runSetting('crm_channels:manage', async ({ companyId }) => await asked(async () => await testAccount(drizzleDb, companyId)), { paths: PATHS, friendly });
}

export async function setWhatsappActiveAction(input: unknown) {
  return await runSetting('crm_channels:manage', async ({ companyId }) => {
    await asked(async () => await setAccountActive(drizzleDb, companyId, (typeof input === 'object' && input !== null && (input as { active?: unknown }).active === true)));
    return { ok: true };
  }, { paths: PATHS, friendly });
}

export async function renewWhatsappVerifyTokenAction() {
  return await runSetting('crm_channels:manage', async ({ companyId }) => ({ verifyToken: await asked(async () => await renewVerifyToken(drizzleDb, companyId)) }), { paths: PATHS, friendly });
}

export async function syncWhatsappTemplatesAction() {
  return await runSetting('crm_channels:manage', async ({ companyId }) => await asked(async () => await syncTemplates(drizzleDb, companyId)), { paths: PATHS, friendly });
}

/** The approved templates a person may send from a thread, for the reply box. */
export async function approvedTemplatesAction() {
  return await runSetting('crm_inbox:reply', async ({ companyId }) => await listTemplates(drizzleDb, companyId, true));
}
