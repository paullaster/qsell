import { and, asc, eq, inArray, sql, type SQL } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { crmContacts, crmLeadSources, crmLossReasons, crmOpportunities, crmOpportunityLines, crmPipelines, crmStages, customers, productUnits, products, salesQuotes, unitsOfMeasure } from '@/server/db/drizzle/schema';
import { decodeCursor, encodeCursor, escapeLike } from '@/server/domains/lookups/request';
import type { OppFilter, OppInput, OppLineInput, OppSort, OppStatus } from '@/lib/crm-opportunities';
import { CrmError } from './contacts';
import { ownerNames, type Viewer } from './leads';
import { listPipelines } from './pipeline';
import { recordTimeline } from './timeline';

const PAGE = 30;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface OppLineView {
  productId: string;
  productName: string;
  unitId: string | null;
  unit: string;
  quantity: number;
}

export interface OppRow {
  id: string;
  name: string;
  customerId: string;
  customerName: string;
  pipelineId: string;
  pipelineName: string;
  stageId: string;
  stageName: string;
  probability: number | null;
  status: OppStatus;
  ownerId: string | null;
  ownerName: string | null;
  expectedValue: number | null;
  expectedClose: string | null;
  sourceId: string | null;
  sourceName: string | null;
  competitor: string | null;
  notes: string | null;
  quoteId: string | null;
  quoteNumber: string | null;
  quoteStatus: string | null;
  quoteConverted: boolean;
  orderId: string | null;
  lossReason: string | null;
  lines: number;
  idle: boolean;
  version: number;
  createdAt: string;
}

export interface OppViewer extends Viewer {
  idleDays: number | null;
}

const SORTS: Record<OppSort, { expr: SQL; dir: 'asc' | 'desc'; cast: string }> = {
  newest: { expr: sql`${crmOpportunities.createdAt}`, dir: 'desc', cast: 'timestamptz' },
  oldest: { expr: sql`${crmOpportunities.createdAt}`, dir: 'asc', cast: 'timestamptz' },
  name: { expr: sql`lower(${crmOpportunities.name})`, dir: 'asc', cast: 'text' },
  name_desc: { expr: sql`lower(${crmOpportunities.name})`, dir: 'desc', cast: 'text' },
  value: { expr: sql`coalesce(${crmOpportunities.expectedValue}, 0)`, dir: 'desc', cast: 'numeric' },
  closing: { expr: sql`coalesce(${crmOpportunities.expectedClose}::text, '9999-12-31')`, dir: 'asc', cast: 'text' },
};

function conditions(companyId: string, f: OppFilter, v: OppViewer): SQL[] {
  const c: SQL[] = [eq(crmOpportunities.companyId, companyId)];
  if (v.scope === 'own' && !v.canSeeAll) c.push(sql`(${crmOpportunities.ownerId} IS NULL OR ${crmOpportunities.ownerId} = ${v.userId})`);
  if (f.query !== '') {
    const like = `%${escapeLike(f.query)}%`;
    c.push(sql`(${crmOpportunities.name} ILIKE ${like} OR EXISTS (SELECT 1 FROM ${customers} cu WHERE cu.id = ${crmOpportunities.customerId} AND cu.name ILIKE ${like}))`);
  }
  if (f.pipelineId !== '') c.push(eq(crmOpportunities.pipelineId, f.pipelineId));
  if (f.stageId !== '') c.push(eq(crmOpportunities.stageId, f.stageId));
  if (f.status !== '') c.push(eq(crmOpportunities.status, f.status));
  if (f.owner === 'me') c.push(eq(crmOpportunities.ownerId, v.userId));
  if (f.owner === 'none') c.push(sql`${crmOpportunities.ownerId} IS NULL`);
  if (f.idle) c.push(v.idleDays === null ? sql`FALSE` : sql`(${crmOpportunities.status} = 'open' AND ${crmOpportunities.updatedAt} <= now() - (${v.idleDays} * interval '1 day'))`);
  return c;
}

