import { asRecord, has, orElse } from '@/lib/values';

/** What one KCB Buni Instant Payment Notification says. It is a claim: nothing here is believed until the signature has been checked. */
export interface KcbIpn {
  /** "account" is the flat notice for a KCB account; "till" is the nested one for Vooma and Lipa Na KCB tills, which names no till. */
  shape: 'account' | 'till';
  /** What KCB sent to identify the message, given back in a till acknowledgement. */
  messageId: string | null;
  conversationId: string | null;
  transactionReference: string;
  requestId: string;
  channelCode: string | null;
  occurredAt: Date | null;
  amountCents: number;
  currency: string;
  customerReference: string | null;
  customerName: string | null;
  customerMobile: string | null;
  narration: string | null;
  creditAccountIdentifier: string | null;
  organizationShortCode: string | null;
  tillNumber: string | null;
}

export type KcbIpnRead = { ok: true; ipn: KcbIpn } | { ok: false; code: 'UNREADABLE' | 'NO_AMOUNT' | 'NO_SHORTCODE'; reason: string };

// Most bank and M-Pesa transaction ids are letters, digits and a few separators. Anything else is not stored as an id.
const REFERENCE = /^[A-Za-z0-9][A-Za-z0-9._\-/]{0,63}$/;
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const AMOUNT = /^\d{1,13}(?:\.\d{1,2})?$/;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/g;

/** A text field as sent: numbers become text, anything else is nothing. */
function asText(value: unknown): string {
  if (typeof value === 'string') return value;
  return typeof value === 'number' && Number.isFinite(value) ? String(value) : '';
}

function text(value: unknown, max: number): string | null {
  const raw = asText(value);
  const clean = raw.replace(CONTROL, ' ').trim().slice(0, max);
  return has(clean) ? clean : null;
}

/** An id or a code: kept whole or not at all, because a cut-short id is a different id. */
function exact(value: unknown, max: number): string | null {
  const t = text(value, max + 1);
  return t !== null && t.length <= max ? t : null;
}

/** "20211111103005", "Mon May 19 13:30:54 EAT 2025" and ISO times are read as East Africa Time. KCB's samples also show 12 and 13 digit times; a time that cannot be read is left out, never guessed. */
export function parseKcbTime(value: unknown): Date | null {
  const t = text(value, 40);
  if (!has(t)) return null;
  const compact = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(t);
  let iso: string | null = null;
  const java = /^[A-Za-z]{3} ([A-Za-z]{3}) (\d{1,2}) (\d{2}:\d{2}:\d{2}) EAT (\d{4})$/.exec(t);
  const month = java === null ? -1 : MONTHS.indexOf((java[1] ?? '').toLowerCase());
  if (java !== null && month >= 0) iso = `${java[4] ?? ''}-${String(month + 1).padStart(2, '0')}-${(java[2] ?? '').padStart(2, '0')}T${java[3] ?? ''}+03:00`;
  else if (compact !== null) iso = `${compact.slice(1, 4).join('-')}T${compact.slice(4, 7).join(':')}+03:00`;
  else if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}/.test(t)) iso = t.replace(' ', 'T');
  if (iso === null) return null;
  const d = new Date(/(?:Z|[+-]\d{2}:?\d{2})$/.test(iso) ? iso : `${iso}+03:00`);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** The amount in cents from "100.00" exactly: no signs, commas, exponents or a third decimal place. */
export function kcbAmountCents(value: unknown): number | null {
  const raw = asText(value).trim();
  if (!AMOUNT.test(raw)) return null;
  const [whole = '0', frac = ''] = raw.split('.');
  const cents = Number(whole) * 100 + Number(`${frac}00`.slice(0, 2));
  return Number.isSafeInteger(cents) && cents > 0 ? cents : null;
}

/** Reads the notification body, whichever of KCB's two shapes it is. Never throws; says what is wrong in words when it cannot be used. */
export function parseKcbIpn(body: unknown): KcbIpnRead {
  return isTillShape(body) ? parseTill(body) : parseAccount(body);
}

