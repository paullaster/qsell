import type { DeliveryAction } from './delivery-document';
import type { EmailParts } from './email-templates/render';

/** The messages a customer gets as their delivery moves. Pure: the words and the rules; the sending is the server's. */
export const MESSAGE_KINDS = ['out_for_delivery', 'delivered', 'part_delivered', 'attempt_failed', 'returned', 'slot_not_kept', 'ready_for_collection', 'collection_reminder', 'visit_booked', 'visit_moved', 'visit_cancelled'] as const;
export type MessageKind = (typeof MESSAGE_KINDS)[number];
/** The messages about a visit (an installation or site job). They point at the customer's own orders, where the visit is shown, not at the tracking page. */
export const VISIT_MESSAGE_KINDS = ['visit_booked', 'visit_moved', 'visit_cancelled'] as const;
export type VisitMessageKind = (typeof VISIT_MESSAGE_KINDS)[number];
export const isVisitMessageKind = (value: unknown): value is VisitMessageKind => typeof value === 'string' && (VISIT_MESSAGE_KINDS as readonly string[]).includes(value);

/** One message for one change to one visit: the visit's version at the change is part of the key, so a retry is the same message and a second move is a new one. */
export const visitMessageKey = (visitId: string, kind: VisitMessageKind, version: number): string => `${visitId}:${kind}:${String(version)}`;

/** The visit a message key is about, or null when it is not a visit message's key. */
export const visitOfMessageKey = (key: string): string | null => /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}):visit_(?:booked|moved|cancelled):\d+(?::sms)?$/.exec(key)?.[1] ?? null;

export const isMessageKind = (value: unknown): value is MessageKind => typeof value === 'string' && (MESSAGE_KINDS as readonly string[]).includes(value);

/** Which message, if any, a delivery step sends. `whole` is whether the order is now delivered in full, for a delivery that arrived. */
export function kindForStep(action: DeliveryAction, whole: boolean): MessageKind | null {
  if (action === 'deliver') return whole ? 'delivered' : 'part_delivered';
  return SENT_BY_STEP[action] ?? null;
}

const SENT_BY_STEP: Partial<Record<DeliveryAction, MessageKind>> = { dispatch: 'out_for_delivery', fail_attempt: 'attempt_failed', return: 'returned' };

/** What each message is, for the shop's own list of what was sent. */
export const KIND_WORDS: Record<MessageKind, string> = { out_for_delivery: 'On its way', delivered: 'Delivered', part_delivered: 'Part delivered', attempt_failed: 'Could not deliver', returned: 'Coming back to us', slot_not_kept: 'Chosen time not kept', ready_for_collection: 'Ready to collect', collection_reminder: 'Still waiting to be collected', visit_booked: 'Visit booked', visit_moved: 'Visit moved', visit_cancelled: 'Visit cancelled' };

/** One message for one thing that happened, however often the step is retried: the same key is the same message. */
export const messageKey = (deliveryId: string, kind: MessageKind, attempt: number): string => `${deliveryId}:${kind}:${String(attempt)}`;

/** Why a delivery did not happen, in words for the customer (not the dispatcher's wording). */
const REASON_FOR_CUSTOMER: Record<string, string> = {
  customer_absent: 'nobody was there to receive it',
  refused: 'it was not accepted at the door',
  wrong_address: 'we could not find the address',
  unreachable: 'we could not reach you by phone',
  damaged: 'the goods were damaged on the way and need replacing',
  not_safe: 'we could not reach the place safely',
  other: 'something prevented the delivery',
};
export const reasonForCustomer = (code: string | null): string => (code !== null && Object.prototype.hasOwnProperty.call(REASON_FOR_CUSTOMER, code) ? (REASON_FOR_CUSTOMER[code] ?? REASON_FOR_CUSTOMER.other ?? '') : (REASON_FOR_CUSTOMER.other ?? ''));

export interface MessageFacts {
  tradingName: string;
  /** The first word of the customer's name, or empty. */
  firstName: string;
  orderNumber: string;
  deliveryNumber: string;
  /** The customer's own tracking page. */
  trackUrl: string;
  courierName: string | null;
  receivedBy: string | null;
  /** The six digits the customer says at the door, when the company asks for them as proof. Only the "on its way" message carries it. */
  handoverCode: string | null;
  reasonCode: string | null;
  /** How many tries are left, when a delivery failed and can be tried again. */
  triesLeft: number | null;
  /** For an order collected from a branch: where, and the code to show at the counter (as the customer reads it). Null for a delivery. */
  /** For a visit: the day and hours, in the business's time, written out. */
  visit?: { window: string } | null;
  collection: { branchName: string; code: string; /** True when this is a new code sent after the first one, so the old one no longer works. */ renewed?: boolean; /** For the reminder: whole days the order has been waiting. */ waitingDays?: number; /** The last reminder we send. */ lastReminder?: boolean } | null;
}

