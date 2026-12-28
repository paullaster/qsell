import { and, asc, desc, eq, sql, type SQL } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { crmActivities, crmActivityRules, crmCases, crmLeads, crmOpportunities, customers, users } from '@/server/db/drizzle/schema';
import { ACTIVE_STAFF_ACCOUNT } from '@/server/domains/auth/staff-accounts';
import { decodeCursor, encodeCursor, escapeLike } from '@/server/domains/lookups/request';
import { addDays, type ActivityFilter, type ActivityInput, type ActivityKind, type RuleTrigger, whenOf, type When } from '@/lib/crm-activities';
import { CrmError } from './contacts';
import { ownerNames } from './leads';
import { recordTimeline } from './timeline';

const PAGE = 30;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface ActivityRow {
  id: string;
  kind: ActivityKind;
  subject: string;
  notes: string | null;
  ownerId: string;
  ownerName: string | null;
  customerId: string | null;
  customerName: string | null;
  leadId: string | null;
  opportunityId: string | null;
  caseId: string | null;
  /** What it is about, in words: the lead, deal or case. */
  about: string | null;
  dueOn: string | null;
  dueMinute: number | null;
  durationMinutes: number | null;
  repeatEveryDays: number | null;
  status: 'open' | 'done' | 'cancelled';
  outcome: string | null;
  when: When;
  version: number;
}

const aboutWords = (lead: string | null, deal: string | null, kase: string | null): string | null => {
  if (lead !== null) return `Lead ${lead}`;
  if (deal !== null) return `Deal ${deal}`;
  return kase === null ? null : `Case ${kase}`;
};

export interface Clock {
  today: string;
  nowMinute: number;
}

export interface ActivityViewer {
  userId: string;
  /** Whether the person may see and change other people's activities. */
  wide: boolean;
}

async function checkLinks(db: Pick<DrizzleDb, 'select'>, companyId: string, i: ActivityInput): Promise<string | null> {
  let customerId = i.customerId;
  const own = (row: { customerId: string | null } | undefined, what: string): void => {
    if (row === undefined) throw new CrmError(`That ${what} could not be found.`, 'NOT_FOUND');
    if (row.customerId !== null && customerId !== null && row.customerId !== customerId) throw new CrmError(`That ${what} belongs to another customer.`, 'CONFLICT');
    customerId = customerId ?? row.customerId;
  };
  if (i.leadId !== null) own((await db.select({ customerId: crmLeads.customerId }).from(crmLeads).where(and(eq(crmLeads.id, i.leadId), eq(crmLeads.companyId, companyId))).limit(1))[0], 'lead');
  if (i.opportunityId !== null) own((await db.select({ customerId: crmOpportunities.customerId }).from(crmOpportunities).where(and(eq(crmOpportunities.id, i.opportunityId), eq(crmOpportunities.companyId, companyId))).limit(1))[0], 'deal');
  if (i.caseId !== null) own((await db.select({ customerId: crmCases.customerId }).from(crmCases).where(and(eq(crmCases.id, i.caseId), eq(crmCases.companyId, companyId))).limit(1))[0], 'case');
  if (customerId !== null) {
    const [c] = await db.select({ id: customers.id }).from(customers).where(and(eq(customers.id, customerId), eq(customers.companyId, companyId))).limit(1);
    if (c === undefined) throw new CrmError('That customer could not be found.', 'NOT_FOUND');
  }
  return customerId;
}

