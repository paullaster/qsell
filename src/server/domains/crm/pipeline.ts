import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { crmLossReasons, crmOpportunities, crmPipelines, crmStages } from '@/server/db/drizzle/schema';
import { STARTING_LOSS_REASONS, STARTING_PIPELINE } from '@/lib/crm-opportunities';
import { CrmError } from './contacts';

export interface StageRow {
  id: string;
  name: string;
  position: number;
  probability: number | null;
  kind: 'open' | 'won' | 'lost';
}
export interface PipelineRow {
  id: string;
  name: string;
  isDefault: boolean;
  isActive: boolean;
  stages: StageRow[];
}

const kindAt = (index: number): 'open' | 'won' | 'lost' => {
  const opens = STARTING_PIPELINE.open.length;
  if (index < opens) return 'open';
  return index === opens ? 'won' : 'lost';
};

const clean = (raw: string, max: number): string => raw.trim().replace(/\s+/g, ' ').slice(0, max);

/** The company's pipelines with their steps in order. The first time a company asks, the starting pipeline is made; after that it is theirs. */
export async function listPipelines(db: DrizzleDb, companyId: string): Promise<PipelineRow[]> {
  const readAll = async () => {
    const pipelines = await db.select().from(crmPipelines).where(eq(crmPipelines.companyId, companyId)).orderBy(asc(crmPipelines.createdAt), asc(crmPipelines.id));
    const stages = pipelines.length === 0 ? [] : await db.select().from(crmStages).where(inArray(crmStages.pipelineId, pipelines.map((p) => p.id))).orderBy(asc(crmStages.position), asc(crmStages.id));
    return pipelines.map((p): PipelineRow => ({ id: p.id, name: p.name, isDefault: p.isDefault, isActive: p.isActive, stages: stages.filter((s) => s.pipelineId === p.id).map((s) => ({ id: s.id, name: s.name, position: s.position, probability: s.probability, kind: s.kind as StageRow['kind'] })) }));
  };
  let rows = await readAll();
  if (rows.length === 0) {
    await db.transaction(async (tx) => {
      // Two first readers at once: the second finds the pipeline the first made.
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`crm-pipeline:${companyId}`}))`);
      const [have] = await tx.select({ id: crmPipelines.id }).from(crmPipelines).where(eq(crmPipelines.companyId, companyId)).limit(1);
      if (have !== undefined) return;
      const [p] = await tx.insert(crmPipelines).values({ companyId, name: STARTING_PIPELINE.name, isDefault: true }).returning();
      if (p === undefined) return;
      const names = [...STARTING_PIPELINE.open, STARTING_PIPELINE.won, STARTING_PIPELINE.lost];
      await tx.insert(crmStages).values(names.map((name, index) => ({ companyId, pipelineId: p.id, name, position: index + 1, kind: kindAt(index) })));
    });
    rows = await readAll();
  }
  return rows;
}

export async function addPipeline(db: DrizzleDb, companyId: string, name: string): Promise<void> {
  const n = clean(name, 60);
  if (n === '') throw new CrmError('Enter a name for the pipeline.');
  await listPipelines(db, companyId);
  await db.transaction(async (tx) => {
    const [p] = await tx.insert(crmPipelines).values({ companyId, name: n }).onConflictDoNothing().returning();
    if (p === undefined) throw new CrmError('There is already a pipeline with that name.', 'CONFLICT');
    await tx.insert(crmStages).values([
      { companyId, pipelineId: p.id, name: 'New', position: 1, kind: 'open' },
      { companyId, pipelineId: p.id, name: 'Won', position: 2, kind: 'won' },
      { companyId, pipelineId: p.id, name: 'Lost', position: 3, kind: 'lost' },
    ]);
  });
}

async function pipelineOf(db: Pick<DrizzleDb, 'select'>, companyId: string, id: string) {
  const [p] = await db.select().from(crmPipelines).where(and(eq(crmPipelines.id, id), eq(crmPipelines.companyId, companyId))).limit(1);
  if (p === undefined) throw new CrmError('That pipeline could not be found.', 'NOT_FOUND');
  return p;
}

export async function renamePipeline(db: DrizzleDb, companyId: string, id: string, name: string): Promise<void> {
  const n = clean(name, 60);
  if (n === '') throw new CrmError('Enter a name for the pipeline.');
  await pipelineOf(db, companyId, id);
  try {
    await db.update(crmPipelines).set({ name: n }).where(eq(crmPipelines.id, id));
  } catch {
    throw new CrmError('There is already a pipeline with that name.', 'CONFLICT');
  }
}

export async function setPipelineActive(db: DrizzleDb, companyId: string, id: string, active: boolean): Promise<void> {
  const p = await pipelineOf(db, companyId, id);
  if (!active && p.isDefault) throw new CrmError('This is the pipeline new deals start in. Make another pipeline the default first.', 'CONFLICT');
  await db.update(crmPipelines).set({ isActive: active }).where(eq(crmPipelines.id, id));
}

export async function makeDefaultPipeline(db: DrizzleDb, companyId: string, id: string): Promise<void> {
  await db.transaction(async (tx) => {
    const p = await pipelineOf(tx, companyId, id);
    if (!p.isActive) throw new CrmError('Use this pipeline again before making it the default.', 'CONFLICT');
    await tx.update(crmPipelines).set({ isDefault: false }).where(and(eq(crmPipelines.companyId, companyId), eq(crmPipelines.isDefault, true)));
    await tx.update(crmPipelines).set({ isDefault: true }).where(eq(crmPipelines.id, id));
  });
}

async function stageOf(db: Pick<DrizzleDb, 'select'>, companyId: string, id: string) {
  const [s] = await db.select().from(crmStages).where(and(eq(crmStages.id, id), eq(crmStages.companyId, companyId))).limit(1);
  if (s === undefined) throw new CrmError('That step could not be found.', 'NOT_FOUND');
  return s;
}

/** Adds an open step just before the won step, so the closing steps stay at the end. */
export async function addStage(db: DrizzleDb, companyId: string, pipelineId: string, name: string): Promise<void> {
  const n = clean(name, 60);
  if (n === '') throw new CrmError('Enter a name for the step.');
  await db.transaction(async (tx) => {
    await pipelineOf(tx, companyId, pipelineId);
    await tx.execute(sql`SELECT id FROM ${crmStages} WHERE ${crmStages.pipelineId} = ${pipelineId} FOR UPDATE`);
    const [max] = await tx.select({ m: sql<number>`coalesce(max(${crmStages.position}) FILTER (WHERE ${crmStages.kind} = 'open'), 0)::int` }).from(crmStages).where(eq(crmStages.pipelineId, pipelineId));
    const at = (max?.m ?? 0) + 1;
    await tx.update(crmStages).set({ position: sql`${crmStages.position} + 1` }).where(and(eq(crmStages.pipelineId, pipelineId), sql`${crmStages.kind} <> 'open'`));
    const added = await tx.insert(crmStages).values({ companyId, pipelineId, name: n, position: at, kind: 'open' }).onConflictDoNothing().returning({ id: crmStages.id });
    if (added.length === 0) throw new CrmError('There is already a step with that name in this pipeline.', 'CONFLICT');
  });
}

export async function renameStage(db: DrizzleDb, companyId: string, id: string, name: string): Promise<void> {
  const n = clean(name, 60);
  if (n === '') throw new CrmError('Enter a name for the step.');
  await stageOf(db, companyId, id);
  try {
    await db.update(crmStages).set({ name: n }).where(eq(crmStages.id, id));
  } catch {
    throw new CrmError('There is already a step with that name in this pipeline.', 'CONFLICT');
  }
}

export async function setStageProbability(db: DrizzleDb, companyId: string, id: string, probability: number | null): Promise<void> {
  const s = await stageOf(db, companyId, id);
  if (s.kind !== 'open') throw new CrmError('A won deal counts as 100 and a lost one as 0. Only open steps have a chance.', 'INVALID');
  await db.update(crmStages).set({ probability }).where(eq(crmStages.id, id));
}

/** Swaps an open step with the one before or after it. */
export async function moveStage(db: DrizzleDb, companyId: string, id: string, direction: 'up' | 'down'): Promise<void> {
  await db.transaction(async (tx) => {
    const s = await stageOf(tx, companyId, id);
    if (s.kind !== 'open') throw new CrmError('The won and lost steps stay at the end.', 'INVALID');
    await tx.execute(sql`SELECT id FROM ${crmStages} WHERE ${crmStages.pipelineId} = ${s.pipelineId} FOR UPDATE`);
    const open = await tx.select().from(crmStages).where(and(eq(crmStages.pipelineId, s.pipelineId), eq(crmStages.kind, 'open'))).orderBy(asc(crmStages.position), asc(crmStages.id));
    const at = open.findIndex((x) => x.id === id);
    const other = open[direction === 'up' ? at - 1 : at + 1];
    if (other === undefined) return;
    // Positions have no unique rule, so two updates swap them.
    await tx.update(crmStages).set({ position: other.position }).where(eq(crmStages.id, s.id));
    await tx.update(crmStages).set({ position: s.position }).where(eq(crmStages.id, other.id));
  });
}

/** Removes an open step nobody is in. The last open step, and the won and lost steps, stay. */
export async function removeStage(db: DrizzleDb, companyId: string, id: string): Promise<void> {
  const s = await stageOf(db, companyId, id);
  if (s.kind !== 'open') throw new CrmError('The won and lost steps cannot be removed.', 'CONFLICT');
  const [others] = await db.select({ n: sql<number>`count(*)::int` }).from(crmStages).where(and(eq(crmStages.pipelineId, s.pipelineId), eq(crmStages.kind, 'open')));
  if ((others?.n ?? 0) <= 1) throw new CrmError('A pipeline needs at least one open step.', 'CONFLICT');
  const [used] = await db.select({ n: sql<number>`count(*)::int` }).from(crmOpportunities).where(eq(crmOpportunities.stageId, id));
  if ((used?.n ?? 0) > 0) throw new CrmError(`${String(used?.n ?? 0)} deals are in this step. Move them first.`, 'CONFLICT');
  await db.delete(crmStages).where(eq(crmStages.id, id));
}

export interface LossReasonRow {
  id: string;
  name: string;
  isActive: boolean;
}

export async function listLossReasons(db: DrizzleDb, companyId: string): Promise<LossReasonRow[]> {
  const read = async () => await db.select().from(crmLossReasons).where(eq(crmLossReasons.companyId, companyId)).orderBy(asc(sql`lower(${crmLossReasons.name})`));
  let rows = await read();
  if (rows.length === 0) {
    await db.insert(crmLossReasons).values(STARTING_LOSS_REASONS.map((name) => ({ companyId, name }))).onConflictDoNothing();
    rows = await read();
  }
  return rows.map((r) => ({ id: r.id, name: r.name, isActive: r.isActive }));
}

export async function addLossReason(db: DrizzleDb, companyId: string, name: string): Promise<void> {
  const n = clean(name, 80);
  if (n === '') throw new CrmError('Enter a reason.');
  await listLossReasons(db, companyId);
  const added = await db.insert(crmLossReasons).values({ companyId, name: n }).onConflictDoNothing().returning({ id: crmLossReasons.id });
  if (added.length === 0) throw new CrmError('There is already a reason with that name.', 'CONFLICT');
}

export async function setLossReasonActive(db: DrizzleDb, companyId: string, id: string, active: boolean): Promise<void> {
  const done = await db.update(crmLossReasons).set({ isActive: active }).where(and(eq(crmLossReasons.id, id), eq(crmLossReasons.companyId, companyId))).returning({ id: crmLossReasons.id });
  if (done.length === 0) throw new CrmError('That reason could not be found.', 'NOT_FOUND');
}
