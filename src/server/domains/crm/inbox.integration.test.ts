import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { has } from '@/lib/values';
import type * as mod_server_db_drizzle_client from '@/server/db/drizzle/client';
import type * as mod_server_db_drizzle_schema from '@/server/db/drizzle/schema';
import type * as mod_server_di_container from '@/server/di/container';

vi.mock('@/auth', () => ({ auth: () => Promise.resolve(null) }));

/** The shared inbox against a real database, in a company of its own. TEST_DATABASE_URL=postgres://... pnpm test */
const url = process.env.TEST_DATABASE_URL;
if (has(url)) process.env.DATABASE_URL = url;

describe.skipIf(!has(url))('CRM inbox (database)', () => {
  let db: typeof mod_server_db_drizzle_client.drizzleDb;
  let schema: typeof mod_server_db_drizzle_schema;
  let c: ReturnType<typeof mod_server_di_container.getContainer>;
  let co: string;
  let rival: string;
  const tag = () => randomUUID().slice(0, 8);
  const phone = () => `+2547${String(Math.floor(10000000 + Math.random() * 89999999))}`;
  const sent: { to: string; text: string }[] = [];
  const mails: { to: string; subject: string; message: string; agent: string }[] = [];
  let failNext = false;
  const senders = {
    sms: (to: string, text: string) => {
      if (failNext) {
        failNext = false;
        return Promise.reject(new (class extends Error {})('x'));
      }
      sent.push({ to, text });
      return Promise.resolve({ providerMessageId: `P-${tag()}` });
    },
    email: (to: string, subject: string, message: string, agent: string) => {
      mails.push({ to, subject, message, agent });
      return Promise.resolve({ providerMessageId: `M-${tag()}` });
    },
  };
  const viewer = { userId: 'user-me', scope: 'all', canSeeAll: true };
  const agent = { id: 'user-me', name: 'Njeri' };
  const company = async (): Promise<string> => {
    const [row] = await db.insert(schema.companySettings).values({ legalName: `Inbox ${tag()}`, tradingName: 'Inbox', email: 'inbox@example.test', phone: '+254700000000', streetAddress: 'Test Road', city: 'Nairobi', countyOrState: 'Nairobi', postalCode: '00100' } as never).returning();
    return row?.id ?? '';
  };
  const customer = async (companyOf = co): Promise<string> => {
    const [row] = await db.insert(schema.customers).values({ companyId: companyOf, number: `IB-${tag()}`, name: `Inbox customer ${tag()}`, accountType: 'cash' }).returning();
    return row?.id ?? '';
  };
  const inbound = (over: Record<string, unknown> = {}) => ({ channel: 'sms', address: phone(), displayName: null, subject: null, body: 'Is my order ready?', providerMessageId: `ATX_${tag()}`, occurredAt: null, ...over }) as never;
  const thread = async (id: string) => (await db.select().from(schema.crmConversations).where(eq(schema.crmConversations.id, id)))[0];
  const messages = async (id: string) => await db.select().from(schema.crmMessages).where(eq(schema.crmMessages.conversationId, id)).orderBy(schema.crmMessages.id);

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

  it('makes a thread of a first message, adds to it after, keeps a message sent twice once, and opens a closed thread again', async () => {
    const { receiveMessage, setConversationOpen } = await import('./inbox');
    const m = inbound();
    const first = await receiveMessage(db, co, m);
    expect(first.duplicate).toBe(false);
    const again = await receiveMessage(db, co, m);
    expect(again).toMatchObject({ duplicate: true, conversationId: first.conversationId });
    const second = await receiveMessage(db, co, { ...(m as object), providerMessageId: `ATX_${tag()}`, body: 'Hello?' } as never);
    expect(second.conversationId).toBe(first.conversationId);
    expect((await messages(first.conversationId)).map((x) => x.body)).toEqual(['Is my order ready?', 'Hello?']);
    expect((await thread(first.conversationId))?.unread).toBe(2);
    await setConversationOpen(db, co, first.conversationId, false);
    await receiveMessage(db, co, { ...(m as object), providerMessageId: `ATX_${tag()}`, body: 'Still there?' } as never);
    expect((await thread(first.conversationId))?.status).toBe('open');
  });

  it('keeps a thread of one company out of another’s and refuses to change a message', async () => {
    const { receiveMessage, listConversations } = await import('./inbox');
    const { readInboxFilter } = await import('@/lib/crm-inbox');
    const m = inbound();
    const a = await receiveMessage(db, co, m);
    const b = await receiveMessage(db, rival, { ...(m as object), providerMessageId: `ATX_${tag()}` } as never);
    expect(a.conversationId).not.toBe(b.conversationId);
    expect((await listConversations(db, rival, readInboxFilter({ query: (m as { address: string }).address }), viewer, null)).rows.map((r) => r.id)).toEqual([b.conversationId]);
    const [msg] = await messages(a.conversationId);
    await expect(db.update(schema.crmMessages).set({ body: 'changed' }).where(eq(schema.crmMessages.id, msg?.id ?? 0))).rejects.toMatchObject({ cause: { message: expect.stringMatching(/append-only/) as unknown } });
    await expect(db.delete(schema.crmMessages).where(eq(schema.crmMessages.id, msg?.id ?? 0))).rejects.toMatchObject({ cause: { message: expect.stringMatching(/append-only/) as unknown } });
    await db.update(schema.crmMessages).set({ status: 'delivered' }).where(eq(schema.crmMessages.id, msg?.id ?? 0));
  });

  it('answers someone who wrote to us, and refuses to write first without their agreement or inside the quiet hours', async () => {
    const { receiveMessage, sendReply, attachConversation } = await import('./inbox');
    const r = await receiveMessage(db, co, inbound());
    const out = await sendReply(db, senders, co, agent, r.conversationId, 'It is ready.', null);
    expect(out).toMatchObject({ status: 'sent', error: null });
    expect(sent.at(-1)?.text).toBe('It is ready.');
    expect((await thread(r.conversationId))).toMatchObject({ unread: 0, assignedTo: 'user-me' });
    // A thread made by us: writing first needs the customer's agreement.
    const { startFromContact } = await import('./inbox');
    const { createContact } = await import('./contacts');
    const cid = await customer();
    const person = await createContact(db, co, 'u1', { customerId: cid, name: 'Wafula', jobTitle: null, email: 'wafula@shop.co.ke', phone: phone(), preferredChannel: null, notes: null });
    const id = await startFromContact(db, co, 'u1', person.id, 'sms');
    await expect(sendReply(db, senders, co, agent, id, 'Hello', null)).rejects.toThrow(/has not agreed to SMS/);
    const { recordConsent } = await import('./consents');
    await recordConsent(db, co, 'u1', { customerId: cid, contactId: person.id, channel: 'sms', status: 'granted', source: 'in_person', evidence: 'Said yes' });
    expect((await sendReply(db, senders, co, agent, id, 'Hello', null)).status).toBe('sent');
    await db.insert(schema.crmSettings).values({ companyId: co, recordScope: 'own', quietFrom: '21:00', quietTo: '07:00', updatedBy: 'test' }).onConflictDoUpdate({ target: schema.crmSettings.companyId, set: { quietFrom: '21:00', quietTo: '07:00' } });
    await expect(sendReply(db, senders, co, agent, id, 'Late hello', null, new Date(), '23:30')).rejects.toThrow(/quiet hours/);
    // The same time of day does not stop an answer to someone who wrote.
    const writer = await receiveMessage(db, co, inbound());
    expect((await sendReply(db, senders, co, agent, writer.conversationId, 'Answer', null, new Date(), '23:30')).status).toBe('sent');
    await db.delete(schema.crmSettings).where(eq(schema.crmSettings.companyId, co));
    await expect(attachConversation(db, co, 'u1', id, await customer(rival), null)).rejects.toThrow(/could not be found/);
  });

  it('records a failed send as failed with safe words, and an unconnected channel is refused', async () => {
    const { receiveMessage, sendReply } = await import('./inbox');
    const r = await receiveMessage(db, co, inbound());
    failNext = true;
    const out = await sendReply(db, senders, co, agent, r.conversationId, 'Try', null);
    expect(out).toMatchObject({ status: 'failed', error: 'The message could not be sent. Try again in a moment.' });
    expect((await messages(r.conversationId)).at(-1)).toMatchObject({ status: 'failed', direction: 'out' });
    const w = await receiveMessage(db, co, inbound({ channel: 'whatsapp' }));
    await expect(sendReply(db, senders, co, agent, w.conversationId, 'Hi', null)).rejects.toThrow(/not connected for sending/);
  });

  it('sends an email reply with the thread’s subject', async () => {
    const { receiveMessage, sendReply } = await import('./inbox');
    const r = await receiveMessage(db, co, inbound({ channel: 'email', address: `buyer-${tag()}@shop.co.ke`, subject: 'Torn bags' }));
    await sendReply(db, senders, co, agent, r.conversationId, 'We are sorry.', null);
    expect(mails.at(-1)).toMatchObject({ subject: 'Torn bags', message: 'We are sorry.', agent: 'Njeri' });
  });

  it('closes the door on STOP, withdraws an attached customer’s agreement, and opens it again on START', async () => {
    const { receiveMessage, attachConversation, sendReply } = await import('./inbox');
    const { consentHistory } = await import('./consents');
    const m = inbound({ body: 'hello' });
    const first = await receiveMessage(db, co, m);
    const cid = await customer();
    await attachConversation(db, co, 'u1', first.conversationId, cid, null);
    const stop = await receiveMessage(db, co, { ...(m as object), providerMessageId: `ATX_${tag()}`, body: 'STOP' } as never);
    expect(stop.stopped).toBe(true);
    expect((await thread(first.conversationId))?.optedOutAt).not.toBeNull();
    expect((await consentHistory(db, co, cid))[0]).toMatchObject({ channel: 'sms', status: 'withdrawn', source: 'customer_reply' });
    await expect(sendReply(db, senders, co, agent, first.conversationId, 'Wait', null)).rejects.toThrow(/asked for no more messages/);
    const start = await receiveMessage(db, co, { ...(m as object), providerMessageId: `ATX_${tag()}`, body: 'start' } as never);
    expect(start.restarted).toBe(true);
    expect((await thread(first.conversationId))?.optedOutAt).toBeNull();
    expect((await consentHistory(db, co, cid))[0]).toMatchObject({ status: 'granted' });
    // Not attached: the thread itself closes the door.
    const loose = await receiveMessage(db, co, inbound({ body: 'stop' }));
    expect((await thread(loose.conversationId))?.optedOutAt).not.toBeNull();
  });

  it('attaches by id only, never guesses a customer from a number, and refuses a contact of someone else', async () => {
    const { receiveMessage, attachConversation } = await import('./inbox');
    const { createContact } = await import('./contacts');
    const number = phone();
    const known = await customer();
    await createContact(db, co, 'u1', { customerId: known, name: 'Known', jobTitle: null, email: null, phone: number, preferredChannel: null, notes: null });
    const r = await receiveMessage(db, co, inbound({ address: number }));
    expect((await thread(r.conversationId))?.customerId).toBeNull();
    const other = await customer();
    const stranger = await createContact(db, co, 'u1', { customerId: other, name: 'Stranger', jobTitle: null, email: null, phone: phone(), preferredChannel: null, notes: null });
    await expect(attachConversation(db, co, 'u1', r.conversationId, known, stranger.id)).rejects.toThrow(/does not belong/);
    await attachConversation(db, co, 'u1', r.conversationId, known, null);
    expect((await thread(r.conversationId))?.customerId).toBe(known);
  });

  it('makes a case from an attached thread, feeds the case from then on, and meets the first reply when someone answers', async () => {
    const { receiveMessage, attachConversation, makeCaseFromConversation, sendReply } = await import('./inbox');
    const sla = await import('./sla');
    const { listCaseTypes, listPriorities } = await import('./case-setup');
    const types = await listCaseTypes(db, co);
    await listPriorities(db, co);
    await sla.addCalendar(db, co, 'Always', true);
    const calendar = (await sla.listCalendars(db, co))[0]?.id ?? '';
    await sla.addPolicy(db, co, { name: 'Inbox cases', calendarId: calendar, priorityId: null, typeId: null, rank: 1 });
    const policy = (await sla.listPolicies(db, co))[0]?.id ?? '';
    await sla.setTarget(db, co, policy, { kind: 'first_response', minutes: 60, warnPercent: null });
    const assign = async (tx: unknown, caseId: string) => (await c.numbering.assign('crm_case', { companyId: co, date: '2026-12-28', document: { kind: 'crm_case', id: caseId } }, tx as never)).number;
    const r = await receiveMessage(db, co, inbound({ body: 'My bags were torn' }));
    await expect(makeCaseFromConversation(db, assign, co, 'u1', r.conversationId, { typeId: types[0]?.id ?? '', subject: null })).rejects.toThrow(/Attach this thread/);
    await attachConversation(db, co, 'u1', r.conversationId, await customer(), null);
    const made = await makeCaseFromConversation(db, assign, co, 'u1', r.conversationId, { typeId: types[0]?.id ?? '', subject: null });
    await expect(makeCaseFromConversation(db, assign, co, 'u1', r.conversationId, { typeId: types[0]?.id ?? '', subject: null })).rejects.toThrow(/already has a case/);
    const [row] = await db.select().from(schema.crmCases).where(eq(schema.crmCases.id, made.caseId));
    expect(row).toMatchObject({ channel: 'sms', status: 'open', subject: 'My bags were torn' });
    await receiveMessage(db, co, { ...(inbound({ body: 'Any news?' }) as object), address: (await thread(r.conversationId))?.address, providerMessageId: `ATX_${tag()}` } as never);
    const first = (await db.select().from(schema.crmSlaClocks).where(eq(schema.crmSlaClocks.caseId, made.caseId)))[0];
    expect(first?.state).toBe('running');
    await sendReply(db, senders, co, agent, r.conversationId, 'We are on it.', null);
    const met = (await db.select().from(schema.crmSlaClocks).where(eq(schema.crmSlaClocks.caseId, made.caseId)))[0];
    expect(met?.state).toBe('met');
    const notes = await db.select().from(schema.crmCaseNotes).where(eq(schema.crmCaseNotes.caseId, made.caseId));
    expect(notes.map((n) => n.direction).sort()).toEqual(['in', 'in', 'out']);
  });

  it('makes a lead of an unattached thread, and refuses a number a customer already holds, naming the card', async () => {
    const { receiveMessage, makeLeadFromConversation } = await import('./inbox');
    const r = await receiveMessage(db, co, inbound({ displayName: 'Hopeful Buyer' }));
    const made = await makeLeadFromConversation(db, co, 'u1', r.conversationId);
    expect((await thread(r.conversationId))?.leadId).toBe(made.leadId);
    await expect(makeLeadFromConversation(db, co, 'u1', r.conversationId)).rejects.toThrow(/already has a lead/);
    const number = phone();
    await db.insert(schema.customers).values({ companyId: co, number: `IB-${tag()}`, name: 'Holder Of Number', phone: number, accountType: 'cash' });
    const dup = await receiveMessage(db, co, inbound({ address: number }));
    await expect(makeLeadFromConversation(db, co, 'u1', dup.conversationId)).rejects.toThrow(/customer “Holder Of Number” already has this phone number/);
  });

  it('lists newest first with a cursor and totals unread, and scopes by owner under the own setting', async () => {
    const { receiveMessage, listConversations, inboxTotals, assignConversations } = await import('./inbox');
    const { readInboxFilter } = await import('@/lib/crm-inbox');
    const t = tag();
    const ids: string[] = [];
    for (let n = 0; n < 32; n += 1) ids.push((await receiveMessage(db, co, inbound({ displayName: `Pager ${t} ${String(n).padStart(2, '0')}` }))).conversationId);
    const f = readInboxFilter({ query: `Pager ${t}` });
    const first = await listConversations(db, co, f, viewer, null);
    expect(first.rows).toHaveLength(30);
    expect(first.rows[0]?.displayName).toBe(`Pager ${t} 31`);
    expect((await listConversations(db, co, f, viewer, first.next)).rows).toHaveLength(2);
    expect((await inboxTotals(db, co, f, viewer)).unread).toBe(32);
    await assignConversations(db, co, [ids[0] ?? ''], 'user-other');
    const narrow = (await listConversations(db, co, readInboxFilter({ query: `Pager ${t}`, sort: 'oldest' }), { userId: 'user-me', scope: 'own', canSeeAll: false }, null)).rows.map((r) => r.id);
    expect(narrow).not.toContain(ids[0]);
    expect(narrow).toContain(ids[1]);
  });

  it('opens a thread, marks it read, and shows its messages newest first', async () => {
    const { receiveMessage, openConversation } = await import('./inbox');
    const m = inbound({ body: 'one' });
    const r = await receiveMessage(db, co, m);
    await receiveMessage(db, co, { ...(m as object), providerMessageId: `ATX_${tag()}`, body: 'two' } as never);
    const opened = await openConversation(db, co, r.conversationId, viewer);
    expect(opened.messages.map((x) => x.body)).toEqual(['two', 'one']);
    expect((await thread(r.conversationId))?.unread).toBe(0);
    await expect(openConversation(db, rival, r.conversationId, viewer)).rejects.toThrow(/could not be found/);
  });

  it('keeps only a fingerprint of the address secret and answers the same to a wrong, stopped or other-channel secret; the address posts a message', async () => {
    const { createInboundAddress, companyForSecret, setInboundActive } = await import('./inbox');
    const made = await createInboundAddress(db, co, 'u1', 'sms');
    expect(await companyForSecret(db, 'sms', made.secret)).toBe(co);
    expect(await companyForSecret(db, 'email', made.secret)).toBeNull();
    expect(await companyForSecret(db, 'sms', `${made.secret}x`)).toBeNull();
    const [row] = await db.select().from(schema.crmInboundAddresses).where(eq(schema.crmInboundAddresses.companyId, co));
    expect(JSON.stringify(row)).not.toContain(made.secret);
    const { POST } = await import('../../../../app/api/crm/inbound/[channel]/[secret]/route');
    const post = async (secret: string, body: unknown) => await POST(new Request('http://x/api/crm/inbound/sms/x', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }), { params: Promise.resolve({ channel: 'sms', secret }) });
    const from = phone();
    const ok = await post(made.secret, { from, text: 'Posted by the provider', id: `ATX_${tag()}` });
    expect(ok.status).toBe(200);
    expect((await post('wrong-secret-wrong-secret', { from, text: 'x' })).status).toBe(404);
    expect((await post(made.secret, { from: 'nonsense', text: 'x' })).status).toBe(422);
    expect((await post(made.secret, { from, text: '   ' })).status).toBe(422);
    const rotated = await createInboundAddress(db, co, 'u1', 'sms');
    expect((await post(made.secret, { from, text: 'old' })).status).toBe(404);
    expect((await post(rotated.secret, { from, text: 'new', id: `ATX_${tag()}` })).status).toBe(200);
    await setInboundActive(db, co, 'sms', false);
    expect((await post(rotated.secret, { from, text: 'stopped' })).status).toBe(404);
  });
});
