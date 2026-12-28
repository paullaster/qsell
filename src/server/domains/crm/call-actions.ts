'use server';

import { drizzleDb } from '@/server/db/drizzle/client';
import { canPermission } from '@/server/domains/access-control/guard';
import { runSetting } from '@/server/domains/settings/action-runner';
import { SettingsError } from '@/server/domains/settings/errors';
import { readCall, readCallFilter } from '@/lib/crm-calls';
import { CrmError } from './contacts';
import { callTotals, listCalls, logCall } from './calls';

const PATHS = ['/admin/crm/calls'];
const obj = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {});
const friendly = (error: unknown): string | null => (error instanceof CrmError ? error.message : null);

export async function callListAction(input: unknown) {
  return await runSetting('crm_calls:read', async ({ companyId }) => {
    const raw = obj(input);
    const cursor = typeof raw.cursor === 'string' && raw.cursor.length > 0 ? raw.cursor.slice(0, 600) : null;
    const [page, log] = await Promise.all([listCalls(drizzleDb, companyId, readCallFilter(raw), cursor), canPermission('crm_calls:log')]);
    return { rows: page.rows, nextCursor: page.next, can: { log } };
  }, { paths: PATHS, friendly });
}

export async function callTotalsAction(input: unknown) {
  return await runSetting('crm_calls:read', async ({ companyId }) => await callTotals(drizzleDb, companyId, readCallFilter(input)), { paths: PATHS, friendly });
}

export async function logCallAction(input: unknown) {
  return await runSetting('crm_calls:log', async ({ companyId, userId }) => {
    const read = readCall(input, new Date());
    if (!read.ok) throw new SettingsError(read.error, 'INVALID');
    try {
      return { id: await logCall(drizzleDb, companyId, userId, read.value) };
    } catch (error) {
      if (error instanceof CrmError) throw new SettingsError(error.message, error.code);
      throw error;
    }
  }, { paths: PATHS, friendly });
}
