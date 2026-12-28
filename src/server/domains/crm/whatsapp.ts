import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { crmChannelAccounts, crmMessageAttachments, crmMessageTemplates, crmMessages } from '@/server/db/drizzle/schema';
import { WhatsAppCloud, WhatsAppError, type Fetch, type WhatsAppSettings } from '@/server/adapters/channels/whatsapp';
import { decryptCredentials, encryptCredentials } from '@/server/domains/payments/crypto';
import { canAdvance, parseWebhook, templateStatusOf } from '@/lib/crm-whatsapp';
import { CrmError } from './contacts';
import { receiveMessage, SendRefused, type Senders } from './inbox';

const API_VERSION = /^v\d{1,2}\.\d{1,2}$/;
const DIGITS = /^\d{5,30}$/;
const TEST_GAP_SECONDS = 30;

export interface WhatsAppAccountView {
  id: string;
  name: string;
  phoneNumberId: string;
  businessAccountId: string;
  apiVersion: string;
  isActive: boolean;
  /** Which secrets are kept, so the form can say "saved" without showing anything. */
  secretsKept: string[];
  lastTest: { at: string; ok: boolean; error: string | null } | null;
  lastTemplateSyncAt: string | null;
  webhookPath: string;
  version: number;
}

const view = (a: typeof crmChannelAccounts.$inferSelect): WhatsAppAccountView => {
  const secrets = decryptCredentials(a.secretsSealed as never) ?? {};
  return {
    id: a.id,
    name: a.name,
    phoneNumberId: a.settings.phoneNumberId ?? '',
    businessAccountId: a.settings.businessAccountId ?? '',
    apiVersion: a.settings.apiVersion ?? 'v21.0',
    isActive: a.isActive,
    secretsKept: Object.keys(secrets).filter((k) => typeof secrets[k] === 'string' && secrets[k] !== ''),
    lastTest: a.lastTestAt === null ? null : { at: a.lastTestAt.toISOString(), ok: a.lastTestOk === true, error: a.lastTestError },
    lastTemplateSyncAt: a.lastTemplateSyncAt?.toISOString() ?? null,
    webhookPath: `/api/crm/whatsapp/${a.id}`,
    version: a.version,
  };
};

async function accountRow(db: Pick<DrizzleDb, 'select'>, companyId: string) {
  const [a] = await db.select().from(crmChannelAccounts).where(and(eq(crmChannelAccounts.companyId, companyId), eq(crmChannelAccounts.channel, 'whatsapp'))).limit(1);
  return a;
}

export async function whatsappAccount(db: DrizzleDb, companyId: string): Promise<WhatsAppAccountView | null> {
  const a = await accountRow(db, companyId);
  return a === undefined ? null : view(a);
}

export interface AccountInput {
  name: string;
  phoneNumberId: string;
  businessAccountId: string;
  apiVersion: string;
  accessToken: string;
  appSecret: string;
}

export function readAccount(raw: unknown): { ok: true; value: AccountInput } | { ok: false; error: string } {
  const i = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
  const t = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');
  const name = t(i.name, 80);
  if (name === '') return { ok: false, error: 'Name the connection, for example the number it belongs to.' };
  const phoneNumberId = t(i.phoneNumberId, 40);
  if (!DIGITS.test(phoneNumberId)) return { ok: false, error: 'The phone number id is the long number Meta shows for your WhatsApp number, digits only.' };
  const businessAccountId = t(i.businessAccountId, 40);
  if (!DIGITS.test(businessAccountId)) return { ok: false, error: 'The business account id is the long number Meta shows for your WhatsApp Business account, digits only.' };
  const apiVersion = t(i.apiVersion, 10) === '' ? 'v21.0' : t(i.apiVersion, 10);
  if (!API_VERSION.test(apiVersion)) return { ok: false, error: 'The API version looks like v21.0.' };
  return { ok: true, value: { name, phoneNumberId, businessAccountId, apiVersion, accessToken: t(i.accessToken, 1000), appSecret: t(i.appSecret, 200) } };
}

/**
 * Saves the WhatsApp connection. A secret left empty keeps the saved one; the first save needs the access token and the app secret, and
 * makes the token Meta checks the address with (returned once, never again). Changing a credential clears the last test.
 */
