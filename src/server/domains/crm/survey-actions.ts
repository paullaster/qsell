'use server';

import { eq } from 'drizzle-orm';
import { drizzleDb } from '@/server/db/drizzle/client';
import { crmCases, crmContacts } from '@/server/db/drizzle/schema';
import { canPermission } from '@/server/domains/access-control/guard';
import { getContainer } from '@/server/di/container';
import { composeEmail } from '@/server/domains/email-templates/compose';
import { runSetting } from '@/server/domains/settings/action-runner';
import { SettingsError } from '@/server/domains/settings/errors';
import { SmsSendError } from '@/server/ports/sms';
import { isUuid } from '@/lib/crm';
import { readSend, readTemplate } from '@/lib/crm-surveys';
import { CrmError } from './contacts';
import { SendRefused } from './inbox';
import { listResponses, listTemplates, recordAssessment, recordOfflineAssessments, responseTotals, saveTemplate, sendSurvey, setTemplateActive, type ResponseFilter, type SurveySenders } from './surveys';

const PATHS = ['/admin/crm/feedback', '/admin/settings/crm'];
const obj = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {});
const friendly = (error: unknown): string | null => (error instanceof CrmError ? error.message : null);
async function asked<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof CrmError) throw new SettingsError(error.message, error.code);
    throw error;
  }
}
const idOf = (v: unknown): string => {
  if (!isUuid(v)) throw new SettingsError('That record could not be found.', 'NOT_FOUND');
  return v;
};

/** How a survey's address leaves: a text through the company's default SMS connection, an email in the wording of its editable template. */
export function surveySenders(companyId: string): SurveySenders {
  return {
    sms: async (to, text) => {
      const port = await getContainer().smsAccounts.defaultSender(companyId);
      if (port === null) throw new SendRefused('No SMS provider is set up. Connect one in Settings and Configuration > SMS Providers.');
      try {
        return await port.send({ to, text });
      } catch (error) {
        throw error instanceof SmsSendError ? new SendRefused(error.message) : error;
      }
    },
    email: async (to, name, intro, link) => {
      const composed = await composeEmail({ key: 'crm_survey_invite', vars: { name, intro }, actionUrl: link });
      return await getContainer().email.send({ to, subject: composed.subject, html: composed.html, text: composed.text });
    },
  };
}

const filterOf = (raw: unknown): ResponseFilter => {
  const i = obj(raw);
  return { templateId: isUuid(i.templateId) ? i.templateId : '', kind: i.kind === 'survey' || i.kind === 'assessment' ? i.kind : '', customerId: isUuid(i.customerId) ? i.customerId : '', low: i.low === true, query: typeof i.query === 'string' ? i.query.trim().slice(0, 100) : '' };
};

export async function responseListAction(input: unknown) {
  return await runSetting('crm_surveys:read', async ({ companyId }) => {
    const raw = obj(input);
    const cursor = typeof raw.cursor === 'string' && raw.cursor.length > 0 ? raw.cursor.slice(0, 600) : null;
    const [page, send, assess, templates] = await Promise.all([listResponses(drizzleDb, companyId, filterOf(raw), cursor), canPermission('crm_surveys:send'), canPermission('crm_surveys:assess'), listTemplates(drizzleDb, companyId, { active: true })]);
    return { rows: page.rows, nextCursor: page.next, can: { send, assess }, surveys: templates.filter((t) => t.kind === 'survey').map((t) => ({ id: t.id, name: t.name })), assessments: templates.filter((t) => t.kind === 'assessment').map((t) => ({ id: t.id, name: t.name, intro: t.intro, questions: t.questions.map((q) => ({ id: q.id, text: q.text, type: q.type, required: q.required, options: q.options.map((o) => o.label) })) })) };
  });
}

export async function responseTotalsAction(input: unknown) {
  return await runSetting('crm_surveys:read', async ({ companyId }) => await responseTotals(drizzleDb, companyId, filterOf(obj(input))));
}

export async function sendSurveyAction(input: unknown) {
  return await runSetting('crm_surveys:send', async ({ companyId, userId, company }) => {
    const read = readSend(input);
    if (!read.ok) throw new SettingsError(read.error, 'INVALID');
    return await asked(async () => await sendSurvey(drizzleDb, surveySenders(companyId), company.publicBaseUrl ?? null, companyId, userId, read.value));
  }, { paths: PATHS, friendly });
}

