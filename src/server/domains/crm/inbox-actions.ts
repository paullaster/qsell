'use server';

import { drizzleDb } from '@/server/db/drizzle/client';
import { canPermission } from '@/server/domains/access-control/guard';
import { getContainer } from '@/server/di/container';
import { composeEmail } from '@/server/domains/email-templates/compose';
import { SmsSendError } from '@/server/ports/sms';
import { runSetting, type SettingsContext } from '@/server/domains/settings/action-runner';
import { SettingsError } from '@/server/domains/settings/errors';
import { businessDate } from '@/server/kernel/numbering/business-date';
import { isUuid } from '@/lib/crm';
import { POSTED_CHANNELS, isInboxChannel, readInboxFilter, readReply } from '@/lib/crm-inbox';
import { CrmError } from './contacts';
import { assignConversations, attachConversation, createInboundAddress, inboxTotals, listConversations, listInboundAddresses, makeCaseFromConversation, makeLeadFromConversation, openConversation, sendReply, setConversationOpen, setInboundActive, startFromContact, SendRefused, type Senders } from './inbox';
import { readSettings } from './settings';
import { socialSenders } from './social';
import { webChatSender } from './webchat';
import { whatsappSender } from './whatsapp';
import type { Viewer } from './leads';

const PATHS = ['/admin/crm/inbox', '/admin/settings/crm'];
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
  if (!isUuid(v)) throw new SettingsError('That record could not be found.', 'NOT_FOUND');
  return v;
};
async function viewer(ctx: SettingsContext): Promise<Viewer> {
  const [settings, all] = await Promise.all([readSettings(drizzleDb, ctx.companyId), canPermission('crm_inbox:read_all')]);
  return { userId: ctx.userId, scope: settings.recordScope, canSeeAll: all };
}

/** How messages leave: texts through the company's default SMS connection, mail through its own mail server in the wording of its template. */
async function sendersFor(companyId: string): Promise<Senders> {
  const [whatsapp, social] = await Promise.all([whatsappSender(drizzleDb, companyId), socialSenders(drizzleDb, companyId)]);
  return {
    ...(whatsapp === undefined ? {} : { whatsapp }),
    ...social,
    web_chat: webChatSender(),
    sms: async (to, text) => {
      const port = await getContainer().smsAccounts.defaultSender(companyId);
      if (port === null) throw new SendRefused('No SMS provider is set up. Connect one in Settings and Configuration > SMS Providers.');
      try {
        const receipt = await port.send({ to, text });
        return { providerMessageId: receipt.providerMessageId };
      } catch (error) {
        throw error instanceof SmsSendError ? new SendRefused(error.message) : error;
      }
    },
    email: async (to, subject, message, agent) => {
      const composed = await composeEmail({ key: 'crm_conversation_reply', vars: { message, subject, agent } });
      const sent = await getContainer().email.send({ to, subject: composed.subject, html: composed.html, text: composed.text });
      return { providerMessageId: sent.messageId };
    },
  };
}

export async function inboxListAction(input: unknown) {
  return await runSetting('crm_inbox:read', async (ctx) => {
    const raw = obj(input);
    const cursor = typeof raw.cursor === 'string' && raw.cursor.length > 0 ? raw.cursor.slice(0, 600) : null;
    const [page, reply, makeCase, makeLead] = await Promise.all([viewer(ctx).then((v) => listConversations(drizzleDb, ctx.companyId, readInboxFilter(raw), v, cursor)), canPermission('crm_inbox:reply'), canPermission('crm_cases:create'), canPermission('crm_leads:create')]);
    return { rows: page.rows, nextCursor: page.next, me: ctx.userId, can: { reply, makeCase, makeLead } };
  });
}

export async function inboxTotalsAction(input: unknown) {
  return await runSetting('crm_inbox:read', async (ctx) => await inboxTotals(drizzleDb, ctx.companyId, readInboxFilter(obj(input)), await viewer(ctx)));
}

export async function openConversationAction(id: unknown) {
  return await runSetting('crm_inbox:read', async (ctx) => await asked(async () => await openConversation(drizzleDb, ctx.companyId, idOf(id), await viewer(ctx))), { paths: ['/admin/crm/inbox'] });
}

export async function replyAction(input: unknown) {
  return await runSetting('crm_inbox:reply', async ({ companyId, userId }) => {
    const read = readReply(input);
    if (!read.ok) throw new SettingsError(read.error, 'INVALID');
    const [row] = await drizzleDb.query.users.findMany({ where: (u, { eq }) => eq(u.id, userId), columns: { name: true }, limit: 1 });
    const senders = await sendersFor(companyId);
    return await asked(async () => await sendReply(drizzleDb, senders, companyId, { id: userId, name: row?.name ?? 'Our team' }, read.value.id, read.value.body, read.value.subject, new Date(), undefined, read.value.template));
  }, { paths: PATHS, friendly });
}

