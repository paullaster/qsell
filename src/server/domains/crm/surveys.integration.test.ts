import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { has } from '@/lib/values';
import type * as mod_server_db_drizzle_client from '@/server/db/drizzle/client';
import type * as mod_server_db_drizzle_schema from '@/server/db/drizzle/schema';
import type * as mod_server_di_container from '@/server/di/container';

vi.mock('@/auth', () => ({ auth: () => Promise.resolve(null) }));

/** Surveys and assessments against a real database, in companies of their own. TEST_DATABASE_URL=postgres://... pnpm test */
const url = process.env.TEST_DATABASE_URL;
if (has(url)) process.env.DATABASE_URL = url;

describe.skipIf(!has(url))('CRM surveys and assessments (database)', () => {
  let db: typeof mod_server_db_drizzle_client.drizzleDb;
  let schema: typeof mod_server_db_drizzle_schema;
  let c: ReturnType<typeof mod_server_di_container.getContainer>;
  let co: string;
  let rival: string;
  const tag = () => randomUUID().slice(0, 8);
  const BASE = 'https://shop.example';
  const sms: string[] = [];
  const mails: { to: string; name: string; link: string }[] = [];
  let failSend = false;
  const senders = {
    sms: (to: string, text: string) => {
      if (failSend) return Promise.reject(new Error('boom'));
      sms.push(`${to} ${text}`);
      return Promise.resolve({});
    },
    email: (to: string, name: string, _intro: string, link: string) => {
      mails.push({ to, name, link });
      return Promise.resolve({});
    },
  };
  const company = async (): Promise<string> => {
    const [row] = await db.insert(schema.companySettings).values({ legalName: `Sv ${tag()}`, tradingName: 'Sv', email: 'sv@example.test', phone: '+254700000000', streetAddress: 'Test Road', city: 'Nairobi', countyOrState: 'Nairobi', postalCode: '00100' } as never).returning();
    return row?.id ?? '';
  };
  const customer = async (over: Record<string, unknown> = {}, companyOf = co): Promise<string> => {
    const [row] = await db.insert(schema.customers).values({ companyId: companyOf, number: `SV-${tag()}`, name: `Survey customer ${tag()}`, accountType: 'cash', phone: `+2547${String(Math.floor(10000000 + Math.random() * 89999999))}`, email: `sv-${tag()}@shop.co.ke`, ...over }).returning();
    return row?.id ?? '';
  };
  const grant = async (customerId: string, channel: 'sms' | 'email') => await db.insert(schema.crmConsents).values({ companyId: co, customerId, channel, status: 'granted', source: 'in_person', evidence: 'Said yes', recordedBy: 'u1' });
  const questions = [
    { text: 'How satisfied are you?', type: 'rating', required: true, weight: 3, options: [] },
    { text: 'Would you recommend us?', type: 'nps', required: false, weight: 1, options: [] },
    { text: 'Anything to add?', type: 'text', required: false, weight: 0, options: [] },
  ];
  const template = async (over: Record<string, unknown> = {}) => {
    const s = await import('./surveys');
    const { readTemplate } = await import('@/lib/crm-surveys');
    const read = readTemplate({ kind: 'survey', name: `After a case ${tag()}`, intro: 'We would like to know how we did.', invitationText: 'How did we do? {link}', alertAtOrBelowPercent: 40, linkDays: 14, questions, ...over });
    if (!read.ok) throw new Error(read.error);
    const id = await s.saveTemplate(db, co, null, read.value, undefined);
    return { id, ...read.value };
  };
  const inviteOf = async (url: string) => (await import('node:crypto')).createHash('sha256').update(url.split('/survey/')[1] ?? '').digest('hex');

  beforeAll(async () => {
    process.env.DATA_ENCRYPTION_KEY ??= Buffer.alloc(32, 7).toString('base64');
    c = (await import('@/server/di/container')).getContainer();
    db = (await import('@/server/db/drizzle/client')).drizzleDb;
    schema = await import('@/server/db/drizzle/schema');
    await c.companySettings.ensureSeeded();
    co = await company();
    rival = await company();
  });
  afterAll(async () => {
    for (const id of [co, rival]) await db.delete(schema.companySettings).where(eq(schema.companySettings.id, id)).catch(() => undefined);
  });

  it('saves a set of questions, replaces its questions on a change, keeps names apart, and refuses to turn a survey into an assessment', async () => {
    const s = await import('./surveys');
    const { readTemplate } = await import('@/lib/crm-surveys');
    const t = await template({ name: `Keep ${tag()}` });
    const listed = (await s.listTemplates(db, co)).find((x) => x.id === t.id);
    expect(listed?.questions.map((q) => q.type)).toEqual(['rating', 'nps', 'text']);
    expect(listed?.questions[2]?.weight).toBe(0);
    const again = readTemplate({ kind: 'survey', name: t.name, invitationText: 'Tell us: {link}', questions: [{ text: 'Only one now', type: 'yes_no' }] });
    if (!again.ok) throw new Error(again.error);
    await s.saveTemplate(db, co, t.id, again.value, listed?.version);
    expect((await s.listTemplates(db, co)).find((x) => x.id === t.id)?.questions.map((q) => q.text)).toEqual(['Only one now']);
    await expect(s.saveTemplate(db, co, t.id, again.value, listed?.version)).rejects.toThrow(/Someone else/);
    await expect(s.saveTemplate(db, co, null, again.value, undefined)).rejects.toThrow(/already a set of questions/);
    const asAssessment = readTemplate({ kind: 'assessment', name: t.name, questions: [{ text: 'x', type: 'yes_no' }] });
    if (!asAssessment.ok) throw new Error(asAssessment.error);
    await expect(s.saveTemplate(db, co, t.id, asAssessment.value, undefined)).rejects.toThrow(/cannot become an assessment/);
    await expect(s.saveTemplate(db, rival, t.id, again.value, undefined)).rejects.toThrow(/could not be found/);
  });

  it('hands over a link for someone to give, copies the questions into the invitation, and keeps only a fingerprint of the secret', async () => {
    const s = await import('./surveys');
    const t = await template();
    const cid = await customer();
    const sent = await s.sendSurvey(db, senders, null, co, 'u1', { templateId: t.id, customerId: cid, contactId: null, caseId: null, channel: 'link' });
    expect(sent.status).toBe('sent');
    expect(sent.url).toContain('/survey/');
    const [inv] = await db.select().from(schema.crmSurveyInvites).where(eq(schema.crmSurveyInvites.id, sent.inviteId));
    expect(inv?.secretHash).toBe(await inviteOf(sent.url));
    expect(JSON.stringify(inv)).not.toContain(sent.url.split('/survey/')[1] ?? 'x');
    expect(inv?.questions).toHaveLength(3);
    expect(inv?.expiresAt).not.toBeNull();
  });

  it('sends a text or an email only to a customer who agreed, outside quiet hours, to an address on record, and says why when not', async () => {
    const s = await import('./surveys');
    const t = await template();
    const cid = await customer();
    const input = (channel: 'sms' | 'email') => ({ templateId: t.id, customerId: cid, contactId: null, caseId: null, channel });
    await expect(s.sendSurvey(db, senders, null, co, 'u1', input('sms'))).rejects.toThrow(/public web address/);
    await expect(s.sendSurvey(db, senders, BASE, co, 'u1', input('sms'))).rejects.toThrow(/has not agreed to text messages/);
    await grant(cid, 'sms');
    const out = await s.sendSurvey(db, senders, BASE, co, 'u1', input('sms'));
    expect(out.status).toBe('sent');
    expect(sms.at(-1)).toMatch(/^\+254\d+ How did we do\? https:\/\/shop\.example\/survey\//);
    await db.insert(schema.crmSettings).values({ companyId: co, recordScope: 'own', quietFrom: '21:00', quietTo: '07:00', updatedBy: 'x' }).onConflictDoUpdate({ target: schema.crmSettings.companyId, set: { quietFrom: '21:00', quietTo: '07:00' } });
    await expect(s.sendSurvey(db, senders, BASE, co, 'u1', input('sms'), new Date(), '23:30')).rejects.toThrow(/quiet hours/);
    await db.delete(schema.crmSettings).where(eq(schema.crmSettings.companyId, co));
    await db.insert(schema.crmConversations).values({ companyId: co, channel: 'sms', address: `+2547${String(Math.floor(10000000 + Math.random() * 89999999))}`, customerId: cid, optedOutAt: new Date() });
    await expect(s.sendSurvey(db, senders, BASE, co, 'u1', input('sms'))).rejects.toThrow(/asked for no more messages/);
    const noAddress = await customer({ phone: null, email: null });
    await expect(s.sendSurvey(db, senders, BASE, co, 'u1', { ...input('email'), customerId: noAddress })).rejects.toThrow(/no email address on record/);
    await grant(cid, 'email');
    await s.sendSurvey(db, senders, BASE, co, 'u1', input('email'));
    expect(mails.at(-1)?.link).toMatch(/^https:\/\/shop\.example\/survey\//);
    await expect(s.sendSurvey(db, senders, BASE, co, 'u1', { ...input('sms'), customerId: await customer({}, rival) })).rejects.toThrow(/customer could not be found/);
  });

  it('records a failed send as failed with words, and refuses a contact or case of another customer', async () => {
    const s = await import('./surveys');
    const t = await template();
    const cid = await customer();
    await grant(cid, 'sms');
    failSend = true;
    const out = await s.sendSurvey(db, senders, BASE, co, 'u1', { templateId: t.id, customerId: cid, contactId: null, caseId: null, channel: 'sms' });
    failSend = false;
    expect(out).toMatchObject({ status: 'failed', error: 'The survey could not be sent. Try again in a moment.' });
    const { createContact } = await import('./contacts');
    const stranger = await createContact(db, co, 'u1', { customerId: await customer(), name: 'Stranger', jobTitle: null, email: null, phone: '+254711000222', preferredChannel: null, notes: null });
    await expect(s.sendSurvey(db, senders, BASE, co, 'u1', { templateId: t.id, customerId: cid, contactId: stranger.id, caseId: null, channel: 'link' })).rejects.toThrow(/does not belong/);
    await expect(s.sendSurvey(db, senders, BASE, co, 'u1', { templateId: t.id, customerId: cid, contactId: null, caseId: randomUUID(), channel: 'link' })).rejects.toThrow(/not this customer/);
  });

  it('shows the customer the questions without their points, and says plainly when a link is unknown, answered or old', async () => {
    const s = await import('./surveys');
    const { readTemplate } = await import('@/lib/crm-surveys');
    const t = await template({ name: `Points ${tag()}`, questions: [{ text: 'Rate us', type: 'rating', required: true, weight: 5 }, { text: 'Which?', type: 'choice', options: [{ label: 'Great', score: 100 }, { label: 'Poor', score: 0 }], weight: 2 }] });
    expect(readTemplate({ kind: 'survey', name: 'x', questions: [{ text: 'q', type: 'rating' }] }).ok).toBe(true);
    const sent = await s.sendSurvey(db, senders, null, co, 'u1', { templateId: t.id, customerId: await customer(), contactId: null, caseId: null, channel: 'link' });
    const secret = sent.url.split('/survey/')[1] ?? '';
    const opened = await s.openSurvey(db, secret);
    expect(opened.ok && opened.survey.questions.map((q) => q.options)).toEqual([[], ['Great', 'Poor']]);
    expect(JSON.stringify(opened)).not.toMatch(/weight|score/);
    expect(await s.openSurvey(db, 'short')).toEqual({ ok: false, reason: 'unknown' });
    expect(await s.openSurvey(db, 'x'.repeat(30))).toEqual({ ok: false, reason: 'unknown' });
    expect(await s.openSurvey(db, secret, new Date(Date.now() + 20 * 86_400_000))).toEqual({ ok: false, reason: 'expired' });
    await s.answerSurvey(db, secret, { [(await db.select().from(schema.crmSurveyInvites).where(eq(schema.crmSurveyInvites.id, sent.inviteId)))[0]?.questions[0]?.id ?? '']: 4 });
    expect(await s.openSurvey(db, secret)).toEqual({ ok: false, reason: 'answered' });
  });

  it('checks the answers against the questions that were sent, keeps them once, and a change to the set later does not alter what was asked', async () => {
    const s = await import('./surveys');
    const { readTemplate } = await import('@/lib/crm-surveys');
    const t = await template();
    const sent = await s.sendSurvey(db, senders, null, co, 'u1', { templateId: t.id, customerId: await customer(), contactId: null, caseId: null, channel: 'link' });
    const secret = sent.url.split('/survey/')[1] ?? '';
    const [inv] = await db.select().from(schema.crmSurveyInvites).where(eq(schema.crmSurveyInvites.id, sent.inviteId));
    const [rating, nps, free] = inv?.questions ?? [];
    // The set is rewritten after sending; the invitation still holds the old questions.
    const changed = readTemplate({ kind: 'survey', name: t.name, invitationText: 'x {link}', questions: [{ text: 'A new question', type: 'yes_no' }] });
    if (!changed.ok) throw new Error(changed.error);
    await s.saveTemplate(db, co, t.id, changed.value, undefined);
    expect(await s.answerSurvey(db, secret, {})).toMatchObject({ ok: false, reason: 'invalid' });
    expect(await s.answerSurvey(db, secret, { [rating?.id ?? '']: 9 })).toMatchObject({ ok: false, reason: 'invalid' });
    const [a, b] = await Promise.all([s.answerSurvey(db, secret, { [rating?.id ?? '']: 5, [nps?.id ?? '']: 10, [free?.id ?? '']: 'Lovely service' }), s.answerSurvey(db, secret, { [rating?.id ?? '']: 1 })]);
    expect([a.ok, b.ok].sort()).toEqual([false, true]);
    const done = a.ok ? a : b;
    expect(done).toMatchObject({ ok: true, alert: false });
    const responses = await db.select().from(schema.crmSurveyResponses).where(eq(schema.crmSurveyResponses.inviteId, sent.inviteId));
    expect(responses).toHaveLength(1);
    expect(responses[0]?.questions).toHaveLength(3);
    await expect(db.update(schema.crmSurveyResponses).set({ scorePercent: 100 }).where(eq(schema.crmSurveyResponses.id, responses[0]?.id ?? ''))).rejects.toMatchObject({ cause: { message: expect.stringMatching(/append-only/) as unknown } });
    const { customerTimeline } = await import('./timeline');
    expect((await customerTimeline(db, co, inv?.customerId ?? '')).rows.map((r) => r.kind)).toEqual(expect.arrayContaining(['survey.sent', 'survey.answered']));
  });

  it('raises an alert only at or below the set’s own level, and opens a case about it for the customer', async () => {
    const s = await import('./surveys');
    const t = await template({ alertAtOrBelowPercent: 40 });
    const cid = await customer();
    const poor = await s.sendSurvey(db, senders, null, co, 'u1', { templateId: t.id, customerId: cid, contactId: null, caseId: null, channel: 'link' });
    const [inv] = await db.select().from(schema.crmSurveyInvites).where(eq(schema.crmSurveyInvites.id, poor.inviteId));
    const done = await s.answerSurvey(db, poor.url.split('/survey/')[1] ?? '', { [inv?.questions[0]?.id ?? '']: 1, [inv?.questions[2]?.id ?? '']: 'Never again' });
    expect(done).toMatchObject({ ok: true, alert: true });
    const { listCaseTypes } = await import('./case-setup');
    await listCaseTypes(db, co);
    const assign = async (tx: unknown, caseId: string) => (await c.numbering.assign('crm_case', { companyId: co, date: '2026-12-28', document: { kind: 'crm_case', id: caseId } }, tx as never)).number;
    const made = await s.openAlertCase(db, assign, co, done.ok ? done.responseId : '');
    const [row] = await db.select().from(schema.crmCases).where(eq(schema.crmCases.id, made?.caseId ?? ''));
    expect(row).toMatchObject({ customerId: cid, channel: 'system', subject: expect.stringContaining('0%') as unknown, description: 'Never again' });
    const fine = await s.sendSurvey(db, senders, null, co, 'u1', { templateId: t.id, customerId: cid, contactId: null, caseId: null, channel: 'link' });
    const [inv2] = await db.select().from(schema.crmSurveyInvites).where(eq(schema.crmSurveyInvites.id, fine.inviteId));
    expect(await s.answerSurvey(db, fine.url.split('/survey/')[1] ?? '', { [inv2?.questions[0]?.id ?? '']: 5 })).toMatchObject({ ok: true, alert: false });
    const none = await template({ alertAtOrBelowPercent: '' });
    const quiet = await s.sendSurvey(db, senders, null, co, 'u1', { templateId: none.id, customerId: cid, contactId: null, caseId: null, channel: 'link' });
    const [inv3] = await db.select().from(schema.crmSurveyInvites).where(eq(schema.crmSurveyInvites.id, quiet.inviteId));
    expect(await s.answerSurvey(db, quiet.url.split('/survey/')[1] ?? '', { [inv3?.questions[0]?.id ?? '']: 1 })).toMatchObject({ ok: true, alert: false });
  });

  it('records an assessment by staff about a customer or a lead, marks the pass, and refuses what is not clear or not in use', async () => {
    const s = await import('./surveys');
    const t = await template({ kind: 'assessment', name: `Visit ${tag()}`, invitationText: '', alertAtOrBelowPercent: '', linkDays: '', passPercent: 70, questions: [{ text: 'Shop is tidy', type: 'yes_no', required: true, weight: 1 }, { text: 'Stock is enough', type: 'choice', options: [{ label: 'Plenty', score: 100 }, { label: 'Low', score: 20 }], weight: 1 }] });
    const [full] = (await s.listTemplates(db, co)).filter((x) => x.id === t.id);
    const [q1, q2] = full?.questions ?? [];
    const cid = await customer();
    const pass = await s.recordAssessment(db, co, 'u1', { templateId: t.id, customerId: cid, leadId: null, answers: { [q1?.id ?? '']: 'yes', [q2?.id ?? '']: 'Plenty' } });
    expect(pass).toMatchObject({ scorePercent: 100, passed: true });
    const fail = await s.recordAssessment(db, co, 'u1', { templateId: t.id, customerId: cid, leadId: null, answers: { [q1?.id ?? '']: 'no', [q2?.id ?? '']: 'Low' } });
    expect(fail).toMatchObject({ scorePercent: 10, passed: false });
    const [lead] = await db.insert(schema.crmLeads).values({ companyId: co, name: 'A lead', phone: '+254711000333', createdBy: 'u' }).returning();
    expect((await s.recordAssessment(db, co, 'u1', { templateId: t.id, customerId: null, leadId: lead?.id ?? '', answers: { [q1?.id ?? '']: 'yes' } })).passed).toBe(true);
    await expect(s.recordAssessment(db, co, 'u1', { templateId: t.id, customerId: cid, leadId: lead?.id ?? '', answers: {} })).rejects.toThrow(/customer or a lead/);
    await expect(s.recordAssessment(db, co, 'u1', { templateId: t.id, customerId: cid, leadId: null, answers: {} })).rejects.toThrow(/Please answer/);
    await expect(s.recordAssessment(db, co, 'u1', { templateId: (await template()).id, customerId: cid, leadId: null, answers: {} })).rejects.toThrow(/not in use/);
    await expect(s.recordAssessment(db, co, 'u1', { templateId: t.id, customerId: await customer({}, rival), leadId: null, answers: { [q1?.id ?? '']: 'yes' } })).rejects.toThrow(/customer could not be found/);
    await s.setTemplateActive(db, co, t.id, false);
    await expect(s.recordAssessment(db, co, 'u1', { templateId: t.id, customerId: cid, leadId: null, answers: { [q1?.id ?? '']: 'yes' } })).rejects.toThrow(/not in use/);
  });

  it('works out the average, the net promoter figure, the answered share and the low scores over everything matched, and pages newest first', async () => {
    const s = await import('./surveys');
    const t = await template({ name: `Figures ${tag()}`, alertAtOrBelowPercent: 40, questions: [{ text: 'Rate', type: 'rating', required: true, weight: 1 }, { text: 'Recommend', type: 'nps', required: true, weight: 1 }] });
    const [full] = (await s.listTemplates(db, co)).filter((x) => x.id === t.id);
    const [rate, nps] = full?.questions ?? [];
    const cid = await customer();
    const answer = async (stars: number, rec: number) => {
      const sent = await s.sendSurvey(db, senders, null, co, 'u1', { templateId: t.id, customerId: cid, contactId: null, caseId: null, channel: 'link' });
      const [inv] = await db.select().from(schema.crmSurveyInvites).where(eq(schema.crmSurveyInvites.id, sent.inviteId));
      return await s.answerSurvey(db, sent.url.split('/survey/')[1] ?? '', { [inv?.questions[0]?.id ?? '']: stars, [inv?.questions[1]?.id ?? '']: rec });
    };
    expect(rate && nps).toBeTruthy();
    await answer(5, 10);
    await answer(5, 9);
    await answer(1, 2);
    await s.sendSurvey(db, senders, null, co, 'u1', { templateId: t.id, customerId: cid, contactId: null, caseId: null, channel: 'link' });
    const f = { templateId: t.id, kind: '' as const, customerId: '', low: false, query: '' };
    const totals = await s.responseTotals(db, co, f);
    expect(totals).toMatchObject({ count: 3, nps: 33, lowScores: 1, answeredShare: 75 });
    expect(totals.averageScore).toBe(68);
    const rows = (await s.listResponses(db, co, f, null)).rows;
    expect(rows).toHaveLength(3);
    expect(rows[0]?.createdAt >= (rows[2]?.createdAt ?? '')).toBe(true);
    expect((await s.listResponses(db, co, { ...f, low: true }, null)).rows).toHaveLength(1);
    expect((await s.responseTotals(db, rival, f)).count).toBe(0);
  });

  it('sends nothing after a resolved case when the case has no contact to reach', async () => {
    const { sendSurveysForResolvedCase } = await import('./survey-actions');
    const cid = await customer();
    const { listCaseTypes, listPriorities, listQueues } = await import('./case-setup');
    const [types, priorities, queues] = await Promise.all([listCaseTypes(db, co), listPriorities(db, co), listQueues(db, co)]);
    const [kase] = await db.insert(schema.crmCases).values({ companyId: co, number: `CAS-${tag()}`, customerId: cid, subject: 'A case', typeId: types[0]?.id ?? '', priorityId: priorities[0]?.id ?? '', queueId: queues[0]?.id ?? '', createdBy: 'u' }).returning();
    expect(await sendSurveysForResolvedCase(co, 'u1', kase?.id ?? '', BASE)).toBe(0);
    expect(await sendSurveysForResolvedCase(co, 'u1', randomUUID(), BASE)).toBe(0);
  });

  it('answers over the public web route: closed links, a plain refusal of bad answers, one answer only', async () => {
    const route = await import('../../../../app/api/survey/[secret]/route');
    const s = await import('./surveys');
    const shop = await c.companySettings.ensureSeeded();
    const make = async () => {
      const { saveTemplate, sendSurvey } = s;
      const { readTemplate } = await import('@/lib/crm-surveys');
      const read = readTemplate({ kind: 'survey', name: `Route ${tag()}`, questions: [{ text: 'Rate', type: 'rating', required: true }] });
      if (!read.ok) throw new Error(read.error);
      const tid = await saveTemplate(db, shop.id, null, read.value, undefined);
      const [card] = await db.insert(schema.customers).values({ companyId: shop.id, number: `RT-${tag()}`, name: 'Route customer', accountType: 'cash' }).returning();
      const sent = await sendSurvey(db, {}, null, shop.id, 'u1', { templateId: tid, customerId: card?.id ?? '', contactId: null, caseId: null, channel: 'link' });
      const [inv] = await db.select().from(schema.crmSurveyInvites).where(eq(schema.crmSurveyInvites.id, sent.inviteId));
      return { secret: sent.url.split('/survey/')[1] ?? '', qid: inv?.questions[0]?.id ?? '' };
    };
    const ctx = (secret: string) => ({ params: Promise.resolve({ secret }) });
    const post = async (secret: string, answers: unknown, ip = `10.1.${String(Math.floor(Math.random() * 250))}.${String(Math.floor(Math.random() * 250))}`) => await route.POST(new Request('http://x/api/survey/x', { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': ip }, body: JSON.stringify({ answers }) }), ctx(secret));
    const { secret, qid } = await make();
    expect((await route.GET(new Request('http://x/api/survey/x', { headers: { 'x-forwarded-for': '10.2.2.2' } }), ctx('not-a-real-link-not-a-real-link'))).status).toBe(404);
    const open = await route.GET(new Request('http://x/api/survey/x', { headers: { 'x-forwarded-for': '10.2.2.3' } }), ctx(secret));
    expect(open.status).toBe(200);
    expect(JSON.stringify(await open.json())).not.toMatch(/weight|score/);
    expect((await post(secret, { [qid]: 9 })).status).toBe(422);
    expect((await post(secret, { [qid]: 4 })).status).toBe(200);
    expect((await post(secret, { [qid]: 4 })).status).toBe(409);
    expect((await post('not-a-real-link-not-a-real-link', { [qid]: 4 })).status).toBe(404);
  });
});
