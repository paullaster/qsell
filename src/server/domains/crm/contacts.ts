import { and, eq, sql, type SQL } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { crmContacts, customers } from '@/server/db/drizzle/schema';
import { decodeCursor, encodeCursor, escapeLike } from '@/server/domains/lookups/request';
import type { ContactFilter, ContactInput, ContactSort } from '@/lib/crm';
import { recordTimeline } from './timeline';

export class CrmError extends Error {
  constructor(
    message: string,
    readonly code: 'NOT_FOUND' | 'CONFLICT' | 'INVALID' = 'INVALID',
  ) {
    super(message);
  }
}

export interface ContactRow {
  id: string;
  customerId: string;
  customerName: string;
  customerNumber: string;
  name: string;
  jobTitle: string | null;
  email: string | null;
  phone: string | null;
  preferredChannel: string | null;
  isMain: boolean;
  isActive: boolean;
  notes: string | null;
  version: number;
  createdAt: string;
}

const PAGE = 30;
/** Written exactly as the index `crm_contacts_search_trgm_idx` is, so one index answers any search. */
const searchText = sql`(coalesce(${crmContacts.name}, '') || ' ' || coalesce(${crmContacts.jobTitle}, '') || ' ' || coalesce(${crmContacts.email}, '') || ' ' || coalesce(${crmContacts.phone}, ''))`;

const SORTS: Record<ContactSort, { expr: SQL; dir: 'asc' | 'desc'; cast: string }> = {
  newest: { expr: sql`${crmContacts.createdAt}`, dir: 'desc', cast: 'timestamptz' },
  oldest: { expr: sql`${crmContacts.createdAt}`, dir: 'asc', cast: 'timestamptz' },
  name: { expr: sql`lower(${crmContacts.name})`, dir: 'asc', cast: 'text' },
  name_desc: { expr: sql`lower(${crmContacts.name})`, dir: 'desc', cast: 'text' },
};

function conditions(companyId: string, f: ContactFilter): SQL[] {
  const c: SQL[] = [eq(crmContacts.companyId, companyId)];
  if (f.query !== '') c.push(sql`${searchText} ILIKE ${`%${escapeLike(f.query)}%`}`);
  if (f.customerId !== '') c.push(eq(crmContacts.customerId, f.customerId));
  if (f.status === 'active') c.push(eq(crmContacts.isActive, true));
  if (f.status === 'inactive') c.push(eq(crmContacts.isActive, false));
  if (f.channel !== '') c.push(eq(crmContacts.preferredChannel, f.channel));
  return c;
}

const view = (c: typeof crmContacts.$inferSelect, customerName: string, customerNumber: string): ContactRow => ({
  id: c.id,
  customerId: c.customerId,
  customerName,
  customerNumber,
  name: c.name,
  jobTitle: c.jobTitle,
  email: c.email,
  phone: c.phone,
  preferredChannel: c.preferredChannel,
  isMain: c.isMain,
  isActive: c.isActive,
  notes: c.notes,
  version: c.version,
  createdAt: c.createdAt.toISOString(),
});

/** One page of contacts for a request, keyset-paged on the sort. */
export async function listContacts(db: DrizzleDb, companyId: string, f: ContactFilter, cursor: string | null): Promise<{ rows: ContactRow[]; next: string | null }> {
  const s = SORTS[f.sort];
  const after = cursor === null ? null : decodeCursor(cursor);
  const keyset = after === null ? [] : [sql`(${s.expr}, ${crmContacts.id}) ${s.dir === 'desc' ? sql`<` : sql`>`} (${after.k}::${sql.raw(s.cast)}, ${after.id}::uuid)`];
  const order = s.dir === 'desc' ? sql`${s.expr} DESC, ${crmContacts.id} DESC` : sql`${s.expr} ASC, ${crmContacts.id} ASC`;
  const found = await db
    .select({ c: crmContacts, customerName: customers.name, customerNumber: customers.number, key: sql<string>`(${s.expr})::text` })
    .from(crmContacts)
    .innerJoin(customers, eq(customers.id, crmContacts.customerId))
    .where(and(...conditions(companyId, f), ...keyset))
    .orderBy(order)
    .limit(PAGE + 1);
  const page = found.slice(0, PAGE);
  const last = page.at(-1);
  return { rows: page.map((r) => view(r.c, r.customerName, r.customerNumber)), next: found.length > PAGE && last !== undefined ? encodeCursor({ k: last.key, id: last.c.id }) : null };
}

export interface ContactTotals {
  count: number;
  active: number;
  customers: number;
  reachableOnWhatsapp: number;
}

/** Figures over everything the request matches, not only the page shown. */
export async function contactTotals(db: DrizzleDb, companyId: string, f: ContactFilter): Promise<ContactTotals> {
  const [row] = await db
    .select({
      count: sql<number>`count(*)::int`,
      active: sql<number>`count(*) FILTER (WHERE ${crmContacts.isActive})::int`,
      customers: sql<number>`count(DISTINCT ${crmContacts.customerId})::int`,
      whatsapp: sql<number>`count(*) FILTER (WHERE ${crmContacts.preferredChannel} = 'whatsapp')::int`,
    })
    .from(crmContacts)
    .where(and(...conditions(companyId, f)));
  return { count: row?.count ?? 0, active: row?.active ?? 0, customers: row?.customers ?? 0, reachableOnWhatsapp: row?.whatsapp ?? 0 };
}