export async function saveAccount(db: DrizzleDb, companyId: string, actorId: string, input: AccountInput): Promise<{ account: WhatsAppAccountView; verifyToken: string | null }> {
  const have = await accountRow(db, companyId);
  const old = decryptCredentials(have?.secretsSealed as never) ?? {};
  const kept = (k: string): string => (typeof old[k] === 'string' ? old[k] : '');
  const accessToken = input.accessToken === '' ? kept('accessToken') : input.accessToken;
  const appSecret = input.appSecret === '' ? kept('appSecret') : input.appSecret;
  if (accessToken === '') throw new CrmError('Enter the access token from Meta.', 'INVALID');
  if (appSecret === '') throw new CrmError('Enter the app secret from Meta; it is used to check that messages really come from WhatsApp.', 'INVALID');
  const fresh = typeof old.verifyToken !== 'string' || old.verifyToken === '';
  const verifyToken = fresh ? randomBytes(18).toString('base64url') : kept('verifyToken');
  const sealed = encryptCredentials({ accessToken, appSecret, verifyToken });
  const settings = { phoneNumberId: input.phoneNumberId, businessAccountId: input.businessAccountId, apiVersion: input.apiVersion };
  const changedCredentials = accessToken !== old.accessToken || appSecret !== old.appSecret || input.phoneNumberId !== have?.settings.phoneNumberId;
  if (have === undefined) {
    const [row] = await db.insert(crmChannelAccounts).values({ companyId, channel: 'whatsapp', name: input.name, settings, secretsSealed: sealed, updatedBy: actorId }).returning();
    if (row === undefined) throw new Error('The connection was not saved.');
    return { account: view(row), verifyToken };
  }
  const [row] = await db.update(crmChannelAccounts).set({ name: input.name, settings, secretsSealed: sealed, version: have.version + 1, updatedBy: actorId, updatedAt: new Date(), ...(changedCredentials ? { lastTestAt: null, lastTestOk: null, lastTestError: null } : {}) }).where(eq(crmChannelAccounts.id, have.id)).returning();
  if (row === undefined) throw new Error('The connection was not saved.');
  return { account: view(row), verifyToken: fresh ? verifyToken : null };
}

export async function setAccountActive(db: DrizzleDb, companyId: string, active: boolean): Promise<void> {
  const a = await accountRow(db, companyId);
  if (a === undefined) throw new CrmError('WhatsApp is not connected yet.', 'NOT_FOUND');
  await db.update(crmChannelAccounts).set({ isActive: active, version: a.version + 1, updatedAt: new Date() }).where(eq(crmChannelAccounts.id, a.id));
}

/** Makes a new token for Meta to check the address with. The old one stops working. */
export async function renewVerifyToken(db: DrizzleDb, companyId: string): Promise<string> {
  const a = await accountRow(db, companyId);
  if (a === undefined) throw new CrmError('WhatsApp is not connected yet.', 'NOT_FOUND');
  const old = decryptCredentials(a.secretsSealed as never) ?? {};
  const verifyToken = randomBytes(18).toString('base64url');
  await db.update(crmChannelAccounts).set({ secretsSealed: encryptCredentials({ ...old, verifyToken }), version: a.version + 1, updatedAt: new Date() }).where(eq(crmChannelAccounts.id, a.id));
  return verifyToken;
}

/** The client for a company's active connection, or null when there is none. Credentials are opened here and nowhere else. */
export async function whatsappClient(db: Pick<DrizzleDb, 'select'>, companyId: string, fetchFn?: Fetch): Promise<WhatsAppCloud | null> {
  const a = await accountRow(db, companyId);
  if (a?.isActive !== true) return null;
  return clientOf(a, fetchFn);
}

function clientOf(a: typeof crmChannelAccounts.$inferSelect, fetchFn?: Fetch): WhatsAppCloud | null {
  const secrets = decryptCredentials(a.secretsSealed as never);
  const token = secrets?.accessToken;
  if (typeof token !== 'string' || token === '') return null;
  const settings: WhatsAppSettings = { phoneNumberId: a.settings.phoneNumberId ?? '', businessAccountId: a.settings.businessAccountId ?? '', apiVersion: a.settings.apiVersion ?? 'v21.0' };
  return new WhatsAppCloud(settings, token, fetchFn);
}

