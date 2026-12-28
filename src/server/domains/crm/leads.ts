import { and, asc, eq, inArray, sql, type SQL } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { crmContacts, crmLeadScoreRules, crmLeadSources, crmLeads, customers, users } from '@/server/db/drizzle/schema';
import { decodeCursor, encodeCursor, escapeLike } from '@/server/domains/lookups/request';
import { IMPORT_CHUNK, STARTING_SOURCES, computeScore, type LeadFilter, type LeadInput, type LeadSort, type LeadStatus, type PastedLead, MOVABLE_STATUSES, SCORE_KINDS, type ScoreKind } from '@/lib/crm-leads';
import { CrmError, createContact } from './contacts';
import { recordTimeline } from './timeline';

const PAGE = 30;

// ── Sources and scoring rules (the company's own lists) ───────────────────

export interface SourceRow {
  id: string;
  name: string;
  isActive: boolean;
}

/** The company's sources. The first time a company asks, its starting list is made; after that the list is entirely theirs. */
export async function listSources(db: DrizzleDb, companyId: string): Promise<SourceRow[]> {
  const read = async () => await db.select().from(crmLeadSources).where(eq(crmLeadSources.companyId, companyId)).orderBy(asc(sql`lower(${crmLeadSources.name})`));
  let rows = await read();
  if (rows.length === 0) {
    await db.insert(crmLeadSources).values(STARTING_SOURCES.map((name) => ({ companyId, name }))).onConflictDoNothing();
    rows = await read();
  }
  return rows.map((r) => ({ id: r.id, name: r.name, isActive: r.isActive }));
}

const cleanName = (raw: string): string => raw.trim().replace(/\s+/g, ' ').slice(0, 80);

export async function addSource(db: DrizzleDb, companyId: string, name: string): Promise<SourceRow> {
  const clean = cleanName(name);
  if (clean === '') throw new CrmError('Enter a name for the source.');
  await listSources(db, companyId);
  const [row] = await db.insert(crmLeadSources).values({ companyId, name: clean }).onConflictDoNothing().returning();
  if (row === undefined) throw new CrmError('There is already a source with that name.', 'CONFLICT');
  return { id: row.id, name: row.name, isActive: row.isActive };
}

export async function updateSource(db: DrizzleDb, companyId: string, id: string, change: { name?: string; isActive?: boolean }): Promise<void> {
  const set: Partial<typeof crmLeadSources.$inferInsert> = {};
  if (change.name !== undefined) {
    const clean = cleanName(change.name);
    if (clean === '') throw new CrmError('Enter a name for the source.');
    set.name = clean;
  }
  if (change.isActive !== undefined) set.isActive = change.isActive;
  try {
    const done = await db.update(crmLeadSources).set(set).where(and(eq(crmLeadSources.id, id), eq(crmLeadSources.companyId, companyId))).returning({ id: crmLeadSources.id });
    if (done.length === 0) throw new CrmError('That source could not be found.', 'NOT_FOUND');
  } catch (error) {
    if (error instanceof CrmError) throw error;
    throw new CrmError('There is already a source with that name.', 'CONFLICT');
  }
}

export interface RuleRow {
  id: string;
  kind: ScoreKind;
  sourceId: string | null;
  sourceName: string | null;
  points: number;
}

export async function listRules(db: DrizzleDb, companyId: string): Promise<RuleRow[]> {
  const rows = await db
    .select({ r: crmLeadScoreRules, sourceName: crmLeadSources.name })
    .from(crmLeadScoreRules)
    .leftJoin(crmLeadSources, eq(crmLeadSources.id, crmLeadScoreRules.sourceId))
    .where(eq(crmLeadScoreRules.companyId, companyId))
    .orderBy(asc(crmLeadScoreRules.createdAt));
  return rows.map(({ r, sourceName }) => ({ id: r.id, kind: r.kind as ScoreKind, sourceId: r.sourceId, sourceName, points: r.points }));
}

