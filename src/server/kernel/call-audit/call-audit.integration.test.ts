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
    const answerText = '{"status":"ok","n":  1}';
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

  it('a credential in the answer, such as an access token, is sealed', async () => {
    const fake: typeof fetch = () => Promise.resolve(new Response('{"access_token":"tok-xyz","expires_in":3599}', { status: 200 }));
    await audit.auditedFetch({ provider: `tok_${tag}`, operation: 'oauth' }, 'https://localhost/oauth2/token', { method: 'POST', body: 'grant_type=client_credentials&client_secret=shh' }, db, fake);
    await expect.poll(async () => (await db.select().from(schema.integrationAuditLog).where(eq(schema.integrationAuditLog.provider, `tok_${tag}`)))[0]).toBeDefined();
    const row = (await db.select().from(schema.integrationAuditLog).where(eq(schema.integrationAuditLog.provider, `tok_${tag}`)))[0];
    expect(JSON.stringify(row)).not.toContain('tok-xyz');
    expect(JSON.stringify(row)).not.toContain('shh');
    expect(row?.responseBodyText).toContain('3599');
  });

  it('a call that gets no answer is kept too, and the failure still reaches the caller', async () => {
    const down: typeof fetch = () => Promise.reject(new Error('connection refused'));
    await expect(audit.auditedFetch({ provider: 'kcb_buni', operation: `down_${tag}` }, 'https://localhost/x', { method: 'POST', body: '{"a":1}' }, db, down)).rejects.toThrow('connection refused');
    await expect.poll(async () => (await db.select().from(schema.integrationAuditLog).where(eq(schema.integrationAuditLog.operation, `down_${tag}`)))[0]).toBeDefined();
    const row = (await db.select().from(schema.integrationAuditLog).where(eq(schema.integrationAuditLog.operation, `down_${tag}`)))[0];
    expect(row).toMatchObject({ errorCode: 'NO_RESPONSE', errorMessage: 'connection refused', requestBodyText: '{"a":1}', statusCode: null });
  });

  it('a client of an outside service is kept by service and by what it asked for, and a service\'s own header names are sealed', async () => {
    const answer = '{"ok":true}';
    const seen: string[] = [];
    const fake: typeof fetch = (input) => {
      seen.push(typeof input === 'string' ? input : '');
      return Promise.resolve(new Response(answer, { status: 200 }));
    };
    const { auditedFetch } = audit;
    await auditedFetch({ provider: `svc_${tag}`, operation: 'GET /search' }, 'https://localhost/search?q=Westlands', { headers: { 'X-Auth-Token': 'tok-123', Accept: 'application/json' } }, db, fake);
    await expect.poll(async () => (await db.select().from(schema.integrationAuditLog).where(eq(schema.integrationAuditLog.provider, `svc_${tag}`)))[0]).toBeDefined();
    const row = (await db.select().from(schema.integrationAuditLog).where(eq(schema.integrationAuditLog.provider, `svc_${tag}`)))[0];
    expect(row).toMatchObject({ operation: 'GET /search', httpMethod: 'GET', statusCode: 200, responseBodyText: answer });
    expect(JSON.stringify(row)).not.toContain('tok-123');
  });

  it('a call from another system that is not a payment is kept as it came and its answer is added', async () => {
    const raw = '{"event":"delivered","tracking":"SW42"}';
    const req = new Request('https://shop.example/api/couriers/abcdefghijklmnopqrstuvwx', { method: 'POST', headers: { 'x-signature': 'sig', 'user-agent': `Courier/${tag}`, 'x-real-ip': '196.1.2.3' }, body: raw });
    const input = await audit.captureInbound(req, 'courier', 'push');
    expect(input.rawText).toBe(raw);
    const sent = await audit.finishInbound(input.auditId, Response.json({ message: 'ok' }, { status: 202 }));
    expect(sent.status).toBe(202);
    expect(await sent.json()).toEqual({ message: 'ok' });
    expect(await rowOf(input.auditId)).toMatchObject({ direction: 'inbound', provider: 'courier', operation: 'push', requestBodyText: raw, sourceIp: '196.1.2.3', userAgent: `Courier/${tag}`, statusCode: 202, responseBodyText: '{"message":"ok"}' });
  });

  it('a body that declares itself far too large is not read, and the record says so', async () => {
    const req = new Request('https://shop.example/api/hooks/bank-feed/x/y', { method: 'POST', headers: { 'content-length': '99999999' }, body: '{}' });
    const input = await audit.captureInbound(req, 'bank_feed', 'statement_lines');
    expect((await rowOf(input.auditId))?.requestBodyText).toContain('was declared and not read');
  });

  it('a message handed to the mail server is kept as sent, with the server\'s answer, and a one-time link token is sealed', async () => {
    const { NodemailerSmtpAdapter } = await import('@/server/adapters/email/nodemailer.adapter');
    const sendMail = () => Promise.resolve({ messageId: `<${tag}@mail>`, response: '250 2.0.0 OK queued', accepted: ['a@b.test'], rejected: [], envelope: { from: 'shop@x.test', to: ['a@b.test'] } });
    const adapter = new NodemailerSmtpAdapter({ transporter: { sendMail }, sender: { mailbox: 'shop@x.test', fromName: 'Shop', policy: 'mailbox' }, auditEndpoint: `smtp://mail.${tag}.test:587`, auditDb: db });
    await adapter.send({ to: 'a@b.test', subject: `Reset ${tag}`, text: 'Open https://shop.example/reset-password?token=SECRETTOKEN123&next=1', html: '<p>hi</p>' });
    await expect.poll(async () => (await db.select().from(schema.integrationAuditLog).where(eq(schema.integrationAuditLog.url, `smtp://mail.${tag}.test:587`)))[0]).toBeDefined();
    const row = (await db.select().from(schema.integrationAuditLog).where(eq(schema.integrationAuditLog.url, `smtp://mail.${tag}.test:587`)))[0];
    expect(row).toMatchObject({ direction: 'outbound', provider: 'smtp', operation: 'send_email', httpMethod: 'SMTP', statusCode: 250 });
    expect(row?.requestBodyText).toContain(`Reset ${tag}`);
    expect(row?.requestBodyText).toContain('token=[REDACTED]');
    expect(row?.requestBodyText).not.toContain('SECRETTOKEN123');
    expect(row?.responseBodyText).toContain('250 2.0.0 OK queued');
  });

  it('a refused message is kept with the server\'s refusal', async () => {
    const { NodemailerSmtpAdapter } = await import('@/server/adapters/email/nodemailer.adapter');
    const sendMail = () => Promise.reject(Object.assign(new Error('550 mailbox unavailable'), { responseCode: 550 }));
    const adapter = new NodemailerSmtpAdapter({ transporter: { sendMail }, sender: { mailbox: 'shop@x.test', fromName: 'Shop', policy: 'mailbox' }, auditEndpoint: `smtp://down.${tag}.test:587`, auditDb: db });
    await expect(adapter.send({ to: 'a@b.test', subject: 'x', text: 'y', html: '<p>y</p>' })).rejects.toThrow('550');
    await expect.poll(async () => (await db.select().from(schema.integrationAuditLog).where(eq(schema.integrationAuditLog.url, `smtp://down.${tag}.test:587`)))[0]).toBeDefined();
    const row = (await db.select().from(schema.integrationAuditLog).where(eq(schema.integrationAuditLog.url, `smtp://down.${tag}.test:587`)))[0];
    expect(row).toMatchObject({ statusCode: 550, errorCode: 'SMTP_550', errorMessage: '550 mailbox unavailable' });
  });
});
