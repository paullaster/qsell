import { and, desc, eq, sql, type SQL } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { crmCalls, crmCases, crmContacts, crmLeads, customers } from '@/server/db/drizzle/schema';
import { decodeCursor, encodeCursor, escapeLike } from '@/server/domains/lookups/request';
import { CALL_RESULTS, type CallDirection, type CallFilter, type CallInput, type CallResult } from '@/lib/crm-calls';
import { CrmError } from './contacts';
import { recordTimeline } from './timeline';

const PAGE = 30;

export interface CallRow {
  id: string;
  direction: CallDirection;
  result: CallResult;
  customerId: string | null;
  customerName: string | null;
  leadId: string | null;
  leadName: string | null;
  contactName: string | null;
  caseNumber: string | null;
  number: string | null;
  startedAt: string;
  durationSeconds: number;
  summary: string | null;
  loggedBy: string;
}

/** Logs a call against a customer or a lead that exists (and a contact and a case of that customer), in the company. */
export async function logCall(db: DrizzleDb, companyId: string, actorId: string, input: CallInput): Promise<string> {
  return await db.transaction(async (tx) => {
    let subject = 'a lead';
    if (input.customerId !== null) {
      const [c] = await tx.select({ name: customers.name }).from(customers).where(and(eq(customers.id, input.customerId), eq(customers.companyId, companyId))).limit(1);
      if (c === undefined) throw new CrmError('That customer could not be found.', 'NOT_FOUND');
      subject = c.name;
      if (input.contactId !== null) {
        const [ct] = await tx.select({ id: crmContacts.id }).from(crmContacts).where(and(eq(crmContacts.id, input.contactId), eq(crmContacts.customerId, input.customerId), eq(crmContacts.companyId, companyId))).limit(1);
        if (ct === undefined) throw new CrmError('That contact is not one of this customer’s.', 'INVALID');
      }
    } else {
      const [l] = await tx.select({ id: crmLeads.id }).from(crmLeads).where(and(eq(crmLeads.id, input.leadId ?? ''), eq(crmLeads.companyId, companyId))).limit(1);
      if (l === undefined) throw new CrmError('That lead could not be found.', 'NOT_FOUND');
    }
    if (input.caseId !== null) {
      const [k] = await tx.select({ customerId: crmCases.customerId }).from(crmCases).where(and(eq(crmCases.id, input.caseId), eq(crmCases.companyId, companyId))).limit(1);
      if (k === undefined) throw new CrmError('That case could not be found.', 'NOT_FOUND');
      if (input.customerId !== null && k.customerId !== input.customerId) throw new CrmError('That case belongs to another customer.', 'INVALID');
      if (input.customerId === null) throw new CrmError('A call with a lead cannot be put on a case. Make the lead a customer first.', 'INVALID');
    }
    const [row] = await tx.insert(crmCalls).values({ companyId, customerId: input.customerId, leadId: input.leadId, contactId: input.contactId, caseId: input.caseId, direction: input.direction, result: input.result, number: input.number, startedAt: input.startedAt, durationSeconds: input.durationSeconds, summary: input.summary, loggedBy: actorId }).returning({ id: crmCalls.id });
    if (row === undefined) throw new Error('The call was not saved.');
    if (input.customerId !== null) await recordTimeline(tx, { companyId, customerId: input.customerId, subjectType: 'call', subjectId: row.id, kind: 'call.logged', summary: `${input.direction === 'in' ? 'Call from' : 'Call to'} ${subject}: ${CALL_RESULTS[input.result].toLowerCase()}`, actorId });
    return row.id;
  });
}

function conditions(companyId: string, f: CallFilter): SQL[] {
  const c: SQL[] = [eq(crmCalls.companyId, companyId)];
  if (f.direction !== '') c.push(eq(crmCalls.direction, f.direction));
  if (f.result !== '') c.push(eq(crmCalls.result, f.result));
  if (f.customerId !== '') c.push(eq(crmCalls.customerId, f.customerId));
  if (f.query !== '') {
    const like = `%${escapeLike(f.query)}%`;
    c.push(sql`(${crmCalls.summary} ILIKE ${like} OR ${crmCalls.number} ILIKE ${like} OR ${customers.name} ILIKE ${like})`);
  }
  return c;
}

export async function listCalls(db: DrizzleDb, companyId: string, f: CallFilter, cursor: string | null): Promise<{ rows: CallRow[]; next: string | null }> {
  const after = cursor === null ? null : decodeCursor(cursor);
  const keyset = after === null ? [] : [sql`(${crmCalls.startedAt}, ${crmCalls.id}) < (${after.k}::timestamptz, ${after.id}::uuid)`];
  const found = await db
    .select({ c: crmCalls, customerName: customers.name, leadName: sql<string | null>`(SELECT l.name FROM crm_leads l WHERE l.id = ${crmCalls.leadId})`, contactName: crmContacts.name, caseNumber: crmCases.number, k: sql<string>`${crmCalls.startedAt}::text` })
    .from(crmCalls)
    .leftJoin(customers, eq(customers.id, crmCalls.customerId))
    .leftJoin(crmContacts, eq(crmContacts.id, crmCalls.contactId))
    .leftJoin(crmCases, eq(crmCases.id, crmCalls.caseId))
    .where(and(...conditions(companyId, f), ...keyset))
    .orderBy(desc(crmCalls.startedAt), desc(crmCalls.id))
    .limit(PAGE + 1);
  const page = found.slice(0, PAGE);
  const last = page.at(-1);
  return {
    rows: page.map((r): CallRow => ({ id: r.c.id, direction: r.c.direction as CallDirection, result: r.c.result as CallResult, customerId: r.c.customerId, customerName: r.customerName, leadId: r.c.leadId, leadName: r.leadName, contactName: r.contactName, caseNumber: r.caseNumber, number: r.c.number, startedAt: r.c.startedAt.toISOString(), durationSeconds: r.c.durationSeconds, summary: r.c.summary, loggedBy: r.c.loggedBy })),
    next: found.length > PAGE && last !== undefined ? encodeCursor({ k: last.k, id: last.c.id }) : null,
  };
}

export interface CallTotals {
  count: number;
  reached: number;
  minutes: number;
}

export async function callTotals(db: DrizzleDb, companyId: string, f: CallFilter): Promise<CallTotals> {
  const [row] = await db
    .select({ count: sql<number>`count(*)::int`, reached: sql<number>`count(*) FILTER (WHERE ${crmCalls.result} = 'reached')::int`, seconds: sql<number>`coalesce(sum(${crmCalls.durationSeconds}), 0)::int` })
    .from(crmCalls)
    .leftJoin(customers, eq(customers.id, crmCalls.customerId))
    .where(and(...conditions(companyId, f)));
  return { count: row?.count ?? 0, reached: row?.reached ?? 0, minutes: Math.round((row?.seconds ?? 0) / 60) };
}
