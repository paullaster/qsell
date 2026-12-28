import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { has } from '@/lib/values';
import type * as mod_server_db_drizzle_client from '@/server/db/drizzle/client';
import type * as mod_server_db_drizzle_schema from '@/server/db/drizzle/schema';
import type * as mod_server_di_container from '@/server/di/container';

vi.mock('@/auth', () => ({ auth: () => Promise.resolve(null) }));

/** Activities against a real database, in a company of their own. TEST_DATABASE_URL=postgres://... pnpm test */
const url = process.env.TEST_DATABASE_URL;
if (has(url)) process.env.DATABASE_URL = url;

describe.skipIf(!has(url))('CRM activities (database)', () => {
  let db: typeof mod_server_db_drizzle_client.drizzleDb;
  let schema: typeof mod_server_db_drizzle_schema;
  let c: ReturnType<typeof mod_server_di_container.getContainer>;
  let co: string;
  let rival: string;
  let staffId = '';
  let shopperId = '';
  const tag = () => randomUUID().slice(0, 8);
  const ME = randomUUID();
  const clock = { today: '2027-03-10', nowMinute: 600 };
  const me = { userId: ME, wide: false };
  const boss = { userId: randomUUID(), wide: true };
  const base = { kind: 'call', subject: 'Call the buyer', notes: null, ownerId: null, customerId: null, leadId: null, opportunityId: null, caseId: null, dueOn: null, dueMinute: null, durationMinutes: null, repeatEveryDays: null } as const;
  const make = async (over: Record<string, unknown> = {}, actor = { id: ME, canAssign: false }) => {
    const { createActivity } = await import('./activities');
    return await createActivity(db, co, actor, { ...base, subject: `Act ${tag()}`, ...over });
  };
  const row = async (id: string) => (await db.select().from(schema.crmActivities).where(eq(schema.crmActivities.id, id)))[0];
  const customer = async (company = co): Promise<string> => {
    const [r] = await db.insert(schema.customers).values({ companyId: company, number: `AC-${tag()}`, name: `Activity customer ${tag()}`, accountType: 'cash' }).returning();
    return r?.id ?? '';
  };
  const newCompany = async (): Promise<string> => {
    const [r] = await db.insert(schema.companySettings).values({ legalName: `Act ${tag()}`, tradingName: 'Act', email: 'act@example.test', phone: '+254700000000', streetAddress: 'Test Road', city: 'Nairobi', countyOrState: 'Nairobi', postalCode: '00100' } as never).returning();
    return r?.id ?? '';
  };

  beforeAll(async () => {
    process.env.DATA_ENCRYPTION_KEY ??= Buffer.alloc(32, 7).toString('base64');
    c = (await import('@/server/di/container')).getContainer();
    db = (await import('@/server/db/drizzle/client')).drizzleDb;
    schema = await import('@/server/db/drizzle/schema');
    await c.companySettings.ensureSeeded();
    co = await newCompany();
    rival = await newCompany();
    const [staff] = await db.insert(schema.users).values({ email: `staff-${tag()}@example.test`, passwordHash: 'x', name: 'Staff Person', role: 'admin' } as never).returning();
    staffId = staff?.id ?? '';
    const [shopper] = await db.insert(schema.users).values({ email: `shopper-${tag()}@example.test`, passwordHash: 'x', name: 'Shopper', role: 'customer' } as never).returning();
    shopperId = shopper?.id ?? '';
  });
  afterAll(async () => {
    for (const id of [co, rival]) await db.delete(schema.companySettings).where(eq(schema.companySettings.id, id)).catch(() => undefined);
    for (const id of [staffId, shopperId]) await db.delete(schema.users).where(eq(schema.users.id, id)).catch(() => undefined);
  });

  it('makes an activity for oneself, and gives work to others only with the wide right and only to staff', async () => {
    const id = await make();
    expect((await row(id))).toMatchObject({ ownerId: ME, assignedBy: ME, status: 'open' });
    await expect(make({ ownerId: staffId })).rejects.toThrow(/only make activities for yourself/);
    const given = await make({ ownerId: staffId }, { id: boss.userId, canAssign: true });
    expect((await row(given))).toMatchObject({ ownerId: staffId, assignedBy: boss.userId });
    await expect(make({ ownerId: shopperId }, { id: boss.userId, canAssign: true })).rejects.toThrow(/Only staff accounts/);
    await expect(make({ ownerId: 'not-a-person' }, { id: boss.userId, canAssign: true })).rejects.toThrow(/could not be found/);
  });

  it('takes the customer from the lead, deal or case it is about, and refuses another company’s or another customer’s', async () => {
    const cid = await customer();
    const [lead] = await db.insert(schema.crmLeads).values({ companyId: co, name: 'A lead', phone: '+254711000111', createdBy: 'u' }).returning();
    const [kase] = await db.insert(schema.crmCases).values(await caseValues(cid)).returning();
    const forLead = await make({ leadId: lead?.id });
    expect((await row(forLead))?.customerId).toBeNull();
    const forCase = await make({ caseId: kase?.id });
    expect((await row(forCase))?.customerId).toBe(cid);
    await expect(make({ caseId: kase?.id, customerId: await customer() })).rejects.toThrow(/belongs to another customer/);
    await expect(make({ customerId: await customer(rival) })).rejects.toThrow(/customer could not be found/);
    await expect(make({ caseId: randomUUID() })).rejects.toThrow(/case could not be found/);
    await expect(db.insert(schema.crmActivities).values({ companyId: co, kind: 'task', subject: 'two', ownerId: ME, assignedBy: ME, createdBy: ME, leadId: lead?.id, caseId: kase?.id })).rejects.toThrow();
  });

  async function caseValues(customerId: string) {
    const { listCaseTypes, listPriorities, listQueues } = await import('./case-setup');
    const [types, priorities, queues] = await Promise.all([listCaseTypes(db, co), listPriorities(db, co), listQueues(db, co)]);
    return { companyId: co, number: `CAS-${tag()}`, customerId, subject: 'A case', typeId: types[0]?.id ?? '', priorityId: priorities[0]?.id ?? '', queueId: queues[0]?.id ?? '', createdBy: 'u' };
  }

  it('shows people their own and hides the rest unless they have the wide right', async () => {
    const { listActivities, completeActivity } = await import('./activities');
    const { readActivityFilter } = await import('@/lib/crm-activities');
    const mine = await make({ subject: `Mine ${tag()}` });
    const theirs = await make({ subject: `Theirs ${tag()}`, ownerId: staffId }, { id: boss.userId, canAssign: true });
    const ids = (await listActivities(db, co, readActivityFilter({ who: 'anyone' }), me, clock, null)).rows.map((r) => r.id);
    expect(ids).toContain(mine);
    expect(ids).not.toContain(theirs);
    const wide = (await listActivities(db, co, readActivityFilter({ who: 'anyone' }), boss, clock, null)).rows.map((r) => r.id);
    expect(wide).toEqual(expect.arrayContaining([mine, theirs]));
    expect((await listActivities(db, co, readActivityFilter({ who: staffId }), boss, clock, null)).rows.map((r) => r.id)).toEqual(expect.arrayContaining([theirs]));
    await expect(completeActivity(db, co, me, theirs, null, clock)).rejects.toThrow(/could not be found/);
    await completeActivity(db, co, boss, theirs, 'Done for them', clock);
    expect((await row(theirs))).toMatchObject({ status: 'done', outcome: 'Done for them' });
  });

  it('sorts the soonest first with the ones that have no day last, and pages with a cursor', async () => {
    const { listActivities } = await import('./activities');
    const { readActivityFilter } = await import('@/lib/crm-activities');
    const me2 = { userId: randomUUID(), wide: false };
    const mk = async (over: Record<string, unknown>) => await make(over, { id: me2.userId, canAssign: false });
    const t = tag();
    await mk({ subject: `Late ${t}`, dueOn: '2027-03-20' });
    await mk({ subject: `None ${t}` });
    await mk({ subject: `Early ${t}`, dueOn: '2027-03-01', dueMinute: 540 });
    await mk({ subject: `Early later ${t}`, dueOn: '2027-03-01', dueMinute: 900 });
    const rows = (await listActivities(db, co, readActivityFilter({ query: t }), me2, clock, null)).rows;
    expect(rows.map((r) => r.subject)).toEqual([`Early ${t}`, `Early later ${t}`, `Late ${t}`, `None ${t}`]);
    for (let n = 0; n < 33; n += 1) await mk({ subject: `Page ${t} ${String(n).padStart(2, '0')}`, dueOn: '2027-04-01' });
    const first = await listActivities(db, co, readActivityFilter({ query: `Page ${t}` }), me2, clock, null);
    expect(first.rows).toHaveLength(30);
    expect((await listActivities(db, co, readActivityFilter({ query: `Page ${t}` }), me2, clock, first.next)).rows).toHaveLength(3);
  });

  it('tells overdue, today, the week and no day apart, in the views and the totals, by day and time of day', async () => {
    const { listActivities, activityTotals } = await import('./activities');
    const { readActivityFilter } = await import('@/lib/crm-activities');
    const who = { userId: randomUUID(), wide: false };
    const mk = async (over: Record<string, unknown>) => await make(over, { id: who.userId, canAssign: false });
    await mk({ subject: 'yesterday', dueOn: '2027-03-09' });
    await mk({ subject: 'earlier today', dueOn: '2027-03-10', dueMinute: 540 });
    await mk({ subject: 'later today', dueOn: '2027-03-10', dueMinute: 900 });
    await mk({ subject: 'today any time', dueOn: '2027-03-10' });
    await mk({ subject: 'in three days', dueOn: '2027-03-13' });
    await mk({ subject: 'in a month', dueOn: '2027-04-10' });
    await mk({ subject: 'no day' });
    const names = async (view: string) => (await listActivities(db, co, readActivityFilter({ view }), who, clock, null)).rows.map((r) => r.subject).sort();
    expect(await names('overdue')).toEqual(['earlier today', 'yesterday']);
    expect(await names('today')).toEqual(['later today', 'today any time']);
    expect(await names('week')).toEqual(['in three days']);
    expect(await names('undated')).toEqual(['no day']);
    const t = await activityTotals(db, co, readActivityFilter({}), who, clock);
    expect(t).toMatchObject({ overdue: 2, today: 2, week: 1, undated: 1 });
    expect(t.days).toEqual([{ day: '2027-03-10', count: 3 }, { day: '2027-03-13', count: 1 }]);
    const rows = (await listActivities(db, co, readActivityFilter({}), who, clock, null)).rows;
    expect(rows.find((r) => r.subject === 'earlier today')?.when).toBe('overdue');
    expect(rows.find((r) => r.subject === 'in a month')?.when).toBe('later');
  });

  it('finishes with what came of it, makes the next of a repeating one from its day and never in the past, and finishes once', async () => {
    const { completeActivity, listActivities } = await import('./activities');
    const { readActivityFilter } = await import('@/lib/crm-activities');
    const who = { userId: randomUUID(), wide: false };
    const cid = await customer();
    const a = await make({ subject: 'Monthly call', customerId: cid, dueOn: '2027-03-12', repeatEveryDays: 30 }, { id: who.userId, canAssign: false });
    const done = await completeActivity(db, co, who, a, 'Spoke to Njeri', clock);
    expect(await row(done.nextId ?? '')).toMatchObject({ dueOn: '2027-04-11', repeatEveryDays: 30, subject: 'Monthly call', status: 'open', repeatedFrom: a, ownerId: who.userId, customerId: cid });
    await expect(completeActivity(db, co, who, a, null, clock)).rejects.toThrow(/already finished/);
    const late = await make({ subject: 'Weekly', dueOn: '2027-02-01', repeatEveryDays: 7 }, { id: who.userId, canAssign: false });
    const next = await completeActivity(db, co, who, late, null, clock);
    expect((await row(next.nextId ?? ''))?.dueOn).toBe('2027-03-10');
    const plain = await make({ subject: 'Once' }, { id: who.userId, canAssign: false });
    expect((await completeActivity(db, co, who, plain, null, clock)).nextId).toBeNull();
    const finished = (await listActivities(db, co, readActivityFilter({ view: 'done' }), who, clock, null)).rows.map((r) => r.subject);
    expect(finished).toEqual(expect.arrayContaining(['Monthly call', 'Once']));
    const { customerTimeline } = await import('./timeline');
    expect((await customerTimeline(db, co, cid)).rows.map((r) => r.kind)).toEqual(expect.arrayContaining(['activity.created', 'activity.done']));
  });

  it('cancels, moves and changes only an open activity, and tells a second editor to look again', async () => {
    const { cancelActivity, rescheduleActivity, updateActivity, completeActivity } = await import('./activities');
    const who = { userId: randomUUID(), wide: false };
    const mk = async (over: Record<string, unknown> = {}) => await make(over, { id: who.userId, canAssign: false });
    const a = await mk({ dueOn: '2027-03-15' });
    await rescheduleActivity(db, co, who, a, '2027-03-20', 600);
    expect(await row(a)).toMatchObject({ dueOn: '2027-03-20', dueMinute: 600 });
    const { readActivity } = await import('@/lib/crm-activities');
    const input = readActivity({ kind: 'meeting', subject: 'Changed', dueOn: '2027-03-21' });
    if (!input.ok) throw new Error(input.error);
    const v = (await row(a))?.version;
    await updateActivity(db, co, who, a, input.value, v);
    await expect(updateActivity(db, co, who, a, input.value, v)).rejects.toThrow(/Someone else/);
    await cancelActivity(db, co, who, a);
    expect((await row(a))?.status).toBe('cancelled');
    await expect(rescheduleActivity(db, co, who, a, '2027-04-01', null)).rejects.toThrow(/finished/);
    await expect(updateActivity(db, co, who, a, input.value, undefined)).rejects.toThrow(/not changed/);
    await expect(cancelActivity(db, co, who, a)).rejects.toThrow(/already finished/);
    const b = await mk();
    await completeActivity(db, co, who, b, null, clock);
    await expect(cancelActivity(db, co, { userId: who.userId, wide: false }, randomUUID())).rejects.toThrow(/could not be found/);
    await expect(updateActivity(db, rival, who, b, input.value, undefined)).rejects.toThrow(/could not be found/);
  });

  it('refuses in the database a done activity with no time, a time with no day, and a repeat with no day', async () => {
    const id = await make();
    await expect(db.update(schema.crmActivities).set({ status: 'done' }).where(eq(schema.crmActivities.id, id))).rejects.toThrow();
    await expect(db.update(schema.crmActivities).set({ dueMinute: 600 }).where(eq(schema.crmActivities.id, id))).rejects.toThrow();
    await expect(db.update(schema.crmActivities).set({ repeatEveryDays: 5 }).where(eq(schema.crmActivities.id, id))).rejects.toThrow();
  });

  it('makes the activities a company’s rules ask for, for the owner, on the right day, skips stopped rules, and never breaks what happened', async () => {
    const a = await import('./activities');
    await a.addActivityRule(db, co, { trigger: 'quote_raised', kind: 'follow_up', subject: 'Ask about the quote', daysAfter: 3 });
    await a.addActivityRule(db, co, { trigger: 'quote_raised', kind: 'call', subject: 'Stopped one', daysAfter: 1 });
    const rules = await a.listActivityRules(db, co);
    await a.setActivityRuleActive(db, co, rules.find((r) => r.subject === 'Stopped one')?.id ?? '', false);
    await expect(a.setActivityRuleActive(db, rival, rules[0]?.id ?? '', false)).rejects.toThrow(/could not be found/);
    const cid = await customer();
    const owner = randomUUID();
    expect(await a.applyActivityRules(db, co, 'quote_raised', { ownerId: owner, customerId: cid }, '2027-03-10')).toBe(1);
    const made = (await db.select().from(schema.crmActivities).where(eq(schema.crmActivities.ownerId, owner)))[0];
    expect(made).toMatchObject({ subject: 'Ask about the quote', kind: 'follow_up', dueOn: '2027-03-13', customerId: cid });
    expect(await a.applyActivityRules(db, co, 'case_resolved', { ownerId: owner, customerId: cid }, '2027-03-10')).toBe(0);
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(await a.applyActivityRules(db, co, 'quote_raised', { ownerId: owner, customerId: await customer(rival) }, '2027-03-10')).toBe(0);
    logged.mockRestore();
    await a.removeActivityRule(db, co, rules[0]?.id ?? '');
    expect((await a.listActivityRules(db, co)).some((r) => r.id === rules[0]?.id)).toBe(false);
  });

  it('lists the open activities about one case for the screen that shows it', async () => {
    const { openActivitiesAbout } = await import('./activities');
    const cid = await customer();
    const [kase] = await db.insert(schema.crmCases).values(await caseValues(cid)).returning();
    await make({ subject: 'About the case', caseId: kase?.id, dueOn: '2027-03-12' });
    await make({ subject: 'Elsewhere' });
    expect((await openActivitiesAbout(db, co, { caseId: kase?.id ?? '' })).map((x) => x.subject)).toEqual(['About the case']);
    expect((await openActivitiesAbout(db, co, { customerId: cid })).map((x) => x.subject)).toEqual(['About the case']);
  });
});