export async function addRule(db: DrizzleDb, companyId: string, rule: { kind: ScoreKind; sourceId: string | null; points: number }): Promise<void> {
  if (rule.sourceId !== null) {
    const [s] = await db.select({ id: crmLeadSources.id }).from(crmLeadSources).where(and(eq(crmLeadSources.id, rule.sourceId), eq(crmLeadSources.companyId, companyId))).limit(1);
    if (s === undefined) throw new CrmError('That source could not be found.', 'NOT_FOUND');
  }
  const mine = await listRules(db, companyId);
  if (mine.some((r) => r.kind === rule.kind && r.sourceId === rule.sourceId)) throw new CrmError(`There is already a rule for “${SCORE_KINDS[rule.kind]}”. Remove it first to change the points.`, 'CONFLICT');
  await db.insert(crmLeadScoreRules).values({ companyId, ...rule });
}

export async function removeRule(db: DrizzleDb, companyId: string, id: string): Promise<void> {
  await db.delete(crmLeadScoreRules).where(and(eq(crmLeadScoreRules.id, id), eq(crmLeadScoreRules.companyId, companyId)));
}

async function scoreFor(db: Pick<DrizzleDb, 'select'>, companyId: string, lead: LeadInput) {
  const rules = await db.select().from(crmLeadScoreRules).where(eq(crmLeadScoreRules.companyId, companyId));
  const sources = await db.select({ id: crmLeadSources.id, name: crmLeadSources.name }).from(crmLeadSources).where(eq(crmLeadSources.companyId, companyId));
  const names = new Map(sources.map((s) => [s.id, s.name]));
  return computeScore(lead, rules, (id) => names.get(id) ?? 'a source');
}

// ── Duplicates ────────────────────────────────────────────────────────────

export interface DuplicateHit {
  kind: 'lead' | 'customer';
  id: string;
  name: string;
  matched: 'email' | 'phone';
}

/** Leads and customer cards that already hold this email or phone. This and creating a customer are the only places those are looked at. */
export async function findDuplicates(db: Pick<DrizzleDb, 'select'>, companyId: string, contact: { email: string | null; phone: string | null }, excludeLeadId: string | null = null): Promise<DuplicateHit[]> {
  const hits: DuplicateHit[] = [];
  for (const [matched, value] of [['email', contact.email], ['phone', contact.phone]] as const) {
    if (value === null) continue;
    const leadWhere = [eq(crmLeads.companyId, companyId), eq(matched === 'email' ? crmLeads.email : crmLeads.phone, value)];
    if (excludeLeadId !== null) leadWhere.push(sql`${crmLeads.id} <> ${excludeLeadId}::uuid`);
    for (const l of await db.select({ id: crmLeads.id, name: crmLeads.name }).from(crmLeads).where(and(...leadWhere)).limit(3)) hits.push({ kind: 'lead', id: l.id, name: l.name, matched });
    for (const c of await db.select({ id: customers.id, name: customers.name }).from(customers).where(and(eq(customers.companyId, companyId), eq(matched === 'email' ? customers.email : customers.phone, value))).limit(3)) hits.push({ kind: 'customer', id: c.id, name: c.name, matched });
  }
  return hits;
}

const duplicateWords = (hit: DuplicateHit): string => `${hit.kind === 'customer' ? 'The customer' : 'The lead'} “${hit.name}” already has this ${hit.matched === 'email' ? 'email address' : 'phone number'}.`;

// ── Leads ─────────────────────────────────────────────────────────────────

export interface LeadRow {
  id: string;
  name: string;
  businessName: string | null;
  phone: string | null;
  email: string | null;
  sourceId: string | null;
  sourceName: string | null;
  status: LeadStatus;
  disqualifiedReason: string | null;
  ownerId: string | null;
  ownerName: string | null;
  interest: string | null;
  notes: string | null;
  score: number;
  scoreReasons: string[];
  customerId: string | null;
  version: number;
  createdAt: string;
}

export interface Viewer {
  userId: string;
  scope: string;
  canSeeAll: boolean;
}

