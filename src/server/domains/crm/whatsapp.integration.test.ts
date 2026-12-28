import { createHmac, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { has } from '@/lib/values';
import type * as mod_server_db_drizzle_client from '@/server/db/drizzle/client';
import type * as mod_server_db_drizzle_schema from '@/server/db/drizzle/schema';
import type * as mod_server_di_container from '@/server/di/container';

vi.mock('@/auth', () => ({ auth: () => Promise.resolve(null) }));

/** WhatsApp against a real database and a fake of Meta's API, in a company of its own. TEST_DATABASE_URL=postgres://... pnpm test */
const url = process.env.TEST_DATABASE_URL;
if (has(url)) process.env.DATABASE_URL = url;

describe.skipIf(!has(url))('CRM WhatsApp (database)', () => {
  let db: typeof mod_server_db_drizzle_client.drizzleDb;
  let schema: typeof mod_server_db_drizzle_schema;
  let c: ReturnType<typeof mod_server_di_container.getContainer>;
  let co: string;
  let rival: string;
  const tag = () => randomUUID().slice(0, 8);
  const TOKEN = 'EAAB-secret-access-token-0123456789';
  const SECRET = 'app-secret-abcdef0123456789';
  const calls: { url: string; method: string; body: unknown; auth: string | null }[] = [];
  /** Meta, in miniature: answers by path, and can be told to refuse. */
  let metaError: { status: number; code: number } | null = null;
  let mediaAddress = 'https://lookaside.fbsbx.com/whatsapp_business/attachments/?mid=1';
  const fakeMeta = (u: string, init: RequestInit): Promise<Response> => {
    const headers = (init.headers ?? {}) as Record<string, string>;
    calls.push({ url: u, method: init.method ?? 'GET', body: typeof init.body === 'string' ? JSON.parse(init.body) : null, auth: headers.Authorization ?? null });
    const json = (data: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } }));
    if (metaError !== null) return json({ error: { code: metaError.code, message: 'secret internal words' } }, metaError.status);
    if (u.includes('lookaside') || u.includes('evil.example')) return Promise.resolve(new Response(Buffer.from('89504e470d0a1a0a', 'hex'), { status: 200 }));
    if (u.includes('/messages')) return json({ messages: [{ id: `wamid.${tag()}` }] });
    if (u.includes('message_templates')) return json({ data: [{ name: 'order_ready', language: 'en', status: 'APPROVED', category: 'UTILITY', components: [{ type: 'BODY', text: 'Hello {{1}}, order {{2}} is ready' }] }, { name: 'promo', language: 'en', status: 'PENDING', components: [{ type: 'BODY', text: 'Big sale' }] }] });
    if (u.includes('MEDIA')) return json({ url: mediaAddress, mime_type: 'image/png' });
    if (u.includes('fields=verified_name')) return json({ verified_name: 'Mama Mboga Fresh' });
    return json({}, 404);
  };
  const company = async (): Promise<string> => {
    const [row] = await db.insert(schema.companySettings).values({ legalName: `WA ${tag()}`, tradingName: 'WA', email: 'wa@example.test', phone: '+254700000000', streetAddress: 'Test Road', city: 'Nairobi', countyOrState: 'Nairobi', postalCode: '00100' } as never).returning();
    return row?.id ?? '';
  };
  const input = (over: Record<string, unknown> = {}) => ({ name: 'Shop line', phoneNumberId: '110000000000001', businessAccountId: '220000000000002', apiVersion: 'v21.0', accessToken: TOKEN, appSecret: SECRET, ...over }) as never;
  const sign = (body: string, secret = SECRET) => `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;
  const post = (value: Record<string, unknown>, id = '110000000000001') => JSON.stringify({ object: 'whatsapp_business_account', entry: [{ id: 'waba', changes: [{ field: 'messages', value: { metadata: { phone_number_id: id }, ...value } }] }] });
  const noPictures = () => Promise.resolve(null);
  let accountId = '';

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

  it('saves the connection with its secrets sealed, never returns them, and returns the verification token once', async () => {
    const w = await import('./whatsapp');
    expect((await w.whatsappAccount(db, co))).toBeNull();
    await expect(w.saveAccount(db, co, 'u1', input({ accessToken: '' }))).rejects.toThrow(/access token/);
    const first = await w.saveAccount(db, co, 'u1', input());
    accountId = first.account.id;
    expect(first.verifyToken).not.toBeNull();
    expect(first.account.secretsKept.sort()).toEqual(['accessToken', 'appSecret', 'verifyToken']);
    const [row] = await db.select().from(schema.crmChannelAccounts).where(eq(schema.crmChannelAccounts.id, accountId));
    const stored = JSON.stringify(row);
    for (const secret of [TOKEN, SECRET, first.verifyToken ?? '']) expect(stored).not.toContain(secret);
    expect(JSON.stringify(first.account)).not.toContain(TOKEN);
    const again = await w.saveAccount(db, co, 'u1', input({ accessToken: '', appSecret: '', name: 'Renamed' }));
    expect(again.verifyToken).toBeNull();
    expect(again.account.name).toBe('Renamed');
    expect(w.readAccount({ name: 'x', phoneNumberId: 'abc', businessAccountId: '1', apiVersion: '' }).ok).toBe(false);
    expect(w.readAccount({ name: 'x', phoneNumberId: '12345', businessAccountId: '12345', apiVersion: 'latest' }).ok).toBe(false);
    expect((await w.whatsappAccount(db, rival))).toBeNull();
  });

  it('proves the credentials by asking who the number is, with the token only in the header, and says why in plain words when Meta refuses', async () => {
    const w = await import('./whatsapp');
    calls.length = 0;
    const ok = await w.testAccount(db, co, fakeMeta, new Date('2027-01-01T10:00:00Z'));
    expect(ok).toEqual({ ok: true, message: 'Connected to Mama Mboga Fresh.' });
    expect(calls[0]?.auth).toBe(`Bearer ${TOKEN}`);
    expect(calls[0]?.url).not.toContain(TOKEN);
    expect(calls[0]?.url.startsWith('https://graph.facebook.com/v21.0/110000000000001')).toBe(true);
    await expect(w.testAccount(db, co, fakeMeta, new Date('2027-01-01T10:00:10Z'))).rejects.toThrow(/Wait 30 seconds/);
    metaError = { status: 401, code: 190 };
    const bad = await w.testAccount(db, co, fakeMeta, new Date('2027-01-01T10:05:00Z'));
    metaError = null;
    expect(bad.ok).toBe(false);
    expect(bad.message).toMatch(/did not accept the saved access token/);
    expect(bad.message).not.toMatch(/secret internal words/);
    expect((await w.whatsappAccount(db, co))?.lastTest).toMatchObject({ ok: false });
  });

  it('fetches the templates, keeps them as the provider says, and marks one it stops listing', async () => {
    const w = await import('./whatsapp');
    expect(await w.syncTemplates(db, co, fakeMeta)).toEqual({ total: 2, approved: 1 });
    expect((await w.listTemplates(db, co, true)).map((t) => t.name)).toEqual(['order_ready']);
    expect((await w.listTemplates(db, co, false)).map((t) => [t.name, t.status])).toEqual([['order_ready', 'approved'], ['promo', 'pending']]);
    await db.insert(schema.crmMessageTemplates).values({ companyId: co, channel: 'whatsapp', name: 'old_one', language: 'en', body: 'Old', status: 'approved', syncedAt: new Date('2020-01-01') });
    await w.syncTemplates(db, co, fakeMeta);
    expect((await w.listTemplates(db, co, false)).find((t) => t.name === 'old_one')?.status).toBe('other');
    await expect(w.syncTemplates(db, rival, fakeMeta)).rejects.toThrow(/not connected/);
  });

  it('answers Meta’s check only with the right token, and a new token stops the old', async () => {
    const w = await import('./whatsapp');
    const token = await w.renewVerifyToken(db, co);
    expect(await w.verifyChallenge(db, accountId, { mode: 'subscribe', token, challenge: 'abc123' })).toBe('abc123');
    expect(await w.verifyChallenge(db, accountId, { mode: 'subscribe', token: 'wrong', challenge: 'abc123' })).toBeNull();
    expect(await w.verifyChallenge(db, accountId, { mode: 'other', token, challenge: 'abc123' })).toBeNull();
    const fresh = await w.renewVerifyToken(db, co);
    expect(await w.verifyChallenge(db, accountId, { mode: 'subscribe', token, challenge: 'x' })).toBeNull();
    expect(await w.verifyChallenge(db, accountId, { mode: 'subscribe', token: fresh, challenge: 'x' })).toBe('x');
    expect(await w.verifyChallenge(db, randomUUID(), { mode: 'subscribe', token: fresh, challenge: 'x' })).toBeNull();
  });

  it('takes a signed post into the inbox, keeps a repeat once, and refuses a wrong signature, another number’s post and a stopped connection alike', async () => {
    const w = await import('./whatsapp');
    const from = `2547${String(Math.floor(10000000 + Math.random() * 89999999))}`;
    const body = post({ contacts: [{ wa_id: from, profile: { name: 'Wanjiru' } }], messages: [{ from, id: `wamid.${tag()}`, timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body: 'Is my order ready?' } }] });
    expect(await w.handleWebhook(db, accountId, body, sign(body, 'not-the-secret'), noPictures)).toBeNull();
    expect(await w.handleWebhook(db, accountId, body, null, noPictures)).toBeNull();
    expect(await w.handleWebhook(db, randomUUID(), body, sign(body), noPictures)).toBeNull();
    const done = await w.handleWebhook(db, accountId, body, sign(body), noPictures);
    expect(done).toMatchObject({ taken: 1, duplicates: 0 });
    expect(await w.handleWebhook(db, accountId, body, sign(body), noPictures)).toMatchObject({ taken: 0, duplicates: 1 });
    const [conv] = await db.select().from(schema.crmConversations).where(eq(schema.crmConversations.address, `+${from}`));
    expect(conv).toMatchObject({ channel: 'whatsapp', displayName: 'Wanjiru', companyId: co });
    const other = post({ messages: [{ from, id: `wamid.${tag()}`, type: 'text', text: { body: 'x' } }] }, '999');
    expect(await w.handleWebhook(db, accountId, other, sign(other), noPictures)).toMatchObject({ taken: 0 });
    await w.setAccountActive(db, co, false);
    expect(await w.handleWebhook(db, accountId, body, sign(body), noPictures)).toBeNull();
    await w.setAccountActive(db, co, true);
  });

  it('moves a sent message forward by delivery reports and never back', async () => {
    const w = await import('./whatsapp');
    const { receiveMessage, sendReply } = await import('./inbox');
    const sender = await w.whatsappSender(db, co, fakeMeta);
    const from = `+2547${String(Math.floor(10000000 + Math.random() * 89999999))}`;
    const got = await receiveMessage(db, co, { channel: 'whatsapp', address: from, displayName: null, subject: null, body: 'hello', providerMessageId: `wamid.${tag()}`, occurredAt: null });
    const out = await sendReply(db, { whatsapp: sender }, co, { id: 'u1', name: 'Njeri' }, got.conversationId, 'Yes it is.', null);
    expect(out.status).toBe('sent');
    const [msg] = await db.select().from(schema.crmMessages).where(eq(schema.crmMessages.id, out.messageId));
    const id = msg?.providerMessageId ?? '';
    const report = (status: string) => { const b = post({ statuses: [{ id, status }] }); return w.handleWebhook(db, accountId, b, sign(b), noPictures); };
    expect(await report('delivered')).toMatchObject({ reports: 1 });
    expect(await report('sent')).toMatchObject({ reports: 0 });
    expect(await report('read')).toMatchObject({ reports: 1 });
    expect(await report('failed')).toMatchObject({ reports: 0 });
    expect((await db.select().from(schema.crmMessages).where(eq(schema.crmMessages.id, out.messageId)))[0]?.status).toBe('read');
  });

  it('writes freely inside 24 hours, and outside it needs an approved template with every value, shown as the words that went', async () => {
    const w = await import('./whatsapp');
    const { receiveMessage, sendReply } = await import('./inbox');
    const sender = await w.whatsappSender(db, co, fakeMeta);
    const senders = { whatsapp: sender };
    const from = `+2547${String(Math.floor(10000000 + Math.random() * 89999999))}`;
    const got = await receiveMessage(db, co, { channel: 'whatsapp', address: from, displayName: null, subject: null, body: 'hello', providerMessageId: `wamid.${tag()}`, occurredAt: null });
    calls.length = 0;
    await sendReply(db, senders, co, { id: 'u1', name: 'Njeri' }, got.conversationId, 'Free words', null);
    expect(calls.at(-1)?.body).toMatchObject({ type: 'text', text: { body: 'Free words' }, to: from.slice(1) });
    // A day and a bit later.
    const later = new Date(Date.now() + 25 * 3_600_000);
    await expect(sendReply(db, senders, co, { id: 'u1', name: 'Njeri' }, got.conversationId, 'Too late for free words', null, later)).rejects.toThrow(/Only an approved message template/);
    const approved = (await w.listTemplates(db, co, true))[0];
    const pending = (await w.listTemplates(db, co, false)).find((t) => t.status === 'pending');
    await expect(sendReply(db, senders, co, { id: 'u1', name: 'Njeri' }, got.conversationId, '', null, later, undefined, { id: pending?.id ?? '', params: [] })).rejects.toThrow(/not approved/);
    await expect(sendReply(db, senders, co, { id: 'u1', name: 'Njeri' }, got.conversationId, '', null, later, undefined, { id: approved?.id ?? '', params: ['Njeri'] })).rejects.toThrow(/every value/);
    const sent = await sendReply(db, senders, co, { id: 'u1', name: 'Njeri' }, got.conversationId, '', null, later, undefined, { id: approved?.id ?? '', params: ['Njeri', 'A-12'] });
    expect(sent.status).toBe('sent');
    expect(calls.at(-1)?.body).toMatchObject({ type: 'template', template: { name: 'order_ready', language: { code: 'en' }, components: [{ type: 'body', parameters: [{ text: 'Njeri' }, { text: 'A-12' }] }] } });
    const [msg] = await db.select().from(schema.crmMessages).where(eq(schema.crmMessages.id, sent.messageId));
    expect(msg).toMatchObject({ kind: 'template', body: 'Hello Njeri, order A-12 is ready' });
    await expect(sendReply(db, senders, co, { id: 'u1', name: 'x' }, got.conversationId, '', null, later, undefined, { id: randomUUID(), params: [] })).rejects.toThrow(/not approved/);
  });

  it('records a refusal by Meta as a failed message in plain words, never Meta’s own', async () => {
    const w = await import('./whatsapp');
    const { receiveMessage, sendReply } = await import('./inbox');
    const sender = await w.whatsappSender(db, co, fakeMeta);
    const got = await receiveMessage(db, co, { channel: 'whatsapp', address: `+2547${String(Math.floor(10000000 + Math.random() * 89999999))}`, displayName: null, subject: null, body: 'hi', providerMessageId: `wamid.${tag()}`, occurredAt: null });
    metaError = { status: 400, code: 131047 };
    const out = await sendReply(db, { whatsapp: sender }, co, { id: 'u1', name: 'Njeri' }, got.conversationId, 'Late', null);
    metaError = null;
    expect(out.status).toBe('failed');
    expect(out.error).toMatch(/More than 24 hours/);
    expect(out.error).not.toMatch(/secret internal words/);
    expect(await w.whatsappSender(db, rival, fakeMeta)).toBeUndefined();
  });

  it('keeps a picture through the media module, refuses an address that is not Meta’s, and keeps the words either way', async () => {
    const w = await import('./whatsapp');
    const from = `2547${String(Math.floor(10000000 + Math.random() * 89999999))}`;
    const image = (id: string) => post({ messages: [{ from, id: `wamid.${tag()}`, type: 'image', image: { id, mime_type: 'image/png', caption: 'Torn bag' } }] });
    const stored: number[] = [];
    const store = (data: Buffer) => { stored.push(data.byteLength); return Promise.resolve(`media_${tag()}`); };
    const a = image('MEDIA1');
    expect(await w.handleWebhook(db, accountId, a, sign(a), store, fakeMeta)).toMatchObject({ taken: 1, pictures: 1 });
    expect(stored).toHaveLength(1);
    const [att] = await db.select().from(schema.crmMessageAttachments);
    expect(att).toMatchObject({ kind: 'image', caption: 'Torn bag' });
    mediaAddress = 'https://evil.example/steal';
    const b = image('MEDIA2');
    expect(await w.handleWebhook(db, accountId, b, sign(b), store, fakeMeta)).toMatchObject({ taken: 1, pictures: 0 });
    mediaAddress = 'http://lookaside.fbsbx.com/plain';
    const d = image('MEDIA3');
    expect(await w.handleWebhook(db, accountId, d, sign(d), store, fakeMeta)).toMatchObject({ taken: 1, pictures: 0 });
    expect(stored).toHaveLength(1);
    const words = await db.select().from(schema.crmMessages).where(eq(schema.crmMessages.kind, 'image'));
    expect(words.length).toBeGreaterThanOrEqual(3);
  });

  it('answers Meta’s check and a post over the web route', async () => {
    const route = await import('../../../../app/api/crm/whatsapp/[accountId]/route');
    const w = await import('./whatsapp');
    const token = await w.renewVerifyToken(db, co);
    const get = async (query: string, id = accountId) => await route.GET(new Request(`http://x/api/crm/whatsapp/${id}?${query}`), { params: Promise.resolve({ accountId: id }) });
    const ok = await get(`hub.mode=subscribe&hub.verify_token=${token}&hub.challenge=777`);
    expect(ok.status).toBe(200);
    expect(await ok.text()).toBe('777');
    expect((await get('hub.mode=subscribe&hub.verify_token=nope&hub.challenge=777')).status).toBe(403);
    expect((await get('hub.mode=subscribe&hub.verify_token=x&hub.challenge=1', 'not-a-uuid')).status).toBe(404);
    const from = `2547${String(Math.floor(10000000 + Math.random() * 89999999))}`;
    const body = post({ messages: [{ from, id: `wamid.${tag()}`, type: 'text', text: { body: 'Over the route' } }] });
    const send = async (signature: string | null) => await route.POST(new Request(`http://x/api/crm/whatsapp/${accountId}`, { method: 'POST', headers: { 'content-type': 'application/json', ...(signature === null ? {} : { 'x-hub-signature-256': signature }) }, body }), { params: Promise.resolve({ accountId }) });
    expect((await send(null)).status).toBe(404);
    expect((await send(sign(body, 'wrong'))).status).toBe(404);
    expect((await send(sign(body))).status).toBe(200);
  });
});
