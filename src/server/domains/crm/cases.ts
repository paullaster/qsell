import { and, desc, eq, inArray, sql, type SQL } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { creditNotes, crmCaseLinks, crmCaseNotes, crmCasePriorities, crmCaseTypes, crmCases, crmContacts, crmQueueMembers, crmQueues, crmResolutionCodes, customers, orders, products, returnRequests } from '@/server/db/drizzle/schema';
import { decodeCursor, encodeCursor, escapeLike } from '@/server/domains/lookups/request';
import { canMove, isLive, type CaseChange, type CaseFilter, type CaseInput, type CaseSort, type CaseStatus, type NoteDirection, type CaseChannel, CASE_STATUSES } from '@/lib/crm-cases';
import { CrmError } from './contacts';
import { ownerNames, type Viewer } from './leads';
import { listCaseTypes, listPriorities, listQueues } from './case-setup';
import { clocksOfCases, onReplyToCustomer, onStatusChange, startClocks, type ClockView } from './sla';
import { recordTimeline } from './timeline';

const PAGE = 30;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface CaseRow {
  id: string;
  number: string;
  customerId: string;
  customerName: string;
  contactId: string | null;
  subject: string;
  description: string | null;
  typeId: string;
  typeName: string;
  priorityId: string;
  priorityName: string;
  priorityRank: number;
  queueId: string;
  queueName: string;
  ownerId: string | null;
  ownerName: string | null;
  channel: CaseChannel;
  status: CaseStatus;
  holdReason: string | null;
  orderId: string | null;
  orderNumber: string | null;
  productId: string | null;
  resolution: string | null;
  resolutionNote: string | null;
  reopenedCount: number;
  version: number;
  createdAt: string;
  updatedAt: string;
  /** The service clocks of the case, as they stand now. Empty when no policy applies. */
  sla: ClockView[];
}

const SORTS: Record<CaseSort, { expr: SQL; dir: 'asc' | 'desc'; cast: string }> = {
  newest: { expr: sql`${crmCases.createdAt}`, dir: 'desc', cast: 'timestamptz' },
  oldest: { expr: sql`${crmCases.createdAt}`, dir: 'asc', cast: 'timestamptz' },
  urgent: { expr: sql`(${crmCasePriorities.rank} * 1000000000000 + (4102444800 - extract(epoch FROM ${crmCases.createdAt}))::bigint)`, dir: 'desc', cast: 'bigint' },
  number: { expr: sql`${crmCases.number}`, dir: 'asc', cast: 'text' },
};

function conditions(companyId: string, f: CaseFilter, v: Viewer): SQL[] {
  const c: SQL[] = [eq(crmCases.companyId, companyId)];
  if (v.scope === 'own' && !v.canSeeAll) c.push(sql`(${crmCases.ownerId} IS NULL OR ${crmCases.ownerId} = ${v.userId})`);
  if (f.query !== '') {
    const like = `%${escapeLike(f.query)}%`;
    c.push(sql`((coalesce(${crmCases.number}, '') || ' ' || coalesce(${crmCases.subject}, '')) ILIKE ${like} OR EXISTS (SELECT 1 FROM ${customers} cu WHERE cu.id = ${crmCases.customerId} AND cu.name ILIKE ${like}))`);
  }
  if (f.status === 'live') c.push(sql`${crmCases.status} NOT IN ('resolved', 'closed')`);
  else if (f.status !== '') c.push(eq(crmCases.status, f.status));
  if (f.typeId !== '') c.push(eq(crmCases.typeId, f.typeId));
  if (f.priorityId !== '') c.push(eq(crmCases.priorityId, f.priorityId));
  if (f.queueId !== '') c.push(eq(crmCases.queueId, f.queueId));
  if (f.customerId !== '') c.push(eq(crmCases.customerId, f.customerId));
  if (f.sla === 'warned') c.push(sql`EXISTS (SELECT 1 FROM crm_sla_clocks k WHERE k.case_id = ${crmCases.id} AND k.state <> 'met' AND k.warned_at IS NOT NULL AND k.breached_at IS NULL)`);
  if (f.sla === 'breached') c.push(sql`EXISTS (SELECT 1 FROM crm_sla_clocks k WHERE k.case_id = ${crmCases.id} AND k.state <> 'met' AND k.breached_at IS NOT NULL)`);
  if (f.owner === 'me') c.push(eq(crmCases.ownerId, v.userId));
  if (f.owner === 'none') c.push(sql`${crmCases.ownerId} IS NULL`);
  return c;
}

