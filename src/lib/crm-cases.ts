/**
 * Customer cases, pure: the states and which moves between them are allowed, how a case, a note and a change of state are read from an
 * untrusted request, and the list filter. The screen, the actions and the tests all read a request the same way.
 */
import { trimToNull } from '@/lib/values';
import { isUuid, type Checked } from '@/lib/crm';

export const CASE_STATUSES = {
  new: 'New',
  open: 'Open',
  waiting_customer: 'Waiting for the customer',
  waiting_internal: 'Waiting for us',
  on_hold: 'On hold',
  resolved: 'Resolved',
  closed: 'Closed',
} as const;
export type CaseStatus = keyof typeof CASE_STATUSES;
export const isCaseStatus = (v: unknown): v is CaseStatus => typeof v === 'string' && Object.hasOwn(CASE_STATUSES, v);

/** Where a case can go from each state. A case is closed only after it is resolved, and either can be opened again. */
export const CASE_MOVES: Record<CaseStatus, readonly CaseStatus[]> = {
  new: ['open', 'waiting_customer', 'waiting_internal', 'on_hold', 'resolved'],
  open: ['waiting_customer', 'waiting_internal', 'on_hold', 'resolved'],
  waiting_customer: ['open', 'waiting_internal', 'on_hold', 'resolved'],
  waiting_internal: ['open', 'waiting_customer', 'on_hold', 'resolved'],
  on_hold: ['open', 'resolved'],
  resolved: ['closed', 'open'],
  closed: ['open'],
};
export const canMove = (from: CaseStatus, to: CaseStatus): boolean => CASE_MOVES[from].includes(to);
/** A case still being worked: not resolved or closed. */
export const isLive = (s: CaseStatus): boolean => s !== 'resolved' && s !== 'closed';

export const CASE_CHANNELS = { phone: 'Phone call', whatsapp: 'WhatsApp', sms: 'SMS', email: 'Email', web: 'Web shop', walk_in: 'Walk-in', staff: 'Raised by staff', system: 'Raised by the system' } as const;
export type CaseChannel = keyof typeof CASE_CHANNELS;
export const isCaseChannel = (v: unknown): v is CaseChannel => typeof v === 'string' && Object.hasOwn(CASE_CHANNELS, v);

export const NOTE_DIRECTIONS = { in: 'From the customer', out: 'To the customer', internal: 'Note for staff' } as const;
export type NoteDirection = keyof typeof NOTE_DIRECTIONS;
export const isNoteDirection = (v: unknown): v is NoteDirection => typeof v === 'string' && Object.hasOwn(NOTE_DIRECTIONS, v);

export const CASE_SORTS = { newest: 'Newest first', oldest: 'Oldest first', urgent: 'Most urgent first', number: 'Case number' } as const;
export type CaseSort = keyof typeof CASE_SORTS;
export const isCaseSort = (v: unknown): v is CaseSort => typeof v === 'string' && Object.hasOwn(CASE_SORTS, v);

/** The company's starting lists, made the first time each is read. They are the company's to rename, add to and stop using. */
export const STARTING_CASE_TYPES = ['Question', 'Complaint', 'Damaged goods', 'Missing item', 'Wrong price', 'Late delivery', 'Payment query', 'Warranty claim', 'Return request', 'Feedback'] as const;
export const STARTING_PRIORITIES = [{ name: 'Low', rank: 1 }, { name: 'Normal', rank: 2, isDefault: true }, { name: 'High', rank: 3 }] as const;
export const STARTING_RESOLUTIONS = ['Answered', 'Fixed', 'Credited', 'Refunded', 'Replaced', 'Not a fault', 'Duplicate', 'No reply'] as const;
export const STARTING_QUEUE = 'General';

const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const obj = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {});
const optionalId = (v: unknown): string | null | false => {
  if (v === undefined || v === null || v === '') return null;
  return isUuid(v) ? v : false;
};

export interface CaseInput {
  customerId: string;
  contactId: string | null;
  subject: string;
  description: string | null;
  typeId: string;
  priorityId: string | null;
  queueId: string | null;
  channel: CaseChannel;
  orderId: string | null;
  productId: string | null;
  takeIt: boolean;
}