export async function listOpportunities(db: DrizzleDb, companyId: string, f: OppFilter, v: OppViewer, cursor: string | null, now: Date = new Date()): Promise<{ rows: OppRow[]; next: string | null }> {
  const s = SORTS[f.sort];
  const after = cursor === null ? null : decodeCursor(cursor);
  const keyset = after === null ? [] : [sql`(${s.expr}, ${crmOpportunities.id}) ${s.dir === 'desc' ? sql`<` : sql`>`} (${after.k}::${sql.raw(s.cast)}, ${after.id}::uuid)`];
  const order = s.dir === 'desc' ? sql`${s.expr} DESC, ${crmOpportunities.id} DESC` : sql`${s.expr} ASC, ${crmOpportunities.id} ASC`;
  const found = await db
    .select({
      o: crmOpportunities,
      customerName: customers.name,
      pipelineName: crmPipelines.name,
      stageName: crmStages.name,
      probability: crmStages.probability,
      quoteNumber: salesQuotes.quoteNumber,
      quoteStatus: salesQuotes.status,
      quoteOrder: salesQuotes.convertedOrderId,
      lossReason: crmLossReasons.name,
      sourceName: crmLeadSources.name,
      lines: sql<number>`(SELECT count(*)::int FROM ${crmOpportunityLines} l WHERE l.opportunity_id = ${crmOpportunities.id})`,
      key: sql<string>`(${s.expr})::text`,
    })
    .from(crmOpportunities)
    .innerJoin(customers, eq(customers.id, crmOpportunities.customerId))
    .innerJoin(crmPipelines, eq(crmPipelines.id, crmOpportunities.pipelineId))
    .innerJoin(crmStages, eq(crmStages.id, crmOpportunities.stageId))
    .leftJoin(salesQuotes, eq(salesQuotes.id, crmOpportunities.quoteId))
    .leftJoin(crmLossReasons, eq(crmLossReasons.id, crmOpportunities.lossReasonId))
    .leftJoin(crmLeadSources, eq(crmLeadSources.id, crmOpportunities.sourceId))
    .where(and(...conditions(companyId, f, v), ...keyset))
    .orderBy(order)
    .limit(PAGE + 1);
  const page = found.slice(0, PAGE);
  const last = page.at(-1);
  const names = await ownerNames(db, page.map((r) => r.o.ownerId));
  return {
    rows: page.map((r): OppRow => ({
      id: r.o.id,
      name: r.o.name,
      customerId: r.o.customerId,
      customerName: r.customerName,
      pipelineId: r.o.pipelineId,
      pipelineName: r.pipelineName,
      stageId: r.o.stageId,
      stageName: r.stageName,
      probability: r.probability,
      status: r.o.status as OppStatus,
      ownerId: r.o.ownerId,
      ownerName: r.o.ownerId === null ? null : (names.get(r.o.ownerId) ?? null),
      expectedValue: r.o.expectedValue === null ? null : Number(r.o.expectedValue),
      expectedClose: r.o.expectedClose,
      sourceId: r.o.sourceId,
      sourceName: r.sourceName,
      competitor: r.o.competitor,
      notes: r.o.notes,
      quoteId: r.o.quoteId,
      quoteNumber: r.quoteNumber,
      quoteStatus: r.quoteStatus,
      quoteConverted: r.quoteOrder !== null,
      orderId: r.o.orderId,
      lossReason: r.lossReason,
      lines: r.lines,
      idle: v.idleDays !== null && r.o.status === 'open' && now.getTime() - r.o.updatedAt.getTime() >= v.idleDays * 86_400_000,
      version: r.o.version,
      createdAt: r.o.createdAt.toISOString(),
    })),
    next: found.length > PAGE && last !== undefined ? encodeCursor({ k: last.key, id: last.o.id }) : null,
  };
}

export interface BoardStage {
  id: string;
  name: string;
  kind: string;
  deals: number;
  value: number;
}
export interface OppTotals {
  count: number;
  value: number;
  idle: number;
  board: BoardStage[];
}