const select = (extra: { key?: SQL<string> } = {}) => ({
  c: crmCases,
  customerName: customers.name,
  typeName: crmCaseTypes.name,
  priorityName: crmCasePriorities.name,
  priorityRank: crmCasePriorities.rank,
  queueName: crmQueues.name,
  orderNumber: orders.orderNumber,
  resolution: crmResolutionCodes.name,
  ...extra,
});

const view = (r: { c: typeof crmCases.$inferSelect; customerName: string; typeName: string; priorityName: string; priorityRank: number; queueName: string; orderNumber: string | null; resolution: string | null }, owners: Map<string, string>): CaseRow => ({
  id: r.c.id,
  number: r.c.number,
  customerId: r.c.customerId,
  customerName: r.customerName,
  contactId: r.c.contactId,
  subject: r.c.subject,
  description: r.c.description,
  typeId: r.c.typeId,
  typeName: r.typeName,
  priorityId: r.c.priorityId,
  priorityName: r.priorityName,
  priorityRank: r.priorityRank,
  queueId: r.c.queueId,
  queueName: r.queueName,
  ownerId: r.c.ownerId,
  ownerName: r.c.ownerId === null ? null : (owners.get(r.c.ownerId) ?? null),
  channel: r.c.channel as CaseChannel,
  status: r.c.status as CaseStatus,
  holdReason: r.c.holdReason,
  orderId: r.c.orderId,
  orderNumber: r.orderNumber,
  productId: r.c.productId,
  resolution: r.resolution,
  resolutionNote: r.c.resolutionNote,
  reopenedCount: r.c.reopenedCount,
  version: r.c.version,
  createdAt: r.c.createdAt.toISOString(),
  updatedAt: r.c.updatedAt.toISOString(),
  sla: [],
});


export async function listCases(db: DrizzleDb, companyId: string, f: CaseFilter, v: Viewer, cursor: string | null): Promise<{ rows: CaseRow[]; next: string | null }> {
  const s = SORTS[f.sort];
  const after = cursor === null ? null : decodeCursor(cursor);
  const keyset = after === null ? [] : [sql`(${s.expr}, ${crmCases.id}) ${s.dir === 'desc' ? sql`<` : sql`>`} (${after.k}::${sql.raw(s.cast)}, ${after.id}::uuid)`];
  const order = s.dir === 'desc' ? sql`${s.expr} DESC, ${crmCases.id} DESC` : sql`${s.expr} ASC, ${crmCases.id} ASC`;
  const found = await db
    .select(select({ key: sql<string>`(${s.expr})::text` }))
    .from(crmCases)
    .innerJoin(customers, eq(customers.id, crmCases.customerId))
    .innerJoin(crmCaseTypes, eq(crmCaseTypes.id, crmCases.typeId))
    .innerJoin(crmCasePriorities, eq(crmCasePriorities.id, crmCases.priorityId))
    .innerJoin(crmQueues, eq(crmQueues.id, crmCases.queueId))
    .leftJoin(orders, eq(orders.id, crmCases.orderId))
    .leftJoin(crmResolutionCodes, eq(crmResolutionCodes.id, crmCases.resolutionCodeId))
    .where(and(...conditions(companyId, f, v), ...keyset))
    .orderBy(order)
    .limit(PAGE + 1);
  const page = found.slice(0, PAGE);
  const last = page.at(-1);
  const names = await ownerNames(db, page.map((r) => r.c.ownerId));
  const clocks = await clocksOfCases(db, page.map((r) => r.c.id), new Date());
  return { rows: page.map((r) => ({ ...view(r, names), sla: clocks.get(r.c.id) ?? [] })), next: found.length > PAGE && last !== undefined ? encodeCursor({ k: last.key ?? '', id: last.c.id }) : null };
}

