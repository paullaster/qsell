import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { and, asc, desc, eq, inArray, sql, type SQL } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { crmConsents, crmContacts, crmCases, crmConversations, crmSurveyInvites, crmSurveyQuestions, crmSurveyResponses, crmSurveyTemplates, customers, type SurveyQuestionCopy } from '@/server/db/drizzle/schema';
import { decodeCursor, encodeCursor, escapeLike } from '@/server/domains/lookups/request';
import { inQuietHours } from '@/lib/crm';
import { isAlert, isPassed, netPromoter, readAnswers, type QuestionInput, type SendInput, type SurveyKind, type TemplateInput } from '@/lib/crm-surveys';
import { CrmError } from './contacts';
import { createCase, type AssignNumber } from './cases';
import { listCaseTypes } from './case-setup';
import { readSettings } from './settings';
import { recordTimeline } from './timeline';
import { timeOfDayIn } from './inbox';

const PAGE = 30;
const DAY_MS = 86_400_000;
const DEFAULT_WORDS = 'How did we do? Please answer a few questions: {link}';

// ── The company's sets of questions ───────────────────────────────────────

export interface TemplateRow {
  id: string;
  kind: SurveyKind;
  name: string;
  intro: string | null;
  invitationText: string | null;
  passPercent: number | null;
  alertAtOrBelowPercent: number | null;
  linkDays: number | null;
  sendOnCaseResolved: boolean;
  isActive: boolean;
  questions: (QuestionInput & { id: string })[];
  version: number;
}

export async function listTemplates(db: Pick<DrizzleDb, 'select'>, companyId: string, only?: { kind?: SurveyKind; active?: boolean }): Promise<TemplateRow[]> {
  const where: SQL[] = [eq(crmSurveyTemplates.companyId, companyId)];
  if (only?.kind !== undefined) where.push(eq(crmSurveyTemplates.kind, only.kind));
  if (only?.active === true) where.push(eq(crmSurveyTemplates.isActive, true));
  const rows = await db.select().from(crmSurveyTemplates).where(and(...where)).orderBy(asc(sql`lower(${crmSurveyTemplates.name})`));
  if (rows.length === 0) return [];
  const qs = await db.select().from(crmSurveyQuestions).where(inArray(crmSurveyQuestions.templateId, rows.map((r) => r.id))).orderBy(asc(crmSurveyQuestions.position));
  return rows.map((r) => ({ id: r.id, kind: r.kind as SurveyKind, name: r.name, intro: r.intro, invitationText: r.invitationText, passPercent: r.passPercent, alertAtOrBelowPercent: r.alertAtOrBelowPercent, linkDays: r.linkDays, sendOnCaseResolved: r.sendOnCaseResolved, isActive: r.isActive, version: r.version, questions: qs.filter((q) => q.templateId === r.id).map((q) => ({ id: q.id, text: q.text, type: q.type as QuestionInput['type'], required: q.required, options: q.options, weight: q.weight })) }));
}

/** Saves a set of questions (the questions are replaced as a whole). A survey already sent keeps the questions it was sent with. */
export async function saveTemplate(db: DrizzleDb, companyId: string, id: string | null, input: TemplateInput, expectedVersion: number | undefined): Promise<string> {
  return await db.transaction(async (tx) => {
    let templateId: string;
    const values = { kind: input.kind, name: input.name, intro: input.intro, invitationText: input.invitationText, passPercent: input.passPercent, alertAtOrBelowPercent: input.alertAtOrBelowPercent, linkDays: input.linkDays, sendOnCaseResolved: input.sendOnCaseResolved };
    if (id === null) {
      const [row] = await tx.insert(crmSurveyTemplates).values({ companyId, ...values }).onConflictDoNothing().returning({ id: crmSurveyTemplates.id });
      if (row === undefined) throw new CrmError('There is already a set of questions with that name.', 'CONFLICT');
      templateId = row.id;
    } else {
      templateId = id;
      const [before] = await tx.select().from(crmSurveyTemplates).where(and(eq(crmSurveyTemplates.id, id), eq(crmSurveyTemplates.companyId, companyId))).limit(1).for('update');
      if (before === undefined) throw new CrmError('That set of questions could not be found.', 'NOT_FOUND');
      if (before.kind !== input.kind) throw new CrmError('A survey cannot become an assessment, or the other way. Make a new one.', 'CONFLICT');
      if (expectedVersion !== undefined && expectedVersion !== before.version) throw new CrmError('Someone else changed this. Open it again to see their changes.', 'CONFLICT');
      try {
        await tx.update(crmSurveyTemplates).set({ ...values, version: before.version + 1 }).where(eq(crmSurveyTemplates.id, id));
      } catch {
        throw new CrmError('There is already a set of questions with that name.', 'CONFLICT');
      }
      await tx.delete(crmSurveyQuestions).where(eq(crmSurveyQuestions.templateId, id));
    }
    await tx.insert(crmSurveyQuestions).values(input.questions.map((q, position) => ({ templateId, position, text: q.text, type: q.type, required: q.required, options: q.options, weight: q.weight })));
    return templateId;
  });
}

