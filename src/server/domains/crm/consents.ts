import { and, desc, eq } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { crmConsents, crmContacts, customers } from '@/server/db/drizzle/schema';
import { CRM_CHANNELS, CONSENT_SOURCES, type ConsentInput } from '@/lib/crm';
import { CrmError } from './contacts';
import { recordTimeline } from './timeline';

export interface ConsentRow {
  id: string;
  contactId: string | null;
  channel: string;
  status: string;
  source: string;
  evidence: string | null;
  recordedBy: string;
  recordedAt: string;
}

/** Writes what the customer said. The history only grows; a withdrawal is a new row, and the latest row for a channel is the answer. */
export async function recordConsent(db: DrizzleDb, companyId: string, actorId: string, input: ConsentInput): Promise<ConsentRow> {
  return await db.transaction(async (tx) => {
    const [customer] = await tx.select({ id: customers.id }).from(customers).where(and(eq(customers.id, input.customerId), eq(customers.companyId, companyId))).limit(1);
    if (customer === undefined) throw new CrmError('That customer could not be found.', 'NOT_FOUND');
    let who = '';
    if (input.contactId !== null) {
      const [contact] = await tx.select({ name: crmContacts.name, customerId: crmContacts.customerId }).from(crmContacts).where(and(eq(crmContacts.id, input.contactId), eq(crmContacts.companyId, companyId))).limit(1);
      // A contact of another customer is not accepted, whatever id the browser sent.
      if (contact?.customerId !== input.customerId) throw new CrmError('That contact does not belong to this customer.', 'NOT_FOUND');
      who = ` for ${contact.name}`;
    }
    const [row] = await tx.insert(crmConsents).values({ companyId, customerId: input.customerId, contactId: input.contactId, channel: input.channel, status: input.status, source: input.source, evidence: input.evidence, recordedBy: actorId }).returning();
    if (row === undefined) throw new Error('The answer was not saved.');
    const summary = input.status === 'granted' ? `Agreed to ${CRM_CHANNELS[input.channel]}${who} (${CONSENT_SOURCES[input.source].toLowerCase()})` : `Withdrew agreement to ${CRM_CHANNELS[input.channel]}${who}`;
    await recordTimeline(tx, { companyId, customerId: input.customerId, subjectType: 'consent', subjectId: row.id, kind: input.status === 'granted' ? 'consent.granted' : 'consent.withdrawn', summary, actorId });
    return { id: row.id, contactId: row.contactId, channel: row.channel, status: row.status, source: row.source, evidence: row.evidence, recordedBy: row.recordedBy, recordedAt: row.recordedAt.toISOString() };
  });
}

/** Everything recorded for a customer, newest first. */
export async function consentHistory(db: Pick<DrizzleDb, 'select'>, companyId: string, customerId: string): Promise<ConsentRow[]> {
  const rows = await db.select().from(crmConsents).where(and(eq(crmConsents.companyId, companyId), eq(crmConsents.customerId, customerId))).orderBy(desc(crmConsents.recordedAt), desc(crmConsents.id)).limit(500);
  return rows.map((row) => ({ id: row.id, contactId: row.contactId, channel: row.channel, status: row.status, source: row.source, evidence: row.evidence, recordedBy: row.recordedBy, recordedAt: row.recordedAt.toISOString() }));
}
