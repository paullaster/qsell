'use server';

import { drizzleDb } from '@/server/db/drizzle/client';
import { runSetting } from '@/server/domains/settings/action-runner';
import { SettingsError } from '@/server/domains/settings/errors';
import { isSocialChannel } from '@/lib/crm-social';
import { CrmError } from './contacts';
import { registerTelegramWebhook, renewCheckToken, saveSocialAccount, setSocialActive, socialAccounts, testSocialAccount } from './social';

const PATHS = ['/admin/settings/crm'];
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
const channelOf = (raw: unknown) => {
  const c = obj(raw).channel;
  if (!isSocialChannel(c)) throw new SettingsError('Choose a channel.', 'INVALID');
  return c;
};

export async function socialSetupAction() {
  return await runSetting('crm_channels:manage', async ({ companyId }) => await socialAccounts(drizzleDb, companyId));
}

/** Saves a connection. The token the provider checks the address with comes back once, when it is first made. */
export async function saveSocialAction(input: unknown) {
  return await runSetting('crm_channels:manage', async ({ companyId, userId }) => await asked(async () => await saveSocialAccount(drizzleDb, companyId, userId, channelOf(input), input)), { paths: PATHS, friendly });
}

export async function testSocialAction(input: unknown) {
  return await runSetting('crm_channels:manage', async ({ companyId }) => await asked(async () => await testSocialAccount(drizzleDb, companyId, channelOf(input))), { paths: PATHS, friendly });
}

export async function setSocialActiveAction(input: unknown) {
  return await runSetting('crm_channels:manage', async ({ companyId }) => {
    await asked(async () => await setSocialActive(drizzleDb, companyId, channelOf(input), obj(input).active === true));
    return { ok: true };
  }, { paths: PATHS, friendly });
}

export async function renewSocialTokenAction(input: unknown) {
  return await runSetting('crm_channels:manage', async ({ companyId }) => ({ checkToken: await asked(async () => await renewCheckToken(drizzleDb, companyId, channelOf(input))) }), { paths: PATHS, friendly });
}

/** Telegram: tells Telegram where to post, using the business's public web address. */
export async function registerTelegramAction() {
  return await runSetting('crm_channels:manage', async ({ companyId, company }) => {
    await asked(async () => await registerTelegramWebhook(drizzleDb, companyId, company.publicBaseUrl ?? ''));
    return { ok: true };
  }, { paths: PATHS, friendly });
}