/** Figures over everything the request matches (apart from the step, so the board always shows every step), and the steps of the chosen pipeline with their counts and value. */
export async function opportunityTotals(db: DrizzleDb, companyId: string, f: OppFilter, v: OppViewer): Promise<OppTotals> {
  const where = and(...conditions(companyId, f, v));
  const [row] = await db
    .select({
      count: sql<number>`count(*)::int`,
      value: sql<string>`coalesce(sum(${crmOpportunities.expectedValue}), 0)::text`,
      idle: v.idleDays === null ? sql<number>`0` : sql<number>`count(*) FILTER (WHERE ${crmOpportunities.status} = 'open' AND ${crmOpportunities.updatedAt} <= now() - (${v.idleDays} * interval '1 day'))::int`,
    })
    .from(crmOpportunities)
    .where(where);
  const pipelines = await listPipelines(db, companyId);
  const chosen = pipelines.find((p) => p.id === f.pipelineId) ?? pipelines.find((p) => p.isDefault) ?? pipelines[0];
  let board: BoardStage[] = [];
  if (chosen !== undefined) {
    const withoutStage = { ...f, stageId: '', pipelineId: chosen.id };
    const per = await db
      .select({ stageId: crmOpportunities.stageId, deals: sql<number>`count(*)::int`, value: sql<string>`coalesce(sum(${crmOpportunities.expectedValue}), 0)::text` })
      .from(crmOpportunities)
      .where(and(...conditions(companyId, withoutStage, v)))
      .groupBy(crmOpportunities.stageId);
    const by = new Map(per.map((p) => [p.stageId, p]));
    board = chosen.stages.map((s) => ({ id: s.id, name: s.name, kind: s.kind, deals: by.get(s.id)?.deals ?? 0, value: Number(by.get(s.id)?.value ?? 0) }));
  }
  return { count: row?.count ?? 0, value: Number(row?.value ?? 0), idle: row?.idle ?? 0, board };
}

export interface ForecastRow {
  month: string;
  deals: number;
  value: number;
  weighted: number;
  unweighted: number;
}

/**
 * Open deals with a value and a close date, by the month they are expected to close. A deal in a step with a chance entered counts that share
 * in `weighted`; a deal in a step with none counts in `unweighted` only, so a company that has not set chances sees no invented figure.
 */
export async function forecast(db: DrizzleDb, companyId: string, v: OppViewer): Promise<ForecastRow[]> {
  const rows = await db
    .select({
      month: sql<string>`to_char(${crmOpportunities.expectedClose}, 'YYYY-MM')`,
      deals: sql<number>`count(*)::int`,
      value: sql<string>`sum(${crmOpportunities.expectedValue})::text`,
      weighted: sql<string>`coalesce(sum(${crmOpportunities.expectedValue} * ${crmStages.probability} / 100.0) FILTER (WHERE ${crmStages.probability} IS NOT NULL), 0)::text`,
      unweighted: sql<string>`coalesce(sum(${crmOpportunities.expectedValue}) FILTER (WHERE ${crmStages.probability} IS NULL), 0)::text`,
    })
    .from(crmOpportunities)
    .innerJoin(crmStages, eq(crmStages.id, crmOpportunities.stageId))
    .where(and(...conditions(companyId, { query: '', pipelineId: '', stageId: '', status: 'open', owner: '', idle: false, sort: 'newest' }, v), sql`${crmOpportunities.expectedClose} IS NOT NULL AND ${crmOpportunities.expectedValue} IS NOT NULL`))
    .groupBy(sql`to_char(${crmOpportunities.expectedClose}, 'YYYY-MM')`)
    .orderBy(sql`to_char(${crmOpportunities.expectedClose}, 'YYYY-MM')`);
  return rows.map((r) => ({ month: r.month, deals: r.deals, value: Number(r.value), weighted: Math.round(Number(r.weighted) * 100) / 100, unweighted: Number(r.unweighted) }));
}

export async function opportunityLines(db: Pick<DrizzleDb, 'select'>, companyId: string, id: string): Promise<OppLineView[]> {
  const rows = await db
    .select({ l: crmOpportunityLines, productName: products.name, unitCode: unitsOfMeasure.code, baseCode: sql<string | null>`(SELECT u.code FROM ${unitsOfMeasure} u WHERE u.id = ${products.baseUnitId})` })
    .from(crmOpportunityLines)
    .innerJoin(crmOpportunities, eq(crmOpportunities.id, crmOpportunityLines.opportunityId))
    .innerJoin(products, eq(products.id, crmOpportunityLines.productId))
    .leftJoin(unitsOfMeasure, eq(unitsOfMeasure.id, crmOpportunityLines.unitId))
    .where(and(eq(crmOpportunityLines.opportunityId, id), eq(crmOpportunities.companyId, companyId)))
    .orderBy(asc(crmOpportunityLines.position), asc(crmOpportunityLines.id));
  return rows.map((r) => ({ productId: r.l.productId, productName: r.productName, unitId: r.l.unitId, unit: r.unitCode ?? r.baseCode ?? '', quantity: Number(r.l.quantity) }));
}

