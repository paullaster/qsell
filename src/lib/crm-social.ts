/**
 * Telegram, Messenger, Instagram and web chat, pure: what each channel's incoming post holds, how a connection is read and what it asks
 * for, and the rule about how long after a customer writes a reply is allowed. Nothing here talks to a provider.
 */
import { trimToNull } from '@/lib/values';
import type { Checked } from '@/lib/crm';

export type SocialChannel = 'telegram' | 'messenger' | 'instagram';
export const SOCIAL_CHANNELS: readonly SocialChannel[] = ['telegram', 'messenger', 'instagram'];
export const isSocialChannel = (v: unknown): v is SocialChannel => typeof v === 'string' && (SOCIAL_CHANNELS as readonly string[]).includes(v);

export interface FieldDef {
  key: string;
  label: string;
  hint?: string;
  secret?: boolean;
  /** A rule the value must meet; the words say what is wrong. */
  pattern?: RegExp;
  patternWords?: string;
}

export interface ChannelDef {
  label: string;
  /** What to do in the provider's own screens, in a sentence. */
  summary: string;
  settings: readonly FieldDef[];
  secrets: readonly FieldDef[];
  /** Messenger and Instagram: the provider asks for a verification token and signs what it posts with the app secret. */
  signedByApp: boolean;
}

export const CHANNEL_DEFS: Record<SocialChannel, ChannelDef> = {
  telegram: {
    label: 'Telegram',
    summary: 'Make a bot with BotFather, copy its token here, and Telegram will post customers’ messages to it.',
    settings: [],
    secrets: [{ key: 'botToken', label: 'Bot token', secret: true, pattern: /^\d{5,15}:[A-Za-z0-9_-]{20,80}$/, patternWords: 'A bot token looks like 123456789:ABC… and comes from BotFather.' }],
    signedByApp: false,
  },
  messenger: {
    label: 'Messenger',
    summary: 'Connect your Facebook Page: enter its id and a Page access token from Meta, and the app secret.',
    settings: [{ key: 'pageId', label: 'Page id', hint: 'The long number of your Facebook Page.', pattern: /^\d{5,30}$/, patternWords: 'The page id is digits only.' }, { key: 'apiVersion', label: 'API version', hint: 'v21.0 unless told otherwise.', pattern: /^v\d{1,2}\.\d{1,2}$/, patternWords: 'The API version looks like v21.0.' }],
    secrets: [{ key: 'accessToken', label: 'Page access token', secret: true }, { key: 'appSecret', label: 'App secret', secret: true }],
    signedByApp: true,
  },
  instagram: {
    label: 'Instagram',
    summary: 'Connect your Instagram professional account: enter its id and an access token from Meta, and the app secret.',
    settings: [{ key: 'accountId', label: 'Instagram account id', hint: 'The long number of the professional account.', pattern: /^\d{5,30}$/, patternWords: 'The account id is digits only.' }, { key: 'apiVersion', label: 'API version', hint: 'v21.0 unless told otherwise.', pattern: /^v\d{1,2}\.\d{1,2}$/, patternWords: 'The API version looks like v21.0.' }],
    secrets: [{ key: 'accessToken', label: 'Access token', secret: true }, { key: 'appSecret', label: 'App secret', secret: true }],
    signedByApp: true,
  },
};

const obj = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {});
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const str = (v: unknown, max = 4000): string => (typeof v === 'string' ? v.slice(0, max) : '');

/** A connection as typed. A secret left empty means keep the saved one; the first save needs every secret. */
export function readConnection(channel: SocialChannel, raw: unknown, haveSecrets: readonly string[]): Checked<{ name: string; settings: Record<string, string>; secrets: Record<string, string> }> {
  const def = CHANNEL_DEFS[channel];
  const i = obj(raw);
  const name = str(i.name, 80).trim();
  if (name === '') return { ok: false, error: 'Name the connection, for example the page or bot it belongs to.' };
  const settings: Record<string, string> = {};
  for (const f of def.settings) {
    const typed = str(i[f.key], 60).trim();
    const v = typed === '' && f.key === 'apiVersion' ? 'v21.0' : typed;
    if (v === '') return { ok: false, error: `Enter the ${f.label.toLowerCase()}.` };
    if (f.pattern !== undefined && !f.pattern.test(v)) return { ok: false, error: f.patternWords ?? `The ${f.label.toLowerCase()} does not look right.` };
    settings[f.key] = v;
  }
  const secrets: Record<string, string> = {};
  for (const f of def.secrets) {
    const v = str(i[f.key], 1000).trim();
    if (v === '') {
      if (!haveSecrets.includes(f.key)) return { ok: false, error: `Enter the ${f.label.toLowerCase()}.` };
      continue;
    }
    if (f.pattern !== undefined && !f.pattern.test(v)) return { ok: false, error: f.patternWords ?? `The ${f.label.toLowerCase()} does not look right.` };
    secrets[f.key] = v;
  }
  return { ok: true, value: { name, settings, secrets } };
}