export function readCase(raw: unknown): Checked<CaseInput> {
  const i = obj(raw);
  if (!isUuid(i.customerId)) return { ok: false, error: 'Choose the customer this case is for.' };
  const subject = text(i.subject, 200);
  if (subject === '') return { ok: false, error: 'Write a short subject.' };
  if (!isUuid(i.typeId)) return { ok: false, error: 'Choose what the case is about.' };
  const contact = optionalId(i.contactId);
  const priority = optionalId(i.priorityId);
  const queue = optionalId(i.queueId);
  if (contact === false) return { ok: false, error: 'That contact could not be found.' };
  if (priority === false) return { ok: false, error: 'That priority could not be found.' };
  if (queue === false) return { ok: false, error: 'That queue could not be found.' };
  const channel = i.channel === undefined || i.channel === '' ? 'staff' : i.channel;
  if (!isCaseChannel(channel)) return { ok: false, error: 'Choose how the customer got in touch.' };
  const order = trimToNull(text(i.orderId, 100));
  const product = trimToNull(text(i.productId, 100));
  return { ok: true, value: { customerId: i.customerId, contactId: contact, subject, description: trimToNull(text(i.description, 4000)), typeId: i.typeId, priorityId: priority, queueId: queue, channel, orderId: order, productId: product, takeIt: i.takeIt === true } };
}

export interface CaseChange {
  to: CaseStatus;
  reason: string | null;
  resolutionCodeId: string | null;
  resolutionNote: string | null;
}

/** A change of state as asked: holding needs a reason, resolving needs a resolution code. */
export function readCaseChange(raw: unknown): Checked<CaseChange> {
  const i = obj(raw);
  if (!isCaseStatus(i.to)) return { ok: false, error: 'Choose where to move the case.' };
  const reason = trimToNull(text(i.reason, 300));
  const code = optionalId(i.resolutionCodeId);
  if (code === false) return { ok: false, error: 'That resolution could not be found.' };
  if (i.to === 'on_hold' && reason === null) return { ok: false, error: 'Say why the case is on hold.' };
  if (i.to === 'resolved' && code === null) return { ok: false, error: 'Choose how the case was resolved.' };
  return { ok: true, value: { to: i.to, reason, resolutionCodeId: code, resolutionNote: trimToNull(text(i.resolutionNote, 1000)) } };
}

export function readNote(raw: unknown): Checked<{ direction: NoteDirection; channel: CaseChannel | null; body: string }> {
  const i = obj(raw);
  if (!isNoteDirection(i.direction)) return { ok: false, error: 'Say whether this is from the customer, to the customer, or a note for staff.' };
  const body = text(i.body, 4000);
  if (body === '') return { ok: false, error: 'Write what was said.' };
  const channel = i.channel === undefined || i.channel === null || i.channel === '' ? null : i.channel;
  if (channel !== null && !isCaseChannel(channel)) return { ok: false, error: 'Choose one of the listed channels.' };
  return { ok: true, value: { direction: i.direction, channel: i.direction === 'internal' ? null : channel, body } };
}

export interface CaseFilter {
  query: string;
  status: '' | CaseStatus | 'live';
  typeId: string;
  priorityId: string;
  queueId: string;
  owner: '' | 'me' | 'none';
  customerId: string;
  /** Cases whose service time is nearly used (`warned`) or up (`breached`). */
  sla: '' | 'warned' | 'breached';
  sort: CaseSort;
}
export const EMPTY_CASE_FILTER: CaseFilter = { query: '', status: 'live', typeId: '', priorityId: '', queueId: '', owner: '', customerId: '', sla: '', sort: 'newest' };

export function readCaseFilter(raw: unknown): CaseFilter {
  const i = obj(raw);
  const status = i.status === '' || i.status === 'live' || isCaseStatus(i.status) ? i.status : 'live';
  return {
    query: text(i.query, 100),
    status,
    typeId: isUuid(i.typeId) ? i.typeId : '',
    priorityId: isUuid(i.priorityId) ? i.priorityId : '',
    queueId: isUuid(i.queueId) ? i.queueId : '',
    owner: i.owner === 'me' || i.owner === 'none' ? i.owner : '',
    customerId: isUuid(i.customerId) ? i.customerId : '',
    sla: i.sla === 'warned' || i.sla === 'breached' ? i.sla : '',
    sort: isCaseSort(i.sort) ? i.sort : 'newest',
  };
}

export const caseFiltersInUse = (f: CaseFilter): number => (f.query === '' ? 0 : 1) + (f.status === 'live' ? 0 : 1) + (f.typeId === '' ? 0 : 1) + (f.priorityId === '' ? 0 : 1) + (f.queueId === '' ? 0 : 1) + (f.owner === '' ? 0 : 1) + (f.customerId === '' ? 0 : 1) + (f.sla === '' ? 0 : 1);
