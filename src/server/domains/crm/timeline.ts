import { and, desc, eq, lt, sql } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { crmTimelineEvents } from '@/server/db/drizzle/schema';

type Writer = Pick<DrizzleDb, 'insert'>;

export interface TimelineEntry {
  companyId: string;
  /** The customer the event belongs to, by id. Empty only for a record that has no customer yet (a lead). */
  customerId: string | null;
  subjectType: string;
  subjectId: string;
  kind: string;
  summary: string;
  actorId: string;
  source?: string;
  reason?: string | null;
}

/** The one writer of the CRM timeline. It runs in the same transaction as the change it describes, so the two never disagree. */
export async function recordTimeline(db: Writer, entry: TimelineEntry): Promise<void> {
  await db.insert(crmTimelineEvents).values({
    companyId: entry.companyId,
    customerId: entry.customerId,
    subjectType: entry.subjectType,
    subjectId: entry.subjectId,
    kind: entry.kind,
    summary: entry.summary,
    actorId: entry.actorId,
    source: entry.source ?? 'staff',
    reason: entry.reason ?? null,
  });
}

export interface TimelineRow {
  seq: number;
  kind: string;
  summary: string;
  actorId: string;
  source: string;
  reason: string | null;
  occurredAt: string;
}

const PAGE = 30;

/** A customer's timeline, newest first by default. The sequence breaks ties between events in the same instant. */
export async function customerTimeline(db: Pick<DrizzleDb, 'select'>, companyId: string, customerId: string, options: { after?: number | null; oldestFirst?: boolean } = {}): Promise<{ rows: TimelineRow[]; next: number | null }> {
  const oldest = options.oldestFirst === true;
  const after = options.after ?? null;
  const where = [eq(crmTimelineEvents.companyId, companyId), eq(crmTimelineEvents.customerId, customerId)];
  if (after !== null) where.push(oldest ? sql`${crmTimelineEvents.seq} > ${after}` : lt(crmTimelineEvents.seq, after));
  const found = await db
    .select()
    .from(crmTimelineEvents)
    .where(and(...where))
    .orderBy(oldest ? sql`${crmTimelineEvents.seq} ASC` : desc(crmTimelineEvents.seq))
    .limit(PAGE + 1);
  const page = found.slice(0, PAGE);
  const last = page.at(-1);
  return {
    rows: page.map((e) => ({ seq: e.seq, kind: e.kind, summary: e.summary, actorId: e.actorId, source: e.source, reason: e.reason, occurredAt: e.occurredAt.toISOString() })),
    next: found.length > PAGE && last !== undefined ? last.seq : null,
  };
}