export interface SocialMessage {
  providerMessageId: string;
  address: string;
  displayName: string | null;
  at: Date | null;
  kind: 'text' | 'other';
  body: string;
}

const when = (ms: unknown): Date | null => {
  const n = typeof ms === 'number' ? ms : Number(str(ms, 15));
  return Number.isFinite(n) && n > 0 && n < Date.now() + 5 * 60_000 ? new Date(n) : null;
};

/** One Telegram update. Only a private chat with a person is taken; a group or a channel post is not a customer talking to the business. */
export function parseTelegram(raw: unknown): SocialMessage | null {
  const update = obj(raw);
  const m = obj(update.message);
  const chat = obj(m.chat);
  if (str(chat.type, 20) !== 'private' || typeof chat.id !== 'number') return null;
  const from = obj(m.from);
  if (from.is_bot === true) return null;
  const name = trimToNull([str(from.first_name, 60), str(from.last_name, 60)].filter((p) => p !== '').join(' ')) ?? trimToNull(str(from.username, 60));
  const text = str(m.text).trim() === '' ? str(m.caption).trim() : str(m.text).trim();
  const seconds = typeof m.date === 'number' ? m.date * 1000 : null;
  const base = { providerMessageId: `${String(chat.id)}:${String(m.message_id)}`, address: String(chat.id), displayName: name, at: when(seconds) };
  if (m.message_id === undefined) return null;
  if (text !== '') return { ...base, kind: 'text', body: text };
  const what = ([['photo', 'A picture was sent'], ['voice', 'A voice message was sent'], ['document', 'A document was sent']] as const).find(([k]) => m[k] !== undefined);
  return { ...base, kind: 'other', body: what?.[1] ?? 'A message of a kind we cannot show was sent' };
}

/** Messages in a Messenger or Instagram post for one account. An echo of our own message and a delivery or read report are not messages. */
export function parseMetaSocial(raw: unknown, object: 'page' | 'instagram', accountId: string): SocialMessage[] {
  const root = obj(raw);
  if (str(root.object, 20) !== object) return [];
  const out: SocialMessage[] = [];
  for (const entry of list(root.entry)) {
    if (str(obj(entry).id, 40) !== accountId) continue;
    for (const ev of list(obj(entry).messaging)) {
      const e = obj(ev);
      const message = obj(e.message);
      const sender = str(obj(e.sender).id, 60);
      if (sender === '' || sender === accountId || message.is_echo === true) continue;
      const mid = str(message.mid, 200);
      if (mid === '') continue;
      const text = str(message.text).trim();
      const base = { providerMessageId: mid, address: sender, displayName: null, at: when(e.timestamp) };
      if (text !== '') out.push({ ...base, kind: 'text', body: text });
      else if (list(message.attachments).length > 0) out.push({ ...base, kind: 'other', body: 'A picture or a file was sent' });
    }
  }
  return out;
}

/** How long after a customer last wrote a reply is still allowed on these channels (Meta's rule for Messenger and Instagram). Telegram has none. */
export const META_WINDOW_HOURS = 24;
export const replyAllowed = (channel: 'telegram' | 'messenger' | 'instagram' | 'web_chat', lastInboundAt: Date | null, now: Date): boolean => {
  if (channel === 'telegram' || channel === 'web_chat') return true;
  return lastInboundAt !== null && now.getTime() - lastInboundAt.getTime() < META_WINDOW_HOURS * 3_600_000;
};