/**
 * What a delivery message needs: which template, its values and the rows under the words. The wording is the template's. It carries only
 * what the tracking page shows: the order and delivery numbers, the state, and (for a courier) the courier's name. Never an address, a
 * phone number or a payment detail.
 */
export function deliveryEmail(kind: MessageKind, f: MessageFacts): EmailParts {
  const store = f.tradingName.trim() === '' ? 'the shop' : f.tradingName.trim();
  const base: readonly (readonly [string, string])[] = [['Order', f.orderNumber], ['Delivery', f.deliveryNumber]];
  const withCourier = f.courierName === null ? base : [...base, ['Courier', f.courierName] as const];
  const at = f.collection;
  const days = at?.waitingDays ?? 0;
  const vars: Record<string, string> = {
    tradingName: store,
    firstName: f.firstName.trim(),
    orderNumber: f.orderNumber,
    deliveryNumber: f.deliveryNumber,
    handoverCode: f.handoverCode ?? '',
    receivedBy: f.receivedBy ?? '',
    reason: reasonForCustomer(f.reasonCode),
    triesLeft: f.triesLeft !== null && f.triesLeft > 0 ? 'yes' : '',
    branchName: at?.branchName ?? '',
    renewed: at?.renewed === true ? 'yes' : '',
    waitingDays: String(days),
    dayWord: days === 1 ? 'day' : 'days',
    lastReminder: at?.lastReminder === true ? 'yes' : '',
    window: f.visit == null ? '' : f.visit.window,
  };
  const collectRows: readonly (readonly [string, string])[] = at === null ? [['Order', f.orderNumber]] : [['Order', f.orderNumber], ['Collect from', at.branchName], ['Collection code', at.code]];
  const visitRows = (label: string): readonly (readonly [string, string])[] => (f.visit == null ? [['Order', f.orderNumber]] : [['Order', f.orderNumber], [label, f.visit.window]]);
  switch (kind) {
    case 'out_for_delivery':
      return { key: 'delivery_out_for_delivery', vars, details: f.handoverCode === null ? withCourier : [...withCourier, ['Delivery code', f.handoverCode] as const] };
    case 'delivered':
      return { key: 'delivery_delivered', vars, details: base };
    case 'part_delivered':
      return { key: 'delivery_part_delivered', vars, details: base };
    case 'attempt_failed':
      return { key: 'delivery_attempt_failed', vars, details: base };
    case 'slot_not_kept':
      return { key: 'delivery_slot_not_kept', vars, details: base };
    case 'ready_for_collection':
      return { key: 'delivery_ready_for_collection', vars, details: collectRows };
    case 'collection_reminder':
      return { key: 'delivery_collection_reminder', vars, details: collectRows };
    case 'visit_booked':
      return { key: 'delivery_visit_booked', vars, details: visitRows('When') };
    case 'visit_moved':
      return { key: 'delivery_visit_moved', vars, details: visitRows('New time') };
    case 'visit_cancelled':
      return { key: 'delivery_visit_cancelled', vars, details: visitRows('Was') };
    case 'returned':
      return { key: 'delivery_returned', vars, details: base };
  }
}

/** The messages a company may choose to also send by text, with the words the settings screen uses and which are on when texting is first turned on. */
export const TEXT_KIND_CHOICES: readonly { kind: MessageKind; label: string; hint: string; onByDefault: boolean }[] = [
  { kind: 'out_for_delivery', label: 'On its way', hint: 'Carries the delivery code the customer gives the rider, when the shop asks for one.', onByDefault: true },
  { kind: 'delivered', label: 'Delivered', hint: 'Says who received it.', onByDefault: true },
  { kind: 'part_delivered', label: 'Part delivered', hint: 'Says the rest will follow.', onByDefault: false },
  { kind: 'attempt_failed', label: 'Could not deliver', hint: 'Says why, and how many tries are left.', onByDefault: true },
  { kind: 'returned', label: 'Coming back to us', hint: 'Says the order is being returned.', onByDefault: false },
  { kind: 'slot_not_kept', label: 'Delivery time not kept', hint: 'Says the chosen time could not be held.', onByDefault: false },
  { kind: 'ready_for_collection', label: 'Ready to collect', hint: 'For orders collected from a branch: says where, and carries the collection code to show at the counter. Also covers a new code.', onByDefault: true },
  { kind: 'collection_reminder', label: 'Reminder for an order left at the counter', hint: 'Says how long the order has waited and carries the collection code. Mail is always sent when reminders are on; this adds a text.', onByDefault: true },
  { kind: 'visit_booked', label: 'Visit booked', hint: 'Says the day and hours of the visit (an installation or site job), never the address, a phone number or a note.', onByDefault: false },
  { kind: 'visit_moved', label: 'Visit moved', hint: 'Says the new day and hours.', onByDefault: false },
  { kind: 'visit_cancelled', label: 'Visit cancelled', hint: 'Says the visit was cancelled.', onByDefault: false },
];

