/**
 * Surveys and assessments, pure: question types, how a template and its questions are read, how answers are checked against the questions
 * that were asked, and how a score and a net promoter figure are worked out. Nothing here trusts what it is given.
 */
import { trimToNull } from '@/lib/values';
import { isUuid, type Checked } from '@/lib/crm';
import type { SurveyQuestionCopy } from '@/server/db/drizzle/schema';

export const QUESTION_TYPES = { rating: 'A rating from 1 to 5', nps: 'A score from 0 to 10', yes_no: 'Yes or no', choice: 'One of a list', text: 'Written words' } as const;
export type QuestionType = keyof typeof QUESTION_TYPES;
export const isQuestionType = (v: unknown): v is QuestionType => typeof v === 'string' && Object.hasOwn(QUESTION_TYPES, v);
export const SURVEY_KINDS = { survey: 'Survey a customer answers', assessment: 'Assessment staff fill in' } as const;
export type SurveyKind = keyof typeof SURVEY_KINDS;
export const isSurveyKind = (v: unknown): v is SurveyKind => typeof v === 'string' && Object.hasOwn(SURVEY_KINDS, v);

export const MAX_QUESTIONS = 60;
const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const obj = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {});
const whole = (v: unknown, min: number, max: number): number | null | false => {
  const t = typeof v === 'number' ? String(v) : text(v, 6);
  if (t === '') return null;
  const n = Number(t);
  return Number.isInteger(n) && n >= min && n <= max ? n : false;
};

export interface QuestionInput {
  text: string;
  type: QuestionType;
  required: boolean;
  options: { label: string; score: number }[];
  weight: number;
}

export function readQuestions(raw: unknown): Checked<QuestionInput[]> {
  if (!Array.isArray(raw)) return { ok: false, error: 'The questions could not be read.' };
  if (raw.length === 0) return { ok: false, error: 'Add at least one question.' };
  if (raw.length > MAX_QUESTIONS) return { ok: false, error: `A set holds at most ${String(MAX_QUESTIONS)} questions.` };
  const out: QuestionInput[] = [];
  for (const [n, entry] of raw.entries()) {
    const q = obj(entry);
    const label = `Question ${String(n + 1)}`;
    const words = text(q.text, 300);
    if (words === '') return { ok: false, error: `${label}: write the question.` };
    if (!isQuestionType(q.type)) return { ok: false, error: `${label}: choose what kind of answer it takes.` };
    let options: { label: string; score: number }[] = [];
    if (q.type === 'choice') {
      const list = Array.isArray(q.options) ? q.options : [];
      if (list.length < 2 || list.length > 12) return { ok: false, error: `${label}: a choice needs from 2 to 12 options.` };
      for (const o of list) {
        const opt = obj(o);
        const name = text(opt.label, 100);
        const score = whole(opt.score, 0, 100);
        if (name === '') return { ok: false, error: `${label}: every option needs words.` };
        if (score === null || score === false) return { ok: false, error: `${label}: give each option a share of the points from 0 to 100.` };
        options = [...options, { label: name, score }];
      }
      if (new Set(options.map((o) => o.label.toLowerCase())).size !== options.length) return { ok: false, error: `${label}: two options say the same.` };
    }
    const weight = whole(q.weight, 0, 100);
    if (weight === false) return { ok: false, error: `${label}: how much it counts is a whole number from 0 to 100.` };
    out.push({ text: words, type: q.type, required: q.required === true, options, weight: q.type === 'text' ? 0 : (weight ?? 1) });
  }
  return { ok: true, value: out };
}

export interface TemplateInput {
  kind: SurveyKind;
  name: string;
  intro: string | null;
  invitationText: string | null;
  passPercent: number | null;
  alertAtOrBelowPercent: number | null;
  linkDays: number | null;
  sendOnCaseResolved: boolean;
  questions: QuestionInput[];
}

export function readTemplate(raw: unknown): Checked<TemplateInput> {
  const i = obj(raw);
  if (!isSurveyKind(i.kind)) return { ok: false, error: 'Choose whether this is a survey or an assessment.' };
  const name = text(i.name, 80);
  if (name === '') return { ok: false, error: 'Name the set of questions.' };
  const pass = whole(i.passPercent, 1, 100);
  const alert = whole(i.alertAtOrBelowPercent, 0, 99);
  const days = whole(i.linkDays, 1, 365);
  if (pass === false) return { ok: false, error: 'The pass mark is a whole number from 1 to 100, or empty.' };
  if (alert === false) return { ok: false, error: 'The score that raises an alert is a whole number from 0 to 99, or empty.' };
  if (days === false) return { ok: false, error: 'Links last a whole number of days from 1 to 365, or forever when empty.' };
  const q = readQuestions(i.questions);
  if (!q.ok) return q;
  const invitation = trimToNull(text(i.invitationText, 300));
  if (i.kind === 'survey' && invitation !== null && !invitation.includes('{link}')) return { ok: false, error: 'The words sent with the survey must say where the link goes: write {link} in them.' };
  if (i.kind === 'assessment' && (alert !== null || i.sendOnCaseResolved === true)) return { ok: false, error: 'An assessment is filled in by staff: it is not sent, and it does not raise an alert for a customer.' };
  if (i.kind === 'survey' && pass !== null) return { ok: false, error: 'A pass mark belongs to an assessment.' };
  return { ok: true, value: { kind: i.kind, name, intro: trimToNull(text(i.intro, 600)), invitationText: invitation, passPercent: pass, alertAtOrBelowPercent: alert, linkDays: days, sendOnCaseResolved: i.sendOnCaseResolved === true, questions: q.value } };
}

