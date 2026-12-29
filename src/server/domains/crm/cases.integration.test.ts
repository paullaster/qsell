import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { has } from '@/lib/values';
import type * as mod_server_db_drizzle_client from '@/server/db/drizzle/client';
import type * as mod_server_db_drizzle_schema from '@/server/db/drizzle/schema';
import type * as mod_server_di_container from '@/server/di/container';

vi.mock('@/auth', () => ({ auth: () => Promise.resolve(null) }));

/** Cases against a real database: TEST_DATABASE_URL=postgres://... pnpm test */
const url = process.env.TEST_DATABASE_URL;
if (has(url)) process.env.DATABASE_URL = url;

describe.skipIf(!has(url))('CRM cases (database)', () => {
  let db: typeof mod_server_db_drizzle_client.drizzleDb;
  let schema: typeof mod_server_db_drizzle_schema;
  let c: ReturnType<typeof mod_server_di_container.getContainer>;
  let companyId: string;
  let otherCompanyId: string;
  const tag = () => randomUUID().slice(0, 8);
  const viewer = { userId: 'user-me', scope: 'all', canSeeAll: true };

  const customer = async (company = companyId): Promise<string> => {
    const [row] = await db.insert(schema.customers).values({ companyId: company, number: `CS-${tag()}`, name: `Case customer ${tag()}`, accountType: 'cash' }).returning();
    if (row === undefined) throw new Error('no customer');
    return row.id;
  };
  const assignNumber = async (tx: unknown, caseId: string) => (await c.numbering.assign('crm_case', { companyId, date: '2026-12-28', document: { kind: 'crm_case', id: caseId } }, tx as never)).number;
  const setup = async () => {
    const { listCaseTypes, listPriorities, listQueues, listResolutionCodes } = await import('./case-setup');
    const [types, priorities, queues, resolutions] = await Promise.all([listCaseTypes(db, companyId), listPriorities(db, companyId), listQueues(db, companyId), listResolutionCodes(db, companyId)]);
    return { type: types[0]?.id ?? '', priority: priorities.find((p) => p.name === 'High')?.id ?? '', queue: queues[0]?.id ?? '', resolution: resolutions[0]?.id ?? '' };
  };
  const input = (customerId: string, typeId: string, over: Record<string, unknown> = {}) => ({ customerId, contactId: null, subject: `Case ${tag()}`, description: null, typeId, priorityId: null, queueId: null, channel: 'phone', orderId: null, productId: null, takeIt: false, ...over }) as never;
  const open = async (over: Record<string, unknown> = {}, customerId?: string) => {
    const { createCase } = await import('./cases');
    const s = await setup();
    return await createCase(db, assignNumber, companyId, 'u1', input(customerId ?? (await customer()), s.type, over));
  };
  const order = async (customerId: string): Promise<string> => {
    const id = `ord_${randomUUID()}`;
    await db.insert(schema.orders).values({ currency: 'KES', id, orderNumber: `O-${tag()}`, customerName: 'x', customerEmail: 'a@b.co', customerPhone: '+254700000001', shippingAddress: {}, subtotal: '100', tax: '0', shippingFee: '0', totalAmount: '100', paymentMethod: 'cash', tradeCustomerId: customerId } as never);
    return id;
  };

  beforeAll(async () => {
    process.env.DATA_ENCRYPTION_KEY ??= Buffer.alloc(32, 7).toString('base64');
    c = (await import('@/server/di/container')).getContainer();
    db = (await import('@/server/db/drizzle/client')).drizzleDb;
    schema = await import('@/server/db/drizzle/schema');
    companyId = (await c.companySettings.ensureSeeded()).id;
    // The company's currency is chosen once with the books; a document made here takes it (rule 29).
    await db.insert(schema.financeSettings).values({ companyId, baseCurrency: 'KES' }).onConflictDoNothing();
    const [other] = await db.insert(schema.companySettings).values({ legalName: `Other ${tag()}`, tradingName: 'Other', email: 'other@example.test', phone: '+254700000000', streetAddress: 'Test Road', city: 'Nairobi', countyOrState: 'Nairobi', postalCode: '00100' } as never).returning();
    otherCompanyId = other?.id ?? '';
  });
  afterAll(async () => {
    if (otherCompanyId !== '') await db.delete(schema.companySettings).where(eq(schema.companySettings.id, otherCompanyId)).catch(() => undefined);
  });

  it('makes the starting lists once and the usual priority and queue are the defaults', async () => {
    const { listCaseTypes, listPriorities, listQueues, listResolutionCodes } = await import('./case-setup');
    const [a, b] = await Promise.all([listPriorities(db, otherCompanyId), listPriorities(db, otherCompanyId)]);
    expect(a.map((p) => p.name)).toEqual(['Low', 'Normal', 'High']);
    expect(b).toHaveLength(3);
    expect(a.find((p) => p.isDefault)?.name).toBe('Normal');
    expect((await listQueues(db, otherCompanyId))[0]).toMatchObject({ name: 'General', isDefault: true });
    expect((await listCaseTypes(db, otherCompanyId)).map((t) => t.name)).toContain('Damaged goods');
    expect((await listResolutionCodes(db, otherCompanyId)).map((t) => t.name)).toContain('Answered');
  });

  it('keeps one usual priority and queue, refuses to stop using them and refuses a duplicate name', async () => {
    const { addPriority, makeDefaultPriority, setPriorityActive, listPriorities, addQueue, listQueues, makeDefaultQueue, setQueueActive } = await import('./case-setup');
    await addPriority(db, otherCompanyId, 'Urgent', 9);
    await expect(addPriority(db, otherCompanyId, 'urgent', 8)).rejects.toThrow(/already a priority/);
    await expect(addPriority(db, otherCompanyId, 'Odd', 0)).rejects.toThrow(/whole number from 1 to 99/);
    const normal = (await listPriorities(db, otherCompanyId)).find((p) => p.isDefault);
    await expect(setPriorityActive(db, otherCompanyId, normal?.id ?? '', false)).rejects.toThrow(/Make another the default/);
    const urgent = (await listPriorities(db, otherCompanyId)).find((p) => p.name === 'Urgent');
    await makeDefaultPriority(db, otherCompanyId, urgent?.id ?? '');
    expect((await listPriorities(db, otherCompanyId)).filter((p) => p.isDefault)).toHaveLength(1);
    await addQueue(db, otherCompanyId, 'Deliveries');
    const general = (await listQueues(db, otherCompanyId)).find((q) => q.isDefault);
    await expect(setQueueActive(db, otherCompanyId, general?.id ?? '', false)).rejects.toThrow(/Make another the default/);
    const deliveries = (await listQueues(db, otherCompanyId)).find((q) => q.name === 'Deliveries');
    await makeDefaultQueue(db, otherCompanyId, deliveries?.id ?? '');
    await expect(db.update(schema.crmQueues).set({ isDefault: true }).where(eq(schema.crmQueues.id, general?.id ?? ''))).rejects.toThrow();
  });

  it('opens a case with a number, the usual priority and queue, and refuses another company’s customer, someone else’s order and an unknown product', async () => {
    const { listCases } = await import('./cases');
    const { readCaseFilter } = await import('@/lib/crm-cases');
    const opened = await open({ subject: `Findable ${tag()}` });
    expect(opened.number).toMatch(/^CAS-/);
    const row = (await listCases(db, companyId, readCaseFilter({ query: opened.number }), viewer, null)).rows[0];
    expect(row).toMatchObject({ status: 'new', priorityName: 'Normal', queueName: 'General', ownerId: null });
    const s = await setup();
    const { createCase } = await import('./cases');
    await expect(createCase(db, assignNumber, companyId, 'u1', input(await customer(otherCompanyId), s.type))).rejects.toThrow(/customer could not be found/);
    const mine = await customer();
    const theirs = await customer();
    await expect(createCase(db, assignNumber, companyId, 'u1', input(mine, s.type, { orderId: await order(theirs) }))).rejects.toThrow(/not this customer/);
    await expect(createCase(db, assignNumber, companyId, 'u1', input(mine, s.type, { productId: 'nope' }))).rejects.toThrow(/product could not be found/);
    await expect(createCase(db, assignNumber, companyId, 'u1', input(mine, randomUUID()))).rejects.toThrow(/not in use/);
  });

  it('gives two cases opened together two different numbers', async () => {
    const [a, b] = await Promise.all([open(), open()]);
    expect(a.number).not.toBe(b.number);
  });

  it('opens a case already taken when asked, and a queue with named people only lets those people take it', async () => {
    const { listQueues, addQueueMember, addQueue } = await import('./case-setup');
    const { createCase, assignCases } = await import('./cases');
    const taken = await open({ takeIt: true });
    const [row] = await db.select().from(schema.crmCases).where(eq(schema.crmCases.id, taken.id));
    expect(row).toMatchObject({ status: 'open', ownerId: 'u1' });
    await addQueue(db, companyId, `Accounts ${tag()}`);
    const q = (await listQueues(db, companyId)).find((x) => x.name.startsWith('Accounts'));
    await addQueueMember(db, companyId, q?.id ?? '', 'user-accounts');
    const s = await setup();
    const made = await createCase(db, assignNumber, companyId, 'u1', input(await customer(), s.type, { queueId: q?.id }));
    expect(await assignCases(db, companyId, 'u1', [made.id], 'user-stranger')).toBe(0);
    expect(await assignCases(db, companyId, 'u1', [made.id], 'user-accounts')).toBe(1);
    await expect(createCase(db, assignNumber, companyId, 'u1', input(await customer(), s.type, { queueId: q?.id, takeIt: true }))).rejects.toThrow(/worked by named people/);
  });

  it('follows the allowed moves, needs a reason to hold and a resolution to resolve, and counts each time it is opened again', async () => {
    const { changeCaseStatus } = await import('./cases');
    const s = await setup();
    const a = await open();
    await expect(changeCaseStatus(db, companyId, 'u1', a.id, { to: 'closed', reason: null, resolutionCodeId: null, resolutionNote: null })).rejects.toThrow(/cannot move to closed/);
    await expect(changeCaseStatus(db, companyId, 'u1', a.id, { to: 'resolved', reason: null, resolutionCodeId: randomUUID(), resolutionNote: null })).rejects.toThrow(/Choose how/);
    await changeCaseStatus(db, companyId, 'u1', a.id, { to: 'on_hold', reason: 'Waiting for stock', resolutionCodeId: null, resolutionNote: null });
    let [row] = await db.select().from(schema.crmCases).where(eq(schema.crmCases.id, a.id));
    expect(row).toMatchObject({ status: 'on_hold', holdReason: 'Waiting for stock' });
    await changeCaseStatus(db, companyId, 'u1', a.id, { to: 'resolved', reason: null, resolutionCodeId: s.resolution, resolutionNote: 'Sent the right bags' });
    [row] = await db.select().from(schema.crmCases).where(eq(schema.crmCases.id, a.id));
    expect(row).toMatchObject({ status: 'resolved', holdReason: null, resolutionCodeId: s.resolution });
    expect(row?.resolvedAt).not.toBeNull();
    await changeCaseStatus(db, companyId, 'u1', a.id, { to: 'closed', reason: null, resolutionCodeId: null, resolutionNote: null });
    await changeCaseStatus(db, companyId, 'u1', a.id, { to: 'open', reason: null, resolutionCodeId: null, resolutionNote: null });
    [row] = await db.select().from(schema.crmCases).where(eq(schema.crmCases.id, a.id));
    expect(row).toMatchObject({ status: 'open', resolutionCodeId: null, reopenedCount: 1 });
    expect(row?.closedAt).toBeNull();
  });

  it('the database refuses a resolved case with no resolution, a hold with no reason and a closed case with no time', async () => {
    const a = await open();
    await expect(db.update(schema.crmCases).set({ status: 'resolved' }).where(eq(schema.crmCases.id, a.id))).rejects.toThrow();
    await expect(db.update(schema.crmCases).set({ status: 'on_hold' }).where(eq(schema.crmCases.id, a.id))).rejects.toThrow();
    await expect(db.update(schema.crmCases).set({ status: 'closed', resolutionCodeId: (await setup()).resolution }).where(eq(schema.crmCases.id, a.id))).rejects.toThrow();
  });

  it('keeps what was said, puts a case back to work when the customer replies, and refuses notes on a closed case', async () => {
    const { addCaseNote, changeCaseStatus, caseDetail } = await import('./cases');
    const s = await setup();
    const a = await open();
    await changeCaseStatus(db, companyId, 'u1', a.id, { to: 'waiting_customer', reason: null, resolutionCodeId: null, resolutionNote: null });
    await addCaseNote(db, companyId, 'u1', a.id, { direction: 'internal', channel: null, body: 'Rang the driver' });
    let [row] = await db.select().from(schema.crmCases).where(eq(schema.crmCases.id, a.id));
    expect(row?.status).toBe('waiting_customer');
    await addCaseNote(db, companyId, 'u1', a.id, { direction: 'in', channel: 'whatsapp', body: 'Still no delivery' });
    [row] = await db.select().from(schema.crmCases).where(eq(schema.crmCases.id, a.id));
    expect(row?.status).toBe('open');
    const detail = await caseDetail(db, companyId, a.id);
    expect(detail.notes.map((n) => n.body)).toEqual(['Still no delivery', 'Rang the driver']);
    const [note] = detail.notes;
    await expect(db.update(schema.crmCaseNotes).set({ body: 'changed' }).where(eq(schema.crmCaseNotes.id, note?.id ?? ''))).rejects.toMatchObject({ cause: { message: expect.stringMatching(/append-only/) as unknown } });
    await changeCaseStatus(db, companyId, 'u1', a.id, { to: 'resolved', reason: null, resolutionCodeId: s.resolution, resolutionNote: null });
    await changeCaseStatus(db, companyId, 'u1', a.id, { to: 'closed', reason: null, resolutionCodeId: null, resolutionNote: null });
    await expect(addCaseNote(db, companyId, 'u1', a.id, { direction: 'internal', channel: null, body: 'late' })).rejects.toThrow(/closed/);
  });

  it('hands a case to another queue and keeps the owner only when they work there', async () => {
    const { transferCase, assignCases } = await import('./cases');
    const { addQueue, addQueueMember, listQueues } = await import('./case-setup');
    const t = tag();
    await addQueue(db, companyId, `Transfers ${t}`);
    const q = (await listQueues(db, companyId)).find((x) => x.name === `Transfers ${t}`);
    await addQueueMember(db, companyId, q?.id ?? '', 'user-other');
    const a = await open();
    await assignCases(db, companyId, 'u1', [a.id], 'user-me');
    await transferCase(db, companyId, 'u1', a.id, q?.id ?? '');
    const [row] = await db.select().from(schema.crmCases).where(eq(schema.crmCases.id, a.id));
    expect(row).toMatchObject({ queueId: q?.id, ownerId: null });
    await expect(transferCase(db, companyId, 'u1', a.id, randomUUID())).rejects.toThrow(/not in use/);
  });

  it('ties a return request and a credit note on the case’s own order, and refuses ones from another order or company', async () => {
    const { linkCaseDocument, caseDetail } = await import('./cases');
    const cid = await customer();
    const orderId = await order(cid);
    const otherOrder = await order(cid);
    const a = await open({ orderId }, cid);
    const [ret] = await db.insert(schema.returnRequests).values({ companyId, orderId, requestedBy: 'u1', lines: [{ productId: 'p', quantity: 1 }], reasonCode: 'damaged', origin: 'staff' }).returning();
    const [elsewhere] = await db.insert(schema.returnRequests).values({ companyId, orderId: otherOrder, requestedBy: 'u1', lines: [{ productId: 'p', quantity: 1 }], reasonCode: 'damaged', origin: 'staff' }).returning();
    expect((await caseDetail(db, companyId, a.id)).linkable.map((l) => l.refId)).toEqual([ret?.id]);
    await linkCaseDocument(db, companyId, 'u1', a.id, 'return_request', ret?.id ?? '');
    await linkCaseDocument(db, companyId, 'u1', a.id, 'return_request', ret?.id ?? '');
    await expect(linkCaseDocument(db, companyId, 'u1', a.id, 'return_request', elsewhere?.id ?? '')).rejects.toThrow(/not on this case/);
    await expect(linkCaseDocument(db, companyId, 'u1', a.id, 'credit_note', randomUUID())).rejects.toThrow(/not on this case/);
    const detail = await caseDetail(db, companyId, a.id);
    expect(detail.links).toHaveLength(1);
    expect(detail.linkable).toHaveLength(0);
    const noOrder = await open();
    await expect(linkCaseDocument(db, companyId, 'u1', noOrder.id, 'return_request', ret?.id ?? '')).rejects.toThrow(/Name the order/);
  });

  it('shows people their own and unowned cases under the own scope, finds by customer name, and writes to the customer’s timeline', async () => {
    const { listCases } = await import('./cases');
    const { assignCases } = await import('./cases');
    const { readCaseFilter } = await import('@/lib/crm-cases');
    const { customerTimeline } = await import('./timeline');
    const t = tag();
    const [card] = await db.insert(schema.customers).values({ companyId, number: `CF-${t}`, name: `Findable ${t}`, accountType: 'cash' }).returning();
    const cid = card?.id ?? '';
    const mine = await open({}, cid);
    const free = await open({}, cid);
    const theirs = await open({}, cid);
    await assignCases(db, companyId, 'u1', [mine.id], 'user-me');
    await assignCases(db, companyId, 'u1', [theirs.id], 'user-other');
    const f = readCaseFilter({ query: `Findable ${t}` });
    const narrow = (await listCases(db, companyId, f, { userId: 'user-me', scope: 'own', canSeeAll: false }, null)).rows.map((r) => r.id);
    expect(narrow).toEqual(expect.arrayContaining([mine.id, free.id]));
    expect(narrow).not.toContain(theirs.id);
    expect((await listCases(db, companyId, f, viewer, null)).rows.map((r) => r.id)).toContain(theirs.id);
    expect((await customerTimeline(db, companyId, cid)).rows.map((r) => r.kind)).toEqual(expect.arrayContaining(['case.opened', 'case.assigned']));
  });

  it('pages newest first and orders by urgency', async () => {
    const { listCases, createCase } = await import('./cases');
    const { readCaseFilter } = await import('@/lib/crm-cases');
    const s = await setup();
    const cid = await customer();
    for (let n = 0; n < 32; n += 1) await createCase(db, assignNumber, companyId, 'u1', input(cid, s.type, { subject: `Page case ${String(n).padStart(2, '0')}` }));
    await createCase(db, assignNumber, companyId, 'u1', input(cid, s.type, { subject: 'Most urgent', priorityId: s.priority }));
    const f = readCaseFilter({ customerId: cid });
    const first = await listCases(db, companyId, f, viewer, null);
    expect(first.rows).toHaveLength(30);
    expect(first.rows[0]?.subject).toBe('Most urgent');
    expect((await listCases(db, companyId, f, viewer, first.next)).rows).toHaveLength(3);
    const urgent = await listCases(db, companyId, readCaseFilter({ customerId: cid, sort: 'urgent' }), viewer, null);
    expect(urgent.rows[0]?.subject).toBe('Most urgent');
    expect(urgent.next).not.toBeNull();
  });
});
