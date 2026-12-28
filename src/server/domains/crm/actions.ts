'use server';

import { drizzleDb } from '@/server/db/drizzle/client';
import { canPermission } from '@/server/domains/access-control/guard';
import { getContainer } from '@/server/di/container';
import { runSetting } from '@/server/domains/settings/action-runner';
import { SettingsError } from '@/server/domains/settings/errors';
import { isUuid, readConsent, readContact, readContactFilter, readCrmSettings } from '@/lib/crm';
import { CrmError, contactTotals, createContact, listContacts, makeMainContact, setContactActive, updateContact } from './contacts';
import { consentHistory, recordConsent } from './consents';
import { readSettings, saveSettings } from './settings';
import { customerTimeline } from './timeline';

const PATHS = ['/admin/crm/contacts'];
const obj = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {});
const CODES = { NOT_FOUND: 'NOT_FOUND', CONFLICT: 'CONFLICT', INVALID: 'INVALID' } as const;
const friendly = (error: unknown): string | null => (error instanceof CrmError ? error.message : null);

/** A refusal written for the person becomes a settings error so the shared runner shows its words. */
async function asked<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof CrmError) throw new SettingsError(error.message, CODES[error.code]);
    throw error;
  }
}
const checked = <T>(r: { ok: true; value: T } | { ok: false; error: string }): T => {
  if (!r.ok) throw new SettingsError(r.error, 'INVALID');
  return r.value;
};

/** One page of contacts for what was asked. The request is untrusted and read again here. */
export async function contactListAction(input: unknown) {
  return await runSetting('crm_contacts:read', async ({ companyId }) => {
    const raw = obj(input);
    const cursor = typeof raw.cursor === 'string' && raw.cursor.length > 0 ? raw.cursor.slice(0, 600) : null;
    const page = await listContacts(drizzleDb, companyId, readContactFilter(raw), cursor);
    const [create, update, consent] = await Promise.all([canPermission('crm_contacts:create'), canPermission('crm_contacts:update'), canPermission('crm_consents:record')]);
    return { rows: page.rows, nextCursor: page.next, can: { create, update, consent } };
  });
}

export async function contactTotalsAction(input: unknown) {
  return await runSetting('crm_contacts:read', async ({ companyId }) => await contactTotals(drizzleDb, companyId, readContactFilter(obj(input))));
}

export async function createContactAction(input: unknown) {
  return await runSetting('crm_contacts:create', async ({ companyId, userId }) => await asked(async () => await createContact(drizzleDb, companyId, userId, checked(readContact(input)))), { paths: PATHS, friendly });
}

export async function updateContactAction(input: unknown) {
  return await runSetting(
    'crm_contacts:update',
    async ({ companyId, userId }) => {
      const raw = obj(input);
      if (!isUuid(raw.id)) throw new SettingsError('That contact could not be found.', 'NOT_FOUND');
      const parsed = checked(readContact({ ...raw, customerId: raw.customerId }));
      // A contact stays with its customer, so a customer sent with an edit is not read.
      const change = { name: parsed.name, jobTitle: parsed.jobTitle, email: parsed.email, phone: parsed.phone, preferredChannel: parsed.preferredChannel, notes: parsed.notes, expectedVersion: typeof raw.expectedVersion === 'number' ? raw.expectedVersion : undefined };
      return await asked(async () => await updateContact(drizzleDb, companyId, userId, raw.id as string, change));
    },
    { paths: PATHS, friendly },
  );
}

export async function makeMainContactAction(input: unknown) {
  return await runSetting('crm_contacts:update', async ({ companyId, userId }) => {
    const id = obj(input).id;
    if (!isUuid(id)) throw new SettingsError('That contact could not be found.', 'NOT_FOUND');
    await asked(async () => await makeMainContact(drizzleDb, companyId, userId, id));
    return { id };
  }, { paths: PATHS, friendly });
}

export async function setContactActiveAction(input: unknown) {
  return await runSetting('crm_contacts:update', async ({ companyId, userId }) => {
    const raw = obj(input);
    if (!isUuid(raw.id)) throw new SettingsError('That contact could not be found.', 'NOT_FOUND');
    await asked(async () => await setContactActive(drizzleDb, companyId, userId, raw.id as string, raw.active === true));
    return { id: raw.id };
  }, { paths: PATHS, friendly });
}

export async function recordConsentAction(input: unknown) {
  return await runSetting('crm_consents:record', async ({ companyId, userId }) => await asked(async () => await recordConsent(drizzleDb, companyId, userId, checked(readConsent(input)))), { paths: PATHS, friendly });
}

/** What a customer has agreed to, newest first, and what is current on each channel. */
export async function consentHistoryAction(customerId: unknown) {
  return await runSetting('crm_contacts:read', async ({ companyId }) => {
    if (!isUuid(customerId)) throw new SettingsError('That customer could not be found.', 'NOT_FOUND');
    return await consentHistory(drizzleDb, companyId, customerId);
  });
}

export async function customerTimelineAction(input: unknown) {
  return await runSetting('crm_contacts:read', async ({ companyId }) => {
    const raw = obj(input);
    if (!isUuid(raw.customerId)) throw new SettingsError('That customer could not be found.', 'NOT_FOUND');
    return await customerTimeline(drizzleDb, companyId, raw.customerId, { after: typeof raw.after === 'number' ? raw.after : null, oldestFirst: raw.oldestFirst === true });
  });
}

export async function crmSettingsAction() {
  return await runSetting('crm_settings:manage', async ({ companyId }) => await readSettings(drizzleDb, companyId));
}

export async function saveCrmSettingsAction(input: unknown) {
  return await runSetting('crm_settings:manage', async ({ companyId, userId }) => await asked(async () => await saveSettings(drizzleDb, getContainer().decisionLog, companyId, userId, checked(readCrmSettings(input)))), { paths: ['/admin/settings/crm'], friendly });
}