export interface Scored {
  answers: Record<string, string | number>;
  scorePercent: number | null;
  nps: number | null;
  comment: string | null;
}

/** The share of the points an answer earns, 0 to 100, or null when the question is not scored. */
function earned(q: SurveyQuestionCopy, v: string | number): number | null {
  if (q.weight === 0) return null;
  if (q.type === 'rating') return ((Number(v) - 1) / 4) * 100;
  if (q.type === 'nps') return (Number(v) / 10) * 100;
  if (q.type === 'yes_no') return v === 'yes' ? 100 : 0;
  if (q.type === 'choice') return q.options.find((o) => o.label === v)?.score ?? 0;
  return null;
}

/**
 * Checks answers against the questions that were asked (the copy kept with the invitation, never the template as it is now) and works out the
 * score. A required question must be answered; an answer that is not one the question allows is refused; an id that is not a question is ignored.
 */
export function readAnswers(questions: readonly SurveyQuestionCopy[], raw: unknown): Checked<Scored> {
  const given = obj(raw);
  const answers: Record<string, string | number> = {};
  let points = 0;
  let weights = 0;
  let nps: number | null = null;
  let comment: string | null = null;
  for (const q of questions) {
    const v = given[q.id];
    const empty = v === undefined || v === null || (typeof v === 'string' && v.trim() === '');
    if (empty) {
      if (q.required) return { ok: false, error: `Please answer: ${q.text}` };
      continue;
    }
    let value: string | number;
    if (q.type === 'rating' || q.type === 'nps') {
      const n = typeof v === 'number' ? v : Number(text(v, 3));
      const [lo, hi] = q.type === 'rating' ? [1, 5] : [0, 10];
      if (!Number.isInteger(n) || n < lo || n > hi) return { ok: false, error: `The answer to “${q.text}” must be a whole number from ${String(lo)} to ${String(hi)}.` };
      value = n;
      if (q.type === 'nps' && nps === null) nps = n;
    } else if (q.type === 'yes_no') {
      if (v !== 'yes' && v !== 'no') return { ok: false, error: `Answer “${q.text}” with yes or no.` };
      value = v;
    } else if (q.type === 'choice') {
      const picked = text(v, 100);
      if (!q.options.some((o) => o.label === picked)) return { ok: false, error: `Choose one of the options for “${q.text}”.` };
      value = picked;
    } else {
      value = text(v, 2000);
      comment ??= value;
    }
    answers[q.id] = value;
    const share = earned(q, value);
    if (share !== null) {
      points += share * q.weight;
      weights += q.weight;
    }
  }
  if (Object.keys(answers).length === 0) return { ok: false, error: 'Answer at least one question.' };
  return { ok: true, value: { answers, scorePercent: weights === 0 ? null : Math.round(points / weights), nps, comment } };
}

/** Net promoter figure over answers 0 to 10: promoters (9, 10) less detractors (0 to 6), as a share of everyone, from -100 to 100. Empty without answers. */
export function netPromoter(scores: readonly number[]): number | null {
  if (scores.length === 0) return null;
  const promoters = scores.filter((s) => s >= 9).length;
  const detractors = scores.filter((s) => s <= 6).length;
  return Math.round(((promoters - detractors) / scores.length) * 100);
}

/** Whether a customer's score is low enough to raise an alert under the template's own threshold. With no threshold, never. */
export const isAlert = (scorePercent: number | null, alertAtOrBelow: number | null): boolean => scorePercent !== null && alertAtOrBelow !== null && scorePercent <= alertAtOrBelow;

export const isPassed = (scorePercent: number | null, passPercent: number | null): boolean | null => (scorePercent === null || passPercent === null ? null : scorePercent >= passPercent);

export interface SendInput {
  templateId: string;
  customerId: string;
  contactId: string | null;
  caseId: string | null;
  channel: 'sms' | 'email' | 'link';
}

export function readSend(raw: unknown): Checked<SendInput> {
  const i = obj(raw);
  if (!isUuid(i.templateId)) return { ok: false, error: 'Choose the survey.' };
  if (!isUuid(i.customerId)) return { ok: false, error: 'Choose the customer.' };
  const optional = (v: unknown): string | null | false => {
    if (v === undefined || v === null || v === '') return null;
    return isUuid(v) ? v : false;
  };
  const contact = optional(i.contactId);
  const kase = optional(i.caseId);
  if (contact === false || kase === false) return { ok: false, error: 'That contact or case could not be found.' };
  const channel = i.channel === 'sms' || i.channel === 'email' || i.channel === 'link' ? i.channel : null;
  if (channel === null) return { ok: false, error: 'Choose how to send it.' };
  return { ok: true, value: { templateId: i.templateId, customerId: i.customerId, contactId: contact, caseId: kase, channel } };
}