export interface CaseTotals {
  count: number;
  unowned: number;
  waitingCustomer: number;
  resolved: number;
}

export async function caseTotals(db: DrizzleDb, companyId: string, f: CaseFilter, v: Viewer): Promise<CaseTotals> {
  const [row] = await db
    .select({
      count: sql<number>`count(*)::int`,
      unowned: sql<number>`count(*) FILTER (WHERE ${crmCases.ownerId} IS NULL AND ${crmCases.status} NOT IN ('resolved', 'closed'))::int`,
      waitingCustomer: sql<number>`count(*) FILTER (WHERE ${crmCases.status} = 'waiting_customer')::int`,
      resolved: sql<number>`count(*) FILTER (WHERE ${crmCases.status} = 'resolved')::int`,
    })
    .from(crmCases)
    .innerJoin(crmCasePriorities, eq(crmCasePriorities.id, crmCases.priorityId))
    .where(and(...conditions(companyId, f, v)));
  return { count: row?.count ?? 0, unowned: row?.unowned ?? 0, waitingCustomer: row?.waitingCustomer ?? 0, resolved: row?.resolved ?? 0 };
}

export type AssignNumber = (tx: Pick<DrizzleDb, 'insert' | 'select' | 'update' | 'execute'>, caseId: string) => Promise<string>;

async function checkRefs(db: Pick<DrizzleDb, 'select'>, companyId: string, i: { customerId: string; contactId: string | null; orderId: string | null; productId: string | null }): Promise<void> {
  const [customer] = await db.select({ id: customers.id }).from(customers).where(and(eq(customers.id, i.customerId), eq(customers.companyId, companyId))).limit(1);
  if (customer === undefined) throw new CrmError('That customer could not be found.', 'NOT_FOUND');
  if (i.contactId !== null) {
    const [c] = await db.select({ customerId: crmContacts.customerId }).from(crmContacts).where(and(eq(crmContacts.id, i.contactId), eq(crmContacts.companyId, companyId))).limit(1);
    if (c?.customerId !== i.customerId) throw new CrmError('That contact does not belong to this customer.', 'NOT_FOUND');
  }
  if (i.orderId !== null) {
    const [o] = await db.select({ customer: orders.tradeCustomerId }).from(orders).where(eq(orders.id, i.orderId)).limit(1);
    // An order is the customer's own: a case about someone else's order is refused whatever number was typed.
    if (o?.customer !== i.customerId) throw new CrmError('That order is not this customer’s.', 'NOT_FOUND');
  }
  if (i.productId !== null) {
    const [p] = await db.select({ id: products.id }).from(products).where(eq(products.id, i.productId)).limit(1);
    if (p === undefined) throw new CrmError('That product could not be found.', 'NOT_FOUND');
  }
}

/** Opens a case. Type, priority and queue must be the company's own and in use; with none chosen the default priority and queue are used. */
export async function createCase(db: DrizzleDb, assignNumber: AssignNumber, companyId: string, actorId: string, input: CaseInput): Promise<{ id: string; number: string }> {
  await checkRefs(db, companyId, input);
  const [types, priorities, queues] = await Promise.all([listCaseTypes(db, companyId), listPriorities(db, companyId), listQueues(db, companyId)]);
  const type = types.find((t) => t.id === input.typeId && t.isActive);
  if (type === undefined) throw new CrmError('That case type is not in use.', 'INVALID');
  const priority = input.priorityId === null ? priorities.find((p) => p.isDefault) : priorities.find((p) => p.id === input.priorityId && p.isActive);
  if (priority === undefined) throw new CrmError('That priority is not in use.', 'INVALID');
  const queue = input.queueId === null ? queues.find((q) => q.isDefault) : queues.find((q) => q.id === input.queueId && q.isActive);
  if (queue === undefined) throw new CrmError('That queue is not in use.', 'INVALID');
  if (input.takeIt && queue.members.length > 0 && !queue.members.includes(actorId)) throw new CrmError(`${queue.name} is worked by named people, and you are not one of them. Leave it for them to take.`, 'CONFLICT');
  return await db.transaction(async (tx) => {
    const id = crypto.randomUUID();
    const number = await assignNumber(tx, id);
    await tx.insert(crmCases).values({ id, companyId, number, customerId: input.customerId, contactId: input.contactId, subject: input.subject, description: input.description, typeId: type.id, priorityId: priority.id, queueId: queue.id, ownerId: input.takeIt ? actorId : null, channel: input.channel, status: input.takeIt ? 'open' : 'new', orderId: input.orderId, productId: input.productId, createdBy: actorId });
    await recordTimeline(tx, { companyId, customerId: input.customerId, subjectType: 'case', subjectId: id, kind: 'case.opened', summary: `Case ${number} was opened: ${input.subject}`, actorId });
    await startClocks(tx, companyId, { id, priorityId: priority.id, typeId: type.id }, new Date());
    return { id, number };
  });
}