export async function setTemplateActive(db: DrizzleDb, companyId: string, id: string, active: boolean): Promise<void> {
  const done = await db.update(crmSurveyTemplates).set({ isActive: active }).where(and(eq(crmSurveyTemplates.id, id), eq(crmSurveyTemplates.companyId, companyId))).returning({ id: crmSurveyTemplates.id });
  if (done.length === 0) throw new CrmError('That set of questions could not be found.', 'NOT_FOUND');
}

// ── Sending a survey ──────────────────────────────────────────────────────

export interface SurveySenders {
  sms?: (to: string, text: string) => Promise<unknown>;
  email?: (to: string, name: string, intro: string, link: string) => Promise<unknown>;
}

const passedWords = (passed: boolean | null): string => {
  if (passed === null) return '';
  return passed ? ', passed' : ', not passed';
};

const sentWords = (status: 'sent' | 'failed', channel: 'sms' | 'email' | 'link'): string => {
  if (status === 'failed') return 'not sent';
  if (channel === 'link') return 'made, to be handed over';
  return `sent by ${channel === 'sms' ? 'text' : 'email'}`;
};

const hash = (secret: string): string => createHash('sha256').update(secret).digest('hex');
const copyOf = (qs: (QuestionInput & { id: string })[]): SurveyQuestionCopy[] => qs.map((q) => ({ id: q.id, text: q.text, type: q.type, required: q.required, options: q.options, weight: q.weight }));

/** The customer's agreement on a channel, from the newest record. A survey is a message to the customer, so it needs the same agreement as any other. */
async function agreed(db: Pick<DrizzleDb, 'select'>, companyId: string, customerId: string, channel: 'sms' | 'email'): Promise<boolean> {
  const [row] = await db.select({ status: crmConsents.status }).from(crmConsents).where(and(eq(crmConsents.companyId, companyId), eq(crmConsents.customerId, customerId), eq(crmConsents.channel, channel))).orderBy(desc(crmConsents.recordedAt), desc(crmConsents.id)).limit(1);
  return row?.status === 'granted';
}

export interface Sent {
  inviteId: string;
  /** The address of the survey page, for handing over by other means. Shown once. */
  url: string;
  status: 'sent' | 'failed';
  error: string | null;
}

/**
 * Makes an invitation and sends its address by text or email, or just returns it (`link`) for a person to give. The questions are copied into
 * the invitation. A text or an email goes only to a customer who agreed to that channel, to a number or address on the customer's own record
 * (or the chosen contact's), outside the quiet hours, and never to a thread that said STOP.
 */
