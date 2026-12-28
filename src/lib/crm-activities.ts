/**
 * Activities, pure: kinds, how an activity is read from an untrusted request, the day arithmetic that decides what is overdue, today or later,
 * and the follow-up rules. Days are `YYYY-MM-DD` in the business time zone, passed in, never read.
 */
import { trimToNull } from '@/lib/values';
import { isUuid, type Checked } from '@/lib/crm';

export const ACTIVITY_KINDS = { task: 'Task', call: 'Call', meeting: 'Meeting', follow_up: 'Follow-up' } as const;
export type ActivityKind = keyof typeof ACTIVITY_KINDS;
export const isActivityKind = (v: unknown): v is ActivityKind => typeof v === 'string' && Object.hasOwn(ACTIVITY_KINDS, v);

export const RULE_TRIGGERS = { quote_raised: 'A quote is raised for a deal', lead_converted: 'A lead becomes a customer', case_resolved: 'A case is resolved' } as const;
export type RuleTrigger = keyof typeof RULE_TRIGGERS;
export const isRuleTrigger = (v: unknown): v is RuleTrigger => typeof v === 'string' && Object.hasOwn(RULE_TRIGGERS, v);

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01][0-9]|2[0-3]):([0-5][0-9])$/;
const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const obj = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {});
const realDay = (v: string): boolean => DAY.test(v) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;
const wholeOrNull = (v: unknown, min: number, max: number): number | null | false => {
  const t = typeof v === 'number' ? String(v) : text(v, 6);
  if (t === '') return null;
  const n = Number(t);
  return Number.isInteger(n) && n >= min && n <= max ? n : false;
};

/** `day` plus `days` calendar days, as `YYYY-MM-DD`. */
export function addDays(day: string, days: number): string {
  return new Date(new Date(`${day}T00:00:00Z`).getTime() + days * 86_400_000).toISOString().slice(0, 10);
}

export interface ActivityInput {
  kind: ActivityKind;
  subject: string;
  notes: string | null;
  /** Who it is for; empty means the person making it. */
  ownerId: string | null;
  customerId: string | null;
  leadId: string | null;
  opportunityId: string | null;
  caseId: string | null;
  dueOn: string | null;
  dueMinute: number | null;
  durationMinutes: number | null;
  repeatEveryDays: number | null;
}

export function readActivity(raw: unknown): Checked<ActivityInput> {
  const i = obj(raw);
  if (!isActivityKind(i.kind)) return { ok: false, error: 'Choose what kind of activity this is.' };
  const subject = text(i.subject, 200);
  if (subject === '') return { ok: false, error: 'Write what has to be done.' };
  const id = (v: unknown): string | null | false => {
    if (v === undefined || v === null || v === '') return null;
    return isUuid(v) ? v : false;
  };
  const owner = text(i.ownerId, 100);
  const customer = id(i.customerId);
  const lead = id(i.leadId);
  const deal = id(i.opportunityId);
  const kase = id(i.caseId);
  if (customer === false || lead === false || deal === false || kase === false) return { ok: false, error: 'What this is about could not be found.' };
  if ([lead, deal, kase].filter((x) => x !== null).length > 1) return { ok: false, error: 'An activity is about one lead, one deal or one case, not several.' };
  const due = text(i.dueOn, 10);
  if (due !== '' && !realDay(due)) return { ok: false, error: 'The day is not a real date.' };
  const timeText = text(i.dueTime, 5);
  if (timeText !== '' && !TIME.test(timeText)) return { ok: false, error: 'Write the time as 14:30.' };
  if (timeText !== '' && due === '') return { ok: false, error: 'A time needs a day.' };
  const duration = wholeOrNull(i.durationMinutes, 1, 1440);
  if (duration === false) return { ok: false, error: 'How long it takes is a whole number of minutes, up to a day.' };
  const repeat = wholeOrNull(i.repeatEveryDays, 1, 730);
  if (repeat === false) return { ok: false, error: 'Repeat after a whole number of days, from 1 to 730, or leave it empty.' };
  if (repeat !== null && due === '') return { ok: false, error: 'An activity that repeats needs a day to count from.' };
  const dueMinute = timeText === '' ? null : Number(timeText.slice(0, 2)) * 60 + Number(timeText.slice(3));
  return { ok: true, value: { kind: i.kind, subject, notes: trimToNull(text(i.notes, 2000)), ownerId: owner === '' ? null : owner, customerId: customer, leadId: lead, opportunityId: deal, caseId: kase, dueOn: due === '' ? null : due, dueMinute, durationMinutes: duration, repeatEveryDays: repeat } };
}

export type When = 'overdue' | 'today' | 'soon' | 'later' | 'undated' | 'closed';

/** Where an activity stands against today (a day) and the time of day now (minutes from midnight). */
export function whenOf(a: { status: string; dueOn: string | null; dueMinute: number | null }, today: string, nowMinute: number): When {
  if (a.status !== 'open') return 'closed';
  if (a.dueOn === null) return 'undated';
  if (a.dueOn < today) return 'overdue';
  if (a.dueOn === today) return a.dueMinute !== null && a.dueMinute < nowMinute ? 'overdue' : 'today';
  return a.dueOn <= addDays(today, 7) ? 'soon' : 'later';
}

export interface ActivityFilter {
  query: string;
  view: 'open' | 'overdue' | 'today' | 'week' | 'undated' | 'done';
  kind: '' | ActivityKind;
  /** me, anyone (needs the wide right) or a user id for another person */
  who: string;
  customerId: string;
  sort: 'due' | 'newest';
}
export const EMPTY_ACTIVITY_FILTER: ActivityFilter = { query: '', view: 'open', kind: '', who: 'me', customerId: '', sort: 'due' };

export function readActivityFilter(raw: unknown): ActivityFilter {
  const i = obj(raw);
  const views = ['open', 'overdue', 'today', 'week', 'undated', 'done'] as const;
  return {
    query: text(i.query, 100),
    view: (views as readonly string[]).includes(String(i.view)) ? (i.view as ActivityFilter['view']) : 'open',
    kind: isActivityKind(i.kind) ? i.kind : '',
    who: text(i.who, 100) === '' ? 'me' : text(i.who, 100),
    customerId: isUuid(i.customerId) ? i.customerId : '',
    sort: i.sort === 'newest' ? 'newest' : 'due',
  };
}
export const activityFiltersInUse = (f: ActivityFilter): number => (f.query === '' ? 0 : 1) + (f.view === 'open' ? 0 : 1) + (f.kind === '' ? 0 : 1) + (f.who === 'me' ? 0 : 1) + (f.customerId === '' ? 0 : 1);

export function readRule(raw: unknown): Checked<{ trigger: RuleTrigger; kind: ActivityKind; subject: string; daysAfter: number }> {
  const i = obj(raw);
  if (!isRuleTrigger(i.trigger)) return { ok: false, error: 'Choose when this is set up.' };
  if (!isActivityKind(i.kind)) return { ok: false, error: 'Choose what kind of activity to make.' };
  const subject = text(i.subject, 200);
  if (subject === '') return { ok: false, error: 'Write what the activity says.' };
  const days = wholeOrNull(i.daysAfter, 0, 365);
  if (days === null || days === false) return { ok: false, error: 'Days after is a whole number from 0 to 365.' };
  return { ok: true, value: { trigger: i.trigger, kind: i.kind, subject, daysAfter: days } };
}

export const timeText = (minute: number | null): string => (minute === null ? '' : `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`);
