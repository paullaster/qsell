import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { has } from '@/lib/values';
import type * as mod_server_db_drizzle_client from '@/server/db/drizzle/client';
import type * as mod_server_db_drizzle_schema from '@/server/db/drizzle/schema';
import type * as mod_server_di_container from '@/server/di/container';
import type * as mod_partitions_service from './service';

vi.mock('@/auth', () => ({ auth: () => Promise.resolve(null) }));

/**
 * Monthly pieces of a partitioned table, against a real database: the helper makes them once and only once, refuses a table
 * that is not partitioned, the CRM timeline lands in the piece of its month (or the catch-all), stays append-only in every
 * piece, and keeps its order across months.
 *   TEST_DATABASE_URL=postgres://... pnpm test
 */
const url = process.env.TEST_DATABASE_URL;
if (has(url)) process.env.DATABASE_URL = url;

describe.skipIf(!has(url))('Monthly partitions (database)', () => {
  let db: typeof mod_server_db_drizzle_client.drizzleDb;
  let schema: typeof mod_server_db_drizzle_schema;
  let c: ReturnType<typeof mod_server_di_container.getContainer>;
  let companyId: string;
  let svc: typeof mod_partitions_service;
  const tag = randomUUID().slice(0, 8);

  const event = (occurredAt: Date, n: number) => ({ companyId, subjectType: 'lead', subjectId: `part-${tag}`, kind: 'note', summary: `event ${String(n)}`, actorId: 'test', source: 'staff', occurredAt });
  const where = async (subjectId: string): Promise<string[]> => {
    const rows = await db.execute<{ part: string }>(sql`SELECT tableoid::regclass::text AS part FROM crm_timeline_events WHERE subject_id = ${subjectId}`);
    return [...rows].map((r) => r.part);
  };

  beforeAll(async () => {
    process.env.DATA_ENCRYPTION_KEY ??= Buffer.alloc(32, 7).toString('base64');
    c = (await import('@/server/di/container')).getContainer();
    db = (await import('@/server/db/drizzle/client')).drizzleDb;
    schema = await import('@/server/db/drizzle/schema');
    svc = await import('./service');
    companyId = (await c.companySettings.ensureSeeded()).id;
  });
  afterAll(async () => {
    // The timeline is only added to, so the test leaves its own rows; they carry a subject of their own and touch nothing else.
  });

  it('keeps the next months ready, and a second run makes nothing more', async () => {
    await svc.ensureAllPartitions(db);
    expect((await svc.ensureAllPartitions(db)).every((r) => r.created === 0)).toBe(true);
    const parts = await svc.listMonthPartitions(db, 'crm_timeline_events');
    const names = parts.map((p) => p.name);
    const next = await db.execute<{ m: string }>(sql`SELECT to_char(date_trunc('month', now()) + interval '24 months', 'YYYYMM') AS m`);
    expect(names).toContain(`crm_timeline_events_p${[...next][0]?.m ?? ''}`);
    expect(names).toContain('crm_timeline_events_default');
  });

  it('makes a piece for a month that is missing, once', async () => {
    // A year of its own per run, so the pieces an earlier run left are never the ones looked at.
    const year = 2100 + (Number.parseInt(tag, 16) % 300);
    const from = `${String(year)}-03-01`;
    const to = `${String(year)}-05-20`;
    const made = await db.execute<{ n: number }>(sql`SELECT kernel_ensure_month_partitions('crm_timeline_events'::regclass, ${from}::date, ${to}::date) AS n`);
    expect([...made][0]?.n).toBe(3);
    const again = await db.execute<{ n: number }>(sql`SELECT kernel_ensure_month_partitions('crm_timeline_events'::regclass, ${from}::date, ${to}::date) AS n`);
    expect([...again][0]?.n).toBe(0);
  });

  it('refuses a table that is not partitioned', async () => {
    const failure = await db.execute(sql`SELECT kernel_ensure_month_partitions('customers'::regclass, '2030-01-01', '2030-02-01')`).then(
      () => null,
      (e: unknown) => e,
    );
    expect(failure).not.toBeNull();
    expect(String((failure as { cause?: { message?: string } }).cause?.message ?? failure)).toMatch(/not a partitioned table/);
  });

  it('puts an event in the piece of its month, older history in the piece before, and one far ahead in the catch-all', async () => {
    const ahead = new Date();
    ahead.setUTCMonth(ahead.getUTCMonth() + 3, 15);
    const stamp = `${String(ahead.getUTCFullYear())}${String(ahead.getUTCMonth() + 1).padStart(2, '0')}`;
    const soon = `soon-${tag}`;
    await db.insert(schema.crmTimelineEvents).values({ ...event(ahead, 1), subjectId: soon });
    expect((await where(soon))[0]?.endsWith(`_p${stamp}`)).toBe(true);
    const old = `old-${tag}`;
    await db.insert(schema.crmTimelineEvents).values({ ...event(new Date('1999-06-15T10:00:00Z'), 2), subjectId: old });
    expect(await where(old)).toEqual(['crm_timeline_events_legacy']);
    const far = `far-${tag}`;
    await db.insert(schema.crmTimelineEvents).values({ ...event(new Date('2600-06-15T10:00:00Z'), 5), subjectId: far });
    expect(await where(far)).toEqual(['crm_timeline_events_default']);
  });

  it('cannot be changed or removed, in any piece', async () => {
    const subject = `once-${tag}`;
    await db.insert(schema.crmTimelineEvents).values({ ...event(new Date(), 3), subjectId: subject });
    await db.insert(schema.crmTimelineEvents).values({ ...event(new Date('1999-06-15T10:00:00Z'), 4), subjectId: subject });
    await expect(db.update(schema.crmTimelineEvents).set({ summary: 'changed' }).where(eq(schema.crmTimelineEvents.subjectId, subject))).rejects.toThrow();
    await expect(db.delete(schema.crmTimelineEvents).where(eq(schema.crmTimelineEvents.subjectId, subject))).rejects.toThrow();
  });

  it('keeps numbering and newest-first order across months', async () => {
    const subject = `order-${tag}`;
    const dates = [new Date('2001-01-10T00:00:00Z'), new Date('2001-02-10T00:00:00Z'), new Date('2001-03-10T00:00:00Z')];
    for (const [i, d] of dates.entries()) await db.insert(schema.crmTimelineEvents).values({ ...event(d, 10 + i), subjectId: subject });
    const { customerTimeline } = await import('@/server/domains/crm/timeline');
    const rows = await db.execute<{ seq: string; summary: string }>(sql`SELECT seq, summary FROM crm_timeline_events WHERE subject_id = ${subject} ORDER BY seq DESC`);
    const list = [...rows];
    expect(list.map((r) => r.summary)).toEqual(['event 12', 'event 11', 'event 10']);
    expect(Number(list[0]?.seq)).toBeGreaterThan(Number(list[2]?.seq));
    expect(typeof customerTimeline).toBe('function');
  });
});
