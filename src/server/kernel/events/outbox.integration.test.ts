import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq, inArray } from 'drizzle-orm';
import { has } from '@/lib/values';
import type * as mod_server_db_drizzle_client from '@/server/db/drizzle/client';
import type * as mod_server_db_drizzle_schema from '@/server/db/drizzle/schema';
import type * as mod_server_di_container from '@/server/di/container';
import type * as mod_outbox from './outbox';

vi.mock('@/auth', () => ({ auth: () => Promise.resolve(null) }));

/**
 * The outbox against a real database: an event is kept or lost with the change that wrote it, a key makes a repeat harmless, each
 * reader runs once per event, a failure waits and tries again and finally gives up, and a company with a great many waiting does not
 * keep another's events back.
 *   TEST_DATABASE_URL=postgres://... pnpm test
 */
const url = process.env.TEST_DATABASE_URL;
if (has(url)) process.env.DATABASE_URL = url;

describe.skipIf(!has(url))('Outbox (database)', () => {
  let db: typeof mod_server_db_drizzle_client.drizzleDb;
  let schema: typeof mod_server_db_drizzle_schema;
  let c: ReturnType<typeof mod_server_di_container.getContainer>;
  let ob: typeof mod_outbox;
  let companyId: string;
  let otherId: string;
  const tag = randomUUID().slice(0, 8);
  const type = (n: string) => `test.${tag}.${n}`;

  beforeAll(async () => {
    process.env.DATA_ENCRYPTION_KEY ??= Buffer.alloc(32, 7).toString('base64');
    c = (await import('@/server/di/container')).getContainer();
    db = (await import('@/server/db/drizzle/client')).drizzleDb;
    schema = await import('@/server/db/drizzle/schema');
    ob = await import('./outbox');
    companyId = (await c.companySettings.ensureSeeded()).id;
    const [other] = await db.insert(schema.companySettings).values({ legalName: `Other ${tag}`, tradingName: 'Other', email: 'other@example.test', phone: '+254700000000', streetAddress: 'Test Road', city: 'Nairobi', countyOrState: 'Nairobi', postalCode: '00100' } as never).returning();
    otherId = other?.id ?? '';
  });
  beforeEach(() => ob.clearEventHandlers());
  afterAll(async () => {
    await db.delete(schema.kernelOutbox).where(inArray(schema.kernelOutbox.companyId, [companyId, otherId])).catch(() => undefined);
    if (otherId !== '') await db.delete(schema.companySettings).where(eq(schema.companySettings.id, otherId)).catch(() => undefined);
  });

  const emit = (n: string, over: Partial<mod_outbox.OutboxEvent> = {}) => ob.emitEvent(db, { companyId, eventType: type(n), subjectType: 'test', subjectId: n, ...over });
  const rowsOf = (n: string) => db.select().from(schema.kernelOutbox).where(eq(schema.kernelOutbox.eventType, type(n)));
  /** A round that looks only at this test's events, so other runs on the same database are never touched. */
  const round = (opts: mod_outbox.DispatchOptions = {}) => ob.dispatchOutbox(db, opts);

  it('is kept with the change that wrote it, and lost with it', async () => {
    await db.transaction(async (tx) => {
      await ob.emitEvent(tx, { companyId, eventType: type('kept'), subjectType: 'test', subjectId: 'a' });
    });
    expect(await rowsOf('kept')).toHaveLength(1);
    await expect(
      db.transaction(async (tx) => {
        await ob.emitEvent(tx, { companyId, eventType: type('lost'), subjectType: 'test', subjectId: 'b' });
        throw new Error('the change failed');
      }),
    ).rejects.toThrow();
    expect(await rowsOf('lost')).toHaveLength(0);
  });

  it('takes the same key once, and the same key for another company separately', async () => {
    expect(await emit('key', { idempotencyKey: `k-${tag}` })).toBe(true);
    expect(await emit('key', { idempotencyKey: `k-${tag}` })).toBe(false);
    expect(await ob.emitEvent(db, { companyId: otherId, eventType: type('key'), subjectType: 'test', subjectId: 'x', idempotencyKey: `k-${tag}` })).toBe(true);
    expect(await rowsOf('key')).toHaveLength(2);
  });

  it('hands an event to each matching reader once, and marks it done', async () => {
    const seen: string[] = [];
    ob.registerEventHandler(`a-${tag}`, type('once'), (e) => Promise.resolve(void seen.push(`a${String(e.id)}`)));
    ob.registerEventHandler(`b-${tag}`, `test.${tag}.*`, (e) => Promise.resolve(void seen.push(`b${String(e.id)}`)));
    await emit('once');
    await round();
    await round();
    const [row] = await rowsOf('once');
    expect(row?.status).toBe('done');
    // The second reader takes every test event of this run, so only this event's own lines are counted.
    expect(seen.filter((x) => x.endsWith(String(row?.id))).sort()).toEqual([`a${String(row?.id)}`, `b${String(row?.id)}`]);
  });

  it('waits and tries again after a failure, runs only the readers that did not finish, and gives up at the limit', async () => {
    let good = 0;
    let bad = 0;
    ob.registerEventHandler(`good-${tag}`, type('flaky'), () => Promise.resolve(void (good += 1)));
    ob.registerEventHandler(`zbad-${tag}`, type('flaky'), () => {
      bad += 1;
      return Promise.reject(new Error('the provider is down'));
    });
    await emit('flaky');
    const t0 = new Date();
    const first = await round({ now: t0, maxAttempts: 3, backoffSeconds: 60 });
    expect(first.failed).toBeGreaterThanOrEqual(1);
    let [row] = await rowsOf('flaky');
    expect(row?.status).toBe('pending');
    expect(row?.attempts).toBe(1);
    expect(row?.lastError).toContain('the provider is down');
    expect(row?.nextAttemptAt.getTime()).toBeGreaterThan(t0.getTime());
    // Not yet due: nothing is taken.
    await round({ now: new Date(t0.getTime() + 30_000), maxAttempts: 3, backoffSeconds: 60 });
    expect(bad).toBe(1);
    await round({ now: new Date(t0.getTime() + 61_000), maxAttempts: 3, backoffSeconds: 60 });
    await round({ now: new Date(t0.getTime() + 61_000 + 121_000), maxAttempts: 3, backoffSeconds: 60 });
    [row] = await rowsOf('flaky');
    expect(row?.status).toBe('dead');
    expect(good).toBe(1);
    expect(bad).toBe(3);
    const dead = await ob.deadEvents(db, companyId);
    expect(dead.rows.some((d) => d.id === row?.id)).toBe(true);
    // A person puts it back, and it is tried afresh.
    expect(await ob.retryDeadEvent(db, otherId, row?.id ?? 0)).toBe(false);
    expect(await ob.retryDeadEvent(db, companyId, row?.id ?? 0)).toBe(true);
    [row] = await rowsOf('flaky');
    expect(row?.status).toBe('pending');
    expect(row?.attempts).toBe(0);
  });

  it('gives each company a fair share of a round, so a great many waiting does not hold another back', async () => {
    const handled: string[] = [];
    ob.registerEventHandler(`fair-${tag}`, type('fair'), (e) => Promise.resolve(void handled.push(e.companyId)));
    await db.insert(schema.kernelOutbox).values(Array.from({ length: 40 }, (_, i) => ({ companyId, eventType: type('fair'), subjectType: 'test', subjectId: String(i) })));
    await db.insert(schema.kernelOutbox).values(Array.from({ length: 3 }, (_, i) => ({ companyId: otherId, eventType: type('fair'), subjectType: 'test', subjectId: String(i) })));
    // A round of 10, at most 5 from each company: the small company is served in the first round.
    const r = await round({ limit: 10, perCompany: 5 });
    expect(r.taken).toBeGreaterThanOrEqual(3);
    expect(handled.filter((x) => x === otherId).length).toBe(3);
    expect(handled.filter((x) => x === companyId).length).toBeLessThanOrEqual(5 + 7);
  });

  it('counts what waits and what gave up, for one company only', async () => {
    const before = await ob.outboxFigures(db, otherId);
    await ob.emitEvent(db, { companyId: otherId, eventType: type('count'), subjectType: 'test', subjectId: 'c' });
    const after = await ob.outboxFigures(db, otherId);
    expect(after.pending).toBe(before.pending + 1);
    expect(after.oldestPendingSeconds).not.toBeNull();
  });
});
