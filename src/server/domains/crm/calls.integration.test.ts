import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { has } from '@/lib/values';
import type * as mod_server_db_drizzle_client from '@/server/db/drizzle/client';
import type * as mod_server_db_drizzle_schema from '@/server/db/drizzle/schema';
import type * as mod_server_di_container from '@/server/di/container';

vi.mock('@/auth', () => ({ auth: () => Promise.resolve(null) }));

/** The call log and assessments brought in from a phone, against a real database. TEST_DATABASE_URL=postgres://... pnpm test */
const url = process.env.TEST_DATABASE_URL;
if (has(url)) process.env.DATABASE_URL = url;

describe.skipIf(!has(url))('CRM calls and offline assessments (database)', () => {
  let db: typeof mod_server_db_drizzle_client.drizzleDb;
  let schema: typeof mod_server_db_drizzle_schema;
  let c: ReturnType<typeof mod_server_di_container.getContainer>;
  let co: string;
  let rival: string;
  const tag = () => randomUUID().slice(0, 8);
  const company = async (): Promise<string> => {
    const [row] = await db.insert(schema.companySettings).values({ legalName: `Cl ${tag()}`, tradingName: 'Cl', email: 'cl@example.test', phone: '+254700000000', streetAddress: 'Test Road', city: 'Nairobi', countyOrState: 'Nairobi', postalCode: '00100' } as never).returning();
    return row?.id ?? '';
  };
  const customer = async (companyOf = co) => {
    const [row] = await db.insert(schema.customers).values({ companyId: companyOf, number: `CL-${tag()}`, name: `Caller ${tag()}`, accountType: 'cash' }).returning();
    return row?.id ?? '';
  };
  const call = async (over: Record<string, unknown>) => {
    const { readCall } = await import('@/lib/crm-calls');
    const read = readCall({ direction: 'out', result: 'reached', startedAt: new Date(Date.now() - 600_000).toISOString(), durationMinutes: 5, summary: 'Asked about prices.', ...over }, new Date());
    if (!read.ok) throw new Error(read.error);
    return read.value;
  };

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

  it('logs a call against a customer of this company, writes it to their history, and refuses another company’s customer, contact or case', async () => {
    const k = await import('./calls');
    const { customerTimeline } = await import('./timeline');
    const who = await customer();
    const [ct] = await db.insert(schema.crmContacts).values({ companyId: co, customerId: who, name: 'Njeri', phone: '+254711000111', createdBy: 'u1' } as never).returning();
    const id = await k.logCall(db, co, 'u1', await call({ customerId: who, contactId: ct?.id, number: '+254711000111' }));
    const list = await k.listCalls(db, co, { query: '', direction: '', result: '', customerId: who }, null);
    expect(list.rows).toHaveLength(1);
    expect(list.rows[0]).toMatchObject({ id, contactName: 'Njeri', result: 'reached', durationSeconds: 300 });
    expect((await customerTimeline(db, co, who)).rows.some((r) => r.kind === 'call.logged')).toBe(true);
    const other = await customer(rival);
    await expect(k.logCall(db, co, 'u1', await call({ customerId: other }))).rejects.toThrow(/customer could not be found/);
    const stranger = await customer();
    await expect(k.logCall(db, co, 'u1', await call({ customerId: stranger, contactId: ct?.id }))).rejects.toThrow(/not one of this customer/);
    await expect(k.logCall(db, co, 'u1', await call({ customerId: who, caseId: randomUUID() }))).rejects.toThrow(/case could not be found/);
    await expect(k.logCall(db, co, 'u1', await call({ customerId: '', leadId: randomUUID() }))).rejects.toThrow(/lead could not be found/);
    expect((await k.listCalls(db, rival, { query: '', direction: '', result: '', customerId: who }, null)).rows).toEqual([]);
  });

  it('never changes or removes a call that was logged', async () => {
    const k = await import('./calls');
    const who = await customer();
    const id = await k.logCall(db, co, 'u1', await call({ customerId: who }));
    await expect(db.update(schema.crmCalls).set({ summary: 'changed' }).where(eq(schema.crmCalls.id, id))).rejects.toMatchObject({ cause: { message: expect.stringMatching(/append-only/) as unknown } });
    await expect(db.delete(schema.crmCalls).where(eq(schema.crmCalls.id, id))).rejects.toBeTruthy();
    await expect(db.insert(schema.crmCalls).values({ companyId: co, customerId: who, leadId: null, direction: 'out', result: 'reached', startedAt: new Date(), durationSeconds: 100000, loggedBy: 'u' })).rejects.toBeTruthy();
    await expect(db.insert(schema.crmCalls).values({ companyId: co, customerId: null, leadId: null, direction: 'out', result: 'reached', startedAt: new Date(), loggedBy: 'u' })).rejects.toBeTruthy();
  });

  it('lists newest first, filters, searches and totals the minutes of the whole filtered set', async () => {
    const k = await import('./calls');
    const who = await customer();
    for (let n = 0; n < 32; n += 1) await k.logCall(db, co, 'u1', await call({ customerId: who, startedAt: new Date(Date.now() - (n + 1) * 60_000).toISOString(), result: n % 4 === 0 ? 'no_answer' : 'reached', durationMinutes: 2, summary: `Call number ${String(n)}` }));
    const f = { query: '', direction: '' as const, result: '' as const, customerId: who };
    const first = await k.listCalls(db, co, f, null);
    expect(first.rows).toHaveLength(30);
    expect(first.rows[0]?.summary).toBe('Call number 0');
    expect((await k.listCalls(db, co, f, first.next)).rows).toHaveLength(2);
    expect(await k.callTotals(db, co, f)).toEqual({ count: 32, reached: 24, minutes: 64 });
    expect((await k.listCalls(db, co, { ...f, result: 'no_answer' }, null)).rows).toHaveLength(8);
    expect((await k.listCalls(db, co, { ...f, query: 'Call number 17' }, null)).rows).toHaveLength(1);
  });

  describe('assessments brought in from a phone', () => {
    const template = async () => {
      const s = await import('./surveys');
      const { readTemplate } = await import('@/lib/crm-surveys');
      const read = readTemplate({ kind: 'assessment', name: `Site visit ${tag()}`, intro: 'Check the site.', passPercent: 50, questions: [{ text: 'Is the shelf clean?', type: 'yes_no', required: true, weight: 2, options: [] }, { text: 'Notes', type: 'text', required: false, weight: 0, options: [] }] });
      if (!read.ok) throw new Error(read.error);
      const id = await s.saveTemplate(db, co, null, read.value, undefined);
      const [t] = await s.listTemplates(db, co, { kind: 'assessment' }).then((all) => all.filter((x) => x.id === id));
      return { id, questions: t?.questions ?? [] };
    };

    it('takes each item on its own: scores it again here, keeps the phone’s time beside it, and a repeat makes one record', async () => {
      const s = await import('./surveys');
      const who = await customer();
      const t = await template();
      const yes = t.questions[0]?.id ?? '';
      const key = `phone-${tag()}-1`;
      const item = { key, templateId: t.id, customerId: who, leadId: null, answers: { [yes]: 'yes' }, clientTime: '2027-03-01T08:00:00Z' };
      const bad = { key: `phone-${tag()}-2`, templateId: t.id, customerId: randomUUID(), leadId: null, answers: { [yes]: 'yes' }, clientTime: null };
      const empty = { key: `phone-${tag()}-3`, templateId: t.id, customerId: who, leadId: null, answers: {}, clientTime: null };
      const nokey = { key: 'x', templateId: t.id, customerId: who, leadId: null, answers: { [yes]: 'yes' }, clientTime: null };
      const out = await s.recordOfflineAssessments(db, co, 'u1', [item, bad, empty, nokey]);
      expect(out.map((o) => o.ok)).toEqual([true, false, false, false]);
      expect(out[0]).toMatchObject({ ok: true, scorePercent: 100, passed: true, repeated: false });
      expect(out[1]).toMatchObject({ ok: false, error: expect.stringMatching(/customer could not be found/) as unknown });
      const again = await s.recordOfflineAssessments(db, co, 'u1', [item, item]);
      expect(again.map((o) => (o.ok ? o.repeated : null))).toEqual([true, true]);
      const rows = await db.select().from(schema.crmSurveyResponses).where(eq(schema.crmSurveyResponses.clientKey, key));
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ receivedOffline: true, kind: 'assessment', respondent: 'staff', scorePercent: 100 });
      expect(rows[0]?.clientTime?.toISOString()).toBe('2027-03-01T08:00:00.000Z');
      expect(rows[0]?.createdAt.getTime()).toBeGreaterThan(Date.now() - 60_000);
    });

    it('does not trust the phone’s score or a retired template, keeps another person’s key apart, and limits one request', async () => {
      const s = await import('./surveys');
      const who = await customer();
      const t = await template();
      const yes = t.questions[0]?.id ?? '';
      const no = await s.recordOfflineAssessments(db, co, 'u1', [{ key: `phone-${tag()}-9`, templateId: t.id, customerId: who, leadId: null, answers: { [yes]: 'no', score: 100, scorePercent: 100 }, clientTime: null }]);
      expect(no[0]).toMatchObject({ ok: true, scorePercent: 0, passed: false });
      const key = `phone-${tag()}-8`;
      const mine = { key, templateId: t.id, customerId: who, leadId: null, answers: { [yes]: 'yes' }, clientTime: null };
      await s.recordOfflineAssessments(db, co, 'u1', [mine]);
      expect((await s.recordOfflineAssessments(db, co, 'u2', [mine]))[0]).toMatchObject({ ok: true, repeated: false });
      await s.setTemplateActive(db, co, t.id, false);
      expect((await s.recordOfflineAssessments(db, co, 'u1', [{ ...mine, key: `phone-${tag()}-7` }]))[0]).toMatchObject({ ok: false, error: expect.stringMatching(/not in use/) as unknown });
      expect((await s.recordOfflineAssessments(db, rival, 'u1', [{ ...mine, key: `phone-${tag()}-6` }]))[0]?.ok).toBe(false);
      await expect(s.recordOfflineAssessments(db, co, 'u1', Array.from({ length: 201 }, (_, n) => ({ ...mine, key: `phone-limit-${String(n).padStart(4, '0')}` })))).rejects.toThrow(/at most 200/);
    });
  });
});
