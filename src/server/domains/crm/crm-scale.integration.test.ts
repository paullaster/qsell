import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { has } from '@/lib/values';
import type * as mod_server_db_drizzle_client from '@/server/db/drizzle/client';
import type * as mod_server_db_drizzle_schema from '@/server/db/drizzle/schema';
import type * as mod_server_di_container from '@/server/di/container';

vi.mock('@/auth', () => ({ auth: () => Promise.resolve(null) }));

/** The CRM at the size real businesses reach (rules 22 and 23), and the customer summary and report. TEST_DATABASE_URL=postgres://... pnpm test */
const url = process.env.TEST_DATABASE_URL;
if (has(url)) process.env.DATABASE_URL = url;

const ROWS = 10_000;

describe.skipIf(!has(url))('CRM at 10,000 rows, the customer summary and the report (database)', () => {
  let db: typeof mod_server_db_drizzle_client.drizzleDb;
  let schema: typeof mod_server_db_drizzle_schema;
  let c: ReturnType<typeof mod_server_di_container.getContainer>;
  let co: string;
  let rival: string;
  const tag = () => randomUUID().slice(0, 8);
  const company = async (): Promise<string> => {
    const [row] = await db.insert(schema.companySettings).values({ legalName: `Sc ${tag()}`, tradingName: 'Sc', email: 'sc@example.test', phone: '+254700000000', streetAddress: 'Test Road', city: 'Nairobi', countyOrState: 'Nairobi', postalCode: '00100' } as never).returning();
    return row?.id ?? '';
  };
  const timed = async <T>(work: () => Promise<T>): Promise<{ value: T; ms: number }> => {
    const t = Date.now();
    const value = await work();
    return { value, ms: Date.now() - t };
  };

  beforeAll(async () => {
    process.env.DATA_ENCRYPTION_KEY ??= Buffer.alloc(32, 7).toString('base64');
    c = (await import('@/server/di/container')).getContainer();
    db = (await import('@/server/db/drizzle/client')).drizzleDb;
    schema = await import('@/server/db/drizzle/schema');
    await c.companySettings.ensureSeeded();
    co = await company();
    rival = await company();
  });
  afterAll(async () => {
    for (const id of [co, rival]) await db.delete(schema.companySettings).where(eq(schema.companySettings.id, id)).catch(() => undefined);
  });

  it('launches a campaign to 10,000 people with set-based statements, sends them at the company’s pace, and reads the list and the figures at once', async () => {
    const k = await import('./campaigns');
    const { listCaseTypes, listPriorities, listQueues } = await import('./case-setup');
    const { listCases, caseTotals } = await import('./cases');
    const { EMPTY_CASE_FILTER } = await import('@/lib/crm-cases');
    const { readCampaign } = await import('@/lib/crm-campaigns');
    const city = `Big${tag()}`;
    const make = await timed(async () => {
      await db.execute(sql`INSERT INTO customers (company_id, number, name, account_type, city) SELECT ${co}::uuid, 'SC-' || g || '-' || ${city}, 'Customer ' || g, 'cash', ${city} FROM generate_series(1, ${ROWS}) g`);
      await db.execute(sql`INSERT INTO crm_contacts (company_id, customer_id, name, phone, is_main, created_by) SELECT ${co}::uuid, id, name, '+2547' || lpad((row_number() OVER (ORDER BY id) + 10000000)::text, 8, '0'), true, 'u1' FROM customers WHERE company_id = ${co}::uuid AND city = ${city}`);
      await db.execute(sql`INSERT INTO crm_consents (company_id, customer_id, channel, status, source, evidence, recorded_by) SELECT ${co}::uuid, id, 'sms', 'granted', 'in_person', 'Said yes', 'u1' FROM customers WHERE company_id = ${co}::uuid AND city = ${city}`);
    });
    expect(make.ms).toBeLessThan(60_000);

    const read = readCampaign({ name: `Everyone ${city}`, channel: 'sms', body: 'Hello {name}, stock is in.', audience: { city } });
    if (!read.ok) throw new Error(read.error);
    const id = await k.createCampaign(db, co, 'u1', read.value);
    const preview = await timed(async () => await k.previewAudience(db, co, 'sms', { city }));
    expect(preview.value.willGo).toBe(ROWS);
    expect(preview.ms).toBeLessThan(8000);
    const launch = await timed(async () => await k.launchCampaign(db, co, 'u1', id));
    expect(launch.value).toEqual({ audience: ROWS });
    expect(launch.ms).toBeLessThan(15_000);

    await db.insert(schema.crmSettings).values({ companyId: co, broadcastPerMinute: 5000, updatedBy: 'u1' }).onConflictDoUpdate({ target: schema.crmSettings.companyId, set: { broadcastPerMinute: 5000 } });
    let sent = 0;
    const deliver = () => {
      sent += 1;
      return Promise.resolve();
    };
    const first = await timed(async () => await k.sendDue(db, co, deliver, new Date(), '12:00'));
    expect(first.value.sent).toBe(5000);
    expect(first.ms).toBeLessThan(120_000);
    const second = await k.sendDue(db, co, deliver, new Date(), '12:01');
    expect(second.sent).toBe(5000);
    expect(second.finished).toBe(1);
    expect(sent).toBe(ROWS);
    const list = await k.listCampaigns(db, co, { query: city, status: '' }, null);
    expect(list.rows[0]).toMatchObject({ status: 'sent', sent: ROWS, queued: 0 });

    // 10,000 cases of one company: the first page, the next page and the figures come at once.
    const [types, priorities, queues] = await Promise.all([listCaseTypes(db, co), listPriorities(db, co), listQueues(db, co)]);
    const ids = { t: types[0]?.id ?? '', p: priorities[0]?.id ?? '', q: queues[0]?.id ?? '' };
    const [cu] = await db.select({ id: schema.customers.id }).from(schema.customers).where(eq(schema.customers.companyId, co)).limit(1);
    await db.execute(sql`INSERT INTO crm_cases (company_id, number, customer_id, subject, type_id, priority_id, queue_id, created_by, created_at) SELECT ${co}::uuid, 'CAS-' || g || '-' || ${city}, ${cu?.id ?? ''}::uuid, 'Case ' || g, ${ids.t}::uuid, ${ids.p}::uuid, ${ids.q}::uuid, 'u1', now() - (g || ' seconds')::interval FROM generate_series(1, ${ROWS}) g`);
    const viewer = { userId: 'u1', scope: 'all' as const, canSeeAll: true };
    const page1 = await timed(async () => await listCases(db, co, EMPTY_CASE_FILTER, viewer, null));
    expect(page1.value.rows).toHaveLength(30);
    expect(page1.value.rows[0]?.subject).toBe('Case 1');
    expect(page1.ms).toBeLessThan(3000);
    const page2 = await timed(async () => await listCases(db, co, EMPTY_CASE_FILTER, viewer, page1.value.next));
    expect(page2.value.rows[0]?.subject).toBe('Case 31');
    expect(page2.ms).toBeLessThan(3000);
    const totals = await timed(async () => await caseTotals(db, co, EMPTY_CASE_FILTER, viewer));
    expect(totals.value.count).toBe(ROWS);
    expect(totals.ms).toBeLessThan(5000);
    const found = await timed(async () => await listCases(db, co, { ...EMPTY_CASE_FILTER, query: 'Case 9999' }, viewer, null));
    expect(found.value.rows.map((r) => r.subject)).toContain('Case 9999');
    expect(found.ms).toBeLessThan(5000);

    // The report reads its figures in the database.
    const { crmReport } = await import('./reports');
    const report = await timed(async () => await crmReport(db, co, { from: '2020-01-01', to: '2099-12-31' }, new Date('2020-01-01T00:00:00Z'), new Date('2100-01-01T00:00:00Z'), '2027-01-01'));
    expect(report.value.cases.opened).toBe(ROWS);
    expect(report.value.campaigns).toMatchObject({ launched: 1, sent: ROWS });
    expect(report.ms).toBeLessThan(8000);
  }, 600_000);

  it('summarises a customer from their id: open work, worth, history, and a health with its reasons', async () => {
    const { customer360 } = await import('./customer360');
    const { listCaseTypes, listPriorities, listQueues } = await import('./case-setup');
    const [cu] = await db.insert(schema.customers).values({ companyId: co, number: `S3-${tag()}`, name: 'Summary customer', accountType: 'cash' }).returning();
    const id = cu?.id ?? '';
    const fresh = await customer360(db, co, id, '2027-01-01', new Date('2027-01-01T00:00:00Z'));
    expect(fresh).toMatchObject({ openCases: 0, openDeals: 0, orders: 0, lifetimeValue: 0, contacts: 0, lastOrderAt: null, health: { level: 'good', reasons: [] } });
    const [types, priorities, queues] = await Promise.all([listCaseTypes(db, co), listPriorities(db, co), listQueues(db, co)]);
    await db.insert(schema.crmCases).values({ companyId: co, number: `S3-${tag()}`, customerId: id, subject: 'Late', typeId: types[0]?.id ?? '', priorityId: priorities[0]?.id ?? '', queueId: queues[0]?.id ?? '', createdBy: 'u1' });
    await db.insert(schema.crmActivities).values({ companyId: co, ownerId: 'u1', customerId: id, kind: 'call', subject: 'Call them', dueOn: '2026-12-01', assignedBy: 'u1', createdBy: 'u1' } as never);
    const one = await customer360(db, co, id, '2027-01-01');
    expect(one).toMatchObject({ openCases: 1, openActivities: 1, overdueActivities: 1 });
    expect(one.health).toEqual({ level: 'watch', reasons: ['1 case is open', '1 follow-up is overdue'] });
    const quiet = await db.insert(schema.crmSettings).values({ companyId: co, quietCustomerDays: 30, updatedBy: 'u1' }).onConflictDoUpdate({ target: schema.crmSettings.companyId, set: { quietCustomerDays: 30 } }).returning();
    expect(quiet).toHaveLength(1);
    expect((await customer360(db, co, id, '2027-01-01')).health.reasons).toContain('No order or contact yet');
    const { recordTimeline } = await import('./timeline');
    await recordTimeline(db, { companyId: co, customerId: id, subjectType: 'customer', subjectId: id, kind: 'note', summary: 'Spoke to them', actorId: 'u1', source: 'staff' });
    expect((await customer360(db, co, id, '2027-01-01', new Date(Date.now() + 40 * 86_400_000))).health.reasons).toEqual(expect.arrayContaining([expect.stringMatching(/in 40 days/) as unknown as string]));
    expect((await customer360(db, co, id, '2027-01-01', new Date(Date.now() + 5 * 86_400_000))).health.reasons).not.toContain('No order or contact yet');
    await expect(customer360(db, rival, id, '2027-01-01')).rejects.toThrow(/could not be found/);
    await expect(customer360(db, co, randomUUID(), '2027-01-01')).rejects.toThrow(/could not be found/);
  });
});
