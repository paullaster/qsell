import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { has } from '@/lib/values';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import type * as mod_schema from '@/server/db/drizzle/schema';
import type * as mod_audit from './index';
import type * as mod_ingest from '@/server/domains/payments/engine/http-ingest';

/**
 * Every call that leaves and every call that arrives is written down exactly, and what is written is never changed.
 *   TEST_DATABASE_URL=postgres://... pnpm test
 */
const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!has(url))('call audit (database)', () => {
  let db: DrizzleDb;
  let schema: typeof mod_schema;
  let audit: typeof mod_audit;
  let ingest: typeof mod_ingest;
  const tag = randomUUID().slice(0, 8);
  const rowOf = async (id: string | null) => (await db.select().from(schema.integrationAuditLog).where(eq(schema.integrationAuditLog.id, id ?? randomUUID())))[0];

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    ({ drizzleDb: db } = await import('@/server/db/drizzle/client'));
    schema = await import('@/server/db/drizzle/schema');
    audit = await import('./index');
    ingest = await import('@/server/domains/payments/engine/http-ingest');
  });
  afterAll(() => undefined);

  it('a request that arrives is kept as it came, before anything is read from it, with who sent it, where to and what software', async () => {
    const raw = '{ "b" : 1,\n  "a":"  spaced  " }';
    const req = new Request(`https://shop.example/api/hooks/pay/ipn/${randomUUID()}/abcdefghijklmnopqrstuvwxyz123456?x=1`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', signature: 'SIG==', authorization: 'Bearer top-secret', 'user-agent': `KCB-Gateway/${tag}`, 'x-forwarded-for': '41.90.1.7, 10.0.0.1' },
      body: raw,
    });
    const input = await ingest.readIngest(req, 'kcb_buni');
    const row = await rowOf(input.auditId);
    expect(row).toMatchObject({ direction: 'inbound', provider: 'kcb_buni', httpMethod: 'POST', requestBodyText: raw, sourceIp: '41.90.1.7', userAgent: `KCB-Gateway/${tag}`, responseBodyText: null });
    expect(row?.url).toMatch(/\/api\/hooks\/pay\/ipn\/[0-9a-f-]{36}\/\[secret\]\?x=1$/);
    expect(row?.requestHeaders).toMatchObject({ signature: 'SIG==', authorization: '[REDACTED]' });
    expect(JSON.stringify(row)).not.toContain('top-secret');
  });

  it('the answer sent back is added once, exactly as sent', async () => {
    const input = await ingest.readIngest(new Request('https://shop.example/x', { method: 'POST', body: '{}' }), 'payments');
    const response = await ingest.answer(input.auditId, { statusCode: '0', statusMessage: 'Notification received' }, 200);
    const text = await response.text();
    const row = await rowOf(input.auditId);
    expect(row).toMatchObject({ statusCode: 200, responseBodyText: text });
    await expect(db.update(schema.integrationAuditLog).set({ responseBodyText: 'changed' }).where(eq(schema.integrationAuditLog.id, input.auditId ?? ''))).rejects.toThrow();
  });

  it('what was written cannot be changed or deleted before its retention date', async () => {
    const input = await ingest.readIngest(new Request('https://shop.example/y', { method: 'POST', body: 'original' }), 'payments');
    const id = input.auditId ?? '';
    await expect(db.update(schema.integrationAuditLog).set({ requestBodyText: 'tampered' }).where(eq(schema.integrationAuditLog.id, id))).rejects.toThrow();
    await expect(db.update(schema.integrationAuditLog).set({ sourceIp: '1.1.1.1' }).where(eq(schema.integrationAuditLog.id, id))).rejects.toThrow();
    await expect(db.delete(schema.integrationAuditLog).where(eq(schema.integrationAuditLog.id, id))).rejects.toThrow();
    expect((await rowOf(id))?.requestBodyText).toBe('original');
  });

  it('a call that leaves is kept as sent, with what came back exactly, the server that answered and its software; credentials are replaced', async () => {
    const answerText = '{"access_token":"abc","n":  1}';
    const fake: typeof fetch = () => Promise.resolve(new Response(answerText, { status: 200, headers: { server: `nginx/${tag}`, 'content-type': 'application/json' } }));
    const res = await audit.auditedFetch({ provider: 'kcb_buni', operation: `oauth_${tag}` }, 'https://localhost/oauth2/token', { method: 'POST', headers: { Authorization: 'Basic c2VjcmV0', 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'qsell-test' }, body: 'grant_type=client_credentials' }, db, fake);
    expect(await res.text()).toBe(answerText);
    await expect.poll(async () => (await db.select().from(schema.integrationAuditLog).where(eq(schema.integrationAuditLog.operation, `oauth_${tag}`)))[0]).toBeDefined();
    const row = (await db.select().from(schema.integrationAuditLog).where(eq(schema.integrationAuditLog.operation, `oauth_${tag}`)))[0];
    expect(row).toMatchObject({ direction: 'outbound', httpMethod: 'POST', url: 'https://localhost/oauth2/token', requestBodyText: 'grant_type=client_credentials', responseBodyText: answerText, statusCode: 200, remoteAgent: `nginx/${tag}`, userAgent: 'qsell-test' });
    expect(row?.remoteIp).toMatch(/^(127\.0\.0\.1|::1)$/);
    expect(row?.requestHeaders).toMatchObject({ authorization: '[REDACTED]' });
    expect(JSON.stringify(row)).not.toContain('c2VjcmV0');
  });

  it('a call that gets no answer is kept too, and the failure still reaches the caller', async () => {
    const down: typeof fetch = () => Promise.reject(new Error('connection refused'));
    await expect(audit.auditedFetch({ provider: 'kcb_buni', operation: `down_${tag}` }, 'https://localhost/x', { method: 'POST', body: '{"a":1}' }, db, down)).rejects.toThrow('connection refused');
    await expect.poll(async () => (await db.select().from(schema.integrationAuditLog).where(eq(schema.integrationAuditLog.operation, `down_${tag}`)))[0]).toBeDefined();
    const row = (await db.select().from(schema.integrationAuditLog).where(eq(schema.integrationAuditLog.operation, `down_${tag}`)))[0];
    expect(row).toMatchObject({ errorCode: 'NO_RESPONSE', errorMessage: 'connection refused', requestBodyText: '{"a":1}', statusCode: null });
  });
});