const SORTS: Record<LeadSort, { expr: SQL; dir: 'asc' | 'desc'; cast: string }> = {
  newest: { expr: sql`${crmLeads.createdAt}`, dir: 'desc', cast: 'timestamptz' },
  oldest: { expr: sql`${crmLeads.createdAt}`, dir: 'asc', cast: 'timestamptz' },
  name: { expr: sql`lower(${crmLeads.name})`, dir: 'asc', cast: 'text' },
  name_desc: { expr: sql`lower(${crmLeads.name})`, dir: 'desc', cast: 'text' },
  score: { expr: sql`${crmLeads.score}`, dir: 'desc', cast: 'integer' },
};
const searchText = sql`(coalesce(${crmLeads.name}, '') || ' ' || coalesce(${crmLeads.businessName}, '') || ' ' || coalesce(${crmLeads.email}, '') || ' ' || coalesce(${crmLeads.phone}, '') || ' ' || coalesce(${crmLeads.interest}, ''))`;

function conditions(companyId: string, f: LeadFilter, v: Viewer): SQL[] {
  const c: SQL[] = [eq(crmLeads.companyId, companyId)];
  if (v.scope === 'own' && !v.canSeeAll) c.push(sql`(${crmLeads.ownerId} IS NULL OR ${crmLeads.ownerId} = ${v.userId})`);
  if (f.query !== '') c.push(sql`${searchText} ILIKE ${`%${escapeLike(f.query)}%`}`);
  if (f.status !== '') c.push(eq(crmLeads.status, f.status));
  if (f.sourceId !== '') c.push(eq(crmLeads.sourceId, f.sourceId));
  if (f.owner === 'me') c.push(eq(crmLeads.ownerId, v.userId));
  if (f.owner === 'none') c.push(sql`${crmLeads.ownerId} IS NULL`);
  return c;
}

const view = (l: typeof crmLeads.$inferSelect, sourceName: string | null, ownerName: string | null): LeadRow => ({
  id: l.id,
  name: l.name,
  businessName: l.businessName,
  phone: l.phone,
  email: l.email,
  sourceId: l.sourceId,
  sourceName,
  status: l.status as LeadStatus,
  disqualifiedReason: l.disqualifiedReason,
  ownerId: l.ownerId,
  ownerName,
  interest: l.interest,
  notes: l.notes,
  score: l.score,
  scoreReasons: l.scoreReasons,
  customerId: l.customerId,
  version: l.version,
  createdAt: l.createdAt.toISOString(),
});

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export async function ownerNames(db: Pick<DrizzleDb, 'select'>, ids: (string | null)[]): Promise<Map<string, string>> {
  const real = [...new Set(ids.filter((x): x is string => x !== null && UUID.test(x)))];
  if (real.length === 0) return new Map();
  const rows = await db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, real));
  return new Map(rows.map((r) => [r.id, r.name]));
}

export async function listLeads(db: DrizzleDb, companyId: string, f: LeadFilter, v: Viewer, cursor: string | null): Promise<{ rows: LeadRow[]; next: string | null }> {
  const s = SORTS[f.sort];
  const after = cursor === null ? null : decodeCursor(cursor);
  const keyset = after === null ? [] : [sql`(${s.expr}, ${crmLeads.id}) ${s.dir === 'desc' ? sql`<` : sql`>`} (${after.k}::${sql.raw(s.cast)}, ${after.id}::uuid)`];
  const order = s.dir === 'desc' ? sql`${s.expr} DESC, ${crmLeads.id} DESC` : sql`${s.expr} ASC, ${crmLeads.id} ASC`;
  const found = await db
    .select({ l: crmLeads, sourceName: crmLeadSources.name, key: sql<string>`(${s.expr})::text` })
    .from(crmLeads)
    .leftJoin(crmLeadSources, eq(crmLeadSources.id, crmLeads.sourceId))
    .where(and(...conditions(companyId, f, v), ...keyset))
    .orderBy(order)
    .limit(PAGE + 1);
  const page = found.slice(0, PAGE);
  const last = page.at(-1);
  const names = await ownerNames(db, page.map((r) => r.l.ownerId));
  return { rows: page.map((r) => view(r.l, r.sourceName, r.l.ownerId === null ? null : (names.get(r.l.ownerId) ?? null))), next: found.length > PAGE && last !== undefined ? encodeCursor({ k: last.key, id: last.l.id }) : null };
}