/** Proves the saved credentials work by asking Meta who the number is; nothing is sent. One test every 30 seconds. */
export async function testAccount(db: DrizzleDb, companyId: string, fetchFn?: Fetch, now: Date = new Date()): Promise<{ ok: boolean; message: string }> {
  const a = await accountRow(db, companyId);
  if (a === undefined) throw new CrmError('WhatsApp is not connected yet.', 'NOT_FOUND');
  if (a.lastTestAt !== null && now.getTime() - a.lastTestAt.getTime() < TEST_GAP_SECONDS * 1000) throw new CrmError(`Wait ${String(TEST_GAP_SECONDS)} seconds between tests.`, 'CONFLICT');
  const client = clientOf(a, fetchFn);
  let ok = true;
  let message: string;
  try {
    if (client === null) throw new WhatsAppError('The saved credentials could not be read. Save them again.', false);
    message = `Connected to ${await client.verifiedName()}.`;
  } catch (e) {
    ok = false;
    message = e instanceof WhatsAppError ? e.message : 'The test could not be completed.';
  }
  await db.update(crmChannelAccounts).set({ lastTestAt: now, lastTestOk: ok, lastTestError: ok ? null : message }).where(eq(crmChannelAccounts.id, a.id));
  return { ok, message };
}

/** The sender the inbox uses for WhatsApp, or nothing when WhatsApp is not connected or switched off. */
export async function whatsappSender(db: Pick<DrizzleDb, 'select'>, companyId: string, fetchFn?: Fetch): Promise<Senders['whatsapp']> {
  const client = await whatsappClient(db, companyId, fetchFn);
  if (client === null) return undefined;
  return async (to, what) => {
    try {
      return 'text' in what ? await client.sendText(to, what.text) : await client.sendTemplate(to, what.template);
    } catch (e) {
      throw e instanceof WhatsAppError ? new SendRefused(e.message) : e;
    }
  };
}

// ── Templates ─────────────────────────────────────────────────────────────

export interface TemplateRow {
  id: string;
  name: string;
  language: string;
  body: string;
  status: string;
  category: string | null;
}

export async function listTemplates(db: Pick<DrizzleDb, 'select'>, companyId: string, onlyApproved: boolean): Promise<TemplateRow[]> {
  const rows = await db.select().from(crmMessageTemplates).where(and(eq(crmMessageTemplates.companyId, companyId), eq(crmMessageTemplates.channel, 'whatsapp'), ...(onlyApproved ? [eq(crmMessageTemplates.status, 'approved')] : []))).orderBy(crmMessageTemplates.name, crmMessageTemplates.language);
  return rows.map((r) => ({ id: r.id, name: r.name, language: r.language, body: r.body, status: r.status, category: r.category }));
}

/** Brings the provider's template list across. A template the provider no longer lists is marked as no longer usable, never deleted. */
export async function syncTemplates(db: DrizzleDb, companyId: string, fetchFn?: Fetch): Promise<{ total: number; approved: number }> {
  const client = await whatsappClient(db, companyId, fetchFn);
  if (client === null) throw new CrmError('WhatsApp is not connected, or is switched off.', 'CONFLICT');
  let found;
  try {
    found = await client.listTemplates();
  } catch (e) {
    throw new CrmError(e instanceof WhatsAppError ? e.message : 'The templates could not be fetched.', 'CONFLICT');
  }
  const now = new Date();
  await db.transaction(async (tx) => {
    for (const t of found) {
      await tx.insert(crmMessageTemplates).values({ companyId, channel: 'whatsapp', name: t.name, language: t.language, body: t.body, status: templateStatusOf(t.status), category: t.category, syncedAt: now }).onConflictDoUpdate({ target: [crmMessageTemplates.companyId, crmMessageTemplates.channel, crmMessageTemplates.name, crmMessageTemplates.language], set: { body: t.body, status: templateStatusOf(t.status), category: t.category, syncedAt: now } });
    }
    await tx.update(crmMessageTemplates).set({ status: 'other' }).where(and(eq(crmMessageTemplates.companyId, companyId), eq(crmMessageTemplates.channel, 'whatsapp'), sql`${crmMessageTemplates.syncedAt} < ${now.toISOString()}::timestamptz`));
    await tx.update(crmChannelAccounts).set({ lastTemplateSyncAt: now }).where(and(eq(crmChannelAccounts.companyId, companyId), eq(crmChannelAccounts.channel, 'whatsapp')));
  });
  return { total: found.length, approved: found.filter((t) => templateStatusOf(t.status) === 'approved').length };
}

// ── What Meta posts to us ─────────────────────────────────────────────────

