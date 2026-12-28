import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { has } from '@/lib/values';
import type * as mod_server_db_drizzle_client from '@/server/db/drizzle/client';
import type * as mod_server_db_drizzle_schema from '@/server/db/drizzle/schema';
import type * as mod_server_di_container from '@/server/di/container';

vi.mock('@/auth', () => ({ auth: () => Promise.resolve(null) }));

/** Campaigns against a real database, in companies of their own. TEST_DATABASE_URL=postgres://... pnpm test */
const url = process.env.TEST_DATABASE_URL;
if (has(url)) process.env.DATABASE_URL = url;

describe.skipIf(!has(url))('CRM campaigns (database)', () => {
  let db: typeof mod_server_db_drizzle_client.drizzleDb;
  let schema: typeof mod_server_db_drizzle_schema;
  let c: ReturnType<typeof mod_server_di_container.getContainer>;
  let co: string;
  let rival: string;
  const tag = () => randomUUID().slice(0, 8);
  const phone = () => `+2547${String(Math.floor(10000000 + Math.random() * 89999999))}`;
  const company = async (): Promise<string> => {
    const [row] = await db.insert(schema.companySettings).values({ legalName: `Cp ${tag()}`, tradingName: 'Cp', email: 'cp@example.test', phone: '+254700000000', streetAddress: 'Test Road', city: 'Nairobi', countyOrState: 'Nairobi', postalCode: '00100' } as never).returning();
    return row?.id ?? '';
  };
  /** A customer with one contact who has agreed (or not) to texts. */
  const person = async (over: { agreed?: boolean; stopped?: boolean; city?: string; type?: string; companyOf?: string; blocked?: string; active?: boolean } = {}) => {
    const companyOf = over.companyOf ?? co;
    const [cu] = await db.insert(schema.customers).values({ companyId: companyOf, number: `CP-${tag()}`, name: `Wanjiru ${tag()}`, accountType: over.type ?? 'cash', city: over.city ?? 'Nakuru', blocked: over.blocked ?? 'none', isActive: over.active ?? true }).returning();
    const number = phone();
    const [ct] = await db.insert(schema.crmContacts).values({ companyId: companyOf, customerId: cu?.id ?? '', name: cu?.name ?? 'x', phone: number, email: `cp-${tag()}@shop.co.ke`, isMain: true, createdBy: 'u1' } as never).returning();
    if (over.agreed !== false) for (const channel of ['sms', 'email'] as const) await db.insert(schema.crmConsents).values({ companyId: companyOf, customerId: cu?.id ?? '', channel, status: 'granted', source: 'in_person', evidence: 'Said yes', recordedBy: 'u1' });
    if (over.stopped === true) await db.insert(schema.crmConversations).values({ companyId: companyOf, channel: 'sms', address: number, customerId: cu?.id ?? null, optedOutAt: new Date() } as never);
    return { customerId: cu?.id ?? '', contactId: ct?.id ?? '', phone: number, email: ct?.email ?? '' };
  };
  const make = async (over: Record<string, unknown> = {}) => {
    const k = await import('./campaigns');
    const { readCampaign } = await import('@/lib/crm-campaigns');
    const read = readCampaign({ name: `Offer ${tag()}`, channel: 'sms', body: 'Hello {name}, stock is in.', footer: 'Reply STOP.', ...over });
    if (!read.ok) throw new Error(read.error);
    return await k.createCampaign(db, co, 'u1', read.value);
  };
  const sends = async (id: string) => await db.select().from(schema.crmCampaignSends).where(eq(schema.crmCampaignSends.campaignId, id)).orderBy(schema.crmCampaignSends.id);
  const state = async (id: string) => (await db.select().from(schema.crmCampaigns).where(eq(schema.crmCampaigns.id, id)))[0];
  /** Earlier tests leave campaigns going out; a test that counts what is sent starts with none. */
  const quiet = async () => {
    await db.update(schema.crmCampaignSends).set({ status: 'skipped', reason: 'test' }).where(and(eq(schema.crmCampaignSends.companyId, co), eq(schema.crmCampaignSends.status, 'queued')));
    await db.update(schema.crmCampaigns).set({ status: 'cancelled' }).where(and(eq(schema.crmCampaigns.companyId, co), eq(schema.crmCampaigns.status, 'sending')));
  };
  const gone: { to: string; text: string }[] = [];
  const deliver = (fail?: (a: string) => boolean) => async (r: { address: string; campaign: { body: string | null; footer: string | null }; name: string }) => {
    if (fail?.(r.address) === true) throw new (await import('./contacts')).CrmError('The provider refused the number.', 'CONFLICT');
    const { smsText } = await import('@/lib/crm-campaigns');
    gone.push({ to: r.address, text: smsText(r.campaign.body ?? '', r.campaign.footer, r.name) });
  };
  const noGate = (async (_a: unknown, now: () => Promise<unknown>) => ({ parked: false, value: await now() })) as never;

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

  it('counts the audience as the one place that decides it: agreed, an address, not stopped, not blocked, this company, the filter only narrows', async () => {
    const k = await import('./campaigns');
    const city = `Town${tag()}`;
    await person({ city });
    await person({ city });
    await person({ city, agreed: false });
    await person({ city, stopped: true });
    await person({ city, blocked: 'all' });
    await person({ city, active: false });
    await person({ city, type: 'credit' });
    await person({ city: 'Elsewhere' });
    await person({ city, companyOf: rival });
    const all = await k.previewAudience(db, co, 'sms', { city });
    expect(all).toMatchObject({ willGo: 3, stopped: 1 });
    expect(all.agreed).toBe(4);
    expect(all.sample).toHaveLength(3);
    expect((await k.previewAudience(db, co, 'sms', { city, accountType: 'credit' })).willGo).toBe(1);
    expect((await k.previewAudience(db, co, 'whatsapp', { city })).willGo).toBe(0);
  });

  it('launches once, fixes the audience, refuses an empty one, and one address gets one message', async () => {
    const k = await import('./campaigns');
    const city = `Town${tag()}`;
    const a = await person({ city });
    const b = await person({ city });
    await db.update(schema.crmContacts).set({ phone: a.phone }).where(eq(schema.crmContacts.id, b.contactId));
    await person({ city });
    const id = await make({ audience: { city } });
    expect(await k.launchCampaign(db, co, 'u1', id)).toEqual({ audience: 2 });
    expect(await state(id)).toMatchObject({ status: 'sending', audienceCount: 2, launchedBy: 'u1' });
    expect(await sends(id)).toHaveLength(2);
    await expect(k.launchCampaign(db, co, 'u1', id)).rejects.toThrow(/already been launched/);
    const empty = await make({ audience: { city: `None${tag()}` } });
    await expect(k.launchCampaign(db, co, 'u1', empty)).rejects.toThrow(/Nobody would receive/);
    await expect(k.launchCampaign(db, rival, 'u1', empty)).rejects.toThrow(/could not be found/);
    await expect(k.updateCampaign(db, co, id, (await import('@/lib/crm-campaigns')).readCampaign({ name: 'x', channel: 'sms', body: 'x' }) as never, undefined)).rejects.toThrow();
  });

  it('sends the personal words, once each, marks them sent, writes it to each customer’s history and finishes', async () => {
    await quiet();
    const k = await import('./campaigns');
    const city = `Town${tag()}`;
    const p = await person({ city });
    await person({ city });
    const id = await make({ audience: { city }, body: 'Hello {name}, flour is in.', footer: 'Reply STOP.' });
    await k.launchCampaign(db, co, 'u1', id);
    gone.length = 0;
    const out = await k.sendDue(db, co, deliver(), new Date(), '12:00');
    expect(out).toMatchObject({ sent: 2, failed: 0, finished: 1 });
    expect(gone.map((g) => g.text)).toEqual(expect.arrayContaining([expect.stringMatching(/^Hello Wanjiru, flour is in\. Reply STOP\.$/)]));
    expect(await state(id)).toMatchObject({ status: 'sent' });
    expect((await sends(id)).every((s) => s.status === 'sent' && s.sentAt !== null)).toBe(true);
    const again = await k.sendDue(db, co, deliver(), new Date(), '12:00');
    expect(again.sent).toBe(0);
    const { customerTimeline } = await import('./timeline');
    expect((await customerTimeline(db, co, p.customerId)).rows.some((r) => r.kind === 'campaign.sent')).toBe(true);
  });

  it('keeps going past a refused number, saying why, and never sends to someone who stopped or took back their agreement after launch', async () => {
    const k = await import('./campaigns');
    const city = `Town${tag()}`;
    const bad = await person({ city });
    const stop = await person({ city });
    const withdraw = await person({ city });
    const fine = await person({ city });
    const id = await make({ audience: { city } });
    await k.launchCampaign(db, co, 'u1', id);
    await db.insert(schema.crmConversations).values({ companyId: co, channel: 'sms', address: stop.phone, customerId: stop.customerId, optedOutAt: new Date() } as never);
    await db.insert(schema.crmConsents).values({ companyId: co, customerId: withdraw.customerId, channel: 'sms', status: 'withdrawn', source: 'in_person', evidence: 'Asked', recordedBy: 'u1' });
    gone.length = 0;
    const out = await k.sendDue(db, co, deliver((a) => a === bad.phone), new Date(), '12:00');
    expect(out).toMatchObject({ sent: 1, failed: 1, skipped: 2, finished: 1 });
    expect(gone.map((g) => g.to)).toEqual([fine.phone]);
    const problems = await k.campaignProblems(db, co, id);
    expect(problems.map((p) => p.reason)).toEqual(expect.arrayContaining(['The provider refused the number.', expect.stringMatching(/stopped, or took back/) as unknown as string]));
    expect(await k.campaignProblems(db, rival, id)).toEqual([]);
  });

  it('sends nothing inside quiet hours, and no more than the company’s pace in one turn', async () => {
    await quiet();
    const k = await import('./campaigns');
    const city = `Town${tag()}`;
    for (let n = 0; n < 5; n += 1) await person({ city });
    const id = await make({ audience: { city } });
    await k.launchCampaign(db, co, 'u1', id);
    await db.insert(schema.crmSettings).values({ companyId: co, quietFrom: '21:00', quietTo: '07:00', broadcastPerMinute: 2, updatedBy: 'u1' }).onConflictDoUpdate({ target: schema.crmSettings.companyId, set: { quietFrom: '21:00', quietTo: '07:00', broadcastPerMinute: 2 } });
    gone.length = 0;
    expect((await k.sendDue(db, co, deliver(), new Date(), '23:30')).sent).toBe(0);
    expect((await sends(id)).every((s) => s.status === 'queued')).toBe(true);
    expect((await k.sendDue(db, co, deliver(), new Date(), '10:00')).sent).toBe(2);
    expect((await k.sendDue(db, co, deliver(), new Date(), '10:01')).sent).toBe(2);
    expect(await state(id)).toMatchObject({ status: 'sending' });
    expect((await k.sendDue(db, co, deliver(), new Date(), '10:02')).sent).toBe(1);
    expect(await state(id)).toMatchObject({ status: 'sent' });
    await db.update(schema.crmSettings).set({ quietFrom: null, quietTo: null, broadcastPerMinute: null }).where(eq(schema.crmSettings.companyId, co));
  });

  it('holds a campaign for a later time and starts it when the time comes; a stuck message is failed, never sent again', async () => {
    await quiet();
    const k = await import('./campaigns');
    const city = `Town${tag()}`;
    await person({ city });
    const id = await make({ audience: { city }, sendOn: '2099-01-01', sendTime: '09:00' });
    await k.launchCampaign(db, co, 'u1', id);
    expect((await state(id))?.status).toBe('scheduled');
    expect((await k.sendDue(db, co, deliver(), new Date(), '12:00')).sent).toBe(0);
    await db.update(schema.crmCampaigns).set({ sendAt: new Date(Date.now() - 1000) }).where(eq(schema.crmCampaigns.id, id));
    expect((await k.sendDue(db, co, deliver(), new Date(), '12:00')).sent).toBe(1);

    const stuck = await make({ audience: { city } });
    await k.launchCampaign(db, co, 'u1', stuck);
    await db.update(schema.crmCampaignSends).set({ status: 'sending' }).where(eq(schema.crmCampaignSends.campaignId, stuck));
    await db.update(schema.crmCampaigns).set({ updatedAt: new Date(Date.now() - 3_600_000) }).where(eq(schema.crmCampaigns.id, stuck));
    gone.length = 0;
    const out = await k.sendDue(db, co, deliver(), new Date(), '12:00');
    expect(out.sent).toBe(0);
    expect(gone).toEqual([]);
    expect((await sends(stuck))[0]).toMatchObject({ status: 'failed', reason: expect.stringMatching(/interrupted/) as unknown });
    expect((await state(stuck))?.status).toBe('sent');
  });

  it('stops a campaign: what has not gone is skipped, what has gone stays, and a finished one cannot be stopped', async () => {
    await quiet();
    const k = await import('./campaigns');
    const city = `Town${tag()}`;
    await person({ city });
    await person({ city });
    const id = await make({ audience: { city } });
    await expect(k.cancelCampaign(db, co, id)).resolves.toBeUndefined();
    expect((await state(id))?.status).toBe('cancelled');
    const other = await make({ audience: { city } });
    await k.launchCampaign(db, co, 'u1', other);
    await k.cancelCampaign(db, co, other);
    expect((await sends(other)).every((s) => s.status === 'skipped')).toBe(true);
    await expect(k.cancelCampaign(db, co, other)).rejects.toThrow(/already finished/);
    await expect(k.cancelCampaign(db, rival, other)).rejects.toThrow(/could not be found/);
    expect((await k.sendDue(db, co, deliver(), new Date(), '12:00')).sent).toBe(0);
  });

  it('checks a WhatsApp campaign uses an approved message of this company only', async () => {
    const k = await import('./campaigns');
    const { readCampaign } = await import('@/lib/crm-campaigns');
    const [acc] = await db.insert(schema.crmMessageTemplates).values({ companyId: co, channel: 'whatsapp', name: `promo_${tag()}`, language: 'en', body: 'Hello {{1}}', status: 'pending' } as never).returning();
    const read = readCampaign({ name: 'wa', channel: 'whatsapp', whatsappTemplateId: acc?.id, whatsappParams: ['{name}'] });
    if (!read.ok) throw new Error(read.error);
    await expect(k.createCampaign(db, co, 'u1', read.value)).rejects.toThrow(/not approved/);
    await db.update(schema.crmMessageTemplates).set({ status: 'approved' }).where(eq(schema.crmMessageTemplates.id, acc?.id ?? ''));
    await expect(k.createCampaign(db, co, 'u1', read.value)).resolves.toBeTruthy();
    await expect(k.createCampaign(db, rival, 'u1', read.value)).rejects.toThrow(/not approved/);
  });

  it('launches through the approval gate: straight away with no workflow, held with one, and back to a draft when it is refused', async () => {
    const k = await import('./campaigns');
    const city = `Town${tag()}`;
    await person({ city });
    const id = await make({ audience: { city } });
    const launched = await k.requestLaunch(db, noGate, co, 'u1', id);
    expect(launched).toEqual({ status: 'launched', audience: 1 });
    const held = await make({ audience: { city } });
    const park = (() => Promise.resolve({ parked: true, requestId: 'r1', message: 'Sent for approval.' })) as never;
    expect(await k.requestLaunch(db, park, co, 'u1', held)).toEqual({ status: 'awaiting_approval', message: 'Sent for approval.' });
    expect((await state(held))?.status).toBe('awaiting_approval');
    await expect(k.cancelCampaign(db, co, held)).rejects.toThrow(/waiting for approval/);
    await k.releaseCampaignHold(db, co, held);
    expect((await state(held))?.status).toBe('draft');
    const approved = await make({ audience: { city } });
    await db.update(schema.crmCampaigns).set({ status: 'awaiting_approval' }).where(and(eq(schema.crmCampaigns.id, approved)));
    await expect(k.launchCampaign(db, co, 'u1', approved)).resolves.toEqual({ audience: 1 });
    const none = await make({ audience: { city: `None${tag()}` } });
    await expect(k.requestLaunch(db, noGate, co, 'u1', none)).rejects.toThrow(/Nobody would receive/);
  });

  it('lists newest first with the counts of each result and pages', async () => {
    const k = await import('./campaigns');
    const { readCampaignFilter } = await import('@/lib/crm-campaigns');
    const t = tag();
    for (let n = 0; n < 32; n += 1) await make({ name: `Page ${t} ${String(n).padStart(2, '0')}` });
    const f = readCampaignFilter({ query: t });
    const first = await k.listCampaigns(db, co, f, null);
    expect(first.rows).toHaveLength(30);
    expect(first.rows[0]?.name).toBe(`Page ${t} 31`);
    expect((await k.listCampaigns(db, co, f, first.next)).rows).toHaveLength(2);
    expect(first.rows[0]).toMatchObject({ queued: 0, sent: 0, failed: 0, skipped: 0, status: 'draft' });
  });

  it('refuses a campaign that the database rules do not allow, whatever the screen sent', async () => {
    await expect(db.insert(schema.crmCampaigns).values({ companyId: co, name: 'x', channel: 'sms', body: ' ', createdBy: 'u' } as never)).rejects.toThrow();
    await expect(db.insert(schema.crmCampaigns).values({ companyId: co, name: 'x', channel: 'email', body: 'Hi', createdBy: 'u' } as never)).rejects.toThrow();
    await expect(db.insert(schema.crmCampaigns).values({ companyId: co, name: 'x', channel: 'whatsapp', createdBy: 'u' } as never)).rejects.toThrow();
  });
});