/** Makes an activity. It is for the person making it unless they may give work to others, and then only to a staff account. */
export async function createActivity(db: DrizzleDb, companyId: string, actor: { id: string; canAssign: boolean }, input: ActivityInput, extra: { repeatedFrom?: string } = {}): Promise<string> {
  const owner = input.ownerId ?? actor.id;
  if (owner !== actor.id) {
    if (!actor.canAssign) throw new CrmError('You may only make activities for yourself.', 'CONFLICT');
    if (!UUID.test(owner)) throw new CrmError('That person could not be found.', 'NOT_FOUND');
    const [u] = await db.select({ id: users.id }).from(users).where(and(eq(users.id, owner), ACTIVE_STAFF_ACCOUNT)).limit(1);
    if (u === undefined) throw new CrmError('Only staff accounts can be given an activity.', 'INVALID');
  }
  const customerId = await checkLinks(db, companyId, input);
  return await db.transaction(async (tx) => {
    const [row] = await tx.insert(crmActivities).values({ companyId, kind: input.kind, subject: input.subject, notes: input.notes, ownerId: owner, assignedBy: actor.id, customerId, leadId: input.leadId, opportunityId: input.opportunityId, caseId: input.caseId, dueOn: input.dueOn, dueMinute: input.dueMinute, durationMinutes: input.durationMinutes, repeatEveryDays: input.repeatEveryDays, repeatedFrom: extra.repeatedFrom ?? null, createdBy: actor.id }).returning({ id: crmActivities.id });
    if (row === undefined) throw new Error('The activity was not saved.');
    if (customerId !== null) await recordTimeline(tx, { companyId, customerId, subjectType: 'activity', subjectId: row.id, kind: 'activity.created', summary: `${input.subject}${input.dueOn === null ? '' : ` (due ${input.dueOn})`}`, actorId: actor.id });
    return row.id;
  });
}

async function activityOf(tx: Pick<DrizzleDb, 'select'>, companyId: string, id: string, viewer: ActivityViewer) {
  const [a] = await tx.select().from(crmActivities).where(and(eq(crmActivities.id, id), eq(crmActivities.companyId, companyId))).limit(1).for('update');
  // Someone else's activity is not found unless the person may work with everyone's.
  if (a === undefined || (a.ownerId !== viewer.userId && !viewer.wide)) throw new CrmError('That activity could not be found.', 'NOT_FOUND');
  return a;
}

export async function updateActivity(db: DrizzleDb, companyId: string, viewer: ActivityViewer, id: string, input: ActivityInput, expectedVersion: number | undefined): Promise<void> {
  await db.transaction(async (tx) => {
    const a = await activityOf(tx, companyId, id, viewer);
    if (a.status !== 'open') throw new CrmError('A finished activity is not changed.', 'CONFLICT');
    if (expectedVersion !== undefined && expectedVersion !== a.version) throw new CrmError('Someone else changed this activity. Open it again to see their changes.', 'CONFLICT');
    await tx.update(crmActivities).set({ kind: input.kind, subject: input.subject, notes: input.notes, dueOn: input.dueOn, dueMinute: input.dueMinute, durationMinutes: input.durationMinutes, repeatEveryDays: input.repeatEveryDays, version: a.version + 1, updatedAt: new Date() }).where(eq(crmActivities.id, id));
  });
}

/** Marks an activity done with what came of it. One that repeats makes the next, counted from the day it was due and never in the past. */
export async function completeActivity(db: DrizzleDb, companyId: string, viewer: ActivityViewer, id: string, outcome: string | null, clock: Clock): Promise<{ nextId: string | null }> {
  const trimmed = outcome?.trim().slice(0, 1000) ?? '';
  const done = await db.transaction(async (tx) => {
    const a = await activityOf(tx, companyId, id, viewer);
    if (a.status !== 'open') throw new CrmError('This activity is already finished.', 'CONFLICT');
    await tx.update(crmActivities).set({ status: 'done', doneAt: new Date(), outcome: trimmed === '' ? null : trimmed, version: a.version + 1, updatedAt: new Date() }).where(eq(crmActivities.id, id));
    if (a.customerId !== null) await recordTimeline(tx, { companyId, customerId: a.customerId, subjectType: 'activity', subjectId: id, kind: 'activity.done', summary: `${a.subject} was done`, actorId: viewer.userId });
    return a;
  });
  if (done.repeatEveryDays === null || done.dueOn === null) return { nextId: null };
  const next = addDays(done.dueOn, done.repeatEveryDays);
  const dueOn = next < clock.today ? clock.today : next;
  const nextId = await createActivity(db, companyId, { id: done.ownerId, canAssign: false }, { kind: done.kind as ActivityKind, subject: done.subject, notes: done.notes, ownerId: null, customerId: done.customerId, leadId: done.leadId, opportunityId: done.opportunityId, caseId: done.caseId, dueOn, dueMinute: done.dueMinute, durationMinutes: done.durationMinutes, repeatEveryDays: done.repeatEveryDays }, { repeatedFrom: id });
  return { nextId };
}