/** Changes what a case says it is about. The customer and the number stay; a closed case is opened first. */
export async function updateCase(db: DrizzleDb, companyId: string, actorId: string, id: string, input: CaseInput, expectedVersion: number | undefined): Promise<void> {
  await db.transaction(async (tx) => {
    const [c] = await tx.select().from(crmCases).where(and(eq(crmCases.id, id), eq(crmCases.companyId, companyId))).limit(1).for('update');
    if (c === undefined) throw new CrmError('That case could not be found.', 'NOT_FOUND');
    if (c.status === 'closed') throw new CrmError('This case is closed. Open it again to change it.', 'CONFLICT');
    if (input.customerId !== c.customerId) throw new CrmError('A case stays with its customer. Open a new case for another customer.', 'CONFLICT');
    if (expectedVersion !== undefined && expectedVersion !== c.version) throw new CrmError('Someone else changed this case. Open it again to see their changes.', 'CONFLICT');
    await checkRefs(tx, companyId, input);
    const [type] = await tx.select().from(crmCaseTypes).where(and(eq(crmCaseTypes.id, input.typeId), eq(crmCaseTypes.companyId, companyId))).limit(1);
    if (type === undefined || (!type.isActive && type.id !== c.typeId)) throw new CrmError('That case type is not in use.', 'INVALID');
    let priorityId = c.priorityId;
    if (input.priorityId !== null) {
      const [p] = await tx.select().from(crmCasePriorities).where(and(eq(crmCasePriorities.id, input.priorityId), eq(crmCasePriorities.companyId, companyId))).limit(1);
      if (p === undefined || (!p.isActive && p.id !== c.priorityId)) throw new CrmError('That priority is not in use.', 'INVALID');
      priorityId = p.id;
    }
    await tx.update(crmCases).set({ subject: input.subject, description: input.description, typeId: type.id, priorityId, contactId: input.contactId, channel: input.channel, orderId: input.orderId, productId: input.productId, version: c.version + 1, updatedAt: new Date() }).where(eq(crmCases.id, id));
    await recordTimeline(tx, { companyId, customerId: c.customerId, subjectType: 'case', subjectId: id, kind: 'case.changed', summary: `Case ${c.number} was changed`, actorId });
  });
}