export async function attachConversationAction(input: unknown) {
  return await runSetting('crm_inbox:reply', async ({ companyId, userId }) => {
    const raw = obj(input);
    await asked(async () => await attachConversation(drizzleDb, companyId, userId, idOf(raw.id), idOf(raw.customerId), isUuid(raw.contactId) ? raw.contactId : null));
    return { id: raw.id };
  }, { paths: PATHS, friendly });
}

export async function startConversationAction(input: unknown) {
  return await runSetting('crm_inbox:reply', async ({ companyId, userId }) => {
    const raw = obj(input);
    if (!isInboxChannel(raw.channel)) throw new SettingsError('Choose how to reach them.', 'INVALID');
    return { id: await asked(async () => await startFromContact(drizzleDb, companyId, userId, idOf(raw.contactId), raw.channel as 'sms' | 'email')) };
  }, { paths: PATHS, friendly });
}

export async function assignConversationsAction(input: unknown) {
  return await runSetting('crm_inbox:reply', async ({ companyId, userId }) => {
    const raw = obj(input);
    const ids = Array.isArray(raw.ids) ? raw.ids.filter((x): x is string => typeof x === 'string') : [];
    return { moved: await asked(async () => await assignConversations(drizzleDb, companyId, ids, raw.take === true ? userId : null)) };
  }, { paths: PATHS, friendly });
}

export async function setConversationOpenAction(input: unknown) {
  return await runSetting('crm_inbox:reply', async ({ companyId }) => {
    const raw = obj(input);
    await asked(async () => await setConversationOpen(drizzleDb, companyId, idOf(raw.id), raw.open === true));
    return { id: raw.id };
  }, { paths: PATHS, friendly });
}

export async function makeCaseFromConversationAction(input: unknown) {
  return await runSetting('crm_inbox:reply', async ({ companyId, userId }) => {
    if (!(await canPermission('crm_cases:create'))) throw new SettingsError('You may not open cases.', 'FORBIDDEN');
    const raw = obj(input);
    const assign = async (tx: unknown, caseId: string) => (await getContainer().numbering.assign('crm_case', { companyId, date: businessDate(), document: { kind: 'crm_case', id: caseId } }, tx as never)).number;
    return await asked(async () => await makeCaseFromConversation(drizzleDb, assign, companyId, userId, idOf(raw.id), { typeId: idOf(raw.typeId), subject: typeof raw.subject === 'string' && raw.subject.trim() !== '' ? raw.subject.trim().slice(0, 200) : null }));
  }, { paths: [...PATHS, '/admin/crm/cases'], friendly });
}

export async function makeLeadFromConversationAction(input: unknown) {
  return await runSetting('crm_inbox:reply', async ({ companyId, userId }) => {
    if (!(await canPermission('crm_leads:create'))) throw new SettingsError('You may not add leads.', 'FORBIDDEN');
    return await asked(async () => await makeLeadFromConversation(drizzleDb, companyId, userId, idOf(obj(input).id)));
  }, { paths: [...PATHS, '/admin/crm/leads'], friendly });
}

// ── The addresses providers post incoming messages to (CRM settings) ──────

export async function inboundAddressesAction() {
  return await runSetting('crm_channels:manage', async ({ companyId }) => await listInboundAddresses(drizzleDb, companyId));
}

/** Makes (or replaces) the secret address for a channel and returns it once; only a fingerprint is kept. */
export async function createInboundAddressAction(input: unknown) {
  return await runSetting('crm_channels:manage', async ({ companyId, userId }) => {
    const channel = obj(input).channel;
    if (!isInboxChannel(channel) || !POSTED_CHANNELS.includes(channel)) throw new SettingsError('That channel does not post to an address.', 'INVALID');
    const made = await createInboundAddress(drizzleDb, companyId, userId, channel);
    return { channel, secret: made.secret, path: `/api/crm/inbound/${channel}/${made.secret}` };
  }, { paths: PATHS });
}

export async function setInboundAddressActiveAction(input: unknown) {
  return await runSetting('crm_channels:manage', async ({ companyId }) => {
    const raw = obj(input);
    if (!isInboxChannel(raw.channel)) throw new SettingsError('Choose a channel.', 'INVALID');
    await setInboundActive(drizzleDb, companyId, raw.channel, raw.active === true);
    return { ok: true };
  }, { paths: PATHS });
}