export async function cancelActivity(db: DrizzleDb, companyId: string, viewer: ActivityViewer, id: string): Promise<void> {
  await db.transaction(async (tx) => {
    const a = await activityOf(tx, companyId, id, viewer);
    if (a.status !== 'open') throw new CrmError('This activity is already finished.', 'CONFLICT');
    await tx.update(crmActivities).set({ status: 'cancelled', version: a.version + 1, updatedAt: new Date() }).where(eq(crmActivities.id, id));
  });
}

export async function rescheduleActivity(db: DrizzleDb, companyId: string, viewer: ActivityViewer, id: string, dueOn: string, dueMinute: number | null): Promise<void> {
  await db.transaction(async (tx) => {
    const a = await activityOf(tx, companyId, id, viewer);
    if (a.status !== 'open') throw new CrmError('A finished activity is not moved.', 'CONFLICT');
    await tx.update(crmActivities).set({ dueOn, dueMinute, version: a.version + 1, updatedAt: new Date() }).where(eq(crmActivities.id, id));
  });
}

// ── Looking ───────────────────────────────────────────────────────────────

function conditions(companyId: string, f: ActivityFilter, v: ActivityViewer, c: Clock): SQL[] {
  const w: SQL[] = [eq(crmActivities.companyId, companyId)];
  // Without the wide right, only the person's own, whatever was asked for.
  if (!v.wide || f.who === 'me') w.push(eq(crmActivities.ownerId, v.userId));
  else if (f.who !== 'anyone') w.push(eq(crmActivities.ownerId, f.who));
  const open = eq(crmActivities.status, 'open');
  const week = addDays(c.today, 7);
  if (f.view === 'done') w.push(sql`${crmActivities.status} IN ('done', 'cancelled')`);
  else w.push(open);
  if (f.view === 'overdue') w.push(sql`(${crmActivities.dueOn} < ${c.today}::date OR (${crmActivities.dueOn} = ${c.today}::date AND ${crmActivities.dueMinute} IS NOT NULL AND ${crmActivities.dueMinute} < ${c.nowMinute}))`);
  if (f.view === 'today') w.push(sql`(${crmActivities.dueOn} = ${c.today}::date AND (${crmActivities.dueMinute} IS NULL OR ${crmActivities.dueMinute} >= ${c.nowMinute}))`);
  if (f.view === 'week') w.push(sql`${crmActivities.dueOn} > ${c.today}::date AND ${crmActivities.dueOn} <= ${week}::date`);
  if (f.view === 'undated') w.push(sql`${crmActivities.dueOn} IS NULL`);
  if (f.kind !== '') w.push(eq(crmActivities.kind, f.kind));
  if (f.customerId !== '') w.push(eq(crmActivities.customerId, f.customerId));
  if (f.query !== '') w.push(sql`(${crmActivities.subject} ILIKE ${`%${escapeLike(f.query)}%`})`);
  return w;
}