export async function recordAssessmentAction(input: unknown) {
  return await runSetting('crm_surveys:assess', async ({ companyId, userId }) => {
    const raw = obj(input);
    return await asked(async () => await recordAssessment(drizzleDb, companyId, userId, { templateId: idOf(raw.templateId), customerId: isUuid(raw.customerId) ? raw.customerId : null, leadId: isUuid(raw.leadId) ? raw.leadId : null, answers: raw.answers }));
  }, { paths: PATHS, friendly });
}

export async function syncAssessmentsAction(input: unknown) {
  return await runSetting('crm_surveys:assess', async ({ companyId, userId }) => {
    const raw = obj(input);
    const list = Array.isArray(raw.items) ? raw.items : [];
    const items = list.map((entry) => {
      const e = obj(entry);
      return { key: typeof e.key === 'string' ? e.key : '', templateId: isUuid(e.templateId) ? e.templateId : '', customerId: isUuid(e.customerId) ? e.customerId : null, leadId: isUuid(e.leadId) ? e.leadId : null, answers: e.answers, clientTime: typeof e.clientTime === 'string' ? e.clientTime : null };
    });
    return await asked(async () => await recordOfflineAssessments(drizzleDb, companyId, userId, items));
  }, { paths: PATHS, friendly });
}

/** Sends the surveys set to go out when a case is resolved, to the case's contact by the channel they prefer. Whatever goes wrong is logged; resolving the case never waits on it. */
export async function sendSurveysForResolvedCase(companyId: string, userId: string, caseId: string, baseUrl: string | null): Promise<number> {
  try {
    const [kase] = await drizzleDb.select({ customerId: crmCases.customerId, contactId: crmCases.contactId }).from(crmCases).where(eq(crmCases.id, caseId)).limit(1);
    if (kase === undefined) return 0;
    const [contact] = kase.contactId === null ? [] : await drizzleDb.select({ preferred: crmContacts.preferredChannel }).from(crmContacts).where(eq(crmContacts.id, kase.contactId)).limit(1);
    const channel = ({ email: 'email', sms: 'sms', whatsapp: 'sms' } as Record<string, 'email' | 'sms'>)[contact?.preferred ?? ''] ?? null;
    if (channel === null) return 0;
    let sent = 0;
    for (const t of (await listTemplates(drizzleDb, companyId, { kind: 'survey', active: true })).filter((x) => x.sendOnCaseResolved)) {
      try {
        await sendSurvey(drizzleDb, surveySenders(companyId), baseUrl, companyId, userId, { templateId: t.id, customerId: kase.customerId, contactId: kase.contactId, caseId, channel });
        sent += 1;
      } catch (error) {
        // Not agreed to, no number, quiet hours: the survey is simply not sent.
        if (!(error instanceof CrmError)) throw error;
      }
    }
    return sent;
  } catch (error) {
    console.error('[crm] the survey after a resolved case could not be sent', error);
    return 0;
  }
}

// ── The company's sets of questions (CRM settings) ────────────────────────

export async function surveyTemplatesAction() {
  return await runSetting('crm_surveys:manage', async ({ companyId }) => await listTemplates(drizzleDb, companyId));
}

export async function saveSurveyTemplateAction(input: unknown) {
  return await runSetting('crm_surveys:manage', async ({ companyId }) => {
    const raw = obj(input);
    const read = readTemplate(raw);
    if (!read.ok) throw new SettingsError(read.error, 'INVALID');
    return { id: await asked(async () => await saveTemplate(drizzleDb, companyId, isUuid(raw.id) ? raw.id : null, read.value, typeof raw.expectedVersion === 'number' ? raw.expectedVersion : undefined)) };
  }, { paths: PATHS, friendly });
}

export async function setSurveyTemplateActiveAction(input: unknown) {
  return await runSetting('crm_surveys:manage', async ({ companyId }) => {
    const raw = obj(input);
    await asked(async () => await setTemplateActive(drizzleDb, companyId, idOf(raw.id), raw.active === true));
    return { ok: true };
  }, { paths: PATHS, friendly });
}
