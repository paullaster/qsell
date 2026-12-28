import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { and, eq, sql } from 'drizzle-orm';
import { has } from '@/lib/values';
import type * as mod_server_db_drizzle_client from '@/server/db/drizzle/client';
import type * as mod_server_db_drizzle_schema from '@/server/db/drizzle/schema';
import type * as mod_server_di_container from '@/server/di/container';

vi.mock('@/auth', () => ({ auth: () => Promise.resolve(null) }));

/** Service times against a real database, in a company of their own so no other test's cases meet these policies. TEST_DATABASE_URL=postgres://... pnpm test */
const url = process.env.TEST_DATABASE_URL;
if (has(url)) process.env.DATABASE_URL = url;

describe.skipIf(!has(url))('CRM service times (database)', () => {
  let db: typeof mod_server_db_drizzle_client.drizzleDb;
  let schema: typeof mod_server_db_drizzle_schema;
  let c: ReturnType<typeof mod_server_di_container.getContainer>;
  let co: string;
  let rival: string;
  const tag = () => randomUUID().slice(0, 8);
  const viewer = { userId: 'user-me', scope: 'all', canSeeAll: true };

  const newCompany = async (): Promise<string> => {
    const [row] = await db.insert(schema.companySettings).values({ legalName: `SLA ${tag()}`, tradingName: 'SLA', email: 'sla@example.test', phone: '+254700000000', streetAddress: 'Test Road', city: 'Nairobi', countyOrState: 'Nairobi', postalCode: '00100' } as never).returning();
    if (row === undefined) throw new Error('no company');
    return row.id;
  };
  const customer = async (): Promise<string> => {
    const [row] = await db.insert(schema.customers).values({ companyId: co, number: `SL-${tag()}`, name: `SLA customer ${tag()}`, accountType: 'cash' }).returning();
    return row?.id ?? '';
  };
  const assignNumber = async (tx: unknown, caseId: string) => (await c.numbering.assign('crm_case', { companyId: co, date: '2026-12-28', document: { kind: 'crm_case', id: caseId } }, tx as never)).number;
  const lists = async () => {
    const { listCaseTypes, listPriorities, listQueues, listResolutionCodes } = await import('./case-setup');
    const [types, priorities, queues, resolutions] = await Promise.all([listCaseTypes(db, co), listPriorities(db, co), listQueues(db, co), listResolutionCodes(db, co)]);
    const p = (n: string) => priorities.find((x) => x.name === n)?.id ?? '';
    return { type: types[0]?.id ?? '', normal: p('Normal'), high: p('High'), low: p('Low'), queue: queues[0]?.id ?? '', resolution: resolutions[0]?.id ?? '' };
  };
  const openCase = async (priorityId: string | null = null, extra: Record<string, unknown> = {}) => {
    const { createCase } = await import('./cases');
    const l = await lists();
    return await createCase(db, assignNumber, co, 'u1', { customerId: await customer(), contactId: null, subject: `SLA ${tag()}`, description: null, typeId: l.type, priorityId, queueId: null, channel: 'phone', orderId: null, productId: null, takeIt: false, ...extra } as never);
  };
  const clocks = async (caseId: string) => (await db.select().from(schema.crmSlaClocks).where(eq(schema.crmSlaClocks.caseId, caseId))).sort((a, b) => a.kind.localeCompare(b.kind));
  const events = async (caseId: string) => (await db.select().from(schema.crmSlaEvents).where(eq(schema.crmSlaEvents.caseId, caseId)).orderBy(schema.crmSlaEvents.id)).map((e) => `${e.kind}:${e.event}`);
  const move = async (id: string, to: string, extra: Record<string, unknown> = {}) => {
    const { changeCaseStatus } = await import('./cases');
    await changeCaseStatus(db, co, 'u1', id, { to, reason: 'why', resolutionCodeId: null, resolutionNote: null, ...extra } as never);
  };
  /** Ends every clock left running by earlier tests, so a sweep in a test looks only at that test's own case. */
  const quiet = async () => {
    await db.update(schema.crmSlaClocks).set({ state: 'met', runStartedAt: null, metAt: new Date(), metElapsedSeconds: 0 }).where(and(eq(schema.crmSlaClocks.companyId, co), sql`${schema.crmSlaClocks.state} <> 'met'`));
  };
  let calendarId = '';
  const setupCalendar = async () => {
    const sla = await import('./sla');
    await sla.addCalendar(db, co, 'Always on', true);
    calendarId = (await sla.listCalendars(db, co))[0]?.id ?? '';
  };
  const policy = async (name: string, o: { priorityId?: string | null; typeId?: string | null; rank?: number } = {}) => {
    const sla = await import('./sla');
    await sla.addPolicy(db, co, { name, calendarId, priorityId: o.priorityId ?? null, typeId: o.typeId ?? null, rank: o.rank ?? 100 });
    const p = (await sla.listPolicies(db, co)).find((x) => x.name === name);
    return p?.id ?? '';
  };

  beforeAll(async () => {
    process.env.DATA_ENCRYPTION_KEY ??= Buffer.alloc(32, 7).toString('base64');
    c = (await import('@/server/di/container')).getContainer();
    db = (await import('@/server/db/drizzle/client')).drizzleDb;
    schema = await import('@/server/db/drizzle/schema');
    await c.companySettings.ensureSeeded();
    co = await newCompany();
    rival = await newCompany();
    await setupCalendar();
  });
  afterAll(async () => {
    for (const id of [co, rival]) await db.delete(schema.companySettings).where(eq(schema.companySettings.id, id)).catch(() => undefined);
  });

  it('makes the first calendar the usual one, keeps hours, holidays and refuses a duplicate or a stray day', async () => {
    const sla = await import('./sla');
    const first = (await sla.listCalendars(db, co))[0];
    expect(first).toMatchObject({ name: 'Always on', isDefault: true, alwaysOpen: true });
    await sla.addCalendar(db, co, 'Office hours', false);
    await expect(sla.addCalendar(db, co, ' office HOURS ', false)).rejects.toThrow(/already a calendar/);
    const office = (await sla.listCalendars(db, co)).find((x) => x.name === 'Office hours');
    await sla.setCalendarHours(db, co, office?.id ?? '', [{ weekday: 1, from: 480, to: 1020 }, { weekday: 2, from: 480, to: 1020 }]);
    await sla.addHoliday(db, co, office?.id ?? '', { day: '2027-12-25', name: 'Christmas Day' });
    await expect(sla.addHoliday(db, co, office?.id ?? '', { day: '2027-12-25', name: 'Again' })).rejects.toThrow(/already a holiday/);
    const read = (await sla.listCalendars(db, co)).find((x) => x.name === 'Office hours');
    expect(read?.hours).toEqual([{ weekday: 1, from: '08:00', to: '17:00' }, { weekday: 2, from: '08:00', to: '17:00' }]);
    expect(read?.holidays.map((h) => h.day)).toEqual(['2027-12-25']);
    await expect(sla.setCalendarHours(db, rival, office?.id ?? '', [])).rejects.toThrow(/could not be found/);
    await expect(sla.setCalendarActive(db, co, first?.id ?? '', false)).rejects.toThrow(/Make another the default/);
    await expect(db.insert(schema.crmCalendarHours).values({ calendarId: office?.id ?? '', weekday: 3, fromMinute: 600, toMinute: 500 })).rejects.toThrow();
  });

  it('applies the policy that names more of the case, and gives no clocks when none applies', async () => {
    const sla = await import('./sla');
    const l = await lists();
    const general = await policy('Everything');
    await sla.setTarget(db, co, general, { kind: 'first_response', minutes: 60, warnPercent: 75 });
    const high = await policy('High priority', { priorityId: l.high });
    await sla.setTarget(db, co, high, { kind: 'first_response', minutes: 15, warnPercent: null });
    await sla.setTarget(db, co, high, { kind: 'resolution', minutes: 240, warnPercent: 80 });
    const normalCase = await openCase();
    const highCase = await openCase(l.high);
    expect((await clocks(normalCase.id)).map((k) => [k.kind, k.targetSeconds])).toEqual([['first_response', 3600]]);
    expect((await clocks(highCase.id)).map((k) => [k.kind, k.targetSeconds])).toEqual([['first_response', 900], ['resolution', 14400]]);
    expect(await events(highCase.id)).toEqual(['first_response:started', 'resolution:started']);
    // A change to a time reaches the cases opened after it; the one already running keeps its promise.
    await sla.setTarget(db, co, high, { kind: 'first_response', minutes: 30, warnPercent: null });
    expect((await clocks(highCase.id)).find((k) => k.kind === 'first_response')?.targetSeconds).toBe(900);
    await sla.setPolicyActive(db, co, general, false);
    const none = await openCase(l.low);
    expect(await clocks(none.id)).toHaveLength(0);
    await sla.setPolicyActive(db, co, general, true);
  });

  it('refuses a time that is not whole minutes, a step with no time to hang on, a duplicate step, and another company’s policy', async () => {
    const sla = await import('./sla');
    const l = await lists();
    const p = await policy('Checks');
    await expect(sla.addEscalation(db, co, p, { kind: 'resolution', atPercent: 100, action: 'flag', priorityId: null, queueId: null })).rejects.toThrow(/Set that time/);
    await sla.setTarget(db, co, p, { kind: 'resolution', minutes: 60, warnPercent: null });
    await sla.addEscalation(db, co, p, { kind: 'resolution', atPercent: 100, action: 'flag', priorityId: null, queueId: null });
    await expect(sla.addEscalation(db, co, p, { kind: 'resolution', atPercent: 100, action: 'raise_priority', priorityId: l.high, queueId: null })).rejects.toThrow(/Something already happens/);
    await expect(sla.setTarget(db, rival, p, { kind: 'resolution', minutes: 5, warnPercent: null })).rejects.toThrow(/could not be found/);
    await expect(db.insert(schema.crmSlaTargets).values({ policyId: p, kind: 'resolution', minutes: 0 })).rejects.toThrow();
    await expect(db.insert(schema.crmSlaEscalations).values({ policyId: p, kind: 'first_response', atPercent: 120, action: 'raise_priority' })).rejects.toThrow();
    await sla.setPolicyActive(db, co, p, false);
  });

  it('stops the clock while waiting for the customer or on hold, starts it again, and never double-stops', async () => {
    const l = await lists();
    const made = await openCase(l.high);
    await move(made.id, 'waiting_customer');
    const paused = await clocks(made.id);
    const [first, fix] = paused;
    expect(fix).toMatchObject({ kind: 'resolution', state: 'paused', runStartedAt: null });
    expect(first).toMatchObject({ state: 'paused' });
    await move(made.id, 'open');
    const resumed = (await clocks(made.id)).find((k) => k.kind === 'resolution');
    expect(resumed?.state).toBe('running');
    expect(resumed?.runStartedAt).not.toBeNull();
    await move(made.id, 'on_hold');
    expect((await clocks(made.id)).every((k) => k.state === 'paused')).toBe(true);
    expect(await events(made.id)).toEqual(expect.arrayContaining(['resolution:paused', 'resolution:resumed']));
  });

  it('keeps the clock running through a state the company has not asked to stop it for', async () => {
    const l = await lists();
    await db.insert(schema.crmSettings).values({ companyId: co, recordScope: 'own', slaPauseHold: false, updatedBy: 'test' }).onConflictDoUpdate({ target: schema.crmSettings.companyId, set: { slaPauseHold: false } });
    const made = await openCase(l.high);
    await move(made.id, 'on_hold');
    expect((await clocks(made.id)).every((k) => k.state === 'running')).toBe(true);
    await db.update(schema.crmSettings).set({ slaPauseHold: true }).where(eq(schema.crmSettings.companyId, co));
  });

  it('settles the first reply on the first thing said to the customer, and not on a staff note', async () => {
    const { addCaseNote } = await import('./cases');
    const l = await lists();
    const made = await openCase(l.high);
    await addCaseNote(db, co, 'u1', made.id, { direction: 'internal', channel: null, body: 'Looking into it' });
    expect((await clocks(made.id)).find((k) => k.kind === 'first_response')?.state).toBe('running');
    await addCaseNote(db, co, 'u1', made.id, { direction: 'out', channel: 'phone', body: 'Called and explained' });
    const first = (await clocks(made.id)).find((k) => k.kind === 'first_response');
    expect(first).toMatchObject({ state: 'met' });
    expect(first?.metElapsedSeconds).not.toBeNull();
    expect((await clocks(made.id)).find((k) => k.kind === 'resolution')?.state).toBe('running');
  });

  it('ends both clocks on resolving, and starts only the resolution again when the case is opened again', async () => {
    const l = await lists();
    const made = await openCase(l.high);
    await move(made.id, 'resolved', { resolutionCodeId: l.resolution });
    expect((await clocks(made.id)).every((k) => k.state === 'met')).toBe(true);
    await move(made.id, 'open');
    const [first, fix] = await clocks(made.id);
    expect(first).toMatchObject({ kind: 'first_response', state: 'met', restarts: 0 });
    expect(fix).toMatchObject({ kind: 'resolution', state: 'running', restarts: 1, elapsedSeconds: 0, breachedAt: null });
    expect(await events(made.id)).toContain('resolution:restarted');
  });

  it('warns, records the breach and applies each escalation step once, in order, however often it looks', async () => {
    const sla = await import('./sla');
    const l = await lists();
    await quiet();
    const p = await policy('Escalating', { priorityId: l.low, rank: 1 });
    await sla.setTarget(db, co, p, { kind: 'resolution', minutes: 60, warnPercent: 75 });
    await sla.addEscalation(db, co, p, { kind: 'resolution', atPercent: 100, action: 'flag', priorityId: null, queueId: null });
    await sla.addEscalation(db, co, p, { kind: 'resolution', atPercent: 150, action: 'raise_priority', priorityId: l.high, queueId: null });
    const { addQueue, listQueues } = await import('./case-setup');
    await addQueue(db, co, 'Managers');
    const managers = (await listQueues(db, co)).find((q) => q.name === 'Managers');
    await sla.addEscalation(db, co, p, { kind: 'resolution', atPercent: 200, action: 'move_queue', priorityId: null, queueId: managers?.id ?? null });
    const made = await openCase(l.low);
    const started = (await clocks(made.id))[0];
    const at = (minutes: number) => new Date((started?.runStartedAt?.getTime() ?? 0) + minutes * 60_000);
    expect(await sla.sweep(db, co, at(30))).toEqual({ warned: 0, breached: 0, escalated: 0 });
    expect(await sla.sweep(db, co, at(50))).toEqual({ warned: 1, breached: 0, escalated: 0 });
    expect(await sla.sweep(db, co, at(50))).toEqual({ warned: 0, breached: 0, escalated: 0 });
    expect(await sla.sweep(db, co, at(61))).toEqual({ warned: 0, breached: 1, escalated: 1 });
    expect(await sla.sweep(db, co, at(70))).toEqual({ warned: 0, breached: 0, escalated: 0 });
    let [row] = await db.select().from(schema.crmCases).where(eq(schema.crmCases.id, made.id));
    expect(row?.priorityId).toBe(l.low);
    expect(await sla.sweep(db, co, at(95))).toEqual({ warned: 0, breached: 0, escalated: 1 });
    [row] = await db.select().from(schema.crmCases).where(eq(schema.crmCases.id, made.id));
    expect(row?.priorityId).toBe(l.high);
    expect(await sla.sweep(db, co, at(125))).toEqual({ warned: 0, breached: 0, escalated: 1 });
    [row] = await db.select().from(schema.crmCases).where(eq(schema.crmCases.id, made.id));
    expect(row?.queueId).toBe(managers?.id);
    expect((await clocks(made.id))[0]).toMatchObject({ escalationLevel: 3 });
    expect((await events(made.id)).filter((e) => e === 'resolution:escalated')).toHaveLength(3);
    await expect(db.update(schema.crmSlaEvents).set({ detail: 'x' }).where(eq(schema.crmSlaEvents.caseId, made.id))).rejects.toMatchObject({ cause: { message: expect.stringMatching(/append-only/) as unknown } });
    await sla.setPolicyActive(db, co, p, false);
  });

  it('leaves paused and met clocks alone, and a raise never lowers a priority', async () => {
    const sla = await import('./sla');
    const l = await lists();
    const p = await policy('Never lower', { priorityId: l.high, rank: 2, typeId: (await lists()).type });
    await sla.setTarget(db, co, p, { kind: 'resolution', minutes: 10, warnPercent: null });
    await sla.addEscalation(db, co, p, { kind: 'resolution', atPercent: 100, action: 'raise_priority', priorityId: l.low, queueId: null });
    await quiet();
    const paused = await openCase(l.high);
    await move(paused.id, 'waiting_customer');
    const far = new Date(Date.now() + 10 * 86_400_000);
    expect((await sla.sweep(db, co, far)).breached).toBe(0);
    await move(paused.id, 'open');
    const run = await openCase(l.high);
    await sla.sweep(db, co, far);
    const [row] = await db.select().from(schema.crmCases).where(eq(schema.crmCases.id, run.id));
    expect(row?.priorityId).toBe(l.high);
    await sla.setPolicyActive(db, co, p, false);
  });

  it('shows the clocks of a page of cases, filters by warned and breached, and reports how promises were kept', async () => {
    const sla = await import('./sla');
    const { listCases } = await import('./cases');
    const { readCaseFilter } = await import('@/lib/crm-cases');
    const l = await lists();
    await quiet();
    const p = await policy('Reported', { priorityId: l.normal, rank: 1 });
    await sla.setTarget(db, co, p, { kind: 'resolution', minutes: 60, warnPercent: 50 });
    const late = await openCase(l.normal);
    const [clock] = await clocks(late.id);
    await sla.sweep(db, co, new Date((clock?.runStartedAt?.getTime() ?? 0) + 90 * 60_000));
    const breached = (await listCases(db, co, readCaseFilter({ sla: 'breached' }), viewer, null)).rows.map((r) => r.id);
    expect(breached).toContain(late.id);
    const row = (await listCases(db, co, readCaseFilter({ query: late.number }), viewer, null)).rows[0];
    expect(row?.sla[0]).toMatchObject({ kind: 'resolution', targetMinutes: 60 });
    await move(late.id, 'resolved', { resolutionCodeId: l.resolution });
    const report = await sla.complianceReport(db, co, new Date(Date.now() - 86_400_000), new Date(Date.now() + 86_400_000));
    const fix = report.byKind.find((r) => r.label === 'Resolution');
    expect(fix?.started).toBeGreaterThan(0);
    expect(fix?.metInTime).toBeGreaterThan(0);
    expect(report.byQueue.length).toBeGreaterThan(0);
    const rivalReport = await sla.complianceReport(db, rival, new Date(Date.now() - 86_400_000), new Date(Date.now() + 86_400_000));
    expect(rivalReport.byKind).toHaveLength(0);
    await sla.setPolicyActive(db, co, p, false);
  });

  it('refuses to stop a calendar a policy in use counts on', async () => {
    const sla = await import('./sla');
    await sla.addCalendar(db, co, `Spare ${tag()}`, true);
    const spare = (await sla.listCalendars(db, co)).find((x) => x.name.startsWith('Spare'));
    await sla.addPolicy(db, co, { name: `On spare ${tag()}`, calendarId: spare?.id ?? '', priorityId: null, typeId: null, rank: 900 });
    await expect(sla.setCalendarActive(db, co, spare?.id ?? '', false)).rejects.toThrow(/policy in use/);
    const stopped = and(eq(schema.crmSlaPolicies.calendarId, spare?.id ?? ''));
    await db.update(schema.crmSlaPolicies).set({ isActive: false }).where(stopped);
    await sla.setCalendarActive(db, co, spare?.id ?? '', false);
  });
});