export interface LeadTotals {
  count: number;
  fresh: number;
  qualified: number;
  unowned: number;
}

export async function leadTotals(db: DrizzleDb, companyId: string, f: LeadFilter, v: Viewer): Promise<LeadTotals> {
  const [row] = await db
    .select({
      count: sql<number>`count(*)::int`,
      fresh: sql<number>`count(*) FILTER (WHERE ${crmLeads.status} = 'new')::int`,
      qualified: sql<number>`count(*) FILTER (WHERE ${crmLeads.status} = 'qualified')::int`,
      unowned: sql<number>`count(*) FILTER (WHERE ${crmLeads.ownerId} IS NULL AND ${crmLeads.status} NOT IN ('converted', 'disqualified'))::int`,
    })
    .from(crmLeads)
    .where(and(...conditions(companyId, f, v)));
  return { count: row?.count ?? 0, fresh: row?.fresh ?? 0, qualified: row?.qualified ?? 0, unowned: row?.unowned ?? 0 };
}

async function sourceCheck(db: Pick<DrizzleDb, 'select'>, companyId: string, sourceId: string | null): Promise<void> {
  if (sourceId === null) return;
  const [s] = await db.select({ id: crmLeadSources.id, active: crmLeadSources.isActive }).from(crmLeadSources).where(and(eq(crmLeadSources.id, sourceId), eq(crmLeadSources.companyId, companyId))).limit(1);
  if (s === undefined) throw new CrmError('That source could not be found.', 'NOT_FOUND');
}

/** Takes in one lead. A phone or email that a lead or customer already holds is refused, and the message names who holds it. */
export async function createLead(db: DrizzleDb, companyId: string, actorId: string, input: LeadInput, ownerId: string | null): Promise<LeadRow> {
  await sourceCheck(db, companyId, input.sourceId);
  const dup = (await findDuplicates(db, companyId, input))[0];
  if (dup !== undefined) throw new CrmError(`${duplicateWords(dup)} Open that ${dup.kind} instead of adding a second one.`, 'CONFLICT');
  const { score, reasons } = await scoreFor(db, companyId, input);
  return await db.transaction(async (tx) => {
    const [row] = await tx.insert(crmLeads).values({ companyId, ...input, ownerId, score, scoreReasons: reasons, createdBy: actorId }).returning();
    if (row === undefined) throw new Error('The lead was not saved.');
    await recordTimeline(tx, { companyId, customerId: null, subjectType: 'lead', subjectId: row.id, kind: 'lead.added', summary: `${input.name} was added as a lead`, actorId });
    return view(row, null, null);
  });
}

export async function updateLead(db: DrizzleDb, companyId: string, actorId: string, id: string, input: LeadInput, expectedVersion: number | undefined): Promise<void> {
  await sourceCheck(db, companyId, input.sourceId);
  const { score, reasons } = await scoreFor(db, companyId, input);
  await db.transaction(async (tx) => {
    const [before] = await tx.select().from(crmLeads).where(and(eq(crmLeads.id, id), eq(crmLeads.companyId, companyId))).limit(1).for('update');
    if (before === undefined) throw new CrmError('That lead could not be found.', 'NOT_FOUND');
    if (before.status === 'converted') throw new CrmError('This lead is already a customer. Change the customer card instead.', 'CONFLICT');
    if (expectedVersion !== undefined && expectedVersion !== before.version) throw new CrmError('Someone else changed this lead. Open it again to see their changes.', 'CONFLICT');
    const dup = (await findDuplicates(tx, companyId, input, id))[0];
    if (dup !== undefined) throw new CrmError(duplicateWords(dup), 'CONFLICT');
    await tx.update(crmLeads).set({ ...input, score, scoreReasons: reasons, version: before.version + 1, updatedAt: new Date() }).where(eq(crmLeads.id, id));
    await recordTimeline(tx, { companyId, customerId: null, subjectType: 'lead', subjectId: id, kind: 'lead.changed', summary: `${input.name}’s details were changed`, actorId });
  });
}

