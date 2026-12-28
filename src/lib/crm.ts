/**
 * CRM foundation rules, pure: the channels, how consent is read, and how contact and settings requests are checked.
 * The screen, the actions and the tests all read a request the same way, and nothing here is trusted from the browser.
 */
import { internationalPhone } from '@/lib/sms-providers';
import { trimToNull } from '@/lib/values';

export const CRM_CHANNELS = { whatsapp: 'WhatsApp', sms: 'SMS', email: 'Email', phone: 'Phone call' } as const;
export type CrmChannel = keyof typeof CRM_CHANNELS;
export const CRM_CHANNEL_IDS = Object.keys(CRM_CHANNELS) as CrmChannel[];
export const isCrmChannel = (v: unknown): v is CrmChannel => typeof v === 'string' && Object.hasOwn(CRM_CHANNELS, v);

export const CONSENT_SOURCES = {
  in_person: 'Said in person',
  form: 'Signed or filled in a form',
  message: 'Agreed by message',
  phone_call: 'Agreed on a call',
  customer_reply: 'Replied to us',
  import: 'Brought in from another system',
} as const;
export type ConsentSource = keyof typeof CONSENT_SOURCES;
export const isConsentSource = (v: unknown): v is ConsentSource => typeof v === 'string' && Object.hasOwn(CONSENT_SOURCES, v);

export const RECORD_SCOPES = { own: 'Their own records', team: 'Their team’s records', all: 'Every record' } as const;
export type RecordScope = keyof typeof RECORD_SCOPES;
export const isRecordScope = (v: unknown): v is RecordScope => typeof v === 'string' && Object.hasOwn(RECORD_SCOPES, v);

export const CONTACT_SORTS = { newest: 'Newest first', oldest: 'Oldest first', name: 'Name A to Z', name_desc: 'Name Z to A' } as const;
export type ContactSort = keyof typeof CONTACT_SORTS;
export const isContactSort = (v: unknown): v is ContactSort => typeof v === 'string' && Object.hasOwn(CONTACT_SORTS, v);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v: unknown): v is string => typeof v === 'string' && UUID.test(v);
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const TIME = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;
const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const obj = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {});

export type Checked<T> = { ok: true; value: T } | { ok: false; error: string };

export interface ContactInput {
  customerId: string;
  name: string;
  jobTitle: string | null;
  email: string | null;
  phone: string | null;
  preferredChannel: CrmChannel | null;
  notes: string | null;
}

/** A contact as typed, checked. A contact needs a name and at least one way to reach them; the phone is stored in international form. */
export function readContact(raw: unknown): Checked<ContactInput> {
  const i = obj(raw);
  if (!isUuid(i.customerId)) return { ok: false, error: 'Choose the customer this person belongs to.' };
  const name = text(i.name, 120);
  if (name === '') return { ok: false, error: 'Enter the person’s name.' };
  const emailText = text(i.email, 200).toLowerCase();
  if (emailText !== '' && !EMAIL.test(emailText)) return { ok: false, error: 'That email address does not look right.' };
  const phoneText = text(i.phone, 30);
  const phone = phoneText === '' ? null : internationalPhone(phoneText);
  if (phoneText !== '' && phone === null) return { ok: false, error: 'That phone number does not look right. Use a Kenyan number such as 0712 345 678, or start another country’s with +.' };
  if (emailText === '' && phone === null) return { ok: false, error: 'Enter a phone number or an email address so this person can be reached.' };
  const channel = text(i.preferredChannel, 20);
  if (channel !== '' && !isCrmChannel(channel)) return { ok: false, error: 'Choose one of the listed channels.' };
  const preferredChannel = channel === '' ? null : channel;
  if (preferredChannel === 'email' && emailText === '') return { ok: false, error: 'Email is the preferred channel, so an email address is needed.' };
  if (preferredChannel !== null && preferredChannel !== 'email' && phone === null) return { ok: false, error: `${CRM_CHANNELS[preferredChannel]} is the preferred channel, so a phone number is needed.` };
  return { ok: true, value: { customerId: i.customerId, name, jobTitle: trimToNull(text(i.jobTitle, 120)), email: emailText === '' ? null : emailText, phone, preferredChannel, notes: trimToNull(text(i.notes, 1000)) } };
}

export interface ConsentInput {
  customerId: string;
  contactId: string | null;
  channel: CrmChannel;
  status: 'granted' | 'withdrawn';
  source: ConsentSource;
  evidence: string | null;
}

export function readConsent(raw: unknown): Checked<ConsentInput> {
  const i = obj(raw);
  if (!isUuid(i.customerId)) return { ok: false, error: 'Choose the customer.' };
  if (i.contactId !== undefined && i.contactId !== null && i.contactId !== '' && !isUuid(i.contactId)) return { ok: false, error: 'That contact could not be found.' };
  if (!isCrmChannel(i.channel)) return { ok: false, error: 'Choose a channel.' };
  if (i.status !== 'granted' && i.status !== 'withdrawn') return { ok: false, error: 'Say whether the customer agreed or withdrew.' };
  if (!isConsentSource(i.source)) return { ok: false, error: 'Say how the customer told you.' };
  const evidence = trimToNull(text(i.evidence, 500));
  // Agreeing to messages is a claim by a person; the words it rests on are kept so it can be checked later.
  if (i.status === 'granted' && evidence === null) return { ok: false, error: 'Write down what the customer said or where it is written.' };
  return { ok: true, value: { customerId: i.customerId, contactId: isUuid(i.contactId) ? i.contactId : null, channel: i.channel, status: i.status, source: i.source, evidence } };
}

