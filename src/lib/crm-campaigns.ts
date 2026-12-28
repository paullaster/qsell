/**
 * Campaigns, pure: how a campaign and its audience are read, how a message is made personal, and what each channel needs before it can go.
 * Nothing here talks to a provider or a database.
 */
import { trimToNull } from '@/lib/values';
import { isUuid, type Checked } from '@/lib/crm';

export type CampaignChannel = 'sms' | 'email' | 'whatsapp';
export const CAMPAIGN_CHANNELS = { sms: 'Text message', email: 'Email', whatsapp: 'WhatsApp' } as const;
export const isCampaignChannel = (v: unknown): v is CampaignChannel => typeof v === 'string' && Object.hasOwn(CAMPAIGN_CHANNELS, v);
export const CAMPAIGN_STATUSES = { draft: 'Draft', awaiting_approval: 'Waiting for approval', scheduled: 'Waiting for its time', sending: 'Sending', sent: 'Sent', cancelled: 'Cancelled' } as const;
export type CampaignStatus = keyof typeof CAMPAIGN_STATUSES;

/** The pace when the company has not set one. */
export const DEFAULT_PER_MINUTE = 100;
/** One text is billed per part; beyond this many characters a campaign text is refused so a mistake does not cost a fortune. */
export const MAX_SMS_CHARACTERS = 480;

export interface Audience {
  accountType?: string;
  profileId?: string;
  groupId?: string;
  city?: string;
}

const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const obj = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {});

export function readAudience(raw: unknown): Checked<Audience> {
  const i = obj(raw);
  const out: Audience = {};
  const type = text(i.accountType, 20);
  if (type !== '') {
    if (type !== 'credit' && type !== 'cash') return { ok: false, error: 'Choose credit or cash customers, or leave it empty for both.' };
    out.accountType = type;
  }
  for (const key of ['profileId', 'groupId'] as const) {
    const v = text(i[key], 50);
    if (v !== '') {
      if (!isUuid(v)) return { ok: false, error: 'That customer group or profile could not be found.' };
      out[key] = v;
    }
  }
  const city = text(i.city, 80);
  if (city !== '') out.city = city;
  return { ok: true, value: out };
}

export interface CampaignInput {
  name: string;
  channel: CampaignChannel;
  subject: string | null;
  body: string | null;
  footer: string | null;
  whatsappTemplateId: string | null;
  whatsappParams: string[];
  audience: Audience;
  /** The day and time of day it goes, in the business time zone; both empty means as soon as it is launched. */
  sendOn: string | null;
  sendMinute: number | null;
}

/** The minute of the day it goes: the time written, or 08:00 when only a day was given. */
function minuteOf(day: string, time: string): number | null {
  if (day === '') return null;
  if (time === '') return 480;
  return Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
}

export function readCampaign(raw: unknown): Checked<CampaignInput> {
  const i = obj(raw);
  const name = text(i.name, 120);
  if (name === '') return { ok: false, error: 'Name the campaign.' };
  if (!isCampaignChannel(i.channel)) return { ok: false, error: 'Choose how it is sent.' };
  const audience = readAudience(i.audience);
  if (!audience.ok) return audience;
  const body = trimToNull(text(i.body, 2000));
  const footer = trimToNull(text(i.footer, 200));
  const subject = trimToNull(text(i.subject, 200));
  const template = trimToNull(text(i.whatsappTemplateId, 50));
  if (i.channel === 'whatsapp') {
    if (template === null || !isUuid(template)) return { ok: false, error: 'Choose the approved WhatsApp message to send.' };
  } else {
    if (body === null) return { ok: false, error: 'Write the message.' };
    if (i.channel === 'email' && subject === null) return { ok: false, error: 'Give the email a subject.' };
    if (i.channel === 'sms' && (body + (footer === null ? '' : ` ${footer}`)).length > MAX_SMS_CHARACTERS) return { ok: false, error: `A text may be at most ${String(MAX_SMS_CHARACTERS)} characters with its closing words, so a mistake does not cost a fortune.` };
  }
  const params = (Array.isArray(i.whatsappParams) ? i.whatsappParams : []).slice(0, 10).map((p) => text(p, 200));
  const day = text(i.sendOn, 10);
  if (day !== '' && (!/^\d{4}-\d{2}-\d{2}$/.test(day) || new Date(`${day}T00:00:00Z`).toISOString().slice(0, 10) !== day)) return { ok: false, error: 'The day to send is not a real date.' };
  const time = text(i.sendTime, 5);
  if (time !== '' && !/^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(time)) return { ok: false, error: 'Write the time as 14:30.' };
  if (time !== '' && day === '') return { ok: false, error: 'A time needs a day.' };
  return { ok: true, value: { name, channel: i.channel, subject: i.channel === 'email' ? subject : null, body: i.channel === 'whatsapp' ? null : body, footer: i.channel === 'sms' ? footer : null, whatsappTemplateId: i.channel === 'whatsapp' ? template : null, whatsappParams: i.channel === 'whatsapp' ? params : [], audience: audience.value, sendOn: day === '' ? null : day, sendMinute: minuteOf(day, time) } };
}

/** The first word of a name, to open a message with: "Wanjiru Kamau" becomes "Wanjiru". */
export const firstName = (name: string): string => name.trim().split(/\s+/)[0] ?? '';

/** Puts the person's first name where the message says `{name}`. */
export const personalise = (words: string, name: string): string => words.replace(/\{name\}/g, firstName(name));

/** A text as it goes: the words, then the closing words if there are any. */
export const smsText = (body: string, footer: string | null, name: string): string => `${personalise(body, name)}${footer === null || footer === '' ? '' : ` ${footer}`}`;

export interface CampaignFilter {
  query: string;
  status: '' | CampaignStatus;
}
export const EMPTY_CAMPAIGN_FILTER: CampaignFilter = { query: '', status: '' };
export function readCampaignFilter(raw: unknown): CampaignFilter {
  const i = obj(raw);
  return { query: text(i.query, 100), status: typeof i.status === 'string' && Object.hasOwn(CAMPAIGN_STATUSES, i.status) ? (i.status as CampaignStatus) : '' };
}