async function checkLines(db: Pick<DrizzleDb, 'select'>, lines: OppLineInput[]): Promise<void> {
  if (lines.length === 0) return;
  const found = await db.select({ id: products.id, base: products.baseUnitId }).from(products).where(inArray(products.id, lines.map((l) => l.productId)));
  const byId = new Map(found.map((p) => [p.id, p]));
  const own = await db.select({ productId: productUnits.productId, unitId: productUnits.unitId }).from(productUnits).where(inArray(productUnits.productId, lines.map((l) => l.productId)));
  for (const l of lines) {
    const p = byId.get(l.productId);
    if (p === undefined) throw new CrmError('One of the products could not be found.', 'NOT_FOUND');
    if (l.unitId !== null && l.unitId !== p.base && !own.some((u) => u.productId === l.productId && u.unitId === l.unitId)) throw new CrmError('One of the units is not a unit this product is sold in.', 'INVALID');
  }
}

async function checkRefs(db: Pick<DrizzleDb, 'select'>, companyId: string, input: Pick<OppInput, 'customerId' | 'contactId' | 'sourceId'>): Promise<{ customerName: string }> {
  const [customer] = await db.select({ name: customers.name }).from(customers).where(and(eq(customers.id, input.customerId), eq(customers.companyId, companyId))).limit(1);
  if (customer === undefined) throw new CrmError('That customer could not be found.', 'NOT_FOUND');
  if (input.contactId !== null) {
    const [c] = await db.select({ customerId: crmContacts.customerId }).from(crmContacts).where(and(eq(crmContacts.id, input.contactId), eq(crmContacts.companyId, companyId))).limit(1);
    if (c?.customerId !== input.customerId) throw new CrmError('That contact does not belong to this customer.', 'NOT_FOUND');
  }
  if (input.sourceId !== null) {
    const [s] = await db.select({ id: crmLeadSources.id }).from(crmLeadSources).where(and(eq(crmLeadSources.id, input.sourceId), eq(crmLeadSources.companyId, companyId))).limit(1);
    if (s === undefined) throw new CrmError('That source could not be found.', 'NOT_FOUND');
  }
  return { customerName: customer.name };
}

async function writeLines(tx: Pick<DrizzleDb, 'insert' | 'delete'>, id: string, lines: OppLineInput[]): Promise<void> {
  await tx.delete(crmOpportunityLines).where(eq(crmOpportunityLines.opportunityId, id));
  if (lines.length > 0) await tx.insert(crmOpportunityLines).values(lines.map((l, position) => ({ opportunityId: id, productId: l.productId, unitId: l.unitId, quantity: String(l.quantity), position })));
}

export async function createOpportunity(db: DrizzleDb, companyId: string, actorId: string, input: OppInput, extra: { leadId?: string | null } = {}): Promise<OppRow['id']> {
  await checkRefs(db, companyId, input);
  await checkLines(db, input.lines);
  const pipelines = await listPipelines(db, companyId);
  const pipeline = input.pipelineId === null ? pipelines.find((p) => p.isDefault) : pipelines.find((p) => p.id === input.pipelineId);
  if (pipeline === undefined) throw new CrmError('That pipeline could not be found.', 'NOT_FOUND');
  if (!pipeline.isActive) throw new CrmError('That pipeline is no longer used.', 'CONFLICT');
  const first = pipeline.stages.find((s) => s.kind === 'open');
  if (first === undefined) throw new CrmError('That pipeline has no open step.', 'CONFLICT');
  return await db.transaction(async (tx) => {
    const [row] = await tx
      .insert(crmOpportunities)
      .values({ companyId, customerId: input.customerId, contactId: input.contactId, leadId: extra.leadId ?? null, name: input.name, pipelineId: pipeline.id, stageId: first.id, ownerId: input.ownerTakes ? actorId : null, expectedValue: input.expectedValue === null ? null : input.expectedValue.toFixed(2), expectedClose: input.expectedClose, sourceId: input.sourceId, competitor: input.competitor, notes: input.notes, createdBy: actorId })
      .returning({ id: crmOpportunities.id });
    if (row === undefined) throw new Error('The deal was not saved.');
    await writeLines(tx, row.id, input.lines);
    await recordTimeline(tx, { companyId, customerId: input.customerId, subjectType: 'opportunity', subjectId: row.id, kind: 'opportunity.opened', summary: `The deal “${input.name}” was opened`, actorId });
    return row.id;
  });
}