export async function sendSurvey(db: DrizzleDb, senders: SurveySenders, baseUrl: string | null, companyId: string, actorId: string, input: SendInput, now: Date = new Date(), timeOfDay: string = timeOfDayIn(now)): Promise<Sent> {
  const [tpl] = (await listTemplates(db, companyId, { kind: 'survey', active: true })).filter((t) => t.id === input.templateId);
  if (tpl === undefined) throw new CrmError('That survey is not in use.', 'NOT_FOUND');
  const [customer] = await db.select().from(customers).where(and(eq(customers.id, input.customerId), eq(customers.companyId, companyId))).limit(1);
  if (customer === undefined) throw new CrmError('That customer could not be found.', 'NOT_FOUND');
  let contact: typeof crmContacts.$inferSelect | undefined;
  if (input.contactId !== null) {
    [contact] = await db.select().from(crmContacts).where(and(eq(crmContacts.id, input.contactId), eq(crmContacts.companyId, companyId))).limit(1);
    if (contact?.customerId !== input.customerId) throw new CrmError('That contact does not belong to this customer.', 'NOT_FOUND');
  }
  if (input.caseId !== null) {
    const [k] = await db.select({ customerId: crmCases.customerId }).from(crmCases).where(and(eq(crmCases.id, input.caseId), eq(crmCases.companyId, companyId))).limit(1);
    if (k?.customerId !== input.customerId) throw new CrmError('That case is not this customer’s.', 'NOT_FOUND');
  }
  let to: string | null = null;
  if (input.channel !== 'link') {
    to = input.channel === 'sms' ? (contact?.phone ?? customer.phone) : (contact?.email ?? customer.email);
    if (to === null || to.trim() === '') throw new CrmError(`There is no ${input.channel === 'sms' ? 'phone number' : 'email address'} on record to send it to.`, 'INVALID');
    if (baseUrl?.startsWith('https://') !== true) throw new CrmError('Set the public web address of the business (Company set-up) so the link in the message works.', 'INVALID');
    if (!(await agreed(db, companyId, input.customerId, input.channel))) throw new CrmError(`This customer has not agreed to ${input.channel === 'sms' ? 'text messages' : 'email'}. Record their agreement first, or choose “Give the link” and hand it over yourself.`, 'CONFLICT');
    const [opted] = await db.select({ id: crmConversations.id }).from(crmConversations).where(and(eq(crmConversations.companyId, companyId), eq(crmConversations.customerId, input.customerId), eq(crmConversations.channel, input.channel), sql`${crmConversations.optedOutAt} IS NOT NULL`)).limit(1);
    if (opted !== undefined) throw new CrmError('This person asked for no more messages on that channel.', 'CONFLICT');
    const settings = await readSettings(db, companyId);
    if (inQuietHours(timeOfDay, settings.quietFrom, settings.quietTo)) throw new CrmError('It is within the quiet hours. Messages wait until they are over.', 'CONFLICT');
  }
  const secret = randomBytes(24).toString('base64url');
  const inviteId = randomUUID();
  await db.insert(crmSurveyInvites).values({ id: inviteId, companyId, templateId: tpl.id, customerId: input.customerId, contactId: input.contactId, caseId: input.caseId, secretHash: hash(secret), channel: input.channel, questions: copyOf(tpl.questions), intro: tpl.intro, expiresAt: tpl.linkDays === null ? null : new Date(now.getTime() + tpl.linkDays * DAY_MS), sentBy: actorId });
  const url = `${(baseUrl ?? '').replace(/\/+$/, '')}/survey/${secret}`;
  let status: 'sent' | 'failed' = 'sent';
  let error: string | null = null;
  if (to !== null) {
    try {
      if (input.channel === 'sms') {
        if (senders.sms === undefined) throw new Error('no sms');
        await senders.sms(to, (tpl.invitationText ?? DEFAULT_WORDS).replace('{link}', url));
      } else {
        if (senders.email === undefined) throw new Error('no email');
        await senders.email(to, contact?.name ?? customer.name, tpl.intro ?? 'We would like to know how we did. It takes a minute.', url);
      }
    } catch (e) {
      status = 'failed';
      error = e instanceof Error && e.name === 'SendRefused' ? e.message : 'The survey could not be sent. Try again in a moment.';
    }
    await db.update(crmSurveyInvites).set({ status, error }).where(eq(crmSurveyInvites.id, inviteId));
  }
  await recordTimeline(db, { companyId, customerId: input.customerId, subjectType: 'survey', subjectId: inviteId, kind: status === 'sent' ? 'survey.sent' : 'survey.failed', summary: `The survey “${tpl.name}” was ${sentWords(status, input.channel)}`, actorId });
  return { inviteId, url, status, error };
}

// ── The customer's side ───────────────────────────────────────────────────

export interface PublicSurvey {
  intro: string | null;
  questions: { id: string; text: string; type: SurveyQuestionCopy['type']; required: boolean; options: string[] }[];
}

