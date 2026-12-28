import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { crmCalendarHolidays, crmCalendarHours, crmCalendars, crmCasePriorities, crmCases, crmQueueMembers, crmQueues, crmSlaClocks, crmSlaEscalations, crmSlaEvents, crmSlaPolicies, crmSlaTargets, crmSettings } from '@/server/db/drizzle/schema';
import { businessSecondsBetween, matchPolicy, readClock, SLA_KINDS, toTime, type CalendarShape, type ClockLook, type ClockReading, type SlaKind } from '@/lib/crm-sla';
import type { CaseStatus } from '@/lib/crm-cases';
import { CrmError } from './contacts';
import { recordTimeline } from './timeline';

type Tx = Pick<DrizzleDb, 'select' | 'insert' | 'update' | 'delete' | 'execute'>;
const escalationWords = (action: string, priority: string | null, queue: string | null): string => {
  if (action === 'flag') return 'mark as escalated';
  return action === 'raise_priority' ? `raise to ${priority ?? ''}` : `hand to ${queue ?? ''}`;
};
const clean = (raw: string, max = 60): string => raw.trim().replace(/\s+/g, ' ').slice(0, max);

// ── Calendars ─────────────────────────────────────────────────────────────

export interface CalendarRow {
  id: string;
  name: string;
  alwaysOpen: boolean;
  isDefault: boolean;
  isActive: boolean;
  hours: { weekday: number; from: string; to: string }[];
  holidays: { id: string; day: string; name: string }[];
}

export async function listCalendars(db: DrizzleDb, companyId: string): Promise<CalendarRow[]> {
  const cals = await db.select().from(crmCalendars).where(eq(crmCalendars.companyId, companyId)).orderBy(asc(sql`lower(${crmCalendars.name})`));
  if (cals.length === 0) return [];
  const ids = cals.map((c) => c.id);
  const hours = await db.select().from(crmCalendarHours).where(inArray(crmCalendarHours.calendarId, ids)).orderBy(asc(crmCalendarHours.weekday), asc(crmCalendarHours.fromMinute));
  const holidays = await db.select().from(crmCalendarHolidays).where(inArray(crmCalendarHolidays.calendarId, ids)).orderBy(asc(crmCalendarHolidays.day));
  return cals.map((c) => ({
    id: c.id,
    name: c.name,
    alwaysOpen: c.alwaysOpen,
    isDefault: c.isDefault,
    isActive: c.isActive,
    hours: hours.filter((h) => h.calendarId === c.id).map((h) => ({ weekday: h.weekday, from: toTime(h.fromMinute), to: h.toMinute === 1440 ? '24:00' : toTime(h.toMinute) })),
    holidays: holidays.filter((h) => h.calendarId === c.id).map((h) => ({ id: h.id, day: h.day, name: h.name })),
  }));
}

async function calendarOf(db: Pick<DrizzleDb, 'select'>, companyId: string, id: string) {
  const [c] = await db.select().from(crmCalendars).where(and(eq(crmCalendars.id, id), eq(crmCalendars.companyId, companyId))).limit(1);
  if (c === undefined) throw new CrmError('That calendar could not be found.', 'NOT_FOUND');
  return c;
}