async function openDeal(tx: Pick<DrizzleDb, 'select'>, companyId: string, id: string) {
  const [o] = await tx.select().from(crmOpportunities).where(and(eq(crmOpportunities.id, id), eq(crmOpportunities.companyId, companyId))).limit(1).for('update');
  if (o === undefined) throw new CrmError('That deal could not be found.', 'NOT_FOUND');
  return o;
}

/** Changes a deal's details and products. A closed deal is not changed; the customer and the pipeline stay as they were. */
export async function updateOpportunity(db: DrizzleDb, companyId: string, actorId: string, id: string, input: OppInput, expectedVersion: number | undefined): Promise<void> {
  await checkRefs(db, companyId, input);
  await checkLines(db, input.lines);
  await db.transaction(async (tx) => {
    const o = await openDeal(tx, companyId, id);
    if (o.status !== 'open') throw new CrmError('A won or lost deal is not changed. Reopen a lost one first.', 'CONFLICT');
    if (input.customerId !== o.customerId) throw new CrmError('A deal stays with its customer. Open a new deal for another customer.', 'CONFLICT');
    if (expectedVersion !== undefined && expectedVersion !== o.version) throw new CrmError('Someone else changed this deal. Open it again to see their changes.', 'CONFLICT');
    await tx.update(crmOpportunities).set({ name: input.name, contactId: input.contactId, expectedValue: input.expectedValue === null ? null : input.expectedValue.toFixed(2), expectedClose: input.expectedClose, sourceId: input.sourceId, competitor: input.competitor, notes: input.notes, version: o.version + 1, updatedAt: new Date() }).where(eq(crmOpportunities.id, id));
    await writeLines(tx, id, input.lines);
    await recordTimeline(tx, { companyId, customerId: o.customerId, subjectType: 'opportunity', subjectId: id, kind: 'opportunity.changed', summary: `The deal “${input.name}” was changed`, actorId });
  });
}

/** Moves an open deal to another open step of its own pipeline. Winning and losing have their own steps below. */
export async function moveOpportunity(db: DrizzleDb, companyId: string, actorId: string, id: string, stageId: string): Promise<void> {
  await db.transaction(async (tx) => {
    const o = await openDeal(tx, companyId, id);
    if (o.status !== 'open') throw new CrmError('This deal is closed. Reopen a lost deal to move it.', 'CONFLICT');
    const [stage] = await tx.select().from(crmStages).where(and(eq(crmStages.id, stageId), eq(crmStages.pipelineId, o.pipelineId))).limit(1);
    if (stage === undefined) throw new CrmError('That step is not in this deal’s pipeline.', 'NOT_FOUND');
    if (stage.kind !== 'open') throw new CrmError(stage.kind === 'won' ? 'A deal is won when its quote has become an order. Use Mark won.' : 'A deal is lost with a reason. Use Mark lost.', 'INVALID');
    if (stage.id === o.stageId) return;
    await tx.update(crmOpportunities).set({ stageId, version: o.version + 1, updatedAt: new Date() }).where(eq(crmOpportunities.id, id));
    await recordTimeline(tx, { companyId, customerId: o.customerId, subjectType: 'opportunity', subjectId: id, kind: 'opportunity.moved', summary: `“${o.name}” moved to ${stage.name}`, actorId });
  });
}

/** What the quote service needs to make a quote; given by the caller so this module does not own the quote rules. */
export type MakeQuote = (details: { customerId: string; customerName: string; customerEmail: string | null; customerPhone: string | null; lines: { productId: string; quantity: number; unitId: string | null }[] }) => Promise<{ id: string; quoteNumber: string }>;