type Found = { ok: true; invite: typeof crmSurveyInvites.$inferSelect } | { ok: false; reason: 'unknown' | 'answered' | 'expired' };

async function inviteOf(db: Pick<DrizzleDb, 'select'>, secret: string, now: Date): Promise<Found> {
  if (secret.length < 16 || secret.length > 100) return { ok: false, reason: 'unknown' };
  const [invite] = await db.select().from(crmSurveyInvites).where(eq(crmSurveyInvites.secretHash, hash(secret))).limit(1);
  if (invite === undefined || invite.status === 'failed') return { ok: false, reason: 'unknown' };
  if (invite.status === 'answered') return { ok: false, reason: 'answered' };
  if (invite.expiresAt !== null && invite.expiresAt.getTime() < now.getTime()) return { ok: false, reason: 'expired' };
  return { ok: true, invite };
}

/** What the page shows. Points and weights are never sent to a customer. */
export async function openSurvey(db: Pick<DrizzleDb, 'select'>, secret: string, now: Date = new Date()): Promise<{ ok: true; survey: PublicSurvey } | { ok: false; reason: 'unknown' | 'answered' | 'expired' }> {
  const found = await inviteOf(db, secret, now);
  if (!found.ok) return found;
  return { ok: true, survey: { intro: found.invite.intro, questions: found.invite.questions.map((q) => ({ id: q.id, text: q.text, type: q.type, required: q.required, options: q.options.map((o) => o.label) })) } };
}

/**
 * Takes a customer's answers. The answers are checked against the questions copied into the invitation; an answer can be given once; a score at
 * or below the set's own alert level is reported back so the caller can open a case for it.
 */
export async function answerSurvey(db: DrizzleDb, secret: string, raw: unknown, now: Date = new Date()): Promise<{ ok: true; responseId: string; alert: boolean; templateId: string; caseId: string | null; customerId: string } | { ok: false; reason: 'unknown' | 'answered' | 'expired' | 'invalid'; error?: string }> {
  const found = await inviteOf(db, secret, now);
  if (!found.ok) return found;
  const invite = found.invite;
  const read = readAnswers(invite.questions, raw);
  if (!read.ok) return { ok: false, reason: 'invalid', error: read.error };
  const [tpl] = await db.select().from(crmSurveyTemplates).where(eq(crmSurveyTemplates.id, invite.templateId)).limit(1);
  const done = await db.transaction(async (tx) => {
    // A second answer racing the first is stopped by the one-response rule of the invitation.
    const [mine] = await tx.update(crmSurveyInvites).set({ status: 'answered' }).where(and(eq(crmSurveyInvites.id, invite.id), eq(crmSurveyInvites.status, 'sent'))).returning({ id: crmSurveyInvites.id });
    if (mine === undefined) return null;
    const [row] = await tx.insert(crmSurveyResponses).values({ companyId: invite.companyId, templateId: invite.templateId, inviteId: invite.id, customerId: invite.customerId, caseId: invite.caseId, respondent: 'customer', questions: invite.questions, answers: read.value.answers, kind: 'survey', scorePercent: read.value.scorePercent, nps: read.value.nps, comment: read.value.comment }).returning({ id: crmSurveyResponses.id });
    if (row === undefined) throw new Error('The answers were not saved.');
    await recordTimeline(tx, { companyId: invite.companyId, customerId: invite.customerId, subjectType: 'survey', subjectId: invite.id, kind: 'survey.answered', summary: `Answered the survey “${tpl?.name ?? ''}”${read.value.scorePercent === null ? '' : `: ${String(read.value.scorePercent)}%`}`, actorId: 'customer', source: 'survey' });
    return row.id;
  });
  if (done === null) return { ok: false, reason: 'answered' };
  return { ok: true, responseId: done, alert: isAlert(read.value.scorePercent, tpl?.alertAtOrBelowPercent ?? null), templateId: invite.templateId, caseId: invite.caseId, customerId: invite.customerId };
}

