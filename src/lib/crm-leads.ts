/**
 * Leads, pure: the states, how a lead and a pasted list are read from an untrusted request, how a score is worked out, and the filter.
 * The screen, the actions and the tests all read a request the same way.
 */
import { internationalPhone } from '@/lib/sms-providers';
import { trimToNull } from '@/lib/values';
import { isUuid, type Checked } from '@/lib/crm';

export const LEAD_STATUSES = { new: 'New', contacted: 'Contacted', qualified: 'Qualified', disqualified: 'Disqualified', converted: 'Became a customer' } as const;
export type LeadStatus = keyof typeof LEAD_STATUSES;
export const isLeadStatus = (v: unknown): v is LeadStatus => typeof v === 'string' && Object.hasOwn(LEAD_STATUSES, v);
/** Where a lead can be moved by hand. Becoming a customer happens only through converting. */
export const MOVABLE_STATUSES: readonly LeadStatus[] = ['new', 'contacted', 'qualified', 'disqualified'];

export const LEAD_SORTS = { newest: 'Newest first', oldest: 'Oldest first', name: 'Name A to Z', name_desc: 'Name Z to A', score: 'Highest score first' } as const;
export type LeadSort = keyof typeof LEAD_SORTS;
export const isLeadSort = (v: unknown): v is LeadSort => typeof v === 'string' && Object.hasOwn(LEAD_SORTS, v);

export const SCORE_KINDS = { has_phone: 'Has a phone number', has_email: 'Has an email address', has_interest: 'Says what they want', has_business: 'Comes from a business', source: 'Came from a source' } as const;
export type ScoreKind = keyof typeof SCORE_KINDS;
export const isScoreKind = (v: unknown): v is ScoreKind => typeof v === 'string' && Object.hasOwn(SCORE_KINDS, v);

/** Sources a company starts with, made the first time its list is read. They are the company's to rename or stop using. */
export const STARTING_SOURCES = ['Web shop', 'Phone call', 'WhatsApp', 'Walk-in', 'Referral', 'Imported list'] as const;

/** Most leads taken in by one paste, and how many are saved in one step. */
export const IMPORT_MAX = 5000;
export const IMPORT_CHUNK = 500;

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const obj = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {});

export interface LeadInput {
  name: string;
  businessName: string | null;
  phone: string | null;
  email: string | null;
  sourceId: string | null;
  interest: string | null;
  notes: string | null;
}

/** One lead as typed, checked. A lead needs a name and one way to reach them. */
export function readLead(raw: unknown): Checked<LeadInput> {
  const i = obj(raw);
  const name = text(i.name, 120);
  if (name === '') return { ok: false, error: 'Enter the person’s name.' };
  const emailText = text(i.email, 200).toLowerCase();
  if (emailText !== '' && !EMAIL.test(emailText)) return { ok: false, error: 'That email address does not look right.' };
  const phoneText = text(i.phone, 30);
  const phone = phoneText === '' ? null : internationalPhone(phoneText);
  if (phoneText !== '' && phone === null) return { ok: false, error: 'That phone number does not look right. Use a Kenyan number such as 0712 345 678, or start another country’s with +.' };
  if (emailText === '' && phone === null) return { ok: false, error: 'Enter a phone number or an email address so this person can be reached.' };
  const source = i.sourceId === undefined || i.sourceId === null || i.sourceId === '' ? null : i.sourceId;
  if (source !== null && !isUuid(source)) return { ok: false, error: 'That source could not be found.' };
  return { ok: true, value: { name, businessName: trimToNull(text(i.businessName, 120)), phone, email: emailText === '' ? null : emailText, sourceId: source, interest: trimToNull(text(i.interest, 300)), notes: trimToNull(text(i.notes, 1000)) } };
}

export interface ScoreRule {
  kind: string;
  sourceId: string | null;
  points: number;
}

/** What a lead scores under the company's rules, with a plain reason for each point earned. No rules means a score of 0 and no reasons. */
export function computeScore(lead: Pick<LeadInput, 'phone' | 'email' | 'interest' | 'businessName' | 'sourceId'>, rules: readonly ScoreRule[], sourceName: (id: string) => string): { score: number; reasons: string[] } {
  let score = 0;
  const reasons: string[] = [];
  for (const rule of rules) {
    const hit =
      (rule.kind === 'has_phone' && lead.phone !== null) ||
      (rule.kind === 'has_email' && lead.email !== null) ||
      (rule.kind === 'has_interest' && lead.interest !== null) ||
      (rule.kind === 'has_business' && lead.businessName !== null) ||
      (rule.kind === 'source' && rule.sourceId !== null && rule.sourceId === lead.sourceId);
    if (!hit) continue;
    score += rule.points;
    const what = rule.kind === 'source' && rule.sourceId !== null ? `Came from ${sourceName(rule.sourceId)}` : SCORE_KINDS[rule.kind as ScoreKind];
    reasons.push(`${what}: ${rule.points > 0 ? '+' : ''}${String(rule.points)}`);
  }
  return { score, reasons };
}