/** Raises a quote from the deal's products, priced from the catalogue by the quote service. The deal then points to it by id. */
export async function raiseQuote(db: DrizzleDb, makeQuote: MakeQuote, companyId: string, actorId: string, id: string): Promise<{ quoteId: string; quoteNumber: string }> {
  const o = await openDeal(db, companyId, id);
  // The lock above is released when the read ends; the update below is guarded again so two clicks cannot raise two quotes.
  if (o.status !== 'open') throw new CrmError('A closed deal does not raise a quote.', 'CONFLICT');
  if (o.quoteId !== null) {
    const [q] = await db.select({ status: salesQuotes.status, number: salesQuotes.quoteNumber }).from(salesQuotes).where(eq(salesQuotes.id, o.quoteId)).limit(1);
    if (q !== undefined && q.status !== 'cancelled') throw new CrmError(`This deal already has the quote ${q.number}.`, 'CONFLICT');
  }
  const lines = await db.select().from(crmOpportunityLines).where(eq(crmOpportunityLines.opportunityId, id)).orderBy(asc(crmOpportunityLines.position));
  if (lines.length === 0) throw new CrmError('Add the products this deal is about before raising a quote.', 'INVALID');
  const [customer] = await db.select().from(customers).where(and(eq(customers.id, o.customerId), eq(customers.companyId, companyId))).limit(1);
  if (customer === undefined) throw new CrmError('That customer could not be found.', 'NOT_FOUND');
  const quote = await makeQuote({ customerId: customer.id, customerName: customer.name, customerEmail: customer.email, customerPhone: customer.phone, lines: lines.map((l) => ({ productId: l.productId, quantity: Number(l.quantity), unitId: l.unitId })) });
  await db.transaction(async (tx) => {
    const done = await tx.update(crmOpportunities).set({ quoteId: quote.id, version: sql`${crmOpportunities.version} + 1`, updatedAt: new Date() }).where(and(eq(crmOpportunities.id, id), eq(crmOpportunities.version, o.version))).returning({ id: crmOpportunities.id });
    if (done.length === 0) throw new CrmError('Someone else changed this deal while the quote was being made. Open it again; the quote exists and can be linked from the quotes list.', 'CONFLICT');
    await recordTimeline(tx, { companyId, customerId: o.customerId, subjectType: 'opportunity', subjectId: id, kind: 'opportunity.quoted', summary: `Quote ${quote.quoteNumber} was raised for “${o.name}”`, actorId });
  });
  return { quoteId: quote.id, quoteNumber: quote.quoteNumber };
}

/** Wins a deal. It needs an order: the deal's quote must have become one. The order is named by id and the deal moves to the pipeline's won step. */
export async function markWon(db: DrizzleDb, companyId: string, actorId: string, id: string): Promise<void> {
  await db.transaction(async (tx) => {
    const o = await openDeal(tx, companyId, id);
    if (o.status !== 'open') throw new CrmError('This deal is already closed.', 'CONFLICT');
    if (o.quoteId === null) throw new CrmError('Raise a quote and convert it to an order first. A deal is won when an order exists.', 'INVALID');
    const [q] = await tx.select({ order: salesQuotes.convertedOrderId, number: salesQuotes.quoteNumber }).from(salesQuotes).where(eq(salesQuotes.id, o.quoteId)).limit(1);
    if (q?.order == null) throw new CrmError('The quote has not become an order yet. Convert it first.', 'INVALID');
    const [won] = await tx.select({ id: crmStages.id }).from(crmStages).where(and(eq(crmStages.pipelineId, o.pipelineId), eq(crmStages.kind, 'won'))).limit(1);
    if (won === undefined) throw new CrmError('This pipeline has no won step.', 'CONFLICT');
    await tx.update(crmOpportunities).set({ status: 'won', stageId: won.id, orderId: q.order, closedAt: new Date(), version: o.version + 1, updatedAt: new Date() }).where(eq(crmOpportunities.id, id));
    await recordTimeline(tx, { companyId, customerId: o.customerId, subjectType: 'opportunity', subjectId: id, kind: 'opportunity.won', summary: `“${o.name}” was won`, actorId });
  });
}