export async function listActivities(db: DrizzleDb, companyId: string, f: ActivityFilter, v: ActivityViewer, c: Clock, cursor: string | null): Promise<{ rows: ActivityRow[]; next: string | null }> {
  // Soonest first, with the ones that have no day last; newest first when asked. The id breaks every tie.
  const key = f.sort === 'newest' ? sql`${crmActivities.createdAt}` : sql`coalesce(${crmActivities.dueOn}::text, '9999-12-31') || lpad(coalesce(${crmActivities.dueMinute}, 0)::text, 4, '0')`;
  const newest = f.sort === 'newest';
  const after = cursor === null ? null : decodeCursor(cursor);
  const keyset = after === null ? [] : [sql`(${key}, ${crmActivities.id}) ${newest ? sql`<` : sql`>`} (${after.k}${newest ? sql`::timestamptz` : sql`::text`}, ${after.id}::uuid)`];
  const found = await db
    .select({ a: crmActivities, customerName: customers.name, leadName: crmLeads.name, dealName: crmOpportunities.name, caseNumber: crmCases.number, k: sql<string>`(${key})::text` })
    .from(crmActivities)
    .leftJoin(customers, eq(customers.id, crmActivities.customerId))
    .leftJoin(crmLeads, eq(crmLeads.id, crmActivities.leadId))
    .leftJoin(crmOpportunities, eq(crmOpportunities.id, crmActivities.opportunityId))
    .leftJoin(crmCases, eq(crmCases.id, crmActivities.caseId))
    .where(and(...conditions(companyId, f, v, c), ...keyset))
    .orderBy(newest ? sql`${key} DESC, ${crmActivities.id} DESC` : sql`${key} ASC, ${crmActivities.id} ASC`)
    .limit(PAGE + 1);
  const page = found.slice(0, PAGE);
  const names = await ownerNames(db, page.map((r) => r.a.ownerId));
  const last = page.at(-1);
  return {
    rows: page.map((r): ActivityRow => ({
      id: r.a.id,
      kind: r.a.kind as ActivityKind,
      subject: r.a.subject,
      notes: r.a.notes,
      ownerId: r.a.ownerId,
      ownerName: names.get(r.a.ownerId) ?? null,
      customerId: r.a.customerId,
      customerName: r.customerName,
      leadId: r.a.leadId,
      opportunityId: r.a.opportunityId,
      caseId: r.a.caseId,
      about: aboutWords(r.leadName, r.dealName, r.caseNumber),
      dueOn: r.a.dueOn,
      dueMinute: r.a.dueMinute,
      durationMinutes: r.a.durationMinutes,
      repeatEveryDays: r.a.repeatEveryDays,
      status: r.a.status as ActivityRow['status'],
      outcome: r.a.outcome,
      when: whenOf(r.a, c.today, c.nowMinute),
      version: r.a.version,
    })),
    next: found.length > PAGE && last !== undefined ? encodeCursor({ k: last.k, id: last.a.id }) : null,
  };
}

export interface ActivityTotals {
  overdue: number;
  today: number;
  week: number;
  undated: number;
  days: { day: string; count: number }[];
}

/** Counts over the person's open activities, whatever view is showing, and the next seven days one by one. */
export async function activityTotals(db: DrizzleDb, companyId: string, f: ActivityFilter, v: ActivityViewer, c: Clock): Promise<ActivityTotals> {
  const base = conditions(companyId, { ...f, view: 'open', kind: '', query: '' }, v, c);
  const week = addDays(c.today, 7);
  const [row] = await db
    .select({
      overdue: sql<number>`count(*) FILTER (WHERE ${crmActivities.dueOn} < ${c.today}::date OR (${crmActivities.dueOn} = ${c.today}::date AND ${crmActivities.dueMinute} IS NOT NULL AND ${crmActivities.dueMinute} < ${c.nowMinute}))::int`,
      today: sql<number>`count(*) FILTER (WHERE ${crmActivities.dueOn} = ${c.today}::date AND (${crmActivities.dueMinute} IS NULL OR ${crmActivities.dueMinute} >= ${c.nowMinute}))::int`,
      week: sql<number>`count(*) FILTER (WHERE ${crmActivities.dueOn} > ${c.today}::date AND ${crmActivities.dueOn} <= ${week}::date)::int`,
      undated: sql<number>`count(*) FILTER (WHERE ${crmActivities.dueOn} IS NULL)::int`,
    })
    .from(crmActivities)
    .where(and(...base));
  const days = await db
    .select({ day: sql<string>`${crmActivities.dueOn}::text`, count: sql<number>`count(*)::int` })
    .from(crmActivities)
    .where(and(...base, sql`${crmActivities.dueOn} >= ${c.today}::date AND ${crmActivities.dueOn} <= ${week}::date`))
    .groupBy(crmActivities.dueOn)
    .orderBy(asc(crmActivities.dueOn));
  return { overdue: row?.overdue ?? 0, today: row?.today ?? 0, week: row?.week ?? 0, undated: row?.undated ?? 0, days };
}