/** Moves a case between states along the allowed paths. Holding needs a reason, resolving a resolution, and opening again counts. */
export async function changeCaseStatus(db: DrizzleDb, companyId: string, actorId: string, id: string, change: CaseChange): Promise<void> {
  await db.transaction(async (tx) => {
    const [c] = await tx.select().from(crmCases).where(and(eq(crmCases.id, id), eq(crmCases.companyId, companyId))).limit(1).for('update');
    if (c === undefined) throw new CrmError('That case could not be found.', 'NOT_FOUND');
    const from = c.status as CaseStatus;
    if (from === change.to) return;
    if (!canMove(from, change.to)) throw new CrmError(`A case that is ${CASE_STATUSES[from].toLowerCase()} cannot move to ${CASE_STATUSES[change.to].toLowerCase()}.`, 'CONFLICT');
    const set: Partial<typeof crmCases.$inferInsert> = { status: change.to, holdReason: change.to === 'on_hold' ? change.reason : null, version: c.version + 1, updatedAt: new Date() };
    if (change.to === 'resolved') {
      const [code] = await tx.select().from(crmResolutionCodes).where(and(eq(crmResolutionCodes.id, change.resolutionCodeId ?? ''), eq(crmResolutionCodes.companyId, companyId))).limit(1);
      if (code?.isActive !== true) throw new CrmError('Choose how the case was resolved.', 'INVALID');
      Object.assign(set, { resolutionCodeId: code.id, resolutionNote: change.resolutionNote, resolvedAt: new Date(), closedAt: null });
    } else if (change.to === 'closed') {
      set.closedAt = new Date();
    } else if (!isLive(from)) {
      // Opened again: what it ended with is cleared and the count goes up, so a case that keeps coming back is seen.
      Object.assign(set, { resolutionCodeId: null, resolutionNote: null, resolvedAt: null, closedAt: null, reopenedCount: c.reopenedCount + 1 });
    }
    if (change.to === 'open' && from === 'new' && c.ownerId === null) set.ownerId = actorId;
    await tx.update(crmCases).set(set).where(eq(crmCases.id, id));
    await onStatusChange(tx, companyId, id, from, change.to, new Date());
    await recordTimeline(tx, { companyId, customerId: c.customerId, subjectType: 'case', subjectId: id, kind: `case.${change.to}`, summary: `Case ${c.number} is now ${CASE_STATUSES[change.to].toLowerCase()}`, actorId, reason: change.reason });
  });
}

export async function addCaseNote(db: DrizzleDb, companyId: string, actorId: string, id: string, note: { direction: NoteDirection; channel: CaseChannel | null; body: string }): Promise<void> {
  await db.transaction(async (tx) => {
    const [c] = await tx.select().from(crmCases).where(and(eq(crmCases.id, id), eq(crmCases.companyId, companyId))).limit(1).for('update');
    if (c === undefined) throw new CrmError('That case could not be found.', 'NOT_FOUND');
    if (c.status === 'closed') throw new CrmError('This case is closed. Open it again to add to it.', 'CONFLICT');
    await tx.insert(crmCaseNotes).values({ companyId, caseId: id, direction: note.direction, channel: note.channel, body: note.body, authorId: actorId });
    // The customer answering a case that waits for them puts it back to work.
    const replied = note.direction === 'in' && c.status === 'waiting_customer';
    await tx.update(crmCases).set({ ...(replied ? { status: 'open' } : {}), version: c.version + 1, updatedAt: new Date() }).where(eq(crmCases.id, id));
    await recordTimeline(tx, { companyId, customerId: c.customerId, subjectType: 'case', subjectId: id, kind: `case.note_${note.direction}`, summary: note.direction === 'internal' ? `A note was added to case ${c.number}` : `${note.direction === 'in' ? 'The customer wrote' : 'We wrote to the customer'} on case ${c.number}`, actorId });
    if (replied) await onStatusChange(tx, companyId, id, 'waiting_customer', 'open', new Date());
    if (note.direction === 'out') await onReplyToCustomer(tx, companyId, id, new Date());
    if (replied) await recordTimeline(tx, { companyId, customerId: c.customerId, subjectType: 'case', subjectId: id, kind: 'case.open', summary: `Case ${c.number} is open again: the customer replied`, actorId });
  });
}

/** Takes cases, or leaves them with nobody. A person can only take a case from a queue they work in, when the queue has named people. */
export async function assignCases(db: DrizzleDb, companyId: string, actorId: string, ids: string[], ownerId: string | null): Promise<number> {
  const list = ids.filter((i) => UUID.test(i)).slice(0, 1000);
  if (list.length === 0) throw new CrmError('Choose at least one case.');
  return await db.transaction(async (tx) => {
    const rows = await tx.select({ c: crmCases }).from(crmCases).where(and(eq(crmCases.companyId, companyId), inArray(crmCases.id, list), sql`${crmCases.status} NOT IN ('resolved', 'closed')`)).for('update');
    const queues = rows.length === 0 ? [] : await tx.select({ queueId: crmQueueMembers.queueId, userId: crmQueueMembers.userId }).from(crmQueueMembers).where(inArray(crmQueueMembers.queueId, [...new Set(rows.map((r) => r.c.queueId))]));
    let moved = 0;
    for (const { c } of rows) {
      const members = queues.filter((q) => q.queueId === c.queueId).map((q) => q.userId);
      if (ownerId !== null && members.length > 0 && !members.includes(ownerId)) continue;
      await tx.update(crmCases).set({ ownerId, status: ownerId !== null && c.status === 'new' ? 'open' : c.status, version: c.version + 1, updatedAt: new Date() }).where(eq(crmCases.id, c.id));
      await recordTimeline(tx, { companyId, customerId: c.customerId, subjectType: 'case', subjectId: c.id, kind: 'case.assigned', summary: ownerId === null ? `Case ${c.number} was left with nobody` : `Case ${c.number} was taken`, actorId });
      moved += 1;
    }
    return moved;
  });
}

