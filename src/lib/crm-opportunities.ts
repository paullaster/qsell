/**
 * Deals (opportunities), pure: how a deal, its lines, a stage and a pipeline are read from an untrusted request, the forecast arithmetic,
 * and when a deal counts as idle. The screen, the actions and the tests all read a request the same way.
 */
import { trimToNull } from '@/lib/values';
import { isUuid, type Checked } from '@/lib/crm';

export const OPP_STATUSES = { open: 'Open', won: 'Won', lost: 'Lost' } as const;
export type OppStatus = keyof typeof OPP_STATUSES;

export const OPP_SORTS = { newest: 'Newest first', oldest: 'Oldest first', name: 'Name A to Z', name_desc: 'Name Z to A', value: 'Biggest value first', closing: 'Closing soonest' } as const;
export type OppSort = keyof typeof OPP_SORTS;
export const isOppSort = (v: unknown): v is OppSort => typeof v === 'string' && Object.hasOwn(OPP_SORTS, v);

export const STAGE_KINDS = { open: 'Open', won: 'Won', lost: 'Lost' } as const;

/**
 * The steps a company starts with. Their probabilities are left empty: how likely a step is to close is the company's own estimate,
 * so until it enters them the forecast shows the value of those deals without weighting it.
 */
export const STARTING_PIPELINE = { name: 'Sales', open: ['New', 'Contacted', 'Quoted', 'Negotiation'], won: 'Won', lost: 'Lost' } as const;
export const STARTING_LOSS_REASONS = ['Price too high', 'Bought from someone else', 'No longer needed', 'No reply'] as const;

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const obj = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {});
const realDay = (v: string): boolean => DAY.test(v) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;

export interface OppLineInput {
  productId: string;
  unitId: string | null;
  quantity: number;
}

export interface OppInput {
  customerId: string;
  contactId: string | null;
  name: string;
  pipelineId: string | null;
  ownerTakes: boolean;
  expectedValue: number | null;
  expectedClose: string | null;
  sourceId: string | null;
  competitor: string | null;
  notes: string | null;
  lines: OppLineInput[];
}

export const MAX_OPP_LINES = 500;

export function readOppLines(raw: unknown): Checked<OppLineInput[]> {
  if (raw === undefined || raw === null) return { ok: true, value: [] };
  if (!Array.isArray(raw)) return { ok: false, error: 'The products could not be read.' };
  if (raw.length > MAX_OPP_LINES) return { ok: false, error: `A deal holds at most ${String(MAX_OPP_LINES)} products. Raise a second deal for the rest.` };
  const seen = new Set<string>();
  const lines: OppLineInput[] = [];
  for (const entry of raw) {
    const e = obj(entry);
    const productId = text(e.productId, 100);
    if (productId === '') return { ok: false, error: 'Choose a product on every line.' };
    if (seen.has(productId)) return { ok: false, error: 'A product is on two lines. Add its quantities together.' };
    seen.add(productId);
    const quantity = typeof e.quantity === 'number' ? e.quantity : Number(text(e.quantity, 20));
    if (!Number.isFinite(quantity) || quantity <= 0 || quantity > 1_000_000_000) return { ok: false, error: 'A quantity is more than 0.' };
    const unit = e.unitId === undefined || e.unitId === null || e.unitId === '' ? null : e.unitId;
    if (unit !== null && !isUuid(unit)) return { ok: false, error: 'A unit could not be found.' };
    lines.push({ productId, unitId: unit, quantity: Math.round(quantity * 1000) / 1000 });
  }
  return { ok: true, value: lines };
}