/** Moves a lead between the states a person can set. Disqualifying needs the reason; converting is a step of its own. */
export async function setLeadStatus(db: DrizzleDb, companyId: string, actorId: string, id: string, status: LeadStatus, reason: string | null): Promise<void> {
  if (!MOVABLE_STATUSES.includes(status)) throw new CrmError('A lead becomes a customer by converting it.');
  const why = reason?.trim() ?? '';
  if (status === 'disqualified' && why === '') throw new CrmError('Say why this lead is not worth following up.');
  await db.transaction(async (tx) => {
    const [before] = await tx.select().from(crmLeads).where(and(eq(crmLeads.id, id), eq(crmLeads.companyId, companyId))).limit(1).for('update');
    if (before === undefined) throw new CrmError('That lead could not be found.', 'NOT_FOUND');
    if (before.status === 'converted') throw new CrmError('This lead is already a customer.', 'CONFLICT');
    if (before.status === status) return;
    await tx.update(crmLeads).set({ status, disqualifiedReason: status === 'disqualified' ? why.slice(0, 300) : null, version: before.version + 1, updatedAt: new Date() }).where(eq(crmLeads.id, id));
    await recordTimeline(tx, { companyId, customerId: null, subjectType: 'lead', subjectId: id, kind: `lead.${status}`, summary: `${before.name} was marked ${status}`, actorId, reason: status === 'disqualified' ? why.slice(0, 300) : null });
  });
}

/** Gives leads to a person, or to nobody. Converted leads stay as they are. Returns how many moved. */
export async function assignLeads(db: DrizzleDb, companyId: string, actorId: string, ids: string[], ownerId: string | null): Promise<number> {
  const list = ids.filter((i) => UUID.test(i)).slice(0, 1000);
  if (list.length === 0) throw new CrmError('Choose at least one lead.');
  return await db.transaction(async (tx) => {
    const moved = await tx.update(crmLeads).set({ ownerId, version: sql`${crmLeads.version} + 1`, updatedAt: new Date() }).where(and(eq(crmLeads.companyId, companyId), inArray(crmLeads.id, list), sql`${crmLeads.status} <> 'converted'`)).returning({ id: crmLeads.id, name: crmLeads.name });
    for (const m of moved) await recordTimeline(tx, { companyId, customerId: null, subjectType: 'lead', subjectId: m.id, kind: 'lead.assigned', summary: ownerId === null ? `${m.name} was left with nobody` : `${m.name} was given to a new owner`, actorId });
    return moved.length;
  });
}

export interface ImportReport {
  added: number;
  skipped: { line: number; error: string }[];
}

/** Takes in a pasted list, a chunk at a time. A line that cannot be taken (a duplicate, an unknown source) is reported with its number and the rest go in. */
export async function importLeads(db: DrizzleDb, companyId: string, actorId: string, rows: PastedLead[], ownerId: string | null): Promise<ImportReport> {
  const sources = await listSources(db, companyId);
  const byName = new Map(sources.map((s) => [s.name.toLowerCase(), s]));
  const report: ImportReport = { added: 0, skipped: [] };
  const seen = new Set<string>();
  for (let from = 0; from < rows.length; from += IMPORT_CHUNK) {
    for (const row of rows.slice(from, from + IMPORT_CHUNK)) {
      const keys = [row.input.email, row.input.phone].filter((k): k is string => k !== null);
      if (keys.some((k) => seen.has(k))) {
        report.skipped.push({ line: row.line, error: 'The same email or phone is on an earlier line of this list.' });
        continue;
      }
      let sourceId: string | null = null;
      if (row.sourceName !== null) {
        const found = byName.get(row.sourceName.toLowerCase());
        if (found?.isActive !== true) {
          report.skipped.push({ line: row.line, error: `“${row.sourceName}” is not one of your lead sources.` });
          continue;
        }
        sourceId = found.id;
      }
      try {
        await createLead(db, companyId, actorId, { ...row.input, sourceId }, ownerId);
        for (const k of keys) seen.add(k);
        report.added += 1;
      } catch (error) {
        if (!(error instanceof CrmError)) throw error;
        report.skipped.push({ line: row.line, error: error.message });
      }
    }
  }
  return report;
}