/** A poor answer opens a case about it, in the type the company calls Feedback when it has one, otherwise the first it uses. */
export async function openAlertCase(db: DrizzleDb, assign: AssignNumber, companyId: string, responseId: string): Promise<{ caseId: string } | null> {
  const [r] = await db.select().from(crmSurveyResponses).where(and(eq(crmSurveyResponses.id, responseId), eq(crmSurveyResponses.companyId, companyId))).limit(1);
  if (r?.customerId == null) return null;
  const types = (await listCaseTypes(db, companyId)).filter((t) => t.isActive);
  const type = types.find((t) => t.name.toLowerCase() === 'feedback') ?? types[0];
  if (type === undefined) return null;
  const [tpl] = await db.select({ name: crmSurveyTemplates.name }).from(crmSurveyTemplates).where(eq(crmSurveyTemplates.id, r.templateId)).limit(1);
  const made = await createCase(db, assign, companyId, 'system', { customerId: r.customerId, contactId: null, subject: `Low score on “${tpl?.name ?? 'a survey'}”: ${String(r.scorePercent ?? 0)}%`, description: r.comment, typeId: type.id, priorityId: null, queueId: null, channel: 'system', orderId: null, productId: null, takeIt: false });
  return { caseId: made.id };
}

// ── What staff fill in ────────────────────────────────────────────────────

/** A staff member's answers about a customer or a lead. The questions are copied as they are now; the pass mark is applied and kept with the answers. */
export async function recordAssessment(db: DrizzleDb, companyId: string, actorId: string, input: { templateId: string; customerId: string | null; leadId: string | null; answers: unknown; offline?: { key: string; clientTime: Date | null } }): Promise<{ responseId: string; scorePercent: number | null; passed: boolean | null; repeated?: boolean }> {
  if (input.offline !== undefined) {
    const [seen] = await db.select({ id: crmSurveyResponses.id, scorePercent: crmSurveyResponses.scorePercent, passed: crmSurveyResponses.passed }).from(crmSurveyResponses).where(and(eq(crmSurveyResponses.companyId, companyId), eq(crmSurveyResponses.answeredBy, actorId), eq(crmSurveyResponses.clientKey, input.offline.key))).limit(1);
    if (seen !== undefined) return { responseId: seen.id, scorePercent: seen.scorePercent, passed: seen.passed, repeated: true };
  }
  const [tpl] = (await listTemplates(db, companyId, { kind: 'assessment', active: true })).filter((t) => t.id === input.templateId);
  if (tpl === undefined) throw new CrmError('That assessment is not in use.', 'NOT_FOUND');
  if ((input.customerId === null) === (input.leadId === null)) throw new CrmError('Say whether it is about a customer or a lead.', 'INVALID');
  if (input.customerId !== null) {
    const [c] = await db.select({ id: customers.id }).from(customers).where(and(eq(customers.id, input.customerId), eq(customers.companyId, companyId))).limit(1);
    if (c === undefined) throw new CrmError('That customer could not be found.', 'NOT_FOUND');
  } else {
    const { crmLeads } = await import('@/server/db/drizzle/schema');
    const [l] = await db.select({ id: crmLeads.id }).from(crmLeads).where(and(eq(crmLeads.id, input.leadId ?? ''), eq(crmLeads.companyId, companyId))).limit(1);
    if (l === undefined) throw new CrmError('That lead could not be found.', 'NOT_FOUND');
  }
  const copy = copyOf(tpl.questions);
  const read = readAnswers(copy, input.answers);
  if (!read.ok) throw new CrmError(read.error, 'INVALID');
  const passed = isPassed(read.value.scorePercent, tpl.passPercent);
  return await db.transaction(async (tx) => {
    const [row] = await tx.insert(crmSurveyResponses).values({ companyId, templateId: tpl.id, customerId: input.customerId, leadId: input.leadId, respondent: 'staff', answeredBy: actorId, questions: copy, answers: read.value.answers, kind: 'assessment', scorePercent: read.value.scorePercent, passed, nps: read.value.nps, comment: read.value.comment, ...(input.offline === undefined ? {} : { clientKey: input.offline.key, clientTime: input.offline.clientTime, receivedOffline: true }) }).returning({ id: crmSurveyResponses.id });
    if (row === undefined) throw new Error('The assessment was not saved.');
    if (input.customerId !== null) await recordTimeline(tx, { companyId, customerId: input.customerId, subjectType: 'survey', subjectId: row.id, kind: 'assessment.recorded', summary: `Assessment “${tpl.name}”${read.value.scorePercent === null ? '' : `: ${String(read.value.scorePercent)}%`}${passedWords(passed)}`, actorId });
    return { responseId: row.id, scorePercent: read.value.scorePercent, passed };
  });
}

