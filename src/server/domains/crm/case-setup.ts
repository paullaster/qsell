import { and, asc, eq, sql } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { crmCasePriorities, crmCaseTypes, crmQueueMembers, crmQueues, crmResolutionCodes } from '@/server/db/drizzle/schema';
import { STARTING_CASE_TYPES, STARTING_PRIORITIES, STARTING_QUEUE, STARTING_RESOLUTIONS } from '@/lib/crm-cases';
import { CrmError } from './contacts';

const clean = (raw: string, max = 80): string => raw.trim().replace(/\s+/g, ' ').slice(0, max);

export interface NamedRow {
  id: string;
  name: string;
  isActive: boolean;
}
export interface PriorityRow extends NamedRow {
  rank: number;
  isDefault: boolean;
}
export interface QueueRow extends NamedRow {
  isDefault: boolean;
  members: string[];
}

/** The company's case types; the starting list is made the first time they are read. */
export async function listCaseTypes(db: DrizzleDb, companyId: string): Promise<NamedRow[]> {
  const read = async () => await db.select().from(crmCaseTypes).where(eq(crmCaseTypes.companyId, companyId)).orderBy(asc(sql`lower(${crmCaseTypes.name})`));
  let rows = await read();
  if (rows.length === 0) {
    await db.insert(crmCaseTypes).values(STARTING_CASE_TYPES.map((name) => ({ companyId, name }))).onConflictDoNothing();
    rows = await read();
  }
  return rows.map((r) => ({ id: r.id, name: r.name, isActive: r.isActive }));
}

export async function listResolutionCodes(db: DrizzleDb, companyId: string): Promise<NamedRow[]> {
  const read = async () => await db.select().from(crmResolutionCodes).where(eq(crmResolutionCodes.companyId, companyId)).orderBy(asc(sql`lower(${crmResolutionCodes.name})`));
  let rows = await read();
  if (rows.length === 0) {
    await db.insert(crmResolutionCodes).values(STARTING_RESOLUTIONS.map((name) => ({ companyId, name }))).onConflictDoNothing();
    rows = await read();
  }
  return rows.map((r) => ({ id: r.id, name: r.name, isActive: r.isActive }));
}

export async function listPriorities(db: DrizzleDb, companyId: string): Promise<PriorityRow[]> {
  const read = async () => await db.select().from(crmCasePriorities).where(eq(crmCasePriorities.companyId, companyId)).orderBy(asc(crmCasePriorities.rank), asc(crmCasePriorities.id));
  let rows = await read();
  if (rows.length === 0) {
    await db.insert(crmCasePriorities).values(STARTING_PRIORITIES.map((p) => ({ companyId, name: p.name, rank: p.rank, isDefault: 'isDefault' in p }))).onConflictDoNothing();
    rows = await read();
  }
  return rows.map((r) => ({ id: r.id, name: r.name, rank: r.rank, isDefault: r.isDefault, isActive: r.isActive }));
}

export async function listQueues(db: DrizzleDb, companyId: string): Promise<QueueRow[]> {
  const read = async () => await db.select().from(crmQueues).where(eq(crmQueues.companyId, companyId)).orderBy(asc(sql`lower(${crmQueues.name})`));
  let rows = await read();
  if (rows.length === 0) {
    await db.insert(crmQueues).values({ companyId, name: STARTING_QUEUE, isDefault: true }).onConflictDoNothing();
    rows = await read();
  }
  const members = rows.length === 0 ? [] : await db.select().from(crmQueueMembers).where(sql`${crmQueueMembers.queueId} IN (${sql.join(rows.map((r) => sql`${r.id}::uuid`), sql`, `)})`);
  return rows.map((r) => ({ id: r.id, name: r.name, isActive: r.isActive, isDefault: r.isDefault, members: members.filter((m) => m.queueId === r.id).map((m) => m.userId) }));
}

async function addNamed(db: DrizzleDb, table: typeof crmCaseTypes | typeof crmResolutionCodes, companyId: string, name: string, what: string): Promise<void> {
  const n = clean(name);
  if (n === '') throw new CrmError(`Enter a name for the ${what}.`);
  const added = await db.insert(table).values({ companyId, name: n }).onConflictDoNothing().returning({ id: table.id });
  if (added.length === 0) throw new CrmError(`There is already a ${what} with that name.`, 'CONFLICT');
}

export async function addCaseType(db: DrizzleDb, companyId: string, name: string): Promise<void> {
  await listCaseTypes(db, companyId);
  await addNamed(db, crmCaseTypes, companyId, name, 'case type');
}
export async function addResolutionCode(db: DrizzleDb, companyId: string, name: string): Promise<void> {
  await listResolutionCodes(db, companyId);
  await addNamed(db, crmResolutionCodes, companyId, name, 'resolution');
}

export async function setCaseTypeActive(db: DrizzleDb, companyId: string, id: string, active: boolean): Promise<void> {
  const done = await db.update(crmCaseTypes).set({ isActive: active }).where(and(eq(crmCaseTypes.id, id), eq(crmCaseTypes.companyId, companyId))).returning({ id: crmCaseTypes.id });
  if (done.length === 0) throw new CrmError('That case type could not be found.', 'NOT_FOUND');
}
export async function setResolutionCodeActive(db: DrizzleDb, companyId: string, id: string, active: boolean): Promise<void> {
  const done = await db.update(crmResolutionCodes).set({ isActive: active }).where(and(eq(crmResolutionCodes.id, id), eq(crmResolutionCodes.companyId, companyId))).returning({ id: crmResolutionCodes.id });
  if (done.length === 0) throw new CrmError('That resolution could not be found.', 'NOT_FOUND');
}