export function readScoreRule(raw: unknown): Checked<{ kind: ScoreKind; sourceId: string | null; points: number }> {
  const i = obj(raw);
  if (!isScoreKind(i.kind)) return { ok: false, error: 'Choose what earns the points.' };
  const points = typeof i.points === 'number' ? i.points : Number(text(i.points, 6));
  if (!Number.isInteger(points) || points === 0 || points < -100 || points > 100) return { ok: false, error: 'Points are a whole number from -100 to 100, and not 0.' };
  if (i.kind === 'source') {
    if (!isUuid(i.sourceId)) return { ok: false, error: 'Choose the source.' };
    return { ok: true, value: { kind: i.kind, sourceId: i.sourceId, points } };
  }
  return { ok: true, value: { kind: i.kind, sourceId: null, points } };
}

export interface PastedLead {
  line: number;
  input: LeadInput;
  sourceName: string | null;
}
export interface PasteReport {
  rows: PastedLead[];
  problems: { line: number; error: string }[];
  tooMany: boolean;
}

const HEADS: Record<string, string> = { name: 'name', phone: 'phone', mobile: 'phone', email: 'email', business: 'business', company: 'business', source: 'source', interest: 'interest' };

/**
 * Reads a pasted list: one lead a line, parts separated by a tab or a comma, in the order name, phone, email, business, source, interest.
 * A first line that names the columns (name, phone, ...) sets the order instead. Every line is checked the way one typed lead is; a line
 * that cannot be taken is reported with its number, and the others are kept.
 */
export function parseLeadPaste(raw: string): PasteReport {
  const lines = raw.split(/\r?\n/).map((l, index) => ({ text: l, line: index + 1 })).filter((l) => l.text.trim() !== '');
  const report: PasteReport = { rows: [], problems: [], tooMany: false };
  if (lines.length === 0) return report;
  const split = (s: string): string[] => s.split(s.includes('\t') ? '\t' : ',').map((p) => p.trim());
  let order = ['name', 'phone', 'email', 'business', 'source', 'interest'];
  const first = lines[0];
  if (first !== undefined) {
    const heads = split(first.text).map((h) => HEADS[h.toLowerCase()] ?? '');
    if (heads.includes('name') && heads.filter((h) => h !== '').length >= 2) {
      order = heads;
      lines.shift();
    }
  }
  if (lines.length > IMPORT_MAX) {
    report.tooMany = true;
    return report;
  }
  for (const { text: lineText, line } of lines) {
    const parts = split(lineText);
    const get = (key: string): string => parts[order.indexOf(key)] ?? '';
    const read = readLead({ name: get('name'), phone: get('phone'), email: get('email'), businessName: get('business'), interest: get('interest') });
    if (read.ok) report.rows.push({ line, input: read.value, sourceName: trimToNull(get('source')) });
    else report.problems.push({ line, error: read.error });
  }
  return report;
}

export interface LeadFilter {
  query: string;
  status: '' | LeadStatus;
  sourceId: string;
  /** '' any owner, 'me', 'none' (nobody has taken it) */
  owner: '' | 'me' | 'none';
  sort: LeadSort;
}
export const EMPTY_LEAD_FILTER: LeadFilter = { query: '', status: '', sourceId: '', owner: '', sort: 'newest' };

export function readLeadFilter(raw: unknown): LeadFilter {
  const i = obj(raw);
  return {
    query: text(i.query, 100),
    status: isLeadStatus(i.status) ? i.status : '',
    sourceId: isUuid(i.sourceId) ? i.sourceId : '',
    owner: i.owner === 'me' || i.owner === 'none' ? i.owner : '',
    sort: isLeadSort(i.sort) ? i.sort : 'newest',
  };
}

export const leadFiltersInUse = (f: LeadFilter): number => (f.query === '' ? 0 : 1) + (f.status === '' ? 0 : 1) + (f.sourceId === '' ? 0 : 1) + (f.owner === '' ? 0 : 1);

/** Whether a person may see a lead under the company's scope. `own` shows their own and the ones nobody has taken; `team` and `all` show everything until teams exist. */
export function canSeeLead(scope: string, canSeeAll: boolean, userId: string, ownerId: string | null): boolean {
  if (canSeeAll || scope !== 'own') return true;
  return ownerId === null || ownerId === userId;
}