const safeEqual = (a: string, b: string): boolean => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

/** Meta's check of the address: it sends the token we gave it and expects its challenge back. Anything else gets nothing. */
export async function verifyChallenge(db: DrizzleDb, accountId: string, query: { mode: string | null; token: string | null; challenge: string | null }): Promise<string | null> {
  if (query.mode !== 'subscribe' || query.token === null || query.challenge === null || query.challenge.length > 200) return null;
  const [a] = await db.select().from(crmChannelAccounts).where(and(eq(crmChannelAccounts.id, accountId), eq(crmChannelAccounts.channel, 'whatsapp'))).limit(1);
  const stored = a === undefined ? null : (decryptCredentials(a.secretsSealed as never)?.verifyToken ?? null);
  return typeof stored === 'string' && safeEqual(stored, query.token) ? query.challenge : null;
}

/** Whether a body was signed with the app secret, as Meta signs every post it sends. */
export const signedBy = (secret: string, rawBody: string, header: string | null): boolean => {
  if (header?.startsWith('sha256=') !== true) return false;
  return safeEqual(createHmac('sha256', secret).update(rawBody).digest('hex'), header.slice('sha256='.length));
};

export type StoreImage = (data: Buffer, mime: string) => Promise<string | null>;

export interface WebhookOutcome {
  taken: number;
  duplicates: number;
  reports: number;
  pictures: number;
}

/**
 * Takes in what Meta posted. The body is trusted only if its signature matches the app secret saved for this connection; an unknown
 * connection, a stopped one and a wrong signature are all refused alike. Messages go into the inbox like any other channel; delivery
 * reports only ever move a message forward; pictures are fetched and kept through the media module, and a picture that cannot be kept
 * leaves the message with its caption alone.
 */
export async function handleWebhook(db: DrizzleDb, accountId: string, rawBody: string, signature: string | null, storeImage: StoreImage, fetchFn?: Fetch): Promise<WebhookOutcome | null> {
  const [a] = await db.select().from(crmChannelAccounts).where(and(eq(crmChannelAccounts.id, accountId), eq(crmChannelAccounts.channel, 'whatsapp'))).limit(1);
  if (a?.isActive !== true) return null;
  const secrets = decryptCredentials(a.secretsSealed as never);
  const appSecret = secrets?.appSecret;
  if (typeof appSecret !== 'string' || !signedBy(appSecret, rawBody, signature)) return null;
  let payload: unknown;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return { taken: 0, duplicates: 0, reports: 0, pictures: 0 };
  }
  const parsed = parseWebhook(payload, a.settings.phoneNumberId ?? '');
  const out: WebhookOutcome = { taken: 0, duplicates: 0, reports: 0, pictures: 0 };
  const client = clientOf(a, fetchFn);
  for (const m of parsed.messages) {
    const got = await receiveMessage(db, a.companyId, { channel: 'whatsapp', address: m.address, displayName: m.displayName, subject: null, body: m.body, providerMessageId: m.providerMessageId, occurredAt: m.at, kind: m.kind });
    if (got.duplicate) {
      out.duplicates += 1;
      continue;
    }
    out.taken += 1;
    if (m.kind === 'image' && m.mediaId !== null && client !== null && got.messageId !== null) {
      try {
        const media = await client.fetchMedia(m.mediaId);
        const assetId = await storeImage(media.data, media.mime);
        if (assetId !== null) {
          await db.insert(crmMessageAttachments).values({ messageId: got.messageId, mediaAssetId: assetId, kind: 'image', caption: m.body === 'A picture was sent' ? null : m.body });
          out.pictures += 1;
        }
      } catch {
        // The words are already kept; a picture that cannot be fetched or kept is not a reason to refuse the post (Meta would send it again).
      }
    }
  }
  for (const s of parsed.statuses) {
    const [msg] = await db.select({ id: crmMessages.id, status: crmMessages.status }).from(crmMessages).where(and(eq(crmMessages.companyId, a.companyId), eq(crmMessages.channel, 'whatsapp'), eq(crmMessages.providerMessageId, s.providerMessageId), eq(crmMessages.direction, 'out'))).limit(1);
    if (msg !== undefined && canAdvance(msg.status, s.status)) {
      await db.update(crmMessages).set({ status: s.status, error: s.error }).where(eq(crmMessages.id, msg.id));
      out.reports += 1;
    }
  }
  return out;
}

