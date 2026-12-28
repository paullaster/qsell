/**
 * The shared inbox, pure: channels, how an address is put in one fixed form, how a provider's incoming post is read, the words that
 * mean "stop", and how a request for the list is read. Nothing here trusts what it is given.
 */
import { internationalPhone } from '@/lib/sms-providers';
import { trimToNull } from '@/lib/values';
import { isUuid, type Checked } from '@/lib/crm';

export const INBOX_CHANNELS = { sms: 'SMS', email: 'Email', whatsapp: 'WhatsApp', web_chat: 'Web chat', telegram: 'Telegram', messenger: 'Messenger', instagram: 'Instagram' } as const;
export type InboxChannel = keyof typeof INBOX_CHANNELS;
export const isInboxChannel = (v: unknown): v is InboxChannel => typeof v === 'string' && Object.hasOwn(INBOX_CHANNELS, v);
/** The channels whose incoming messages arrive by a post to a secret address, set up in CRM settings. */
export const POSTED_CHANNELS: readonly InboxChannel[] = ['sms', 'email'];

const EMAIL = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]{2,}$/;
const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const obj = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {});

/** An address in the one form a thread is kept under: +254… for a number, lower case for an email. Null when it cannot be one. */
export function normalizeAddress(channel: InboxChannel, raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  if (channel === 'sms' || channel === 'whatsapp') return internationalPhone(raw.replace(/^whatsapp:/i, ''));
  if (channel === 'email') {
    const m = /<([^>]+)>/.exec(raw);
    const address = (m?.[1] ?? raw).trim().toLowerCase();
    return EMAIL.test(address) ? address : null;
  }
  const id = raw.trim();
  return id === '' || id.length > 200 ? null : id;
}

/** A name written before the address in "Wanjiru Kamau <w@shop.co.ke>", when there is one. */
export function nameInAddress(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const m = /^\s*"?([^"<]+?)"?\s*</.exec(raw);
  return trimToNull(m?.[1] ?? '');
}

const STOP_WORDS = new Set(['stop', 'unsubscribe', 'cancel', 'end', 'quit', 'stopall', 'opt out', 'optout']);
/** Whether a text means the sender wants no more messages: the whole text is one of the usual words. */
export const isStopMessage = (body: string): boolean => STOP_WORDS.has(body.trim().toLowerCase().replace(/[.!]+$/, ''));

export interface InboundMessage {
  channel: InboxChannel;
  address: string;
  displayName: string | null;
  subject: string | null;
  body: string;
  providerMessageId: string | null;
  occurredAt: Date | null;
  /** What the message carried; a plain text unless the channel says otherwise. */
  kind?: 'text' | 'image' | 'other';
}

export const MAX_INBOUND_BODY = 20_000;

/**
 * Reads what a provider posted for a channel: the usual field names of the SMS and mail providers, or a plain `{ from, text, id }`.
 * Anything that is not a message from a real address with words in it is refused with a reason that is safe to answer with.
 */
export function readInbound(channel: InboxChannel, raw: unknown): Checked<InboundMessage> {
  const i = obj(raw);
  const from = i.from ?? i.From ?? i.sender ?? i.phoneNumber;
  const address = normalizeAddress(channel, from);
  if (address === null) return { ok: false, error: 'The sender is not an address this channel can hold.' };
  const body = text(i.text ?? i.Body ?? i.body ?? i.message ?? i['stripped-text'] ?? i['body-plain'], MAX_INBOUND_BODY);
  if (body === '') return { ok: false, error: 'The message has no words.' };
  const id = trimToNull(text(i.id ?? i.messageId ?? i.MessageSid ?? i['Message-Id'] ?? i.linkId, 200));
  const when = typeof i.date === 'string' || typeof i.timestamp === 'string' ? new Date(String(i.date ?? i.timestamp)) : null;
  const subject = channel === 'email' ? trimToNull(text(i.subject ?? i.Subject, 200)) : null;
  return { ok: true, value: { channel, address, displayName: nameInAddress(from), subject, body, providerMessageId: id, occurredAt: when !== null && Number.isFinite(when.getTime()) && when.getTime() < Date.now() + 5 * 60_000 ? when : null } };
}

export function readReply(raw: unknown): Checked<{ id: string; body: string; subject: string | null; template: { id: string; params: string[] } | null }> {
  const i = obj(raw);
  if (!isUuid(i.id)) return { ok: false, error: 'That conversation could not be found.' };
  const tpl = obj(i.template);
  const template = isUuid(tpl.id) ? { id: tpl.id, params: (Array.isArray(tpl.params) ? tpl.params : []).slice(0, 20).map((p) => text(p, 200)) } : null;
  const body = text(i.body, 4000);
  if (body === '' && template === null) return { ok: false, error: 'Write what to send.' };
  return { ok: true, value: { id: i.id, body, subject: trimToNull(text(i.subject, 200)), template } };
}

export const INBOX_SORTS = { recent: 'Latest message first', oldest: 'Oldest message first' } as const;
export type InboxSort = keyof typeof INBOX_SORTS;

export interface InboxFilter {
  query: string;
  status: '' | 'open' | 'closed';
  channel: '' | InboxChannel;
  /** '' anyone's, 'me', 'none' (nobody has taken it), 'unlinked' (not attached to a customer) */
  who: '' | 'me' | 'none' | 'unlinked';
  unread: boolean;
  sort: InboxSort;
}
export const EMPTY_INBOX_FILTER: InboxFilter = { query: '', status: 'open', channel: '', who: '', unread: false, sort: 'recent' };

export function readInboxFilter(raw: unknown): InboxFilter {
  const i = obj(raw);
  return {
    query: text(i.query, 100),
    status: i.status === '' || i.status === 'closed' ? i.status : 'open',
    channel: isInboxChannel(i.channel) ? i.channel : '',
    who: i.who === 'me' || i.who === 'none' || i.who === 'unlinked' ? i.who : '',
    unread: i.unread === true,
    sort: i.sort === 'oldest' ? 'oldest' : 'recent',
  };
}
export const inboxFiltersInUse = (f: InboxFilter): number => (f.query === '' ? 0 : 1) + (f.status === 'open' ? 0 : 1) + (f.channel === '' ? 0 : 1) + (f.who === '' ? 0 : 1) + (f.unread ? 1 : 0);

/** The first line of a message, short enough for a list. */
export const snippet = (body: string, max = 90): string => {
  const line = body.replace(/\s+/g, ' ').trim();
  return line.length <= max ? line : `${line.slice(0, max - 1).trimEnd()}…`;
};
