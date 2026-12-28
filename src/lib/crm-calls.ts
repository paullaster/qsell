import { isUuid, type Checked } from '@/lib/crm';
import { trimToNull } from '@/lib/values';

export const CALL_DIRECTIONS = { in: 'They called us', out: 'We called them' } as const;
export type CallDirection = keyof typeof CALL_DIRECTIONS;
export const CALL_RESULTS = { reached: 'Spoke to them', no_answer: 'No answer', voicemail: 'Left a message', busy: 'Line busy', wrong_number: 'Wrong number' } as const;
export type CallResult = keyof typeof CALL_RESULTS;
export const isDirection = (v: unknown): v is CallDirection => typeof v === 'string' && Object.hasOwn(CALL_DIRECTIONS, v);
export const isResult = (v: unknown): v is CallResult => typeof v === 'string' && Object.hasOwn(CALL_RESULTS, v);

const obj = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {});
const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');

export interface CallInput {
  customerId: string | null;
  leadId: string | null;
  contactId: string | null;
  caseId: string | null;
  direction: CallDirection;
  result: CallResult;
  number: string | null;
  startedAt: Date;
  durationSeconds: number;
  summary: string | null;
}

/** A call as logged. `now` is passed in: a call cannot have started in the future, and not longer ago than a year (a typing slip, not a record). */
export function readCall(raw: unknown, now: Date): Checked<CallInput> {
  const i = obj(raw);
  const customerId = isUuid(i.customerId) ? i.customerId : null;
  const leadId = isUuid(i.leadId) ? i.leadId : null;
  if ((customerId === null) === (leadId === null)) return { ok: false, error: 'Say whether the call was with a customer or a lead.' };
  if (!isDirection(i.direction)) return { ok: false, error: 'Say who called whom.' };
  if (!isResult(i.result)) return { ok: false, error: 'Say how the call went.' };
  const when = typeof i.startedAt === 'string' ? new Date(i.startedAt) : null;
  if (when === null || Number.isNaN(when.getTime())) return { ok: false, error: 'When did the call start?' };
  if (when.getTime() > now.getTime() + 5 * 60_000) return { ok: false, error: 'A call cannot start in the future.' };
  if (when.getTime() < now.getTime() - 366 * 86_400_000) return { ok: false, error: 'That call is more than a year ago. Check the day.' };
  const minutes = typeof i.durationMinutes === 'number' ? i.durationMinutes : Number(text(i.durationMinutes, 5) === '' ? 0 : text(i.durationMinutes, 5));
  if (!Number.isFinite(minutes) || minutes < 0 || minutes > 1440 || !Number.isInteger(minutes)) return { ok: false, error: 'Minutes is a whole number from 0 to 1,440.' };
  return { ok: true, value: { customerId, leadId, contactId: customerId !== null && isUuid(i.contactId) ? i.contactId : null, caseId: isUuid(i.caseId) ? i.caseId : null, direction: i.direction, result: i.result, number: trimToNull(text(i.number, 40)), startedAt: when, durationSeconds: minutes * 60, summary: trimToNull(text(i.summary, 2000)) } };
}

export interface CallFilter {
  query: string;
  direction: '' | CallDirection;
  result: '' | CallResult;
  customerId: string;
}
export const EMPTY_CALL_FILTER: CallFilter = { query: '', direction: '', result: '', customerId: '' };
export function readCallFilter(raw: unknown): CallFilter {
  const i = obj(raw);
  return { query: text(i.query, 100), direction: isDirection(i.direction) ? i.direction : '', result: isResult(i.result) ? i.result : '', customerId: isUuid(i.customerId) ? i.customerId : '' };
}

/** `1 h 05 min`, `12 min`, `45 s`, or nothing for a call with no length. */
export function lengthWords(seconds: number): string {
  if (seconds <= 0) return '';
  if (seconds < 60) return `${String(seconds)} s`;
  const m = Math.round(seconds / 60);
  if (m < 60) return `${String(m)} min`;
  return `${String(Math.floor(m / 60))} h ${String(m % 60).padStart(2, '0')} min`;
}