/** Hands a case to another queue; whoever had it keeps it only if they work in the new queue (or it has no named people). */
export async function transferCase(db: DrizzleDb, companyId: string, actorId: string, id: string, queueId: string): Promise<void> {
  await db.transaction(async (tx) => {
    const [c] = await tx.select().from(crmCases).where(and(eq(crmCases.id, id), eq(crmCases.companyId, companyId))).limit(1).for('update');
    if (c === undefined) throw new CrmError('That case could not be found.', 'NOT_FOUND');
    if (!isLive(c.status as CaseStatus)) throw new CrmError('A resolved or closed case is not handed over.', 'CONFLICT');
    const [q] = await tx.select().from(crmQueues).where(and(eq(crmQueues.id, queueId), eq(crmQueues.companyId, companyId))).limit(1);
    if (q?.isActive !== true) throw new CrmError('That queue is not in use.', 'INVALID');
    if (q.id === c.queueId) return;
    const members = (await tx.select({ u: crmQueueMembers.userId }).from(crmQueueMembers).where(eq(crmQueueMembers.queueId, queueId))).map((m) => m.u);
    const keep = c.ownerId !== null && (members.length === 0 || members.includes(c.ownerId));
    await tx.update(crmCases).set({ queueId, ownerId: keep ? c.ownerId : null, version: c.version + 1, updatedAt: new Date() }).where(eq(crmCases.id, id));
    await recordTimeline(tx, { companyId, customerId: c.customerId, subjectType: 'case', subjectId: id, kind: 'case.transferred', summary: `Case ${c.number} was handed to ${q.name}`, actorId });
  });
}

export interface CaseDetail {
  notes: { id: string; direction: NoteDirection; channel: string | null; body: string; authorName: string | null; createdAt: string }[];
  links: { id: string; kind: 'return_request' | 'credit_note'; refId: string; label: string }[];
  linkable: { kind: 'return_request' | 'credit_note'; refId: string; label: string }[];
}

