import { createHmac, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { has } from '@/lib/values';
import type * as mod_server_db_drizzle_client from '@/server/db/drizzle/client';
import type * as mod_server_db_drizzle_schema from '@/server/db/drizzle/schema';
import type * as mod_server_di_container from '@/server/di/container';

vi.mock('@/auth', () => ({ auth: () => Promise.resolve(null) }));

/** Telegram, Messenger, Instagram and web chat against a real database and fakes of the providers, in companies of their own. TEST_DATABASE_URL=postgres://... pnpm test */
const url = process.env.TEST_DATABASE_URL;
if (has(url)) process.env.DATABASE_URL = url;

describe.skipIf(!has(url))('CRM social channels and web chat (database)', () => {
  let db: typeof mod_server_db_drizzle_client.drizzleDb;
  let schema: typeof mod_server_db_drizzle_schema;
  let c: ReturnType<typeof mod_server_di_container.getContainer>;
  let co: string;
  let rival: string;
  const tag = () => randomUUID().slice(0, 8);
  const BOT = '123456789:AAEhBOweik6ad9r_QXMENQjcrGbqCr4K-RA';
  const APP_SECRET = 'app-secret-0123456789abcdef';
  const PAGE_TOKEN = 'EAAB-page-token-0123456789';
  const calls: { url: string; body: unknown; auth: string | null }[] = [];
  let providerError: { status: number; body: unknown } | null = null;
  const fake = (u: string, init: RequestInit): Promise<Response> => {
    const headers = (init.headers ?? {}) as Record<string, string>;
    calls.push({ url: u, body: typeof init.body === 'string' ? JSON.parse(init.body) : null, auth: headers.Authorization ?? null });
    const json = (data: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } }));
    if (providerError !== null) return json(providerError.body, providerError.status);
    if (u.includes('/getMe')) return json({ ok: true, result: { username: 'shop_bot' } });
    if (u.includes('/sendMessage')) return json({ ok: true, result: { message_id: 42 } });
    if (u.includes('/setWebhook')) return json({ ok: true });
    if (u.includes('/me/messages')) return json({ message_id: `m_${tag()}` });
    if (u.includes('/me?')) return json({ name: 'Mama Mboga Page' });
    return json({}, 404);
  };
  const company = async (): Promise<string> => {
    const [row] = await db.insert(schema.companySettings).values({ legalName: `Soc ${tag()}`, tradingName: 'Soc', email: 'soc@example.test', phone: '+254700000000', streetAddress: 'Test Road', city: 'Nairobi', countyOrState: 'Nairobi', postalCode: '00100' } as never).returning();
    return row?.id ?? '';
  };
  const sign = (body: string, secret = APP_SECRET) => `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;
  const idsOf = async (channel: string) => (await db.select().from(schema.crmChannelAccounts).where(eq(schema.crmChannelAccounts.channel, channel))).find((r) => r.companyId === co)?.id ?? '';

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

  describe('Telegram', () => {
    it('saves the bot with its token sealed, returns the secret header token once, and refuses a token that is not one', async () => {
      const s = await import('./social');
      await expect(s.saveSocialAccount(db, co, 'u1', 'telegram', { name: 'Bot', botToken: 'abc' })).rejects.toThrow(/BotFather/);
      const first = await s.saveSocialAccount(db, co, 'u1', 'telegram', { name: 'Shop bot', botToken: BOT });
      expect(first.checkToken).not.toBeNull();
      const [row] = await db.select().from(schema.crmChannelAccounts).where(eq(schema.crmChannelAccounts.id, first.account.id));
      expect(JSON.stringify(row)).not.toContain(BOT);
      expect(JSON.stringify(first.account)).not.toContain(BOT);
      expect(first.account.secretsKept).toEqual(['botToken']);
      const again = await s.saveSocialAccount(db, co, 'u1', 'telegram', { name: 'Renamed' });
      expect(again.checkToken).toBeNull();
      expect(again.account.name).toBe('Renamed');
      expect(await s.socialAccounts(db, rival)).toEqual([]);
    });

    it('tests the token with getMe, and says why in plain words when Telegram refuses', async () => {
      const s = await import('./social');
      expect(await s.testSocialAccount(db, co, 'telegram', fake, new Date('2027-01-01T10:00:00Z'))).toEqual({ ok: true, message: 'Connected to @shop_bot.' });
      providerError = { status: 401, body: { ok: false, error_code: 401, description: 'secret words' } };
      const bad = await s.testSocialAccount(db, co, 'telegram', fake, new Date('2027-01-01T10:05:00Z'));
      providerError = null;
      expect(bad.ok).toBe(false);
      expect(bad.message).toMatch(/did not accept the saved bot token/);
      expect(bad.message).not.toMatch(/secret words/);
    });

    it('tells Telegram where to post only over https, with the secret header token', async () => {
      const s = await import('./social');
      await expect(s.registerTelegramWebhook(db, co, '', fake)).rejects.toThrow(/public web address/);
      await expect(s.registerTelegramWebhook(db, co, 'http://shop.example', fake)).rejects.toThrow(/https/);
      calls.length = 0;
      await s.registerTelegramWebhook(db, co, 'https://shop.example/some/path', fake);
      const call = calls.find((x) => x.url.includes('/setWebhook'));
      expect(call?.body).toMatchObject({ url: `https://shop.example/api/crm/social/telegram/${await idsOf('telegram')}`, allowed_updates: ['message'] });
      expect(JSON.stringify(call?.body)).toContain('secret_token');
    });

    it('takes a post with the right secret header into the inbox once, and refuses a wrong secret, a group and a stopped bot', async () => {
      const s = await import('./social');
      const token = await s.renewCheckToken(db, co, 'telegram');
      const id = await idsOf('telegram');
      const chat = Math.floor(100000 + Math.random() * 900000);
      const update = JSON.stringify({ update_id: 1, message: { message_id: 9, date: Math.floor(Date.now() / 1000), chat: { id: chat, type: 'private' }, from: { first_name: 'Njeri', is_bot: false }, text: 'Hello bot' } });
      expect(await s.handleSocialWebhook(db, 'telegram', id, update, { signature: null, telegramSecret: 'wrong' })).toBeNull();
      expect(await s.handleSocialWebhook(db, 'telegram', id, update, { signature: null, telegramSecret: null })).toBeNull();
      expect(await s.handleSocialWebhook(db, 'telegram', id, update, { signature: null, telegramSecret: token })).toEqual({ taken: 1, duplicates: 0 });
      expect(await s.handleSocialWebhook(db, 'telegram', id, update, { signature: null, telegramSecret: token })).toEqual({ taken: 0, duplicates: 1 });
      const [conv] = await db.select().from(schema.crmConversations).where(eq(schema.crmConversations.address, String(chat)));
      expect(conv).toMatchObject({ channel: 'telegram', displayName: 'Njeri', companyId: co });
      const group = JSON.stringify({ message: { message_id: 1, chat: { id: 5, type: 'group' }, text: 'x' } });
      expect(await s.handleSocialWebhook(db, 'telegram', id, group, { signature: null, telegramSecret: token })).toEqual({ taken: 0, duplicates: 0 });
      await s.setSocialActive(db, co, 'telegram', false);
      expect(await s.handleSocialWebhook(db, 'telegram', id, update, { signature: null, telegramSecret: token })).toBeNull();
      await s.setSocialActive(db, co, 'telegram', true);
    });

    it('answers a customer through the bot, never writes first, and records a block in plain words', async () => {
      const s = await import('./social');
      const { receiveMessage, sendReply } = await import('./inbox');
      const senders = await s.socialSenders(db, co, fake);
      const got = await receiveMessage(db, co, { channel: 'telegram', address: String(Math.floor(100000 + Math.random() * 900000)), displayName: null, subject: null, body: 'hi', providerMessageId: `t:${tag()}`, occurredAt: null });
      calls.length = 0;
      const out = await sendReply(db, senders, co, { id: 'u1', name: 'Njeri' }, got.conversationId, 'Hello back', null);
      expect(out.status).toBe('sent');
      expect(calls.at(-1)?.body).toMatchObject({ text: 'Hello back' });
      providerError = { status: 403, body: { ok: false, error_code: 403 } };
      const blocked = await sendReply(db, senders, co, { id: 'u1', name: 'Njeri' }, got.conversationId, 'Again', null);
      providerError = null;
      expect(blocked).toMatchObject({ status: 'failed', error: expect.stringMatching(/blocked the bot/) as unknown });
      const { startFromContact } = await import('./inbox');
      const { createContact } = await import('./contacts');
      const [card] = await db.insert(schema.customers).values({ companyId: co, number: `SC-${tag()}`, name: 'Social customer', accountType: 'cash' }).returning();
      const person = await createContact(db, co, 'u1', { customerId: card?.id ?? '', name: 'Wafula', jobTitle: null, email: null, phone: '+254712345678', preferredChannel: null, notes: null });
      await expect(startFromContact(db, co, 'u1', person.id, 'telegram')).rejects.toThrow(/starts when the person writes to you/);
      expect(await s.socialSenders(db, rival, fake)).toEqual({});
    });
  });

  describe.each([['messenger', 'page', { pageId: '1000000001' }], ['instagram', 'instagram', { accountId: '1000000002' }]] as const)('%s', (channel, object, settings) => {
    const accountId = (settings as Record<string, string>).pageId ?? (settings as Record<string, string>).accountId ?? '';

    it('saves with sealed secrets, answers Meta’s check with the right token only, and takes a signed post once', async () => {
      const s = await import('./social');
      const saved = await s.saveSocialAccount(db, co, 'u1', channel, { name: `${channel} line`, ...settings, accessToken: PAGE_TOKEN, appSecret: APP_SECRET });
      const [row] = await db.select().from(schema.crmChannelAccounts).where(eq(schema.crmChannelAccounts.id, saved.account.id));
      for (const secret of [PAGE_TOKEN, APP_SECRET]) expect(JSON.stringify(row)).not.toContain(secret);
      const token = await s.renewCheckToken(db, co, channel);
      expect(await s.verifySocialChallenge(db, channel, saved.account.id, { mode: 'subscribe', token, challenge: 'c1' })).toBe('c1');
      expect(await s.verifySocialChallenge(db, channel, saved.account.id, { mode: 'subscribe', token: 'nope', challenge: 'c1' })).toBeNull();
      const user = `U${tag()}`;
      const body = JSON.stringify({ object, entry: [{ id: accountId, messaging: [{ sender: { id: user }, timestamp: Date.now() - 1000, message: { mid: `m_${tag()}`, text: 'Do you deliver?' } }, { sender: { id: accountId }, message: { mid: `e_${tag()}`, text: 'echo', is_echo: true } }] }] });
      expect(await s.handleSocialWebhook(db, channel, saved.account.id, body, { signature: sign(body, 'wrong'), telegramSecret: null })).toBeNull();
      expect(await s.handleSocialWebhook(db, channel, saved.account.id, body, { signature: null, telegramSecret: null })).toBeNull();
      expect(await s.handleSocialWebhook(db, channel, saved.account.id, body, { signature: sign(body), telegramSecret: 'ignored' })).toEqual({ taken: 1, duplicates: 0 });
      expect(await s.handleSocialWebhook(db, channel, saved.account.id, body, { signature: sign(body), telegramSecret: null })).toEqual({ taken: 0, duplicates: 1 });
      const [conv] = await db.select().from(schema.crmConversations).where(eq(schema.crmConversations.address, user));
      expect(conv).toMatchObject({ channel, companyId: co });
    });

    it('replies within a day through the Graph API, refuses after a day, and says why in plain words', async () => {
      const s = await import('./social');
      const { receiveMessage, sendReply } = await import('./inbox');
      const senders = await s.socialSenders(db, co, fake);
      const user = `U${tag()}`;
      const got = await receiveMessage(db, co, { channel, address: user, displayName: null, subject: null, body: 'hi', providerMessageId: `m_${tag()}`, occurredAt: null });
      calls.length = 0;
      expect((await sendReply(db, senders, co, { id: 'u1', name: 'Njeri' }, got.conversationId, 'We deliver', null)).status).toBe('sent');
      const call = calls.find((x) => x.url.includes('/me/messages'));
      expect(call).toMatchObject({ auth: `Bearer ${PAGE_TOKEN}`, body: { recipient: { id: user }, messaging_type: 'RESPONSE', message: { text: 'We deliver' } } });
      expect(call?.url).not.toContain(PAGE_TOKEN);
      await expect(sendReply(db, senders, co, { id: 'u1', name: 'Njeri' }, got.conversationId, 'Late', null, new Date(Date.now() + 25 * 3_600_000))).rejects.toThrow(/no longer allows a reply/);
      providerError = { status: 400, body: { error: { code: 190, message: 'secret words' } } };
      const bad = await sendReply(db, senders, co, { id: 'u1', name: 'Njeri' }, got.conversationId, 'x', null);
      providerError = null;
      expect(bad.error).toMatch(/did not accept the saved access token/);
      expect(bad.error).not.toMatch(/secret words/);
    });

    it('tests the connection by asking Meta who the account is', async () => {
      const s = await import('./social');
      expect((await s.testSocialAccount(db, co, channel, fake, new Date('2027-01-01T11:00:00Z'))).message).toBe('Connected to Mama Mboga Page.');
    });
  });

  describe('web chat', () => {
    const setChat = async (on: boolean) => {
      await db.insert(schema.crmSettings).values({ companyId: co, recordScope: 'own', webChatEnabled: on, updatedBy: 'test' }).onConflictDoUpdate({ target: schema.crmSettings.companyId, set: { webChatEnabled: on } });
    };

    it('stays closed until the company turns it on, then takes a visitor’s words into the inbox under a token only the server can make', async () => {
      const w = await import('./webchat');
      await expect(w.visitorWrites(db, co, { token: null, name: 'Achieng', text: 'Hello', trap: '' })).rejects.toThrow(/not open/);
      await setChat(true);
      const first = await w.visitorWrites(db, co, { token: null, name: '  Achieng   W  ', text: 'Do you stock maize flour?', trap: '' });
      expect(first.refused).toBeNull();
      expect(w.visitorOf(first.token)).not.toBeNull();
      const visitor = w.visitorOf(first.token) ?? '';
      const [conv] = await db.select().from(schema.crmConversations).where(eq(schema.crmConversations.address, visitor));
      expect(conv).toMatchObject({ channel: 'web_chat', displayName: 'Achieng W', companyId: co, customerId: null });
      const again = await w.visitorWrites(db, co, { token: first.token, name: '', text: 'And rice?', trap: '' });
      expect(again.token).toBe(first.token);
      expect((await db.select().from(schema.crmMessages).where(eq(schema.crmMessages.conversationId, conv?.id ?? '')).orderBy(schema.crmMessages.id)).map((m) => m.body)).toEqual(['Do you stock maize flour?', 'And rice?']);
    });

    it('drops a program’s post silently, refuses empty words, and replaces a forged token with a new visitor', async () => {
      const w = await import('./webchat');
      await setChat(true);
      const bot = await w.visitorWrites(db, co, { token: null, name: 'x', text: 'buy pills', trap: 'http://spam' });
      expect(bot.refused).toBeNull();
      expect(await db.select().from(schema.crmConversations).where(eq(schema.crmConversations.address, w.visitorOf(bot.token) ?? 'none'))).toHaveLength(0);
      expect((await w.visitorWrites(db, co, { token: null, name: 'x', text: '   ', trap: '' })).refused).toMatch(/Write a message/);
      const mine = (await w.visitorWrites(db, co, { token: null, name: 'x', text: 'real', trap: '' })).token;
      const forged = `${w.visitorOf(mine) ?? ''}.${'a'.repeat(32)}`;
      expect(w.visitorOf(forged)).toBeNull();
      const replaced = await w.visitorWrites(db, co, { token: forged, name: 'y', text: 'trying', trap: '' });
      expect(replaced.token).not.toBe(forged);
      expect(w.visitorOf(replaced.token)).not.toBeNull();
    });

    it('shows a visitor only their own thread, in both directions, after the last line they have', async () => {
      const w = await import('./webchat');
      const { sendReply, listConversations } = await import('./inbox');
      const { readInboxFilter } = await import('@/lib/crm-inbox');
      await setChat(true);
      const a = (await w.visitorWrites(db, co, { token: null, name: 'A', text: 'from A', trap: '' })).token;
      const b = (await w.visitorWrites(db, co, { token: null, name: 'B', text: 'from B', trap: '' })).token;
      const conv = (await listConversations(db, co, readInboxFilter({ query: w.visitorOf(a) ?? '' }), { userId: 'x', scope: 'all', canSeeAll: true }, null)).rows[0];
      const sent = await sendReply(db, { web_chat: w.webChatSender() }, co, { id: 'u1', name: 'Njeri' }, conv?.id ?? '', 'Yes we do', null);
      expect(sent.status).toBe('sent');
      const seen = await w.visitorReads(db, co, a, 0);
      expect(seen.map((l) => [l.from, l.text])).toEqual([['visitor', 'from A'], ['shop', 'Yes we do']]);
      expect((await w.visitorReads(db, co, a, seen[0]?.id ?? 0)).map((l) => l.text)).toEqual(['Yes we do']);
      expect((await w.visitorReads(db, co, b, 0)).map((l) => l.text)).toEqual(['from B']);
      expect(await w.visitorReads(db, co, `${w.visitorOf(a) ?? ''}.${'b'.repeat(32)}`, 0)).toEqual([]);
      expect(await w.visitorReads(db, rival, a, 0)).toEqual([]);
      await expect(sendReply(db, { web_chat: w.webChatSender() }, co, { id: 'u1', name: 'Njeri' }, (await db.insert(schema.crmConversations).values({ companyId: co, channel: 'web_chat', address: randomUUID() }).returning())[0]?.id ?? '', 'first', null)).rejects.toThrow(/has to write to you first/);
    });

    it('answers over the web route, limits how fast a visitor writes, and drops a hidden-field post', async () => {
      const route = await import('../../../../app/api/store/chat/route');
      const shop = await c.companySettings.ensureSeeded();
      await db.insert(schema.crmSettings).values({ companyId: shop.id, recordScope: 'own', webChatEnabled: false, updatedBy: 'test' }).onConflictDoUpdate({ target: schema.crmSettings.companyId, set: { webChatEnabled: false } });
      const post = async (body: unknown, ip = `10.0.${String(Math.floor(Math.random() * 250))}.${String(Math.floor(Math.random() * 250))}`) => await route.POST(new Request('http://x/api/store/chat', { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': ip }, body: JSON.stringify(body) }));
      expect((await post({ text: 'hello' })).status).toBe(409);
      try {
        await db.update(schema.crmSettings).set({ webChatEnabled: true }).where(eq(schema.crmSettings.companyId, shop.id));
        const ok = await post({ name: 'Visitor', text: 'Hello from the route' });
        expect(ok.status).toBe(200);
        const { token } = (await ok.json()) as { token: string };
        expect((await post({ token, text: '   ' })).status).toBe(422);
        const read = await route.GET(new Request(`http://x/api/store/chat?token=${encodeURIComponent(token)}&after=0`));
        expect(((await read.json()) as { lines: { text: string }[] }).lines.map((l) => l.text)).toEqual(['Hello from the route']);
        expect(((await (await route.GET(new Request('http://x/api/store/chat?token=nonsense'))).json()) as { lines: unknown[] }).lines).toEqual([]);
        const same = '10.9.9.9';
        let limited = 0;
        for (let n = 0; n < 70; n += 1) if ((await post({ token, text: `m${String(n)}` }, same)).status === 429) limited += 1;
        expect(limited).toBeGreaterThan(0);
      } finally {
        await db.update(schema.crmSettings).set({ webChatEnabled: false }).where(eq(schema.crmSettings.companyId, shop.id));
      }
    });
  });
});
