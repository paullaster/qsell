import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { has } from '@/lib/values';
import type * as mod_server_db_drizzle_client from '@/server/db/drizzle/client';
import type * as mod_server_db_drizzle_schema from '@/server/db/drizzle/schema';
import type * as mod_server_di_container from '@/server/di/container';

vi.mock('@/auth', () => ({ auth: () => Promise.resolve(null) }));

/** Leads against a real database: TEST_DATABASE_URL=postgres://... pnpm test */
const url = process.env.TEST_DATABASE_URL;
if (has(url)) process.env.DATABASE_URL = url;

describe.skipIf(!has(url))('CRM leads (database)', () => {
  let db: typeof mod_server_db_drizzle_client.drizzleDb;
  let schema: typeof mod_server_db_drizzle_schema;
  let c: ReturnType<typeof mod_server_di_container.getContainer>;
  let companyId: string;
  let otherCompanyId: string;
  const tag = () => randomUUID().slice(0, 8);
  const phone = () => `+2547${String(Math.floor(10000000 + Math.random() * 89999999))}`;
  const lead = (over: Record<string, unknown> = {}) => ({ name: `Lead ${tag()}`, businessName: null, phone: phone(), email: null, sourceId: null, interest: null, notes: null, ...over });
  const me = { userId: 'user-me', scope: 'own', canSeeAll: false };
  const make = async (d: { name: string; email: string | null; phone: string | null }) => {
    const row = await c.customers.createFromDetails(companyId, d);
    return { id: row.id, name: row.name };
  };

  beforeAll(async () => {
    process.env.DATA_ENCRYPTION_KEY ??= Buffer.alloc(32, 7).toString('base64');
    c = (await import('@/server/di/container')).getContainer();
    db = (await import('@/server/db/drizzle/client')).drizzleDb;
    schema = await import('@/server/db/drizzle/schema');
    companyId = (await c.companySettings.ensureSeeded()).id;
    const [other] = await db.insert(schema.companySettings).values({ legalName: `Other ${tag()}`, tradingName: 'Other', email: 'other@example.test', phone: '+254700000000', streetAddress: 'Test Road', city: 'Nairobi', countyOrState: 'Nairobi', postalCode: '00100' } as never).returning();
    otherCompanyId = other?.id ?? '';
  });
  afterAll(async () => {
    if (otherCompanyId !== '') await db.delete(schema.companySettings).where(eq(schema.companySettings.id, otherCompanyId)).catch(() => undefined);
  });

  it('makes the starting sources once, then they are the company’s own', async () => {
    const { listSources, addSource, updateSource } = await import('./leads');
    const first = await listSources(db, otherCompanyId);
    expect(first.map((s) => s.name)).toContain('Web shop');
    expect((await listSources(db, otherCompanyId)).length).toBe(first.length);
    await expect(addSource(db, otherCompanyId, ' web  SHOP ')).rejects.toThrow(/already a source/);
    const added = await addSource(db, otherCompanyId, 'Trade fair');
    await updateSource(db, otherCompanyId, added.id, { isActive: false });
    expect((await listSources(db, otherCompanyId)).find((s) => s.id === added.id)?.isActive).toBe(false);
    await expect(updateSource(db, companyId, added.id, { name: 'Hijack' })).rejects.toThrow(/could not be found/);
  });

  it('scores a lead by the company’s rules and keeps the reasons; no rules scores 0', async () => {
    const { createLead, addRule, listRules, listSources } = await import('./leads');
    const plain = await createLead(db, otherCompanyId, 'u1', lead(), null);
    expect(plain).toMatchObject({ score: 0, scoreReasons: [] });
    const sources = await listSources(db, otherCompanyId);
    const referral = sources.find((s) => s.name === 'Referral');
    await addRule(db, otherCompanyId, { kind: 'has_phone', sourceId: null, points: 10 });
    await addRule(db, otherCompanyId, { kind: 'source', sourceId: referral?.id ?? '', points: 15 });
    await expect(addRule(db, otherCompanyId, { kind: 'has_phone', sourceId: null, points: 3 })).rejects.toThrow(/already a rule/);
    const scored = await createLead(db, otherCompanyId, 'u1', lead({ sourceId: referral?.id ?? null }), null);
    expect(scored.score).toBe(25);
    expect(scored.scoreReasons).toEqual(['Has a phone number: +10', 'Came from Referral: +15']);
    expect((await listRules(db, otherCompanyId))).toHaveLength(2);
  });

  it('refuses a duplicate phone or email held by a lead or a customer, naming who holds it', async () => {
    const { createLead } = await import('./leads');
    const p = phone();
    await createLead(db, companyId, 'u1', lead({ phone: p, name: 'Holder' }), null);
    await expect(createLead(db, companyId, 'u1', lead({ phone: p }), null)).rejects.toThrow(/lead “Holder” already has this phone number/);
    const email = `held-${tag()}@example.co.ke`;
    await make({ name: 'Card Holder', email, phone: null });
    await expect(createLead(db, companyId, 'u1', lead({ phone: null, email }), null)).rejects.toThrow(/customer “Card Holder” already has this email/);
  });

  it('refuses a source that is not the company’s, and the database refuses a lead nobody can reach', async () => {
    const { createLead, listSources } = await import('./leads');
    const foreign = (await listSources(db, otherCompanyId))[0];
    await expect(createLead(db, companyId, 'u1', lead({ sourceId: foreign?.id ?? randomUUID() }), null)).rejects.toThrow(/could not be found/);
    await expect(db.insert(schema.crmLeads).values({ companyId, name: 'Nobody', createdBy: 'x' })).rejects.toThrow();
  });

  it('shows people their own and unowned leads under the own scope, everyone’s with the wider permission', async () => {
    const { createLead, listLeads } = await import('./leads');
    const { readLeadFilter } = await import('@/lib/crm-leads');
    const t = tag();
    const mine = await createLead(db, companyId, 'user-me', lead({ name: `Own ${t}` }), 'user-me');
    const free = await createLead(db, companyId, 'user-me', lead({ name: `Free ${t}` }), null);
    const theirs = await createLead(db, companyId, 'user-me', lead({ name: `Theirs ${t}` }), 'user-other');
    const f = readLeadFilter({ query: t });
    const narrow = (await listLeads(db, companyId, f, me, null)).rows.map((r) => r.id);
    expect(narrow).toContain(mine.id);
    expect(narrow).toContain(free.id);
    expect(narrow).not.toContain(theirs.id);
    const wide = (await listLeads(db, companyId, f, { ...me, canSeeAll: true }, null)).rows.map((r) => r.id);
    expect(wide).toContain(theirs.id);
    const all = (await listLeads(db, companyId, f, { ...me, scope: 'all' }, null)).rows.map((r) => r.id);
    expect(all).toContain(theirs.id);
  });

  it('pages newest first with a cursor and searches by typed text', async () => {
    const { createLead, listLeads, leadTotals } = await import('./leads');
    const { readLeadFilter } = await import('@/lib/crm-leads');
    const t = tag();
    for (let n = 0; n < 33; n += 1) await createLead(db, companyId, 'u1', lead({ name: `Page ${t} ${String(n).padStart(2, '0')}` }), null);
    const f = readLeadFilter({ query: `Page ${t}` });
    const v = { ...me, canSeeAll: true };
    const first = await listLeads(db, companyId, f, v, null);
    expect(first.rows).toHaveLength(30);
    expect(first.rows[0]?.name).toBe(`Page ${t} 32`);
    expect((await listLeads(db, companyId, f, v, first.next)).rows).toHaveLength(3);
    expect((await leadTotals(db, companyId, f, v)).count).toBe(33);
  });

  it('moves states with a reason where one is needed, and a converted lead is closed to edits', async () => {
    const { createLead, setLeadStatus, updateLead, convertLead } = await import('./leads');
    const l = await createLead(db, companyId, 'u1', lead(), null);
    await expect(setLeadStatus(db, companyId, 'u1', l.id, 'disqualified', ' ')).rejects.toThrow(/Say why/);
    await expect(setLeadStatus(db, companyId, 'u1', l.id, 'converted', null)).rejects.toThrow(/by converting/);
    await setLeadStatus(db, companyId, 'u1', l.id, 'disqualified', 'Wrong town');
    await setLeadStatus(db, companyId, 'u1', l.id, 'new', null);
    const [row] = await db.select().from(schema.crmLeads).where(eq(schema.crmLeads.id, l.id));
    expect(row).toMatchObject({ status: 'new', disqualifiedReason: null });
    await convertLead(db, make, companyId, 'u1', l.id, null);
    await expect(updateLead(db, companyId, 'u1', l.id, lead(), undefined)).rejects.toThrow(/already a customer/);
    await expect(setLeadStatus(db, companyId, 'u1', l.id, 'new', null)).rejects.toThrow(/already a customer/);
  });

  it('tells a second editor to look again', async () => {
    const { createLead, updateLead } = await import('./leads');
    const l = await createLead(db, companyId, 'u1', lead(), null);
    const body = lead({ phone: l.phone });
    await updateLead(db, companyId, 'u1', l.id, body, l.version);
    await expect(updateLead(db, companyId, 'u2', l.id, body, l.version)).rejects.toThrow(/Someone else/);
  });

  it('assigns and releases leads, leaving converted ones alone', async () => {
    const { createLead, assignLeads, convertLead } = await import('./leads');
    const a = await createLead(db, companyId, 'u1', lead(), null);
    const b = await createLead(db, companyId, 'u1', lead(), null);
    await convertLead(db, make, companyId, 'u1', b.id, null);
    expect(await assignLeads(db, companyId, 'u1', [a.id, b.id], 'user-7')).toBe(1);
    const [row] = await db.select().from(schema.crmLeads).where(eq(schema.crmLeads.id, a.id));
    expect(row?.ownerId).toBe('user-7');
    expect(await assignLeads(db, companyId, 'u1', [a.id], null)).toBe(1);
    expect(await assignLeads(db, otherCompanyId, 'u1', [a.id], 'x')).toBe(0);
  });

  it('imports a long list in chunks and reports what it could not take by line', async () => {
    const { importLeads } = await import('./leads');
    const { parseLeadPaste } = await import('@/lib/crm-leads');
    const t = tag();
    // Numbers are new on every run, so a run never meets what an earlier one left behind.
    const base = 30000000 + Math.floor(Math.random() * 25000) * 2000;
    const lines = Array.from({ length: 1200 }, (_, n) => `Bulk ${t} ${String(n)},+2547${String(base + n)},,,Referral,Rice`);
    lines.push(`Twice ${t},+2547${String(base + 5)}`);
    lines.push(`Odd source ${t},+2547${String(base + 1500)},,,Moon`);
    lines.splice(5, 0, 'x');
    const report = parseLeadPaste(lines.join('\n'));
    const started = Date.now();
    const done = await importLeads(db, companyId, 'u1', report.rows, null);
    expect(Date.now() - started).toBeLessThan(120_000);
    expect(report.problems.map((p) => p.line)).toEqual([6]);
    expect(done.added).toBe(1200);
    expect(done.skipped.map((s) => s.error)).toEqual([expect.stringContaining('earlier line') as unknown, expect.stringContaining('Moon') as unknown]);
  });

  it('converts a lead: customer first, then the lead names it by id, the person becomes its main contact, and both timelines say so', async () => {
    const { createLead, convertLead } = await import('./leads');
    const { customerTimeline } = await import('./timeline');
    const email = `conv-${tag()}@example.co.ke`;
    const l = await createLead(db, companyId, 'u1', lead({ name: 'Convert Me', email, businessName: 'Convert Traders' }), null);
    const done = await convertLead(db, make, companyId, 'u1', l.id, null);
    const [row] = await db.select().from(schema.crmLeads).where(eq(schema.crmLeads.id, l.id));
    expect(row).toMatchObject({ status: 'converted', customerId: done.customerId });
    expect(done.customerName).toBe('Convert Traders');
    const [contact] = await db.select().from(schema.crmContacts).where(eq(schema.crmContacts.customerId, done.customerId));
    expect(contact).toMatchObject({ name: 'Convert Me', isMain: true });
    const t = await customerTimeline(db, companyId, done.customerId);
    expect(t.rows.map((r) => r.kind)).toContain('lead.converted');
    await expect(convertLead(db, make, companyId, 'u1', l.id, null)).rejects.toThrow(/already a customer/);
  });

  it('links to an existing customer chosen by id, refuses another company’s, and points at the card that holds a duplicate email', async () => {
    const { createLead, convertLead } = await import('./leads');
    const card = await make({ name: `Existing ${tag()}`, email: null, phone: null });
    const l = await createLead(db, companyId, 'u1', lead(), null);
    expect((await convertLead(db, make, companyId, 'u1', l.id, card.id)).customerId).toBe(card.id);
    const [foreignCard] = await db.insert(schema.customers).values({ companyId: otherCompanyId, number: `F-${tag()}`, name: 'Foreign', accountType: 'cash' }).returning();
    const l2 = await createLead(db, companyId, 'u1', lead(), null);
    await expect(convertLead(db, make, companyId, 'u1', l2.id, foreignCard?.id ?? '')).rejects.toThrow(/could not be found/);
    await expect(convertLead(db, make, companyId, 'u1', l2.id, randomUUID())).rejects.toThrow(/could not be found/);
    const email = `dupe-${tag()}@example.co.ke`;
    const l3 = await createLead(db, companyId, 'u1', lead({ email, phone: null }), null);
    await make({ name: 'Taken', email, phone: null });
    await expect(convertLead(db, make, companyId, 'u1', l3.id, null)).rejects.toThrow(/Choose that customer/);
  });

  it('writes lead changes to the timeline', async () => {
    const { createLead, setLeadStatus } = await import('./leads');
    const l = await createLead(db, companyId, 'u1', lead(), null);
    await setLeadStatus(db, companyId, 'u1', l.id, 'contacted', null);
    const rows = await db.select().from(schema.crmTimelineEvents).where(eq(schema.crmTimelineEvents.subjectId, l.id));
    expect(rows.map((r) => r.kind).sort()).toEqual(['lead.added', 'lead.contacted']);
  });
});