export type TextKindsInput = { ok: true; kinds: MessageKind[] } | { ok: false; error: string };

/** The kinds ticked on the screen: only known kinds, once each, in the usual order. */
export function readTextKinds(raw: unknown): TextKindsInput {
  if (!Array.isArray(raw)) return { ok: false, error: 'Choose which messages are also texted.' };
  const wanted = new Set<string>();
  for (const k of raw) {
    // Only the choices on the screen.
    if (!isMessageKind(k) || !TEXT_KIND_CHOICES.some((c) => c.kind === k)) return { ok: false, error: 'One of the messages chosen is not one we send.' };
    wanted.add(k);
  }
  return { ok: true, kinds: TEXT_KIND_CHOICES.map((c) => c.kind).filter((k) => wanted.has(k)) };
}

/**
 * The text-message version of a message: short, in plain words, with the tracking link last. It carries only what the email carries
 * (the order and delivery numbers, the state, the courier, the delivery code), never an address, a phone number or a payment detail. It is
 * kept to two message parts (306 characters) by shortening the shop's name and then the reason before the link is touched.
 */
export function textContent(kind: MessageKind, f: MessageFacts): string {
  const store = f.tradingName.trim();
  const hello = f.firstName.trim() === '' ? 'Hello,' : `Hello ${f.firstName.trim()},`;
  const order = `order ${f.orderNumber}`;
  // A visit is not on the tracking page: its text points at the customer's own orders, where the visit is shown.
  const link = `${isVisitMessageKind(kind) ? 'Your orders' : 'Track'}: ${f.trackUrl}`;
  const build = (shop: string): string => {
    switch (kind) {
      case 'out_for_delivery':
        return `${hello} your ${shop}${order} is on its way.${f.handoverCode === null ? '' : ` Give the rider code ${f.handoverCode} when it arrives, and only then.`} ${link}`;
      case 'delivered':
        return `${hello} your ${shop}${order} was delivered${f.receivedBy === null ? '' : ` and received by ${f.receivedBy}`}. Thank you. ${link}`;
      case 'part_delivered':
        return `${hello} part of your ${shop}${order} was delivered. The rest will follow. ${link}`;
      case 'attempt_failed':
        return `${hello} we could not deliver your ${shop}${order}: ${reasonForCustomer(f.reasonCode)}.${f.triesLeft !== null && f.triesLeft > 0 ? ` We will try again (${String(f.triesLeft)} ${f.triesLeft === 1 ? 'try' : 'tries'} left).` : ''} ${link}`;
      case 'ready_for_collection':
        if (f.collection?.renewed === true) return `${hello} your ${shop}${order} has a new collection code: ${f.collection.code}. The old one no longer works. Show it at ${f.collection.branchName}, and only there. ${link}`;
        return `${hello} your ${shop}${order} is ready to collect${f.collection === null ? '' : ` at ${f.collection.branchName}`}.${f.collection === null ? '' : ` Show code ${f.collection.code} at the counter, and only there.`} ${link}`;
      case 'collection_reminder':
        return `${hello} your ${shop}${order} is still waiting${f.collection === null ? '' : ` at ${f.collection.branchName}`}.${f.collection === null ? '' : ` Show code ${f.collection.code} at the counter, and only there.`} ${link}`;
      case 'returned':
        return `${hello} we could not deliver your ${shop}${order} and it is coming back to us. ${link}`;
      case 'slot_not_kept':
        return `${hello} we could not keep the delivery time you chose for your ${shop}${order}. We will agree another time with you. ${link}`;
      case 'visit_booked':
        return `${hello} a visit is booked for your ${shop}${order}${f.visit == null ? '' : ` on ${f.visit.window}`}. ${link}`;
      case 'visit_moved':
        return `${hello} the visit for your ${shop}${order} has moved${f.visit == null ? '' : ` to ${f.visit.window}`}. ${link}`;
      case 'visit_cancelled':
        return `${hello} the visit for your ${shop}${order}${f.visit == null ? '' : ` on ${f.visit.window}`} was cancelled. ${link}`;
    }
  };
  const named = (name: string): string => (name === '' ? '' : `${name} `);
  const full = build(named(store));
  if (full.length <= 306) return full;
  const short = build(named(store.slice(0, 20).trim()));
  return short.length <= 306 ? short : build('');
}

