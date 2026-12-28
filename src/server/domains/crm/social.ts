import { randomBytes, timingSafeEqual } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { crmChannelAccounts } from '@/server/db/drizzle/schema';
import { MetaSocial, SocialError, TelegramBot, type Fetch } from '@/server/adapters/channels/social';
import { decryptCredentials, encryptCredentials } from '@/server/domains/payments/crypto';
import { CHANNEL_DEFS, parseMetaSocial, parseTelegram, readConnection, type SocialChannel } from '@/lib/crm-social';
import { CrmError } from './contacts';
import { receiveMessage, SendRefused, type Senders } from './inbox';
import { signedBy } from './whatsapp';

const TEST_GAP_SECONDS = 30;

export interface SocialAccountView {
  id: string;
  channel: SocialChannel;
  name: string;
  values: Record<string, string>;
  secretsKept: string[];
  isActive: boolean;
  lastTest: { at: string; ok: boolean; error: string | null } | null;
  webhookPath: string;
  version: number;
}

const kept = (a: typeof crmChannelAccounts.$inferSelect): Record<string, unknown> => decryptCredentials(a.secretsSealed as never) ?? {};

const view = (a: typeof crmChannelAccounts.$inferSelect): SocialAccountView => {
  const secrets = kept(a);
  const channel = a.channel as SocialChannel;
  return {
    id: a.id,
    channel,
    name: a.name,
    values: a.settings,
    secretsKept: CHANNEL_DEFS[channel].secrets.filter((f) => typeof secrets[f.key] === 'string' && secrets[f.key] !== '').map((f) => f.key),
    isActive: a.isActive,
    lastTest: a.lastTestAt === null ? null : { at: a.lastTestAt.toISOString(), ok: a.lastTestOk === true, error: a.lastTestError },
    webhookPath: `/api/crm/social/${channel}/${a.id}`,
    version: a.version,
  };
};

async function rowOf(db: Pick<DrizzleDb, 'select'>, companyId: string, channel: SocialChannel) {
  const [a] = await db.select().from(crmChannelAccounts).where(and(eq(crmChannelAccounts.companyId, companyId), eq(crmChannelAccounts.channel, channel))).limit(1);
  return a;
}

export async function socialAccounts(db: DrizzleDb, companyId: string): Promise<SocialAccountView[]> {
  const rows = await db.select().from(crmChannelAccounts).where(eq(crmChannelAccounts.companyId, companyId));
  return rows.filter((r) => r.channel === 'telegram' || r.channel === 'messenger' || r.channel === 'instagram').map(view);
}

/**
 * Saves a connection. A secret left empty keeps the saved one. The token the provider checks the address with (Telegram's secret header,
 * Meta's verification token) is made on the first save and returned once.
 */
export async function saveSocialAccount(db: DrizzleDb, companyId: string, actorId: string, channel: SocialChannel, raw: unknown): Promise<{ account: SocialAccountView; checkToken: string | null }> {
  const have = await rowOf(db, companyId, channel);
  const old = have === undefined ? {} : kept(have);
  const read = readConnection(channel, raw, Object.keys(old).filter((k) => typeof old[k] === 'string' && old[k] !== ''));
  if (!read.ok) throw new CrmError(read.error, 'INVALID');
  const fresh = typeof old.checkToken !== 'string' || old.checkToken === '';
  const checkToken = typeof old.checkToken === 'string' && !fresh ? old.checkToken : randomBytes(18).toString('base64url');
  const sealed = encryptCredentials({ ...old, ...read.value.secrets, checkToken });
  const credentialsChanged = Object.keys(read.value.secrets).length > 0 || JSON.stringify(read.value.settings) !== JSON.stringify(have?.settings ?? {});
  if (have === undefined) {
    const [row] = await db.insert(crmChannelAccounts).values({ companyId, channel, name: read.value.name, settings: read.value.settings, secretsSealed: sealed, updatedBy: actorId }).returning();
    if (row === undefined) throw new Error('The connection was not saved.');
    return { account: view(row), checkToken };
  }
  const [row] = await db.update(crmChannelAccounts).set({ name: read.value.name, settings: read.value.settings, secretsSealed: sealed, version: have.version + 1, updatedBy: actorId, updatedAt: new Date(), ...(credentialsChanged ? { lastTestAt: null, lastTestOk: null, lastTestError: null } : {}) }).where(eq(crmChannelAccounts.id, have.id)).returning();
  if (row === undefined) throw new Error('The connection was not saved.');
  return { account: view(row), checkToken: fresh ? checkToken : null };
}