/** The till notice nests its data under requestPayload; the account notice is flat. */
export function isTillShape(body: unknown): boolean {
  return 'requestPayload' in asRecord(body);
}

function parseTill(body: unknown): KcbIpnRead {
  const root = asRecord(body);
  const header = asRecord(root.header);
  const data = asRecord(asRecord(asRecord(root.requestPayload).additionalData).notificationData);
  if (Object.keys(data).length === 0) return { ok: false, code: 'UNREADABLE', reason: 'The till notification has no notification data.' };
  const transactionReference = exact(data.transactionID, 64);
  if (!has(transactionReference) || !REFERENCE.test(transactionReference)) return { ok: false, code: 'UNREADABLE', reason: 'The notification has no usable transaction reference.' };
  const messageId = exact(header.messageID, 64);
  const amountCents = kcbAmountCents(data.transactionAmt);
  if (amountCents === null) return { ok: false, code: 'NO_AMOUNT', reason: 'The amount is missing, is not above zero, or is not written as a plain amount with at most two decimals.' };
  const currency = exact(data.currency, 3)?.toUpperCase() ?? null;
  if (!has(currency) || !/^[A-Z]{3}$/.test(currency)) return { ok: false, code: 'UNREADABLE', reason: 'The notification has no currency.' };
  const name = [data.firstName, data.middleName, data.lastName].map((n) => text(n, 60)).filter(has).join(' ');
  return {
    ok: true,
    ipn: {
      shape: 'till',
      messageId,
      conversationId: exact(header.originatorConversationID, 64),
      transactionReference,
      requestId: orElse(messageId, transactionReference),
      channelCode: text(header.channelCode, 16),
      occurredAt: parseKcbTime(data.transactionDate) ?? parseKcbTime(header.timeStamp),
      amountCents,
      currency,
      customerReference: text(data.businessKey, 64),
      customerName: has(name) ? name.slice(0, 120) : null,
      customerMobile: text(data.debitMSISDN, 20),
      narration: text(data.narration, 200),
      creditAccountIdentifier: null,
      organizationShortCode: null,
      tillNumber: null,
    },
  };
}

function parseAccount(body: unknown): KcbIpnRead {
  const b = asRecord(body);
  if (Object.keys(b).length === 0) return { ok: false, code: 'UNREADABLE', reason: 'The notification body is empty or is not a JSON object.' };
  const transactionReference = exact(b.transactionReference, 64);
  if (!has(transactionReference) || !REFERENCE.test(transactionReference)) return { ok: false, code: 'UNREADABLE', reason: 'The notification has no usable transaction reference.' };
  const requestId = exact(b.requestId, 64);
  if (!has(requestId)) return { ok: false, code: 'UNREADABLE', reason: 'The notification has no request id.' };
  const amountCents = kcbAmountCents(b.transactionAmount);
  if (amountCents === null) return { ok: false, code: 'NO_AMOUNT', reason: 'The amount is missing, is not above zero, or is not written as a plain amount with at most two decimals.' };
  const currency = exact(b.currency, 3)?.toUpperCase() ?? null;
  if (!has(currency) || !/^[A-Z]{3}$/.test(currency)) return { ok: false, code: 'UNREADABLE', reason: 'The notification has no currency.' };
  const tillNumber = exact(b.tillNumber, 32);
  const organizationShortCode = exact(b.organizationShortCode, 32);
  if (!has(tillNumber) && !has(organizationShortCode)) return { ok: false, code: 'NO_SHORTCODE', reason: 'The notification names neither a till number nor an organisation shortcode.' };
  return {
    ok: true,
    ipn: {
      shape: 'account',
      messageId: null,
      conversationId: null,
      transactionReference,
      requestId,
      channelCode: text(b.channelCode, 16),
      occurredAt: parseKcbTime(b.timestamp),
      amountCents,
      currency,
      customerReference: text(b.customerReference, 64),
      customerName: text(b.customerName, 120),
      customerMobile: text(b.customerMobileNumber, 20),
      narration: text(b.narration, 200),
      creditAccountIdentifier: text(b.creditAccountIdentifier, 64),
      organizationShortCode,
      tillNumber,
    },
  };
}