export interface CrmSettingsInput {
  recordScope: RecordScope;
  quietFrom: string | null;
  quietTo: string | null;
  idleDealDays: number | null;
  slaPauseCustomer: boolean;
  slaPauseHold: boolean;
  slaPauseInternal: boolean;
  webChatEnabled: boolean;
  webChatGreeting: string | null;
  broadcastPerMinute: number | null;
  quietCustomerDays: number | null;
  expectedVersion: number | undefined;
}

export function readCrmSettings(raw: unknown): Checked<CrmSettingsInput> {
  const i = obj(raw);
  if (!isRecordScope(i.recordScope)) return { ok: false, error: 'Choose whose records people see.' };
  const from = text(i.quietFrom, 5);
  const to = text(i.quietTo, 5);
  if ((from === '') !== (to === '')) return { ok: false, error: 'Give both the start and the end of the quiet hours, or leave both empty.' };
  if (from !== '' && (!TIME.test(from) || !TIME.test(to))) return { ok: false, error: 'Write the quiet hours as times such as 21:00 and 07:00.' };
  if (from !== '' && from === to) return { ok: false, error: 'The quiet hours start and end at the same time. Change one, or clear both.' };
  const idleText = typeof i.idleDealDays === 'number' ? String(i.idleDealDays) : text(i.idleDealDays, 5);
  let idleDealDays: number | null = null;
  if (idleText !== '') {
    idleDealDays = Number(idleText);
    if (!Number.isInteger(idleDealDays) || idleDealDays < 1 || idleDealDays > 365) return { ok: false, error: 'Days with no change is a whole number from 1 to 365, or empty for never.' };
  }
  const perMinuteText = typeof i.broadcastPerMinute === 'number' ? String(i.broadcastPerMinute) : text(i.broadcastPerMinute, 5);
  let broadcastPerMinute: number | null = null;
  if (perMinuteText !== '') {
    broadcastPerMinute = Number(perMinuteText);
    if (!Number.isInteger(broadcastPerMinute) || broadcastPerMinute < 1 || broadcastPerMinute > 5000) return { ok: false, error: 'Messages a minute is a whole number from 1 to 5,000, or empty for the usual pace.' };
  }
  const quietText = typeof i.quietCustomerDays === 'number' ? String(i.quietCustomerDays) : text(i.quietCustomerDays, 5);
  let quietCustomerDays: number | null = null;
  if (quietText !== '') {
    quietCustomerDays = Number(quietText);
    if (!Number.isInteger(quietCustomerDays) || quietCustomerDays < 1 || quietCustomerDays > 3650) return { ok: false, error: 'Days of quiet is a whole number from 1 to 3,650, or empty to leave it out.' };
  }
  return { ok: true, value: { recordScope: i.recordScope, quietFrom: from === '' ? null : from, quietTo: to === '' ? null : to, idleDealDays, slaPauseCustomer: i.slaPauseCustomer !== false, slaPauseHold: i.slaPauseHold !== false, slaPauseInternal: i.slaPauseInternal === true, webChatEnabled: i.webChatEnabled === true, webChatGreeting: trimToNull(text(i.webChatGreeting, 300)), broadcastPerMinute, quietCustomerDays, expectedVersion: typeof i.expectedVersion === 'number' ? i.expectedVersion : undefined } };
}

/** The latest answer for each channel from a history in any order; a channel never asked about is absent. */
export function currentConsent<T extends { channel: string; status: string; recordedAt: string }>(history: readonly T[]): Map<string, T> {
  const latest = new Map<string, T>();
  for (const row of history) {
    const seen = latest.get(row.channel);
    if (seen === undefined || row.recordedAt > seen.recordedAt) latest.set(row.channel, row);
  }
  return latest;
}

/** Whether a message may be sent on a channel: only when the latest answer is that the customer agreed. */
export const mayMessage = (latest: Map<string, { status: string }>, channel: CrmChannel): boolean => latest.get(channel)?.status === 'granted';

/**
 * Whether a time of day falls in the quiet hours, which may cross midnight (21:00 to 07:00). `time` is HH:MM in the business time zone.
 * With no quiet hours set, never.
 */
export function inQuietHours(time: string, from: string | null, to: string | null): boolean {
  if (from === null || to === null) return false;
  return from < to ? time >= from && time < to : time >= from || time < to;
}

export interface ContactFilter {
  query: string;
  customerId: string;
  status: '' | 'active' | 'inactive';
  channel: '' | CrmChannel;
  sort: ContactSort;
}
export const EMPTY_CONTACT_FILTER: ContactFilter = { query: '', customerId: '', status: 'active', channel: '', sort: 'newest' };

export function readContactFilter(raw: unknown): ContactFilter {
  const i = obj(raw);
  const status = i.status === 'inactive' || i.status === '' ? i.status : 'active';
  return {
    query: text(i.query, 100),
    customerId: isUuid(i.customerId) ? i.customerId : '',
    status,
    channel: isCrmChannel(i.channel) ? i.channel : '',
    sort: isContactSort(i.sort) ? i.sort : 'newest',
  };
}

export const contactFiltersInUse = (f: ContactFilter): number => (f.query === '' ? 0 : 1) + (f.customerId === '' ? 0 : 1) + (f.status === 'active' ? 0 : 1) + (f.channel === '' ? 0 : 1);