export async function addPriority(db: DrizzleDb, companyId: string, name: string, rank: number): Promise<void> {
  const n = clean(name, 40);
  if (n === '') throw new CrmError('Enter a name for the priority.');
  if (!Number.isInteger(rank) || rank < 1 || rank > 99) throw new CrmError('The rank is a whole number from 1 to 99; a bigger number is more urgent.');
  await listPriorities(db, companyId);
  const added = await db.insert(crmCasePriorities).values({ companyId, name: n, rank }).onConflictDoNothing().returning({ id: crmCasePriorities.id });
  if (added.length === 0) throw new CrmError('There is already a priority with that name.', 'CONFLICT');
}

export async function setPriorityActive(db: DrizzleDb, companyId: string, id: string, active: boolean): Promise<void> {
  const [p] = await db.select().from(crmCasePriorities).where(and(eq(crmCasePriorities.id, id), eq(crmCasePriorities.companyId, companyId))).limit(1);
  if (p === undefined) throw new CrmError('That priority could not be found.', 'NOT_FOUND');
  if (!active && p.isDefault) throw new CrmError('New cases start with this priority. Make another the default first.', 'CONFLICT');
  await db.update(crmCasePriorities).set({ isActive: active }).where(eq(crmCasePriorities.id, id));
}

export async function makeDefaultPriority(db: DrizzleDb, companyId: string, id: string): Promise<void> {
  await db.transaction(async (tx) => {
    const [p] = await tx.select().from(crmCasePriorities).where(and(eq(crmCasePriorities.id, id), eq(crmCasePriorities.companyId, companyId))).limit(1);
    if (p === undefined) throw new CrmError('That priority could not be found.', 'NOT_FOUND');
    if (!p.isActive) throw new CrmError('Use this priority again before making it the default.', 'CONFLICT');
    await tx.update(crmCasePriorities).set({ isDefault: false }).where(and(eq(crmCasePriorities.companyId, companyId), eq(crmCasePriorities.isDefault, true)));
    await tx.update(crmCasePriorities).set({ isDefault: true }).where(eq(crmCasePriorities.id, id));
  });
}

export async function addQueue(db: DrizzleDb, companyId: string, name: string): Promise<void> {
  const n = clean(name, 60);
  if (n === '') throw new CrmError('Enter a name for the queue.');
  await listQueues(db, companyId);
  const added = await db.insert(crmQueues).values({ companyId, name: n }).onConflictDoNothing().returning({ id: crmQueues.id });
  if (added.length === 0) throw new CrmError('There is already a queue with that name.', 'CONFLICT');
}

export async function setQueueActive(db: DrizzleDb, companyId: string, id: string, active: boolean): Promise<void> {
  const [q] = await db.select().from(crmQueues).where(and(eq(crmQueues.id, id), eq(crmQueues.companyId, companyId))).limit(1);
  if (q === undefined) throw new CrmError('That queue could not be found.', 'NOT_FOUND');
  if (!active && q.isDefault) throw new CrmError('New cases start in this queue. Make another the default first.', 'CONFLICT');
  await db.update(crmQueues).set({ isActive: active }).where(eq(crmQueues.id, id));
}

export async function makeDefaultQueue(db: DrizzleDb, companyId: string, id: string): Promise<void> {
  await db.transaction(async (tx) => {
    const [q] = await tx.select().from(crmQueues).where(and(eq(crmQueues.id, id), eq(crmQueues.companyId, companyId))).limit(1);
    if (q === undefined) throw new CrmError('That queue could not be found.', 'NOT_FOUND');
    if (!q.isActive) throw new CrmError('Use this queue again before making it the default.', 'CONFLICT');
    await tx.update(crmQueues).set({ isDefault: false }).where(and(eq(crmQueues.companyId, companyId), eq(crmQueues.isDefault, true)));
    await tx.update(crmQueues).set({ isDefault: true }).where(eq(crmQueues.id, id));
  });
}

/** Adds a person to a queue. Only staff accounts are offered, and the account is checked again by the caller before this is reached. */
export async function addQueueMember(db: DrizzleDb, companyId: string, queueId: string, userId: string): Promise<void> {
  const [q] = await db.select({ id: crmQueues.id }).from(crmQueues).where(and(eq(crmQueues.id, queueId), eq(crmQueues.companyId, companyId))).limit(1);
  if (q === undefined) throw new CrmError('That queue could not be found.', 'NOT_FOUND');
  await db.insert(crmQueueMembers).values({ queueId, userId }).onConflictDoNothing();
}

export async function removeQueueMember(db: DrizzleDb, companyId: string, queueId: string, userId: string): Promise<void> {
  const [q] = await db.select({ id: crmQueues.id }).from(crmQueues).where(and(eq(crmQueues.id, queueId), eq(crmQueues.companyId, companyId))).limit(1);
  if (q === undefined) throw new CrmError('That queue could not be found.', 'NOT_FOUND');
  await db.delete(crmQueueMembers).where(and(eq(crmQueueMembers.queueId, queueId), eq(crmQueueMembers.userId, userId)));
}