export async function setSocialActive(db: DrizzleDb, companyId: string, channel: SocialChannel, active: boolean): Promise<void> {
  const a = await rowOf(db, companyId, channel);
  if (a === undefined) throw new CrmError(`${CHANNEL_DEFS[channel].label} is not connected yet.`, 'NOT_FOUND');
  await db.update(crmChannelAccounts).set({ isActive: active, version: a.version + 1, updatedAt: new Date() }).where(eq(crmChannelAccounts.id, a.id));
}

export async function renewCheckToken(db: DrizzleDb, companyId: string, channel: SocialChannel): Promise<string> {
  const a = await rowOf(db, companyId, channel);
  if (a === undefined) throw new CrmError(`${CHANNEL_DEFS[channel].label} is not connected yet.`, 'NOT_FOUND');
  const checkToken = randomBytes(18).toString('base64url');
  await db.update(crmChannelAccounts).set({ secretsSealed: encryptCredentials({ ...kept(a), checkToken }), version: a.version + 1, updatedAt: new Date() }).where(eq(crmChannelAccounts.id, a.id));
  return checkToken;
}

type Client = { kind: 'telegram'; bot: TelegramBot } | { kind: 'meta'; api: MetaSocial };

function clientOf(a: typeof crmChannelAccounts.$inferSelect, fetchFn?: Fetch): Client | null {
  const s = kept(a);
  if (a.channel === 'telegram') return typeof s.botToken === 'string' ? { kind: 'telegram', bot: new TelegramBot(s.botToken, fetchFn) } : null;
  return typeof s.accessToken === 'string' ? { kind: 'meta', api: new MetaSocial(CHANNEL_DEFS[a.channel as SocialChannel].label, a.settings.apiVersion ?? 'v21.0', s.accessToken, fetchFn) } : null;
}

/** Proves the saved credentials work by asking the provider who the bot or page is; nothing is sent. One test every 30 seconds. */
export async function testSocialAccount(db: DrizzleDb, companyId: string, channel: SocialChannel, fetchFn?: Fetch, now: Date = new Date()): Promise<{ ok: boolean; message: string }> {
  const a = await rowOf(db, companyId, channel);
  if (a === undefined) throw new CrmError(`${CHANNEL_DEFS[channel].label} is not connected yet.`, 'NOT_FOUND');
  if (a.lastTestAt !== null && now.getTime() - a.lastTestAt.getTime() < TEST_GAP_SECONDS * 1000) throw new CrmError(`Wait ${String(TEST_GAP_SECONDS)} seconds between tests.`, 'CONFLICT');
  const client = clientOf(a, fetchFn);
  let ok = true;
  let message: string;
  try {
    if (client === null) throw new SocialError('The saved credentials could not be read. Save them again.', false);
    message = `Connected to ${client.kind === 'telegram' ? await client.bot.getMe() : await client.api.whoAmI()}.`;
  } catch (e) {
    ok = false;
    message = e instanceof SocialError ? e.message : 'The test could not be completed.';
  }
  await db.update(crmChannelAccounts).set({ lastTestAt: now, lastTestOk: ok, lastTestError: ok ? null : message }).where(eq(crmChannelAccounts.id, a.id));
  return { ok, message };
}

/** Tells Telegram where to post. The address must be one the internet can reach over https. */
export async function registerTelegramWebhook(db: DrizzleDb, companyId: string, publicBaseUrl: string, fetchFn?: Fetch): Promise<void> {
  const a = await rowOf(db, companyId, 'telegram');
  if (a === undefined) throw new CrmError('Telegram is not connected yet.', 'NOT_FOUND');
  let base: URL;
  try {
    base = new URL(publicBaseUrl);
  } catch {
    throw new CrmError('Set the public web address of the business first (Company > Setup).', 'INVALID');
  }
  if (base.protocol !== 'https:') throw new CrmError('Telegram only posts to an https address. The public web address of the business is not one.', 'INVALID');
  const client = clientOf(a, fetchFn);
  const secret = kept(a).checkToken;
  if (client?.kind !== 'telegram' || typeof secret !== 'string') throw new CrmError('The saved credentials could not be read. Save them again.', 'INVALID');
  try {
    await client.bot.setWebhook(`${base.origin}/api/crm/social/telegram/${a.id}`, secret);
  } catch (e) {
    throw new CrmError(e instanceof SocialError ? e.message : 'Telegram could not be told the address.', 'CONFLICT');
  }
}