export function readOpportunity(raw: unknown): Checked<OppInput> {
  const i = obj(raw);
  if (!isUuid(i.customerId)) return { ok: false, error: 'Choose the customer this deal is with.' };
  const name = text(i.name, 160);
  if (name === '') return { ok: false, error: 'Give the deal a name.' };
  const contact = i.contactId === undefined || i.contactId === null || i.contactId === '' ? null : i.contactId;
  if (contact !== null && !isUuid(contact)) return { ok: false, error: 'That contact could not be found.' };
  const pipeline = i.pipelineId === undefined || i.pipelineId === null || i.pipelineId === '' ? null : i.pipelineId;
  if (pipeline !== null && !isUuid(pipeline)) return { ok: false, error: 'That pipeline could not be found.' };
  const source = i.sourceId === undefined || i.sourceId === null || i.sourceId === '' ? null : i.sourceId;
  if (source !== null && !isUuid(source)) return { ok: false, error: 'That source could not be found.' };
  let expectedValue: number | null = null;
  const valueText = typeof i.expectedValue === 'number' ? String(i.expectedValue) : text(i.expectedValue, 20).replace(/,/g, '');
  if (valueText !== '') {
    expectedValue = Number(valueText);
    if (!Number.isFinite(expectedValue) || expectedValue < 0 || expectedValue > 100_000_000_000) return { ok: false, error: 'The expected value is an amount of 0 or more.' };
    expectedValue = Math.round(expectedValue * 100) / 100;
  }
  const close = text(i.expectedClose, 10);
  if (close !== '' && !realDay(close)) return { ok: false, error: 'The expected close date is not a real date.' };
  const lines = readOppLines(i.lines);
  if (!lines.ok) return lines;
  return { ok: true, value: { customerId: i.customerId, contactId: contact, name, pipelineId: pipeline, ownerTakes: i.takeIt === true, expectedValue, expectedClose: close === '' ? null : close, sourceId: source, competitor: trimToNull(text(i.competitor, 120)), notes: trimToNull(text(i.notes, 1000)), lines: lines.value } };
}

export function readStageName(raw: unknown): Checked<string> {
  const name = text(raw, 60).replace(/\s+/g, ' ');
  return name === '' ? { ok: false, error: 'Enter a name for the step.' } : { ok: true, value: name };
}

/** A probability is a whole number from 0 to 100, or empty for none. */
export function readProbability(raw: unknown): Checked<number | null> {
  if (raw === undefined || raw === null || raw === '') return { ok: true, value: null };
  const n = typeof raw === 'number' ? raw : Number(text(raw, 5));
  if (!Number.isInteger(n) || n < 0 || n > 100) return { ok: false, error: 'The chance is a whole number from 0 to 100, or empty.' };
  return { ok: true, value: n };
}

export interface OppFilter {
  query: string;
  pipelineId: string;
  stageId: string;
  status: '' | OppStatus;
  owner: '' | 'me' | 'none';
  idle: boolean;
  sort: OppSort;
}
export const EMPTY_OPP_FILTER: OppFilter = { query: '', pipelineId: '', stageId: '', status: 'open', owner: '', idle: false, sort: 'newest' };

export function readOppFilter(raw: unknown): OppFilter {
  const i = obj(raw);
  const status = i.status === 'won' || i.status === 'lost' || i.status === '' ? i.status : 'open';
  return {
    query: text(i.query, 100),
    pipelineId: isUuid(i.pipelineId) ? i.pipelineId : '',
    stageId: isUuid(i.stageId) ? i.stageId : '',
    status,
    owner: i.owner === 'me' || i.owner === 'none' ? i.owner : '',
    idle: i.idle === true,
    sort: isOppSort(i.sort) ? i.sort : 'newest',
  };
}

export const oppFiltersInUse = (f: OppFilter): number => (f.query === '' ? 0 : 1) + (f.pipelineId === '' ? 0 : 1) + (f.stageId === '' ? 0 : 1) + (f.status === 'open' ? 0 : 1) + (f.owner === '' ? 0 : 1) + (f.idle ? 1 : 0);

/** Whether an open deal has had no change for at least `days` days. With no days set, nothing is idle. */
export function isIdle(status: string, updatedAt: Date, days: number | null, now: Date): boolean {
  if (days === null || status !== 'open') return false;
  return now.getTime() - updatedAt.getTime() >= days * 86_400_000;
}