export async function addCalendar(db: DrizzleDb, companyId: string, name: string, alwaysOpen: boolean): Promise<void> {
  const n = clean(name);
  if (n === '') throw new CrmError('Enter a name for the calendar.');
  await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`crm-calendar:${companyId}`}))`);
    const [first] = await tx.select({ id: crmCalendars.id }).from(crmCalendars).where(eq(crmCalendars.companyId, companyId)).limit(1);
    const added = await tx.insert(crmCalendars).values({ companyId, name: n, alwaysOpen, isDefault: first === undefined }).onConflictDoNothing().returning({ id: crmCalendars.id });
    if (added.length === 0) throw new CrmError('There is already a calendar with that name.', 'CONFLICT');
  });
}

export async function setCalendarAlwaysOpen(db: DrizzleDb, companyId: string, id: string, alwaysOpen: boolean): Promise<void> {
  await calendarOf(db, companyId, id);
  await db.update(crmCalendars).set({ alwaysOpen }).where(eq(crmCalendars.id, id));
}

/** Replaces the weekly hours of a calendar in one step. */
export async function setCalendarHours(db: DrizzleDb, companyId: string, id: string, hours: { weekday: number; from: number; to: number }[]): Promise<void> {
  await calendarOf(db, companyId, id);
  await db.transaction(async (tx) => {
    await tx.delete(crmCalendarHours).where(eq(crmCalendarHours.calendarId, id));
    if (hours.length > 0) await tx.insert(crmCalendarHours).values(hours.map((h) => ({ calendarId: id, weekday: h.weekday, fromMinute: h.from, toMinute: h.to })));
  });
}

export async function addHoliday(db: DrizzleDb, companyId: string, id: string, h: { day: string; name: string }): Promise<void> {
  await calendarOf(db, companyId, id);
  const added = await db.insert(crmCalendarHolidays).values({ calendarId: id, day: h.day, name: h.name }).onConflictDoNothing().returning({ id: crmCalendarHolidays.id });
  if (added.length === 0) throw new CrmError('That day is already a holiday on this calendar.', 'CONFLICT');
}

export async function removeHoliday(db: DrizzleDb, companyId: string, calendarId: string, holidayId: string): Promise<void> {
  await calendarOf(db, companyId, calendarId);
  await db.delete(crmCalendarHolidays).where(and(eq(crmCalendarHolidays.id, holidayId), eq(crmCalendarHolidays.calendarId, calendarId)));
}

export async function setCalendarActive(db: DrizzleDb, companyId: string, id: string, active: boolean): Promise<void> {
  const c = await calendarOf(db, companyId, id);
  if (!active && c.isDefault) throw new CrmError('This is the calendar new policies start with. Make another the default first.', 'CONFLICT');
  if (!active) {
    const [used] = await db.select({ n: sql<number>`count(*)::int` }).from(crmSlaPolicies).where(and(eq(crmSlaPolicies.calendarId, id), eq(crmSlaPolicies.isActive, true)));
    if ((used?.n ?? 0) > 0) throw new CrmError('A policy in use counts its times on this calendar. Stop the policy or move it first.', 'CONFLICT');
  }
  await db.update(crmCalendars).set({ isActive: active }).where(eq(crmCalendars.id, id));
}

export async function makeDefaultCalendar(db: DrizzleDb, companyId: string, id: string): Promise<void> {
  await db.transaction(async (tx) => {
    const c = await calendarOf(tx, companyId, id);
    if (!c.isActive) throw new CrmError('Use this calendar again before making it the default.', 'CONFLICT');
    await tx.update(crmCalendars).set({ isDefault: false }).where(and(eq(crmCalendars.companyId, companyId), eq(crmCalendars.isDefault, true)));
    await tx.update(crmCalendars).set({ isDefault: true }).where(eq(crmCalendars.id, id));
  });
}

// ── Policies, targets and escalations ─────────────────────────────────────

export interface PolicyRow {
  id: string;
  name: string;
  calendarId: string;
  calendarName: string;
  priorityId: string | null;
  priorityName: string | null;
  typeId: string | null;
  rank: number;
  isActive: boolean;
  targets: { kind: SlaKind; minutes: number; warnPercent: number | null }[];
  escalations: { id: string; kind: SlaKind; atPercent: number; action: string; priorityId: string | null; queueId: string | null; words: string }[];
}

export async function listPolicies(db: DrizzleDb, companyId: string): Promise<PolicyRow[]> {
  const rows = await db
    .select({ p: crmSlaPolicies, calendarName: crmCalendars.name, priorityName: crmCasePriorities.name })
    .from(crmSlaPolicies)
    .innerJoin(crmCalendars, eq(crmCalendars.id, crmSlaPolicies.calendarId))
    .leftJoin(crmCasePriorities, eq(crmCasePriorities.id, crmSlaPolicies.priorityId))
    .where(eq(crmSlaPolicies.companyId, companyId))
    .orderBy(asc(crmSlaPolicies.rank), asc(crmSlaPolicies.createdAt));
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.p.id);
  const targets = await db.select().from(crmSlaTargets).where(inArray(crmSlaTargets.policyId, ids));
  const escalations = await db.select({ e: crmSlaEscalations, priority: crmCasePriorities.name, queue: crmQueues.name }).from(crmSlaEscalations).leftJoin(crmCasePriorities, eq(crmCasePriorities.id, crmSlaEscalations.priorityId)).leftJoin(crmQueues, eq(crmQueues.id, crmSlaEscalations.queueId)).where(inArray(crmSlaEscalations.policyId, ids)).orderBy(asc(crmSlaEscalations.atPercent));
  return rows.map(({ p, calendarName, priorityName }) => ({
    id: p.id,
    name: p.name,
    calendarId: p.calendarId,
    calendarName,
    priorityId: p.priorityId,
    priorityName,
    typeId: p.typeId,
    rank: p.rank,
    isActive: p.isActive,
    targets: targets.filter((t) => t.policyId === p.id).map((t) => ({ kind: t.kind as SlaKind, minutes: t.minutes, warnPercent: t.warnPercent })),
    escalations: escalations.filter((x) => x.e.policyId === p.id).map((x) => ({ id: x.e.id, kind: x.e.kind as SlaKind, atPercent: x.e.atPercent, action: x.e.action, priorityId: x.e.priorityId, queueId: x.e.queueId, words: `${SLA_KINDS[x.e.kind as SlaKind]} at ${String(x.e.atPercent)}%: ${escalationWords(x.e.action, x.priority, x.queue)}` })),
  }));
}

export async function addPolicy(db: DrizzleDb, companyId: string, p: { name: string; calendarId: string; priorityId: string | null; typeId: string | null; rank: number }): Promise<void> {
  const cal = await calendarOf(db, companyId, p.calendarId);
  if (!cal.isActive) throw new CrmError('That calendar is not in use.', 'INVALID');
  const added = await db.insert(crmSlaPolicies).values({ companyId, ...p }).onConflictDoNothing().returning({ id: crmSlaPolicies.id });
  if (added.length === 0) throw new CrmError('There is already a policy with that name.', 'CONFLICT');
}

async function policyOf(db: Pick<DrizzleDb, 'select'>, companyId: string, id: string) {
  const [p] = await db.select().from(crmSlaPolicies).where(and(eq(crmSlaPolicies.id, id), eq(crmSlaPolicies.companyId, companyId))).limit(1);
  if (p === undefined) throw new CrmError('That policy could not be found.', 'NOT_FOUND');
  return p;
}

export async function setPolicyActive(db: DrizzleDb, companyId: string, id: string, active: boolean): Promise<void> {
  await policyOf(db, companyId, id);
  await db.update(crmSlaPolicies).set({ isActive: active }).where(eq(crmSlaPolicies.id, id));
}

/** Sets (or changes) a target. It applies to cases opened after this; a case already running keeps the time it was promised. */
export async function setTarget(db: DrizzleDb, companyId: string, policyId: string, t: { kind: SlaKind; minutes: number; warnPercent: number | null }): Promise<void> {
  await policyOf(db, companyId, policyId);
  await db.insert(crmSlaTargets).values({ policyId, ...t }).onConflictDoUpdate({ target: [crmSlaTargets.policyId, crmSlaTargets.kind], set: { minutes: t.minutes, warnPercent: t.warnPercent } });
}

export async function removeTarget(db: DrizzleDb, companyId: string, policyId: string, kind: SlaKind): Promise<void> {
  await policyOf(db, companyId, policyId);
  await db.transaction(async (tx) => {
    await tx.delete(crmSlaEscalations).where(and(eq(crmSlaEscalations.policyId, policyId), eq(crmSlaEscalations.kind, kind)));
    await tx.delete(crmSlaTargets).where(and(eq(crmSlaTargets.policyId, policyId), eq(crmSlaTargets.kind, kind)));
  });
}

export async function addEscalation(db: DrizzleDb, companyId: string, policyId: string, e: { kind: SlaKind; atPercent: number; action: string; priorityId: string | null; queueId: string | null }): Promise<void> {
  await policyOf(db, companyId, policyId);
  const [target] = await db.select({ id: crmSlaTargets.id }).from(crmSlaTargets).where(and(eq(crmSlaTargets.policyId, policyId), eq(crmSlaTargets.kind, e.kind))).limit(1);
  if (target === undefined) throw new CrmError('Set that time on the policy before adding what happens when it is missed.', 'INVALID');
  if (e.priorityId !== null) {
    const [p] = await db.select({ id: crmCasePriorities.id }).from(crmCasePriorities).where(and(eq(crmCasePriorities.id, e.priorityId), eq(crmCasePriorities.companyId, companyId))).limit(1);
    if (p === undefined) throw new CrmError('That priority could not be found.', 'NOT_FOUND');
  }
  if (e.queueId !== null) {
    const [q] = await db.select({ id: crmQueues.id }).from(crmQueues).where(and(eq(crmQueues.id, e.queueId), eq(crmQueues.companyId, companyId))).limit(1);
    if (q === undefined) throw new CrmError('That queue could not be found.', 'NOT_FOUND');
  }
  const added = await db.insert(crmSlaEscalations).values({ policyId, ...e }).onConflictDoNothing().returning({ id: crmSlaEscalations.id });
  if (added.length === 0) throw new CrmError(`Something already happens at ${String(e.atPercent)}% for that time. Remove it first.`, 'CONFLICT');
}

export async function removeEscalation(db: DrizzleDb, companyId: string, policyId: string, id: string): Promise<void> {
  await policyOf(db, companyId, policyId);
  await db.delete(crmSlaEscalations).where(and(eq(crmSlaEscalations.id, id), eq(crmSlaEscalations.policyId, policyId)));
}

// ── The engine ────────────────────────────────────────────────────────────

const shapeOf = (cal: { alwaysOpen: boolean }, hours: { weekday: number; fromMinute: number; toMinute: number }[], holidays: { day: string }[]): CalendarShape => ({ alwaysOpen: cal.alwaysOpen, hours: hours.map((h) => ({ weekday: h.weekday, from: h.fromMinute, to: h.toMinute })), holidays: holidays.map((h) => h.day) });

async function loadCalendarShapes(db: Pick<DrizzleDb, 'select'>, ids: string[]): Promise<Map<string, CalendarShape>> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return new Map();
  const [cals, hours, holidays] = await Promise.all([db.select().from(crmCalendars).where(inArray(crmCalendars.id, unique)), db.select().from(crmCalendarHours).where(inArray(crmCalendarHours.calendarId, unique)), db.select().from(crmCalendarHolidays).where(inArray(crmCalendarHolidays.calendarId, unique))]);
  return new Map(cals.map((c) => [c.id, shapeOf(c, hours.filter((h) => h.calendarId === c.id), holidays.filter((h) => h.calendarId === c.id))]));
}

async function event(tx: Tx, companyId: string, caseId: string, kind: string, name: string, detail: string | null, at: Date): Promise<void> {
  await tx.insert(crmSlaEvents).values({ companyId, caseId, kind, event: name, detail, occurredAt: at });
}

/** Which states stop the clock, from the company's settings. */
export async function pausingStatuses(db: Pick<DrizzleDb, 'select'>, companyId: string): Promise<Set<CaseStatus>> {
  const [s] = await db.select().from(crmSettings).where(eq(crmSettings.companyId, companyId)).limit(1);
  const set = new Set<CaseStatus>();
  if (s?.slaPauseCustomer ?? true) set.add('waiting_customer');
  if (s?.slaPauseHold ?? true) set.add('on_hold');
  if (s?.slaPauseInternal ?? false) set.add('waiting_internal');
  return set;
}

/** Starts the clocks a newly opened case is entitled to. A company with no matching policy, or a policy with no times, gets none. */
export async function startClocks(tx: Tx, companyId: string, c: { id: string; priorityId: string; typeId: string }, now: Date): Promise<void> {
  const policies = await tx.select().from(crmSlaPolicies).where(and(eq(crmSlaPolicies.companyId, companyId), eq(crmSlaPolicies.isActive, true)));
  const policy = matchPolicy(policies, c);
  if (policy === null) return;
  const targets = await tx.select().from(crmSlaTargets).where(eq(crmSlaTargets.policyId, policy.id)).orderBy(asc(crmSlaTargets.kind));
  for (const t of targets) {
    await tx.insert(crmSlaClocks).values({ companyId, caseId: c.id, policyId: policy.id, calendarId: policy.calendarId, kind: t.kind, targetSeconds: t.minutes * 60, warnPercent: t.warnPercent, state: 'running', runStartedAt: now, startedAt: now });
    await event(tx, companyId, c.id, t.kind, 'started', `${String(t.minutes)} working minutes`, now);
  }
}

async function accumulate(tx: Tx, clock: typeof crmSlaClocks.$inferSelect, now: Date): Promise<number> {
  if (clock.state !== 'running' || clock.runStartedAt === null) return clock.elapsedSeconds;
  const shapes = await loadCalendarShapes(tx, [clock.calendarId]);
  const cal = shapes.get(clock.calendarId);
  const tz = (await import('@/server/kernel/numbering/business-date')).businessTimeZone();
  return clock.elapsedSeconds + (cal === undefined ? 0 : businessSecondsBetween(cal, clock.runStartedAt.getTime(), now.getTime(), tz));
}

async function endClock(tx: Tx, companyId: string, clock: typeof crmSlaClocks.$inferSelect, now: Date): Promise<void> {
  if (clock.state === 'met') return;
  const elapsed = await accumulate(tx, clock, now);
  await tx.update(crmSlaClocks).set({ state: 'met', elapsedSeconds: elapsed, runStartedAt: null, metAt: now, metElapsedSeconds: elapsed }).where(eq(crmSlaClocks.id, clock.id));
  await event(tx, companyId, clock.caseId, clock.kind, 'met', elapsed > clock.targetSeconds ? 'after the time was up' : 'in time', now);
}

/** The case moved between states: stop or restart clocks as the company's settings and the move require. */
export async function onStatusChange(tx: Tx, companyId: string, caseId: string, from: CaseStatus, to: CaseStatus, now: Date): Promise<void> {
  const clocks = await tx.select().from(crmSlaClocks).where(eq(crmSlaClocks.caseId, caseId)).for('update');
  if (clocks.length === 0) return;
  const pausing = await pausingStatuses(tx, companyId);
  const live = to !== 'resolved' && to !== 'closed';
  for (const clock of clocks) {
    if (to === 'resolved') {
      // Resolving settles both promises: nothing is owed a reply on a case that is finished.
      await endClock(tx, companyId, clock, now);
      continue;
    }
    if (clock.state === 'met') {
      if (clock.kind === 'resolution' && (from === 'resolved' || from === 'closed') && live) {
        // Opened again: the resolution promise starts over, the first reply stays met.
        await tx.update(crmSlaClocks).set({ state: pausing.has(to) ? 'paused' : 'running', runStartedAt: pausing.has(to) ? null : now, elapsedSeconds: 0, metAt: null, metElapsedSeconds: null, warnedAt: null, breachedAt: null, escalationLevel: 0, restarts: clock.restarts + 1 }).where(eq(crmSlaClocks.id, clock.id));
        await event(tx, companyId, caseId, clock.kind, 'restarted', `opened again from ${from}`, now);
      }
      continue;
    }
    if (clock.state === 'running' && pausing.has(to)) {
      const elapsed = await accumulate(tx, clock, now);
      await tx.update(crmSlaClocks).set({ state: 'paused', elapsedSeconds: elapsed, runStartedAt: null }).where(eq(crmSlaClocks.id, clock.id));
      await event(tx, companyId, caseId, clock.kind, 'paused', `case is ${to.replace(/_/g, ' ')}`, now);
    } else if (clock.state === 'paused' && live && !pausing.has(to)) {
      await tx.update(crmSlaClocks).set({ state: 'running', runStartedAt: now }).where(eq(crmSlaClocks.id, clock.id));
      await event(tx, companyId, caseId, clock.kind, 'resumed', `case is ${to.replace(/_/g, ' ')}`, now);
    }
  }
}

/** The first thing said to the customer settles the first-reply promise. */
export async function onReplyToCustomer(tx: Tx, companyId: string, caseId: string, now: Date): Promise<void> {
  const [clock] = await tx.select().from(crmSlaClocks).where(and(eq(crmSlaClocks.caseId, caseId), eq(crmSlaClocks.kind, 'first_response'))).limit(1).for('update');
  if (clock !== undefined) await endClock(tx, companyId, clock, now);
}

export interface SweepResult {
  warned: number;
  breached: number;
  escalated: number;
}

/**
 * Looks at running clocks a batch at a time: warns once at the warning share, records a breach once at 100 per cent, and applies each
 * escalation step once, in order, as the clock passes it. Every change is written with the time it was found, in the same step as the change.
 */
export async function sweep(db: DrizzleDb, companyId: string, now: Date, limit = 500): Promise<SweepResult> {
  const result: SweepResult = { warned: 0, breached: 0, escalated: 0 };
  const tz = (await import('@/server/kernel/numbering/business-date')).businessTimeZone();
  const clocks = await db.select().from(crmSlaClocks).where(and(eq(crmSlaClocks.companyId, companyId), eq(crmSlaClocks.state, 'running'))).orderBy(asc(crmSlaClocks.runStartedAt)).limit(limit);
  if (clocks.length === 0) return result;
  const shapes = await loadCalendarShapes(db, clocks.map((c) => c.calendarId));
  const policyIds = [...new Set(clocks.map((c) => c.policyId))];
  const steps = await db.select().from(crmSlaEscalations).where(inArray(crmSlaEscalations.policyId, policyIds)).orderBy(asc(crmSlaEscalations.atPercent));
  for (const clock of clocks) {
    const cal = shapes.get(clock.calendarId);
    if (cal === undefined || clock.runStartedAt === null) continue;
    const reading: ClockReading = readClock({ state: 'running', elapsedSeconds: clock.elapsedSeconds, runStartedAt: clock.runStartedAt, targetSeconds: clock.targetSeconds, warnPercent: clock.warnPercent, metElapsedSeconds: null }, now, cal, tz);
    const look: ClockLook = reading.look;
    const mine = steps.filter((s) => s.policyId === clock.policyId && s.kind === clock.kind);
    const due = mine.filter((s) => reading.percent >= s.atPercent).slice(clock.escalationLevel);
    const needsWarn = clock.warnedAt === null && clock.warnPercent !== null && reading.percent >= clock.warnPercent && look !== 'breached';
    const needsBreach = clock.breachedAt === null && look === 'breached';
    if (!needsWarn && !needsBreach && due.length === 0) continue;
    await db.transaction(async (tx) => {
      const [fresh] = await tx.select().from(crmSlaClocks).where(eq(crmSlaClocks.id, clock.id)).limit(1).for('update');
      // Someone settled or paused it while this batch was being read: leave it.
      if (fresh?.state !== 'running') return;
      const [c] = await tx.select().from(crmCases).where(eq(crmCases.id, clock.caseId)).limit(1).for('update');
      if (c === undefined) return;
      if (needsWarn && fresh.warnedAt === null) {
        await tx.update(crmSlaClocks).set({ warnedAt: now }).where(eq(crmSlaClocks.id, clock.id));
        await event(tx, clock.companyId, clock.caseId, clock.kind, 'warned', `${String(reading.percent)}% of the time used`, now);
        await recordTimeline(tx, { companyId: clock.companyId, customerId: c.customerId, subjectType: 'case', subjectId: c.id, kind: 'case.sla_warning', summary: `Case ${c.number}: ${SLA_KINDS[clock.kind as SlaKind].toLowerCase()} time is ${String(reading.percent)}% used`, actorId: 'system', source: 'system' });
        result.warned += 1;
      }
      if (needsBreach && fresh.breachedAt === null) {
        await tx.update(crmSlaClocks).set({ breachedAt: now }).where(eq(crmSlaClocks.id, clock.id));
        await event(tx, clock.companyId, clock.caseId, clock.kind, 'breached', 'the time is up', now);
        await recordTimeline(tx, { companyId: clock.companyId, customerId: c.customerId, subjectType: 'case', subjectId: c.id, kind: 'case.sla_breached', summary: `Case ${c.number}: the ${SLA_KINDS[clock.kind as SlaKind].toLowerCase()} time is up`, actorId: 'system', source: 'system' });
        result.breached += 1;
      }
      let level = fresh.escalationLevel;
      for (const step of mine.filter((s) => reading.percent >= s.atPercent).slice(fresh.escalationLevel)) {
        level += 1;
        if (step.action === 'raise_priority' && step.priorityId !== null) {
          const [now1] = await tx.select({ rank: crmCasePriorities.rank }).from(crmCasePriorities).where(eq(crmCasePriorities.id, c.priorityId)).limit(1);
          const [target] = await tx.select({ rank: crmCasePriorities.rank, active: crmCasePriorities.isActive }).from(crmCasePriorities).where(eq(crmCasePriorities.id, step.priorityId)).limit(1);
          if (target !== undefined && target.active && target.rank > (now1?.rank ?? 0)) await tx.update(crmCases).set({ priorityId: step.priorityId, version: sql`${crmCases.version} + 1`, updatedAt: now }).where(eq(crmCases.id, c.id));
        } else if (step.action === 'move_queue' && step.queueId !== null && step.queueId !== c.queueId) {
          const members = (await tx.select({ u: crmQueueMembers.userId }).from(crmQueueMembers).where(eq(crmQueueMembers.queueId, step.queueId))).map((m) => m.u);
          const keep = c.ownerId !== null && (members.length === 0 || members.includes(c.ownerId));
          await tx.update(crmCases).set({ queueId: step.queueId, ownerId: keep ? c.ownerId : null, version: sql`${crmCases.version} + 1`, updatedAt: now }).where(eq(crmCases.id, c.id));
        }
        await event(tx, clock.companyId, clock.caseId, clock.kind, 'escalated', `${String(step.atPercent)}%: ${step.action.replace(/_/g, ' ')}`, now);
        await recordTimeline(tx, { companyId: clock.companyId, customerId: c.customerId, subjectType: 'case', subjectId: c.id, kind: 'case.escalated', summary: `Case ${c.number} was escalated at ${String(step.atPercent)}% of the ${SLA_KINDS[clock.kind as SlaKind].toLowerCase()} time`, actorId: 'system', source: 'system' });
        result.escalated += 1;
      }
      if (level !== fresh.escalationLevel) await tx.update(crmSlaClocks).set({ escalationLevel: level }).where(eq(crmSlaClocks.id, clock.id));
    });
  }
  return result;
}

// ── What a screen shows ───────────────────────────────────────────────────

export interface ClockView {
  kind: SlaKind;
  words: string;
  look: ClockLook;
  percent: number;
  targetMinutes: number;
  elapsedMinutes: number;
  dueAt: string | null;
  restarts: number;
  escalationLevel: number;
}

export async function clocksOfCases(db: Pick<DrizzleDb, 'select'>, caseIds: string[], now: Date): Promise<Map<string, ClockView[]>> {
  const out = new Map<string, ClockView[]>();
  if (caseIds.length === 0) return out;
  const clocks = await db.select().from(crmSlaClocks).where(inArray(crmSlaClocks.caseId, caseIds));
  const shapes = await loadCalendarShapes(db, clocks.map((c) => c.calendarId));
  const tz = (await import('@/server/kernel/numbering/business-date')).businessTimeZone();
  for (const c of clocks) {
    const cal = shapes.get(c.calendarId);
    if (cal === undefined) continue;
    const r = readClock({ state: c.state as 'running' | 'paused' | 'met', elapsedSeconds: c.elapsedSeconds, runStartedAt: c.runStartedAt, targetSeconds: c.targetSeconds, warnPercent: c.warnPercent, metElapsedSeconds: c.metElapsedSeconds }, now, cal, tz);
    const list = out.get(c.caseId) ?? [];
    list.push({ kind: c.kind as SlaKind, words: SLA_KINDS[c.kind as SlaKind], look: r.look, percent: r.percent, targetMinutes: Math.round(c.targetSeconds / 60), elapsedMinutes: Math.round(r.elapsedSeconds / 60), dueAt: r.dueAt?.toISOString() ?? null, restarts: c.restarts, escalationLevel: c.escalationLevel });
    out.set(c.caseId, list);
  }
  return out;
}

export interface ReportRow {
  label: string;
  started: number;
  metInTime: number;
  metLate: number;
  breachedOpen: number;
  running: number;
  averageMinutes: number | null;
}

/** How promises were kept, by time kind and by queue, for clocks begun in a period. Counts are over the whole period, not a page. */
export async function complianceReport(db: DrizzleDb, companyId: string, from: Date, to: Date): Promise<{ byKind: ReportRow[]; byQueue: ReportRow[] }> {
  const group = async (by: 'kind' | 'queue'): Promise<ReportRow[]> => {
    const label = by === 'kind' ? sql<string>`${crmSlaClocks.kind}` : sql<string>`q.name || ' · ' || ${crmSlaClocks.kind}`;
    const rows = await db
      .select({
        label,
        started: sql<number>`count(*)::int`,
        metInTime: sql<number>`count(*) FILTER (WHERE ${crmSlaClocks.state} = 'met' AND ${crmSlaClocks.metElapsedSeconds} <= ${crmSlaClocks.targetSeconds})::int`,
        metLate: sql<number>`count(*) FILTER (WHERE ${crmSlaClocks.state} = 'met' AND ${crmSlaClocks.metElapsedSeconds} > ${crmSlaClocks.targetSeconds})::int`,
        breachedOpen: sql<number>`count(*) FILTER (WHERE ${crmSlaClocks.state} <> 'met' AND ${crmSlaClocks.breachedAt} IS NOT NULL)::int`,
        running: sql<number>`count(*) FILTER (WHERE ${crmSlaClocks.state} <> 'met' AND ${crmSlaClocks.breachedAt} IS NULL)::int`,
        average: sql<string | null>`avg(${crmSlaClocks.metElapsedSeconds}) FILTER (WHERE ${crmSlaClocks.state} = 'met')`,
      })
      .from(crmSlaClocks)
      .innerJoin(crmCases, eq(crmCases.id, crmSlaClocks.caseId))
      .innerJoin(sql`${crmQueues} q`, sql`q.id = ${crmCases.queueId}`)
      .where(and(eq(crmSlaClocks.companyId, companyId), sql`${crmSlaClocks.startedAt} >= ${from.toISOString()}::timestamptz AND ${crmSlaClocks.startedAt} < ${to.toISOString()}::timestamptz`))
      .groupBy(label)
      .orderBy(label);
    return rows.map((r) => ({ label: r.label.replace(/first_response/g, 'First reply').replace(/resolution/g, 'Resolution'), started: r.started, metInTime: r.metInTime, metLate: r.metLate, breachedOpen: r.breachedOpen, running: r.running, averageMinutes: r.average === null ? null : Math.round(Number(r.average) / 60) }));
  };
  return { byKind: await group('kind'), byQueue: await group('queue') };
}