/** The sender the inbox uses for each connected, switched-on channel; a channel with no connection has none. */
export async function socialSenders(db: Pick<DrizzleDb, 'select'>, companyId: string, fetchFn?: Fetch): Promise<Pick<Senders, 'telegram' | 'messenger' | 'instagram'>> {
  const rows = await db.select().from(crmChannelAccounts).where(and(eq(crmChannelAccounts.companyId, companyId), eq(crmChannelAccounts.isActive, true)));
  const out: Pick<Senders, 'telegram' | 'messenger' | 'instagram'> = {};
  for (const a of rows) {
    if (a.channel !== 'telegram' && a.channel !== 'messenger' && a.channel !== 'instagram') continue;
    const client = clientOf(a, fetchFn);
    if (client === null) continue;
    out[a.channel] = async (to, text) => {
      try {
        return client.kind === 'telegram' ? await client.bot.sendText(to, text) : await client.api.sendText(to, text);
      } catch (e) {
        throw e instanceof SocialError ? new SendRefused(e.message) : e;
      }
    };
  }
  return out;
}

const safeEqual = (a: string, b: string): boolean => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

/** Meta's check of the address for Messenger and Instagram: the token we gave it, and its challenge back. Anything else gets nothing. */
export async function verifySocialChallenge(db: DrizzleDb, channel: SocialChannel, accountId: string, query: { mode: string | null; token: string | null; challenge: string | null }): Promise<string | null> {
  if (channel === 'telegram' || query.mode !== 'subscribe' || query.token === null || query.challenge === null || query.challenge.length > 200) return null;
  const [a] = await db.select().from(crmChannelAccounts).where(and(eq(crmChannelAccounts.id, accountId), eq(crmChannelAccounts.channel, channel))).limit(1);
  const stored = a === undefined ? null : kept(a).checkToken;
  return typeof stored === 'string' && safeEqual(stored, query.token) ? query.challenge : null;
}

export interface SocialOutcome {
  taken: number;
  duplicates: number;
}

/**
 * Takes in what a provider posted. Telegram's post carries a secret header, Meta's a signature of the body made with the app secret; a post
 * that fails its check, for an unknown or stopped connection, is refused alike. Messages go into the inbox; a post sent twice is kept once.
 */
export async function handleSocialWebhook(db: DrizzleDb, channel: SocialChannel, accountId: string, rawBody: string, proof: { signature: string | null; telegramSecret: string | null }): Promise<SocialOutcome | null> {
  const [a] = await db.select().from(crmChannelAccounts).where(and(eq(crmChannelAccounts.id, accountId), eq(crmChannelAccounts.channel, channel))).limit(1);
  if (a?.isActive !== true) return null;
  const secrets = kept(a);
  if (channel === 'telegram') {
    if (proof.telegramSecret === null || typeof secrets.checkToken !== 'string' || !safeEqual(secrets.checkToken, proof.telegramSecret)) return null;
  } else if (typeof secrets.appSecret !== 'string' || !signedBy(secrets.appSecret, rawBody, proof.signature)) return null;
  let payload: unknown;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return { taken: 0, duplicates: 0 };
  }
  const messages = channel === 'telegram' ? [parseTelegram(payload)].filter((m) => m !== null) : parseMetaSocial(payload, channel === 'messenger' ? 'page' : 'instagram', a.settings.pageId ?? a.settings.accountId ?? '');
  const out: SocialOutcome = { taken: 0, duplicates: 0 };
  for (const m of messages) {
    const got = await receiveMessage(db, a.companyId, { channel, address: m.address, displayName: m.displayName, subject: null, body: m.body, providerMessageId: m.providerMessageId, occurredAt: m.at, kind: m.kind });
    if (got.duplicate) out.duplicates += 1;
    else out.taken += 1;
  }
  return out;
}