export interface OfflineAssessment {
  key: string;
  templateId: string;
  customerId: string | null;
  leadId: string | null;
  answers: unknown;
  clientTime: string | null;
}

export type OfflineResult = { key: string; ok: true; responseId: string; scorePercent: number | null; passed: boolean | null; repeated: boolean } | { key: string; ok: false; error: string };

/** The most assessments brought in by one request; a phone sends more in further requests. */
export const MAX_OFFLINE_BATCH = 200;

/**
 * Assessments filled in with no signal, brought in. Each is a claim and is checked again from the start: the template must still be in use,
 * the customer or lead must be the company's, the answers are read and scored here, and the phone's time is kept beside the record and
 * never used to order anything. Bringing one in twice makes one record (the phone's key). Each item answers for itself, so one fault
 * never loses the others.
 */
export async function recordOfflineAssessments(db: DrizzleDb, companyId: string, actorId: string, items: readonly OfflineAssessment[]): Promise<OfflineResult[]> {
  if (items.length > MAX_OFFLINE_BATCH) throw new CrmError(`Send at most ${String(MAX_OFFLINE_BATCH)} at a time.`, 'INVALID');
  const out: OfflineResult[] = [];
  for (const item of items) {
    try {
      if (!/^[A-Za-z0-9_-]{8,64}$/.test(item.key)) throw new CrmError('This one has no valid key from the phone.', 'INVALID');
      const when = item.clientTime === null ? null : new Date(item.clientTime);
      const ask = { templateId: item.templateId, customerId: item.customerId, leadId: item.leadId, answers: item.answers, offline: { key: item.key, clientTime: when === null || Number.isNaN(when.getTime()) ? null : when } };
      // Two requests carrying the same key at once: the second meets the first's record and answers with it.
      const done = await recordAssessment(db, companyId, actorId, ask).catch(async (error: unknown) => {
        if ((error as { cause?: { code?: string } }).cause?.code === '23505') return await recordAssessment(db, companyId, actorId, ask);
        throw error;
      });
      out.push({ key: item.key, ok: true, responseId: done.responseId, scorePercent: done.scorePercent, passed: done.passed, repeated: done.repeated === true });
    } catch (error) {
      if (!(error instanceof CrmError)) throw error;
      out.push({ key: item.key, ok: false, error: error.message });
    }
  }
  return out;
}

// ── Reading the results ───────────────────────────────────────────────────

export interface ResponseRow {
  id: string;
  templateName: string;
  kind: SurveyKind;
  respondent: 'customer' | 'staff';
  customerId: string | null;
  customerName: string | null;
  scorePercent: number | null;
  passed: boolean | null;
  nps: number | null;
  comment: string | null;
  createdAt: string;
}

export interface ResponseFilter {
  templateId: string;
  kind: '' | SurveyKind;
  customerId: string;
  low: boolean;
  /** Words looked for in what the customer said and in the customer's name. */
  query: string;
}

function conditions(companyId: string, f: ResponseFilter): SQL[] {
  const c: SQL[] = [eq(crmSurveyResponses.companyId, companyId)];
  if (f.templateId !== '') c.push(eq(crmSurveyResponses.templateId, f.templateId));
  if (f.kind !== '') c.push(eq(crmSurveyResponses.kind, f.kind));
  if (f.customerId !== '') c.push(eq(crmSurveyResponses.customerId, f.customerId));
  if (f.query !== '') c.push(sql`(${crmSurveyResponses.comment} ILIKE ${`%${escapeLike(f.query)}%`} OR EXISTS (SELECT 1 FROM customers cu WHERE cu.id = ${crmSurveyResponses.customerId} AND cu.name ILIKE ${`%${escapeLike(f.query)}%`}))`);
  if (f.low) c.push(sql`${crmSurveyResponses.scorePercent} IS NOT NULL AND ${crmSurveyResponses.scorePercent} <= coalesce((SELECT t.alert_at_or_below_percent FROM crm_survey_templates t WHERE t.id = ${crmSurveyResponses.templateId}), -1)`);
  return c;
}