/** The open activities about one thing, soonest first, for the screens of a lead, a deal or a case. */
export async function openActivitiesAbout(db: DrizzleDb, companyId: string, about: { leadId?: string; opportunityId?: string; caseId?: string; customerId?: string }): Promise<{ id: string; kind: ActivityKind; subject: string; dueOn: string | null }[]> {
  const w: SQL[] = [eq(crmActivities.companyId, companyId), eq(crmActivities.status, 'open')];
  if (about.leadId !== undefined) w.push(eq(crmActivities.leadId, about.leadId));
  if (about.opportunityId !== undefined) w.push(eq(crmActivities.opportunityId, about.opportunityId));
  if (about.caseId !== undefined) w.push(eq(crmActivities.caseId, about.caseId));
  if (about.customerId !== undefined) w.push(eq(crmActivities.customerId, about.customerId));
  const rows = await db.select({ id: crmActivities.id, kind: crmActivities.kind, subject: crmActivities.subject, dueOn: crmActivities.dueOn }).from(crmActivities).where(and(...w)).orderBy(sql`${crmActivities.dueOn} ASC NULLS LAST`, desc(crmActivities.createdAt)).limit(20);
  return rows.map((r) => ({ id: r.id, kind: r.kind as ActivityKind, subject: r.subject, dueOn: r.dueOn }));
}

// ── The company's follow-up rules ─────────────────────────────────────────

export interface RuleRow {
  id: string;
  trigger: RuleTrigger;
  kind: ActivityKind;
  subject: string;
  daysAfter: number;
  isActive: boolean;
}

export async function listActivityRules(db: DrizzleDb, companyId: string): Promise<RuleRow[]> {
  const rows = await db.select().from(crmActivityRules).where(eq(crmActivityRules.companyId, companyId)).orderBy(asc(crmActivityRules.createdAt));
  return rows.map((r) => ({ id: r.id, trigger: r.trigger as RuleTrigger, kind: r.kind as ActivityKind, subject: r.subject, daysAfter: r.daysAfter, isActive: r.isActive }));
}

export async function addActivityRule(db: DrizzleDb, companyId: string, r: { trigger: RuleTrigger; kind: ActivityKind; subject: string; daysAfter: number }): Promise<void> {
  await db.insert(crmActivityRules).values({ companyId, ...r });
}

export async function setActivityRuleActive(db: DrizzleDb, companyId: string, id: string, active: boolean): Promise<void> {
  const done = await db.update(crmActivityRules).set({ isActive: active }).where(and(eq(crmActivityRules.id, id), eq(crmActivityRules.companyId, companyId))).returning({ id: crmActivityRules.id });
  if (done.length === 0) throw new CrmError('That rule could not be found.', 'NOT_FOUND');
}

export async function removeActivityRule(db: DrizzleDb, companyId: string, id: string): Promise<void> {
  await db.delete(crmActivityRules).where(and(eq(crmActivityRules.id, id), eq(crmActivityRules.companyId, companyId)));
}

/**
 * Makes the activities the company's rules ask for when something happens. It never stops the thing that happened: a failure is written to the
 * log and the work goes on.
 */
export async function applyActivityRules(db: DrizzleDb, companyId: string, trigger: RuleTrigger, ctx: { ownerId: string; customerId: string | null; leadId?: string | null; opportunityId?: string | null; caseId?: string | null }, today: string): Promise<number> {
  try {
    const rules = await db.select().from(crmActivityRules).where(and(eq(crmActivityRules.companyId, companyId), eq(crmActivityRules.trigger, trigger), eq(crmActivityRules.isActive, true)));
    let made = 0;
    for (const r of rules) {
      await createActivity(db, companyId, { id: ctx.ownerId, canAssign: false }, { kind: r.kind as ActivityKind, subject: r.subject, notes: null, ownerId: null, customerId: ctx.customerId, leadId: ctx.leadId ?? null, opportunityId: ctx.opportunityId ?? null, caseId: ctx.caseId ?? null, dueOn: addDays(today, r.daysAfter), dueMinute: null, durationMinutes: null, repeatEveryDays: null });
      made += 1;
    }
    return made;
  } catch (error) {
    console.error('[crm] follow-up rules could not be applied', error);
    return 0;
  }
}