/** Hours when customers are not texted, as minutes after midnight in the business's time: from the first, up to (not including) the second. */
export interface QuietHours {
  from: number;
  until: number;
}

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;

export const minutesToClock = (minutes: number): string => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

export type QuietHoursInput = { ok: true; quiet: QuietHours | null } | { ok: false; error: string };

/** Quiet hours as typed (two times like 21:00 and 07:00), or none when both are empty. One time without the other, or the same time twice, is refused. */
export function readQuietHours(from: unknown, until: unknown): QuietHoursInput {
  const blank = (v: unknown): boolean => v === undefined || v === null || (typeof v === 'string' && v.trim() === '');
  if (blank(from) && blank(until)) return { ok: true, quiet: null };
  const a = typeof from === 'string' ? HHMM.exec(from.trim()) : null;
  const b = typeof until === 'string' ? HHMM.exec(until.trim()) : null;
  if (a === null || b === null) return { ok: false, error: 'Give both quiet hours as times like 21:00 and 07:00, or leave both empty.' };
  const f = Number(a[1]) * 60 + Number(a[2]);
  const u = Number(b[1]) * 60 + Number(b[2]);
  if (f === u) return { ok: false, error: 'The quiet hours start and end at the same time. Change one, or leave both empty.' };
  return { ok: true, quiet: { from: f, until: u } };
}

export interface CollectionReminders {
  enabled: boolean;
  /** Whole days after the order was marked ready. */
  firstDays: number;
  /** Whole days after it was marked ready, for the last reminder; null when there is only one. */
  secondDays: number | null;
}
export const DEFAULT_REMINDERS: CollectionReminders = { enabled: true, firstDays: 3, secondDays: 6 };
export type RemindersInput = { ok: true; reminders: CollectionReminders } | { ok: false; error: string };

const wholeDays = (v: unknown): number | null => {
  if (typeof v === 'number') return Number.isInteger(v) ? v : null;
  return typeof v === 'string' && /^\d{1,3}$/.test(v.trim()) ? Number(v.trim()) : null;
};

/** The reminder settings as typed: a first reminder of 1 to 30 days, and an optional last one later than it, up to 60 days. Empty for the last one means there is only one reminder. */
export function readReminders(enabled: unknown, first: unknown, second: unknown): RemindersInput {
  const firstDays = wholeDays(first);
  if (firstDays === null || firstDays < 1 || firstDays > 30) return { ok: false, error: 'Give the days before the first reminder as a whole number from 1 to 30.' };
  const blank = second === undefined || second === null || (typeof second === 'string' && second.trim() === '');
  if (blank) return { ok: true, reminders: { enabled: enabled === true, firstDays, secondDays: null } };
  const secondDays = wholeDays(second);
  if (secondDays === null || secondDays <= firstDays || secondDays > 60) return { ok: false, error: 'The last reminder must come later than the first, at most 60 days after the order was ready. Leave it empty to send only one.' };
  return { ok: true, reminders: { enabled: enabled === true, firstDays, secondDays } };
}

/** When a text due `now` may go, if `now` falls in the quiet hours (the next time they end, on the minute); null when it may go now. */
export function quietEndsAt(now: Date, quiet: QuietHours | null, timeZone: string): Date | null {
  if (quiet === null) return null;
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now);
  const num = (type: string): number => Number(parts.find((p) => p.type === type)?.value ?? '0');
  const m = num('hour') * 60 + num('minute');
  const inside = quiet.from < quiet.until ? m >= quiet.from && m < quiet.until : m >= quiet.from || m < quiet.until;
  if (!inside) return null;
  const wait = (quiet.until - m + 1440) % 1440;
  return new Date(now.getTime() - now.getUTCSeconds() * 1000 - now.getUTCMilliseconds() + wait * 60000);
}