/** The customer-creating step of conversion, given by the caller so this module does not own the customer rules. */
export type MakeCustomer = (details: { name: string; email: string | null; phone: string | null }) => Promise<{ id: string; name: string }>;

/**
 * Turns a lead into a customer. The customer exists first, by id (a new card, or an existing one the person chose), and the lead then names
 * it. The lead's person becomes a contact of that customer. A lead converts once.
 */
export async function convertLead(db: DrizzleDb, makeCustomer: MakeCustomer, companyId: string, actorId: string, id: string, existingCustomerId: string | null): Promise<{ customerId: string; customerName: string }> {
  const [lead] = await db.select().from(crmLeads).where(and(eq(crmLeads.id, id), eq(crmLeads.companyId, companyId))).limit(1);
  if (lead === undefined) throw new CrmError('That lead could not be found.', 'NOT_FOUND');
  if (lead.status === 'converted') throw new CrmError('This lead is already a customer.', 'CONFLICT');
  let customer: { id: string; name: string };
  if (existingCustomerId !== null) {
    const [c] = await db.select({ id: customers.id, name: customers.name }).from(customers).where(and(eq(customers.id, existingCustomerId), eq(customers.companyId, companyId))).limit(1);
    if (c === undefined) throw new CrmError('That customer could not be found.', 'NOT_FOUND');
    customer = c;
  } else {
    try {
      customer = await makeCustomer({ name: lead.businessName ?? lead.name, email: lead.email, phone: lead.phone });
    } catch (error) {
      // The customer rule's own words say which card holds the email; the person can then choose that card.
      throw new CrmError(error instanceof Error && error.message.includes('already exists') ? `${error.message} Choose that customer to link this lead to it.` : 'The customer could not be created.', 'CONFLICT');
    }
  }
  await db.transaction(async (tx) => {
    const moved = await tx.update(crmLeads).set({ status: 'converted', customerId: customer.id, convertedAt: new Date(), version: sql`${crmLeads.version} + 1`, updatedAt: new Date() }).where(and(eq(crmLeads.id, id), sql`${crmLeads.status} <> 'converted'`)).returning({ id: crmLeads.id });
    if (moved.length === 0) throw new CrmError('This lead is already a customer.', 'CONFLICT');
    await recordTimeline(tx, { companyId, customerId: null, subjectType: 'lead', subjectId: id, kind: 'lead.converted', summary: `${lead.name} became the customer ${customer.name}`, actorId });
    await recordTimeline(tx, { companyId, customerId: customer.id, subjectType: 'customer', subjectId: customer.id, kind: 'lead.converted', summary: `Started as the lead ${lead.name}`, actorId });
  });
  const [have] = await db.select({ id: crmContacts.id }).from(crmContacts).where(and(eq(crmContacts.customerId, customer.id), eq(crmContacts.isActive, true), lead.email === null ? sql`${crmContacts.phone} = ${lead.phone}` : sql`${crmContacts.email} = ${lead.email}`)).limit(1);
  if (have === undefined) await createContact(db, companyId, actorId, { customerId: customer.id, name: lead.name, jobTitle: null, email: lead.email, phone: lead.phone, preferredChannel: null, notes: lead.notes });
  return { customerId: customer.id, customerName: customer.name };
}
