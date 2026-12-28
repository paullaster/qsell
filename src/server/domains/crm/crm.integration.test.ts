import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { has } from '@/lib/values';
import type * as mod_server_db_drizzle_client from '@/server/db/drizzle/client';
import type * as mod_server_db_drizzle_schema from '@/server/db/drizzle/schema';
import type * as mod_server_di_container from '@/server/di/container';

vi.mock('@/auth', () => ({ auth: () => Promise.resolve(null) }));

/**
 * CRM foundation against a real database: contacts, consent history, the timeline and the settings. Each test makes its own customers.
 *   TEST_DATABASE_URL=postgres://... pnpm test
 */
const url = process.env.TEST_DATABASE_URL;
if (has(url)) process.env.DATABASE_URL = url;

describe.skipIf(!has(url))('CRM foundation (database)', () => {
  let db: typeof mod_server_db_drizzle_client.drizzleDb;
  let schema: typeof mod_server_db_drizzle_schema;
  let c: ReturnType<typeof mod_server_di_container.getContainer>;
  let companyId: string;
  let otherCompanyId: string;
  const created: string[] = [];

  const customer = async (companyOf = companyId): Promise<string> => {
    const tag = randomUUID().slice(0, 10);
    const [row] = await db.insert(schema.customers).values({ companyId: companyOf, number: `CRM-${tag}`, name: `CRM test ${tag}`, accountType: 'cash' }).returning();
    if (row === undefined) throw new Error('no customer');
    created.push(row.id);
    return row.id;
  };
  const input = (customerId: string, over: Record<string, unknown> = {}) => ({ customerId, name: 'Njeri', jobTitle: null, email: null, phone: '+254712345678', preferredChannel: null, notes: null, ...over });

  beforeAll(async () => {
    process.env.DATA_ENCRYPTION_KEY ??= Buffer.alloc(32, 7).toString('base64');
    c = (await import('@/server/di/container')).getContainer();
    db = (await import('@/server/db/drizzle/client')).drizzleDb;
    schema = await import('@/server/db/drizzle/schema');
    companyId = (await c.companySettings.ensureSeeded()).id;
    const [other] = await db.insert(schema.companySettings).values({ legalName: `Other ${randomUUID().slice(0, 6)}`, tradingName: 'Other', email: 'other@example.test', phone: '+254700000000', streetAddress: 'Test Road', city: 'Nairobi', countyOrState: 'Nairobi', postalCode: '00100' } as never).returning();
    otherCompanyId = other?.id ?? '';
  });
  afterAll(async () => {
    if (otherCompanyId !== '') await db.delete(schema.companySettings).where(eq(schema.companySettings.id, otherCompanyId)).catch(() => undefined);
  });

  it('makes the first contact main, and the next one not', async () => {
    const { createContact } = await import('./contacts');
    const cid = await customer();
    const a = await createContact(db, companyId, 'u1', input(cid, { name: 'First' }));
    const b = await createContact(db, companyId, 'u1', input(cid, { name: 'Second', phone: '+254722000111' }));
    expect(a.isMain).toBe(true);
    expect(b.isMain).toBe(false);
  });

  it('moves the main contact in one step and keeps only one', async () => {
    const { createContact, makeMainContact, listContacts } = await import('./contacts');
    const { readContactFilter } = await import('@/lib/crm');
    const cid = await customer();
    await createContact(db, companyId, 'u1', input(cid, { name: 'A' }));
    const b = await createContact(db, companyId, 'u1', input(cid, { name: 'B', phone: '+254722000222' }));
    await makeMainContact(db, companyId, 'u1', b.id);
    const page = await listContacts(db, companyId, readContactFilter({ customerId: cid }), null);
    expect(page.rows.filter((r) => r.isMain).map((r) => r.name)).toEqual(['B']);
  });

  it('the database refuses two main contacts for one customer', async () => {
    const { createContact } = await import('./contacts');
    const cid = await customer();
    await createContact(db, companyId, 'u1', input(cid, { name: 'A' }));
    const b = await createContact(db, companyId, 'u1', input(cid, { name: 'B', phone: '+254722000333' }));
    await expect(db.update(schema.crmContacts).set({ isMain: true }).where(eq(schema.crmContacts.id, b.id))).rejects.toThrow();
  });

  it('stopping the main contact clears main, and a stopped person cannot be made main', async () => {
    const { createContact, setContactActive, makeMainContact } = await import('./contacts');
    const cid = await customer();
    const a = await createContact(db, companyId, 'u1', input(cid));
    await setContactActive(db, companyId, 'u1', a.id, false);
    const [row] = await db.select().from(schema.crmContacts).where(eq(schema.crmContacts.id, a.id));
    expect(row).toMatchObject({ isActive: false, isMain: false });
    await expect(makeMainContact(db, companyId, 'u1', a.id)).rejects.toThrow(/no longer used/);
  });

  it('refuses a customer that is not this company’s, by id, and never looks one up by phone or email', async () => {
    const { createContact } = await import('./contacts');
    const foreign = await customer(otherCompanyId);
    await expect(createContact(db, companyId, 'u1', input(foreign))).rejects.toThrow(/could not be found/);
    await expect(createContact(db, companyId, 'u1', input(randomUUID()))).rejects.toThrow(/could not be found/);
  });

  it('tells a second editor to look again instead of overwriting the first', async () => {
    const { createContact, updateContact } = await import('./contacts');
    const cid = await customer();
    const a = await createContact(db, companyId, 'u1', input(cid));
    const change = { name: 'Njeri W', jobTitle: null, email: null, phone: '+254712345678', preferredChannel: null, notes: null };
    await updateContact(db, companyId, 'u1', a.id, { ...change, expectedVersion: a.version });
    await expect(updateContact(db, companyId, 'u2', a.id, { ...change, name: 'Late', expectedVersion: a.version })).rejects.toThrow(/Someone else/);
  });

  it('does not let one company change another’s contact', async () => {
    const { createContact, updateContact } = await import('./contacts');
    const a = await createContact(db, companyId, 'u1', input(await customer()));
    await expect(updateContact(db, otherCompanyId, 'u9', a.id, { name: 'X', jobTitle: null, email: null, phone: '+254712345678', preferredChannel: null, notes: null, expectedVersion: undefined })).rejects.toThrow(/could not be found/);
  });

  it('a customer with contacts cannot be deleted', async () => {
    const { createContact } = await import('./contacts');
    const cid = await customer();
    await createContact(db, companyId, 'u1', input(cid));
    await expect(db.delete(schema.customers).where(eq(schema.customers.id, cid))).rejects.toThrow();
  });

  it('finds contacts by a typed search and pages newest first with a cursor', async () => {
    const { createContact, listContacts, contactTotals } = await import('./contacts');
    const { readContactFilter } = await import('@/lib/crm');
    const cid = await customer();
    const tag = randomUUID().slice(0, 8);
    for (let n = 0; n < 35; n += 1) await createContact(db, companyId, 'u1', input(cid, { name: `Zed ${tag} ${String(n).padStart(2, '0')}`, phone: `+2547${String(10000000 + n)}` }));
    const f = readContactFilter({ query: `Zed ${tag}`, customerId: cid });
    const first = await listContacts(db, companyId, f, null);
    expect(first.rows).toHaveLength(30);
    expect(first.next).not.toBeNull();
    const second = await listContacts(db, companyId, f, first.next);
    expect(second.rows).toHaveLength(5);
    expect(first.rows[0]?.name).toBe(`Zed ${tag} 34`);
    expect((await contactTotals(db, companyId, f)).count).toBe(35);
  });

  it('keeps consent as a history: latest answer wins, rows cannot be edited or deleted', async () => {
    const { createContact } = await import('./contacts');
    const { recordConsent, consentHistory } = await import('./consents');
    const { currentConsent, mayMessage } = await import('@/lib/crm');
    const cid = await customer();
    const person = await createContact(db, companyId, 'u1', input(cid));
    const granted = await recordConsent(db, companyId, 'u1', { customerId: cid, contactId: person.id, channel: 'whatsapp', status: 'granted', source: 'in_person', evidence: 'Said yes at the till' });
    await recordConsent(db, companyId, 'u2', { customerId: cid, contactId: person.id, channel: 'whatsapp', status: 'withdrawn', source: 'customer_reply', evidence: null });
    const history = await consentHistory(db, companyId, cid);
    expect(history).toHaveLength(2);
    expect(history[0]?.status).toBe('withdrawn');
    expect(mayMessage(currentConsent(history), 'whatsapp')).toBe(false);
    await expect(db.update(schema.crmConsents).set({ status: 'granted' }).where(eq(schema.crmConsents.id, granted.id))).rejects.toMatchObject({ cause: { message: expect.stringMatching(/append-only/) as unknown } });
    await expect(db.delete(schema.crmConsents).where(eq(schema.crmConsents.id, granted.id))).rejects.toMatchObject({ cause: { message: expect.stringMatching(/append-only/) as unknown } });
  });

  it('refuses consent for a contact of a different customer', async () => {
    const { createContact } = await import('./contacts');
    const { recordConsent } = await import('./consents');
    const person = await createContact(db, companyId, 'u1', input(await customer()));
    await expect(recordConsent(db, companyId, 'u1', { customerId: await customer(), contactId: person.id, channel: 'sms', status: 'granted', source: 'form', evidence: 'Form 12' })).rejects.toThrow(/does not belong/);
  });

  it('writes every change to the customer timeline, newest first, and the timeline cannot be edited', async () => {
    const { createContact, setContactActive } = await import('./contacts');
    const { customerTimeline } = await import('./timeline');
    const cid = await customer();
    const a = await createContact(db, companyId, 'user-7', input(cid, { name: 'Timeline Person' }));
    await setContactActive(db, companyId, 'user-7', a.id, false);
    const t = await customerTimeline(db, companyId, cid);
    expect(t.rows.map((r) => r.kind)).toEqual(['contact.stopped', 'contact.added']);
    expect(t.rows[0]).toMatchObject({ actorId: 'user-7', source: 'staff' });
    const oldest = await customerTimeline(db, companyId, cid, { oldestFirst: true });
    expect(oldest.rows[0]?.kind).toBe('contact.added');
    await expect(db.execute(sql`UPDATE crm_timeline_events SET summary = 'x' WHERE customer_id = ${cid}`)).rejects.toMatchObject({ cause: { message: expect.stringMatching(/append-only/) as unknown } });
  });

  it('saves settings with defaults first, a version, and a decision log entry, and refuses a stale save', async () => {
    const { readSettings, saveSettings, DEFAULT_CRM_SETTINGS } = await import('./settings');
    const company = otherCompanyId;
    expect(await readSettings(db, company)).toEqual(DEFAULT_CRM_SETTINGS);
    const saved = await saveSettings(db, c.decisionLog, company, 'admin-1', { recordScope: 'team', quietFrom: '21:00', quietTo: '07:00', idleDealDays: 14, slaPauseCustomer: true, slaPauseHold: true, slaPauseInternal: false, webChatEnabled: false, webChatGreeting: null, broadcastPerMinute: null, quietCustomerDays: null, expectedVersion: 0 });
    expect(saved).toMatchObject({ recordScope: 'team', quietFrom: '21:00', idleDealDays: 14, version: 1, updatedBy: 'admin-1' });
    await expect(saveSettings(db, c.decisionLog, company, 'admin-2', { recordScope: 'all', quietFrom: null, quietTo: null, idleDealDays: null, slaPauseCustomer: true, slaPauseHold: true, slaPauseInternal: false, webChatEnabled: false, webChatGreeting: null, broadcastPerMinute: null, quietCustomerDays: null, expectedVersion: 0 })).rejects.toThrow(/Someone else/);
    const log = await c.decisionLog.timeline('crm_settings', company);
    expect(log.map((l) => l.action)).toContain('crm_settings.changed');
  });

  it('the database refuses half a quiet window and an unknown scope', async () => {
    await expect(db.insert(schema.crmSettings).values({ companyId: otherCompanyId, recordScope: 'own', quietFrom: '21:00', quietTo: null, updatedBy: 'x' })).rejects.toThrow();
    await expect(db.insert(schema.crmSettings).values({ companyId: otherCompanyId, recordScope: 'everyone', updatedBy: 'x' })).rejects.toThrow();
  });
});