/** What a case holds beyond its own row: what was said (newest first), the documents tied to it, and the documents on its order that could be. */
export async function caseDetail(db: DrizzleDb, companyId: string, id: string): Promise<CaseDetail> {
  const [c] = await db.select().from(crmCases).where(and(eq(crmCases.id, id), eq(crmCases.companyId, companyId))).limit(1);
  if (c === undefined) throw new CrmError('That case could not be found.', 'NOT_FOUND');
  const notes = await db.select().from(crmCaseNotes).where(eq(crmCaseNotes.caseId, id)).orderBy(desc(crmCaseNotes.createdAt), desc(crmCaseNotes.id)).limit(200);
  const names = await ownerNames(db, notes.map((n) => n.authorId));
  const links = await db.select().from(crmCaseLinks).where(eq(crmCaseLinks.caseId, id)).orderBy(desc(crmCaseLinks.createdAt));
  const returnIds = [...new Set([...links.filter((l) => l.kind === 'return_request').map((l) => l.refId)])];
  const creditIds = [...new Set(links.filter((l) => l.kind === 'credit_note').map((l) => l.refId))];
  const returns = c.orderId === null ? [] : await db.select({ id: returnRequests.id, status: returnRequests.status, createdAt: returnRequests.createdAt }).from(returnRequests).where(and(eq(returnRequests.companyId, companyId), eq(returnRequests.orderId, c.orderId)));
  const credits = c.orderId === null ? [] : await db.select({ id: creditNotes.id, no: creditNotes.creditNoteNo, total: creditNotes.totalAmount }).from(creditNotes).where(and(eq(creditNotes.companyId, companyId), eq(creditNotes.sourceId, c.orderId)));
  const linkedReturns = returnIds.length === 0 ? [] : await db.select({ id: returnRequests.id, status: returnRequests.status }).from(returnRequests).where(and(eq(returnRequests.companyId, companyId), inArray(returnRequests.id, returnIds)));
  const linkedCredits = creditIds.length === 0 ? [] : await db.select({ id: creditNotes.id, no: creditNotes.creditNoteNo, total: creditNotes.totalAmount }).from(creditNotes).where(and(eq(creditNotes.companyId, companyId), inArray(creditNotes.id, creditIds)));
  const returnLabel = (r: { id: string; status: string }) => `Return request, ${r.status.replace(/_/g, ' ')}`;
  const creditLabel = (r: { no: string; total: string }) => `Credit note ${r.no}, ${Number(r.total).toLocaleString('en-KE', { minimumFractionDigits: 2 })}`;
  const have = new Set(links.map((l) => `${l.kind}:${l.refId}`));
  return {
    notes: notes.map((n) => ({ id: n.id, direction: n.direction as NoteDirection, channel: n.channel, body: n.body, authorName: names.get(n.authorId) ?? null, createdAt: n.createdAt.toISOString() })),
    links: links.map((l) => ({ id: l.id, kind: l.kind as 'return_request' | 'credit_note', refId: l.refId, label: l.kind === 'return_request' ? returnLabel(linkedReturns.find((r) => r.id === l.refId) ?? { id: l.refId, status: 'unknown' }) : creditLabel(linkedCredits.find((r) => r.id === l.refId) ?? { no: '', total: '0' }) })),
    linkable: [
      ...returns.filter((r) => !have.has(`return_request:${r.id}`)).map((r) => ({ kind: 'return_request' as const, refId: r.id, label: returnLabel(r) })),
      ...credits.filter((r) => !have.has(`credit_note:${r.id}`)).map((r) => ({ kind: 'credit_note' as const, refId: r.id, label: creditLabel({ no: r.no, total: r.total }) })),
    ],
  };
}

/** Ties a return request or credit note to a case. The case must name an order, and the document must be on that same order, whatever id was sent. */
export async function linkCaseDocument(db: DrizzleDb, companyId: string, actorId: string, id: string, kind: 'return_request' | 'credit_note', refId: string): Promise<void> {
  await db.transaction(async (tx) => {
    const [c] = await tx.select().from(crmCases).where(and(eq(crmCases.id, id), eq(crmCases.companyId, companyId))).limit(1).for('update');
    if (c === undefined) throw new CrmError('That case could not be found.', 'NOT_FOUND');
    if (c.orderId === null) throw new CrmError('Name the order this case is about before tying a return or a credit note to it.', 'INVALID');
    if (kind === 'return_request') {
      const [r] = await tx.select({ orderId: returnRequests.orderId }).from(returnRequests).where(and(eq(returnRequests.id, refId), eq(returnRequests.companyId, companyId))).limit(1);
      if (r?.orderId !== c.orderId) throw new CrmError('That return request is not on this case’s order.', 'NOT_FOUND');
    } else {
      const [n] = await tx.select({ sourceId: creditNotes.sourceId }).from(creditNotes).where(and(eq(creditNotes.id, refId), eq(creditNotes.companyId, companyId))).limit(1);
      if (n?.sourceId !== c.orderId) throw new CrmError('That credit note is not on this case’s order.', 'NOT_FOUND');
    }
    const added = await tx.insert(crmCaseLinks).values({ companyId, caseId: id, kind, refId, createdBy: actorId }).onConflictDoNothing().returning({ id: crmCaseLinks.id });
    if (added.length === 0) return;
    await recordTimeline(tx, { companyId, customerId: c.customerId, subjectType: 'case', subjectId: id, kind: 'case.linked', summary: `A ${kind === 'return_request' ? 'return request' : 'credit note'} was tied to case ${c.number}`, actorId });
  });
}