async function customerOf(db: Pick<DrizzleDb, 'select'>, companyId: string, customerId: string) {
  const [customer] = await db.select({ id: customers.id, name: customers.name }).from(customers).where(and(eq(customers.id, customerId), eq(customers.companyId, companyId))).limit(1);
  // An id that is not this company's is refused; the person is never looked for by email or phone (rule 30).
  if (customer === undefined) throw new CrmError('That customer could not be found.', 'NOT_FOUND');
  return customer;
}

/** Adds a person to a customer. The customer's first contact becomes the main one. */
export async function createContact(db: DrizzleDb, companyId: string, actorId: string, input: ContactInput): Promise<ContactRow> {
  return await db.transaction(async (tx) => {
    const customer = await customerOf(tx, companyId, input.customerId);
    // Lock the customer's contacts so two first contacts added together cannot both become main.
    await tx.execute(sql`SELECT id FROM ${crmContacts} WHERE ${crmContacts.customerId} = ${input.customerId} AND ${crmContacts.isActive} FOR UPDATE`);
    const [existing] = await tx.select({ n: sql<number>`count(*)::int` }).from(crmContacts).where(and(eq(crmContacts.customerId, input.customerId), eq(crmContacts.isActive, true)));
    const [row] = await tx
      .insert(crmContacts)
      .values({ companyId, customerId: input.customerId, name: input.name, jobTitle: input.jobTitle, email: input.email, phone: input.phone, preferredChannel: input.preferredChannel, notes: input.notes, isMain: (existing?.n ?? 0) === 0, createdBy: actorId })
      .returning();
    if (row === undefined) throw new Error('The contact was not saved.');
    await recordTimeline(tx, { companyId, customerId: input.customerId, subjectType: 'contact', subjectId: row.id, kind: 'contact.added', summary: `${input.name} was added as a contact`, actorId });
    const [number] = await tx.select({ number: customers.number }).from(customers).where(eq(customers.id, input.customerId));
    return view(row, customer.name, number?.number ?? '');
  });
}

export interface ContactChange extends Omit<ContactInput, 'customerId'> {
  expectedVersion: number | undefined;
}

/** Changes a contact. Two people editing at once: the second is told to look again rather than overwrite the first. */
export async function updateContact(db: DrizzleDb, companyId: string, actorId: string, id: string, input: ContactChange): Promise<ContactRow> {
  return await db.transaction(async (tx) => {
    const [before] = await tx.select().from(crmContacts).where(and(eq(crmContacts.id, id), eq(crmContacts.companyId, companyId))).limit(1).for('update');
    if (before === undefined) throw new CrmError('That contact could not be found.', 'NOT_FOUND');
    if (input.expectedVersion !== undefined && input.expectedVersion !== before.version) throw new CrmError('Someone else changed this contact. Open it again to see their changes.', 'CONFLICT');
    const [row] = await tx
      .update(crmContacts)
      .set({ name: input.name, jobTitle: input.jobTitle, email: input.email, phone: input.phone, preferredChannel: input.preferredChannel, notes: input.notes, version: before.version + 1, updatedAt: new Date() })
      .where(eq(crmContacts.id, id))
      .returning();
    if (row === undefined) throw new Error('The contact was not saved.');
    await recordTimeline(tx, { companyId, customerId: before.customerId, subjectType: 'contact', subjectId: id, kind: 'contact.changed', summary: `${input.name}’s details were changed`, actorId });
    const customer = await customerOf(tx, companyId, before.customerId);
    const [number] = await tx.select({ number: customers.number }).from(customers).where(eq(customers.id, before.customerId));
    return view(row, customer.name, number?.number ?? '');
  });
}

/** Makes this person the customer's main contact; the one before is no longer main. */
export async function makeMainContact(db: DrizzleDb, companyId: string, actorId: string, id: string): Promise<void> {
  await db.transaction(async (tx) => {
    const [target] = await tx.select().from(crmContacts).where(and(eq(crmContacts.id, id), eq(crmContacts.companyId, companyId))).limit(1).for('update');
    if (target === undefined) throw new CrmError('That contact could not be found.', 'NOT_FOUND');
    if (!target.isActive) throw new CrmError('This person is no longer used. Use them again before making them the main contact.', 'CONFLICT');
    if (target.isMain) return;
    await tx.update(crmContacts).set({ isMain: false, version: sql`${crmContacts.version} + 1`, updatedAt: new Date() }).where(and(eq(crmContacts.customerId, target.customerId), eq(crmContacts.isMain, true)));
    await tx.update(crmContacts).set({ isMain: true, version: target.version + 1, updatedAt: new Date() }).where(eq(crmContacts.id, id));
    await recordTimeline(tx, { companyId, customerId: target.customerId, subjectType: 'contact', subjectId: id, kind: 'contact.main', summary: `${target.name} became the main contact`, actorId });
  });
}

/** Stops using a contact, or starts again. A contact is never deleted: messages and cases may name them. A main contact stops being main. */
export async function setContactActive(db: DrizzleDb, companyId: string, actorId: string, id: string, active: boolean): Promise<void> {
  await db.transaction(async (tx) => {
    const [target] = await tx.select().from(crmContacts).where(and(eq(crmContacts.id, id), eq(crmContacts.companyId, companyId))).limit(1).for('update');
    if (target === undefined) throw new CrmError('That contact could not be found.', 'NOT_FOUND');
    if (target.isActive === active) return;
    await tx.update(crmContacts).set({ isActive: active, isMain: active ? target.isMain : false, version: target.version + 1, updatedAt: new Date() }).where(eq(crmContacts.id, id));
    await recordTimeline(tx, { companyId, customerId: target.customerId, subjectType: 'contact', subjectId: id, kind: active ? 'contact.used_again' : 'contact.stopped', summary: active ? `${target.name} is used again` : `${target.name} is no longer used`, actorId });
  });
}