export async function listResponses(db: DrizzleDb, companyId: string, f: ResponseFilter, cursor: string | null): Promise<{ rows: ResponseRow[]; next: string | null }> {
  const after = cursor === null ? null : decodeCursor(cursor);
  const keyset = after === null ? [] : [sql`(${crmSurveyResponses.createdAt}, ${crmSurveyResponses.id}) < (${after.k}::timestamptz, ${after.id}::uuid)`];
  const found = await db
    .select({ r: crmSurveyResponses, templateName: crmSurveyTemplates.name, customerName: customers.name, k: sql<string>`${crmSurveyResponses.createdAt}::text` })
    .from(crmSurveyResponses)
    .innerJoin(crmSurveyTemplates, eq(crmSurveyTemplates.id, crmSurveyResponses.templateId))
    .leftJoin(customers, eq(customers.id, crmSurveyResponses.customerId))
    .where(and(...conditions(companyId, f), ...keyset))
    .orderBy(desc(crmSurveyResponses.createdAt), desc(crmSurveyResponses.id))
    .limit(PAGE + 1);
  const page = found.slice(0, PAGE);
  const last = page.at(-1);
  return {
    rows: page.map(({ r, templateName, customerName }): ResponseRow => ({ id: r.id, templateName, kind: r.kind as SurveyKind, respondent: r.respondent as 'customer' | 'staff', customerId: r.customerId, customerName, scorePercent: r.scorePercent, passed: r.passed, nps: r.nps, comment: r.comment, createdAt: r.createdAt.toISOString() })),
    next: found.length > PAGE && last !== undefined ? encodeCursor({ k: last.k, id: last.r.id }) : null,
  };
}

export interface ResponseTotals {
  count: number;
  averageScore: number | null;
  nps: number | null;
  lowScores: number;
  /** Surveys answered as a share of surveys sent, over everything matched by the template and customer filters. */
  answeredShare: number | null;
}

/** Figures over everything the filters match. The net promoter figure and the average are over all of it, not the page. */
export async function responseTotals(db: DrizzleDb, companyId: string, f: ResponseFilter): Promise<ResponseTotals> {
  const [row] = await db
    .select({
      count: sql<number>`count(*)::int`,
      average: sql<string | null>`avg(${crmSurveyResponses.scorePercent})`,
      low: sql<number>`count(*) FILTER (WHERE ${crmSurveyResponses.scorePercent} IS NOT NULL AND ${crmSurveyResponses.scorePercent} <= coalesce((SELECT t.alert_at_or_below_percent FROM crm_survey_templates t WHERE t.id = ${crmSurveyResponses.templateId}), -1))::int`,
    })
    .from(crmSurveyResponses)
    .where(and(...conditions(companyId, f)));
  const npsRows = await db.select({ nps: crmSurveyResponses.nps }).from(crmSurveyResponses).where(and(...conditions(companyId, f), sql`${crmSurveyResponses.nps} IS NOT NULL`)).limit(100_000);
  const invites: SQL[] = [eq(crmSurveyInvites.companyId, companyId), sql`${crmSurveyInvites.status} <> 'failed'`];
  if (f.templateId !== '') invites.push(eq(crmSurveyInvites.templateId, f.templateId));
  if (f.customerId !== '') invites.push(eq(crmSurveyInvites.customerId, f.customerId));
  const [sent] = await db.select({ sent: sql<number>`count(*)::int`, answered: sql<number>`count(*) FILTER (WHERE ${crmSurveyInvites.status} = 'answered')::int` }).from(crmSurveyInvites).where(and(...invites));
  return { count: row?.count ?? 0, averageScore: row?.average == null ? null : Math.round(Number(row.average)), nps: netPromoter(npsRows.map((n) => n.nps ?? 0)), lowScores: row?.low ?? 0, answeredShare: sent === undefined || sent.sent === 0 ? null : Math.round((sent.answered * 100) / sent.sent) };
}