export async function markLost(db: DrizzleDb, companyId: string, actorId: string, id: string, reasonId: string, note: string | null): Promise<void> {
  await db.transaction(async (tx) => {
    const o = await openDeal(tx, companyId, id);
    if (o.status !== 'open') throw new CrmError('This deal is already closed.', 'CONFLICT');
    const [reason] = await tx.select().from(crmLossReasons).where(and(eq(crmLossReasons.id, reasonId), eq(crmLossReasons.companyId, companyId))).limit(1);
    if (reason?.isActive !== true) throw new CrmError('Choose why the deal was lost.', 'INVALID');
    const [lost] = await tx.select({ id: crmStages.id }).from(crmStages).where(and(eq(crmStages.pipelineId, o.pipelineId), eq(crmStages.kind, 'lost'))).limit(1);
    if (lost === undefined) throw new CrmError('This pipeline has no lost step.', 'CONFLICT');
    const why = note?.trim().slice(0, 300) ?? '';
    await tx.update(crmOpportunities).set({ status: 'lost', stageId: lost.id, lossReasonId: reasonId, lostNote: why === '' ? null : why, closedAt: new Date(), version: o.version + 1, updatedAt: new Date() }).where(eq(crmOpportunities.id, id));
    await recordTimeline(tx, { companyId, customerId: o.customerId, subjectType: 'opportunity', subjectId: id, kind: 'opportunity.lost', summary: `“${o.name}” was lost: ${reason.name}`, actorId, reason: why === '' ? null : why });
  });
}

/** Opens a lost deal again, in the first open step. A won deal stays won. */
export async function reopenOpportunity(db: DrizzleDb, companyId: string, actorId: string, id: string): Promise<void> {
  await db.transaction(async (tx) => {
    const o = await openDeal(tx, companyId, id);
    if (o.status === 'won') throw new CrmError('A won deal has an order and stays won.', 'CONFLICT');
    if (o.status === 'open') return;
    const [first] = await tx.select({ id: crmStages.id }).from(crmStages).where(and(eq(crmStages.pipelineId, o.pipelineId), eq(crmStages.kind, 'open'))).orderBy(asc(crmStages.position)).limit(1);
    if (first === undefined) throw new CrmError('This pipeline has no open step.', 'CONFLICT');
    await tx.update(crmOpportunities).set({ status: 'open', stageId: first.id, lossReasonId: null, lostNote: null, closedAt: null, version: o.version + 1, updatedAt: new Date() }).where(eq(crmOpportunities.id, id));
    await recordTimeline(tx, { companyId, customerId: o.customerId, subjectType: 'opportunity', subjectId: id, kind: 'opportunity.reopened', summary: `“${o.name}” was opened again`, actorId });
  });
}

/** Takes a deal, or leaves it with nobody. */
export async function assignOpportunities(db: DrizzleDb, companyId: string, actorId: string, ids: string[], ownerId: string | null): Promise<number> {
  const list = ids.filter((i) => UUID.test(i)).slice(0, 1000);
  if (list.length === 0) throw new CrmError('Choose at least one deal.');
  return await db.transaction(async (tx) => {
    const moved = await tx.update(crmOpportunities).set({ ownerId, version: sql`${crmOpportunities.version} + 1`, updatedAt: new Date() }).where(and(eq(crmOpportunities.companyId, companyId), inArray(crmOpportunities.id, list), eq(crmOpportunities.status, 'open'))).returning({ id: crmOpportunities.id, name: crmOpportunities.name, customerId: crmOpportunities.customerId });
    for (const m of moved) await recordTimeline(tx, { companyId, customerId: m.customerId, subjectType: 'opportunity', subjectId: m.id, kind: 'opportunity.assigned', summary: ownerId === null ? `“${m.name}” was left with nobody` : `“${m.name}” was taken`, actorId });
    return moved.length;
  });
}

/** Opens a deal for a lead that has just become a customer, carrying the lead's interest and source across. The lead is named on the deal. */
export async function openDealFromLead(db: DrizzleDb, companyId: string, actorId: string, leadId: string): Promise<string> {
  const { crmLeads } = await import('@/server/db/drizzle/schema');
  const [lead] = await db.select().from(crmLeads).where(and(eq(crmLeads.id, leadId), eq(crmLeads.companyId, companyId))).limit(1);
  if (lead?.customerId == null) throw new CrmError('This lead is not a customer yet.', 'INVALID');
  const [contact] = await db.select({ id: crmContacts.id }).from(crmContacts).where(and(eq(crmContacts.customerId, lead.customerId), eq(crmContacts.isMain, true))).limit(1);
  const name = lead.interest ?? lead.businessName ?? lead.name;
  return await createOpportunity(db, companyId, actorId, { customerId: lead.customerId, contactId: contact?.id ?? null, name, pipelineId: null, ownerTakes: true, expectedValue: null, expectedClose: null, sourceId: lead.sourceId, competitor: null, notes: lead.notes, lines: [] }, { leadId });
}
