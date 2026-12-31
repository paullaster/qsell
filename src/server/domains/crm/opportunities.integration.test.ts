import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { has } from '@/lib/values';
import type * as mod_server_db_drizzle_client from '@/server/db/drizzle/client';
import type * as mod_server_db_drizzle_schema from '@/server/db/drizzle/schema';
import type * as mod_server_di_container from '@/server/di/container';

vi.mock('@/auth', () => ({ auth: () => Promise.resolve(null) }));

/** Pipelines and deals against a real database: TEST_DATABASE_URL=postgres://... pnpm test */
const url = process.env.TEST_DATABASE_URL;
if (has(url)) process.env.DATABASE_URL = url;

describe.skipIf(!has(url))('CRM pipelines and deals (database)', () => {
  let db: typeof mod_server_db_drizzle_client.drizzleDb;
  let schema: typeof mod_server_db_drizzle_schema;
  let c: ReturnType<typeof mod_server_di_container.getContainer>;
  let companyId: string;
  let otherCompanyId: string;
  const tag = () => randomUUID().slice(0, 8);
  const viewer = { userId: 'user-me', scope: 'all', canSeeAll: true, idleDays: null as number | null };

  const customer = async (company = companyId): Promise<string> => {
    const [row] = await db.insert(schema.customers).values({ companyId: company, number: `OP-${tag()}`, name: `Deal customer ${tag()}`, accountType: 'cash' }).returning();
    if (row === undefined) throw new Error('no customer');
    return row.id;
  };
  const product = async (): Promise<string> => {
    const itemTypeId = `it_op_${tag()}`;
    await db.insert(schema.itemTypes).values({ id: itemTypeId, code: Math.floor(Math.random() * 1e9), name: itemTypeId });
    const id = `prod_${randomUUID()}`;
    await db.insert(schema.products).values({ id, sku: `OP-${tag()}`.toUpperCase(), stockCode: `OPS-${tag()}`.toUpperCase(), name: `Deal tea ${tag()}`, slug: `op-${randomUUID()}`, itemTypeId, price: '100', costPrice: '10', taxRate: '0', isTaxInclusive: true, stockQuantity: 10 });
    return id;
  };
  const input = (customerId: string, over: Record<string, unknown> = {}) => ({ customerId, contactId: null, name: `Deal ${tag()}`, pipelineId: null, ownerTakes: false, expectedValue: null, expectedClose: null, sourceId: null, competitor: null, notes: null, lines: [], ...over }) as never;
  const stageNamed = async (pipelineId: string, name: string) => {
    const { listPipelines } = await import('./pipeline');
    const p = (await listPipelines(db, companyId)).find((x) => x.id === pipelineId);
    const s = p?.stages.find((x) => x.name === name);
    if (s === undefined) throw new Error(`no step ${name}`);
    return s;
  };
  const defaultPipeline = async () => {
    const { listPipelines } = await import('./pipeline');
    const p = (await listPipelines(db, companyId)).find((x) => x.isDefault);
    if (p === undefined) throw new Error('no default pipeline');
    return p;
  };
  /** A quote row and, when asked, an order it became, made directly: quote and order rules are tested with the quotes. */
  const makeQuote = (withOrder: boolean) => async (d: { customerId: string; customerName: string }) => {
    const [q] = await db.insert(schema.salesQuotes).values({ currency: 'KES', companyId, quoteNumber: `QT-${tag()}`, customerName: d.customerName, customerId: d.customerId } as never).returning();
    if (q === undefined) throw new Error('no quote');
    if (withOrder) {
      const orderId = `ord_${randomUUID()}`;
      await db.insert(schema.orders).values({ currency: 'KES', id: orderId, orderNumber: `O-${tag()}`, customerName: d.customerName, customerEmail: 'a@b.co', customerPhone: '+254700000001', shippingAddress: {}, subtotal: '100', tax: '0', shippingFee: '0', totalAmount: '100', paymentMethod: 'cash', companyId, tradeCustomerId: d.customerId } as never);
      await db.update(schema.salesQuotes).set({ convertedOrderId: orderId, status: 'converted' }).where(eq(schema.salesQuotes.id, q.id));
    }
    return { id: q.id, quoteNumber: q.quoteNumber };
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

  it('makes the starting pipeline once, with the closing steps last and no chances of ours', async () => {
    const { listPipelines } = await import('./pipeline');
    const [first, second] = await Promise.all([listPipelines(db, otherCompanyId), listPipelines(db, otherCompanyId)]);
    expect(first).toHaveLength(1);
    expect(second).toHaveLength(1);
    const p = first[0];
    expect(p?.isDefault).toBe(true);
    expect(p?.stages.map((s) => s.kind)).toEqual(['open', 'open', 'open', 'open', 'won', 'lost']);
    expect(p?.stages.every((s) => s.probability === null)).toBe(true);
  });

  it('adds a step before the won step, keeps names unique, moves steps and refuses what would break the pipeline', async () => {
    const { listPipelines, addPipeline, addStage, moveStage, removeStage, setStageProbability, renameStage } = await import('./pipeline');
    await addPipeline(db, otherCompanyId, 'Tenders');
    await expect(addPipeline(db, otherCompanyId, ' tenders ')).rejects.toThrow(/already a pipeline/);
    let p = (await listPipelines(db, otherCompanyId)).find((x) => x.name === 'Tenders');
    expect(p?.stages.map((s) => s.name)).toEqual(['New', 'Won', 'Lost']);
    await addStage(db, otherCompanyId, p?.id ?? '', 'Site visit');
    await expect(addStage(db, otherCompanyId, p?.id ?? '', 'site visit')).rejects.toThrow(/already a step/);
    p = (await listPipelines(db, otherCompanyId)).find((x) => x.name === 'Tenders');
    expect(p?.stages.map((s) => s.name)).toEqual(['New', 'Site visit', 'Won', 'Lost']);
    const visit = p?.stages.find((s) => s.name === 'Site visit');
    await moveStage(db, otherCompanyId, visit?.id ?? '', 'up');
    p = (await listPipelines(db, otherCompanyId)).find((x) => x.name === 'Tenders');
    expect(p?.stages.map((s) => s.name)).toEqual(['Site visit', 'New', 'Won', 'Lost']);
    await setStageProbability(db, otherCompanyId, visit?.id ?? '', 40);
    const won = p?.stages.find((s) => s.kind === 'won');
    await expect(setStageProbability(db, otherCompanyId, won?.id ?? '', 90)).rejects.toThrow(/Only open steps/);
    await expect(removeStage(db, otherCompanyId, won?.id ?? '')).rejects.toThrow(/cannot be removed/);
    await removeStage(db, otherCompanyId, visit?.id ?? '');
    const lastOpen = (await listPipelines(db, otherCompanyId)).find((x) => x.name === 'Tenders')?.stages[0];
    await expect(removeStage(db, otherCompanyId, lastOpen?.id ?? '')).rejects.toThrow(/at least one open step/);
    await expect(renameStage(db, companyId, lastOpen?.id ?? '', 'Hijack')).rejects.toThrow(/could not be found/);
  });

  it('the database refuses a chance on a won step and a second won step', async () => {
    const p = await defaultPipeline();
    const won = p.stages.find((s) => s.kind === 'won');
    await expect(db.update(schema.crmStages).set({ probability: 90 }).where(eq(schema.crmStages.id, won?.id ?? ''))).rejects.toThrow();
    await expect(db.insert(schema.crmStages).values({ companyId, pipelineId: p.id, name: `Second won ${tag()}`, position: 99, kind: 'won' })).rejects.toThrow();
  });

  it('opens a deal in the first open step, keeps its products, and refuses another company’s customer, a stranger’s contact and a unit the product is not sold in', async () => {
    const { createOpportunity, opportunityLines, listOpportunities } = await import('./opportunities');
    const { readOppFilter } = await import('@/lib/crm-opportunities');
    const cid = await customer();
    const prod = await product();
    const id = await createOpportunity(db, companyId, 'u1', input(cid, { name: `Maize ${tag()}`, expectedValue: 5000, lines: [{ productId: prod, unitId: null, quantity: 3 }] }));
    const row = (await listOpportunities(db, companyId, readOppFilter({ query: '', status: '' }), viewer, null)).rows.find((r) => r.id === id);
    expect(row).toMatchObject({ stageName: 'New', status: 'open', expectedValue: 5000, lines: 1 });
    expect((await opportunityLines(db, companyId, id))[0]).toMatchObject({ productId: prod, quantity: 3 });
    await expect(createOpportunity(db, companyId, 'u1', input(await customer(otherCompanyId)))).rejects.toThrow(/customer could not be found/);
    await expect(createOpportunity(db, companyId, 'u1', input(cid, { contactId: randomUUID() }))).rejects.toThrow(/does not belong/);
    const [unit] = await db.insert(schema.unitsOfMeasure).values({ code: `U${tag()}`.toUpperCase(), name: `Odd ${tag()}`, kind: 'count' } as never).returning();
    await expect(createOpportunity(db, companyId, 'u1', input(cid, { lines: [{ productId: prod, unitId: unit?.id ?? null, quantity: 1 }] }))).rejects.toThrow(/not a unit this product/);
    await expect(createOpportunity(db, companyId, 'u1', input(cid, { lines: [{ productId: 'nope', unitId: null, quantity: 1 }] }))).rejects.toThrow(/products could not be found/);
  });

  it('moves between open steps only, and keeps a deal with its customer and pipeline when edited', async () => {
    const { createOpportunity, moveOpportunity, updateOpportunity } = await import('./opportunities');
    const cid = await customer();
    const id = await createOpportunity(db, companyId, 'u1', input(cid));
    const p = await defaultPipeline();
    const quoted = await stageNamed(p.id, 'Quoted');
    await moveOpportunity(db, companyId, 'u1', id, quoted.id);
    const [row] = await db.select().from(schema.crmOpportunities).where(eq(schema.crmOpportunities.id, id));
    expect(row?.stageId).toBe(quoted.id);
    const won = p.stages.find((s) => s.kind === 'won');
    await expect(moveOpportunity(db, companyId, 'u1', id, won?.id ?? '')).rejects.toThrow(/Mark won/);
    await expect(moveOpportunity(db, companyId, 'u1', id, randomUUID())).rejects.toThrow(/not in this deal/);
    await expect(updateOpportunity(db, companyId, 'u1', id, input(await customer()), undefined)).rejects.toThrow(/stays with its customer/);
    await updateOpportunity(db, companyId, 'u1', id, input(cid, { name: 'Renamed' }), row?.version);
    await expect(updateOpportunity(db, companyId, 'u2', id, input(cid, { name: 'Late' }), row?.version)).rejects.toThrow(/Someone else/);
  });

  it('raises one quote from the deal’s products and not a second, and needs products first', async () => {
    const { createOpportunity, raiseQuote } = await import('./opportunities');
    const cid = await customer();
    const empty = await createOpportunity(db, companyId, 'u1', input(cid));
    await expect(raiseQuote(db, makeQuote(false), companyId, 'u1', empty)).rejects.toThrow(/Add the products/);
    const id = await createOpportunity(db, companyId, 'u1', input(cid, { lines: [{ productId: await product(), unitId: null, quantity: 2 }] }));
    const made = await raiseQuote(db, makeQuote(false), companyId, 'u1', id);
    const [row] = await db.select().from(schema.crmOpportunities).where(eq(schema.crmOpportunities.id, id));
    expect(row?.quoteId).toBe(made.quoteId);
    await expect(raiseQuote(db, makeQuote(false), companyId, 'u1', id)).rejects.toThrow(/already has the quote/);
  });

  it('is won only when its quote has become an order, and the database refuses a won deal with no order', async () => {
    const { createOpportunity, raiseQuote, markWon } = await import('./opportunities');
    const cid = await customer();
    const noQuote = await createOpportunity(db, companyId, 'u1', input(cid));
    await expect(markWon(db, companyId, 'u1', noQuote)).rejects.toThrow(/Raise a quote/);
    const lines = [{ productId: await product(), unitId: null, quantity: 1 }];
    const pending = await createOpportunity(db, companyId, 'u1', input(cid, { lines }));
    await raiseQuote(db, makeQuote(false), companyId, 'u1', pending);
    await expect(markWon(db, companyId, 'u1', pending)).rejects.toThrow(/not become an order/);
    const good = await createOpportunity(db, companyId, 'u1', input(cid, { lines: [{ productId: await product(), unitId: null, quantity: 1 }] }));
    await raiseQuote(db, makeQuote(true), companyId, 'u1', good);
    await markWon(db, companyId, 'u1', good);
    const [won] = await db.select().from(schema.crmOpportunities).where(eq(schema.crmOpportunities.id, good));
    expect(won).toMatchObject({ status: 'won' });
    expect(won?.orderId).not.toBeNull();
    expect(won?.closedAt).not.toBeNull();
    await expect(markWon(db, companyId, 'u1', good)).rejects.toThrow(/already closed/);
    await expect(db.update(schema.crmOpportunities).set({ status: 'won', orderId: null }).where(eq(schema.crmOpportunities.id, pending))).rejects.toThrow();
  });

  it('is lost only with one of the company’s active reasons, and a lost deal can be opened again but a won one cannot', async () => {
    const { createOpportunity, markLost, reopenOpportunity, raiseQuote, markWon } = await import('./opportunities');
    const { listLossReasons, addLossReason, setLossReasonActive } = await import('./pipeline');
    const reasons = await listLossReasons(db, companyId);
    expect(reasons.length).toBeGreaterThan(0);
    const cid = await customer();
    const id = await createOpportunity(db, companyId, 'u1', input(cid));
    await expect(markLost(db, companyId, 'u1', id, randomUUID(), null)).rejects.toThrow(/Choose why/);
    const foreign = (await listLossReasons(db, otherCompanyId))[0];
    await expect(markLost(db, companyId, 'u1', id, foreign?.id ?? '', null)).rejects.toThrow(/Choose why/);
    await addLossReason(db, companyId, `Stopped ${tag()}`);
    const stopped = (await listLossReasons(db, companyId)).find((r) => r.name.startsWith('Stopped'));
    await setLossReasonActive(db, companyId, stopped?.id ?? '', false);
    await expect(markLost(db, companyId, 'u1', id, stopped?.id ?? '', null)).rejects.toThrow(/Choose why/);
    await markLost(db, companyId, 'u1', id, reasons[0]?.id ?? '', 'Went elsewhere');
    const [lost] = await db.select().from(schema.crmOpportunities).where(eq(schema.crmOpportunities.id, id));
    expect(lost).toMatchObject({ status: 'lost', lostNote: 'Went elsewhere' });
    await reopenOpportunity(db, companyId, 'u1', id);
    const [again] = await db.select().from(schema.crmOpportunities).where(eq(schema.crmOpportunities.id, id));
    expect(again).toMatchObject({ status: 'open', lossReasonId: null, closedAt: null });
    const wonId = await createOpportunity(db, companyId, 'u1', input(cid, { lines: [{ productId: await product(), unitId: null, quantity: 1 }] }));
    await raiseQuote(db, makeQuote(true), companyId, 'u1', wonId);
    await markWon(db, companyId, 'u1', wonId);
    await expect(reopenOpportunity(db, companyId, 'u1', wonId)).rejects.toThrow(/stays won/);
  });

  it('shows people their own and unowned deals under the own scope, and finds deals by customer name', async () => {
    const { createOpportunity, listOpportunities } = await import('./opportunities');
    const { readOppFilter } = await import('@/lib/crm-opportunities');
    const t = tag();
    const [card] = await db.insert(schema.customers).values({ companyId, number: `OS-${t}`, name: `Findable ${t}`, accountType: 'cash' }).returning();
    const cid = card?.id ?? '';
    const mine = await createOpportunity(db, companyId, 'user-me', input(cid, { ownerTakes: true }));
    const free = await createOpportunity(db, companyId, 'user-me', input(cid));
    const theirs = await createOpportunity(db, companyId, 'user-other', input(cid, { ownerTakes: true }));
    const f = readOppFilter({ query: `Findable ${t}` });
    const narrow = (await listOpportunities(db, companyId, f, { ...viewer, scope: 'own', canSeeAll: false }, null)).rows.map((r) => r.id);
    expect(narrow).toEqual(expect.arrayContaining([mine, free]));
    expect(narrow).not.toContain(theirs);
    const wide = (await listOpportunities(db, companyId, f, viewer, null)).rows.map((r) => r.id);
    expect(wide).toContain(theirs);
  });

  it('forecasts open deals by the month they close, weighting only steps that have a chance', async () => {
    const { createOpportunity, forecast, moveOpportunity } = await import('./opportunities');
    const { setStageProbability } = await import('./pipeline');
    const month = `${String(2040 + Math.floor(Math.random() * 50))}-03`;
    const cid = await customer();
    const a = await createOpportunity(db, companyId, 'u1', input(cid, { expectedValue: 1000, expectedClose: `${month}-10` }));
    await createOpportunity(db, companyId, 'u1', input(cid, { expectedValue: 500, expectedClose: `${month}-20` }));
    await createOpportunity(db, companyId, 'u1', input(cid, { expectedValue: 700 }));
    const p = await defaultPipeline();
    const negotiation = await stageNamed(p.id, 'Negotiation');
    await setStageProbability(db, companyId, negotiation.id, 50);
    await moveOpportunity(db, companyId, 'u1', a, negotiation.id);
    const row = (await forecast(db, companyId, viewer)).find((r) => r.month === month);
    expect(row).toMatchObject({ deals: 2, value: 1500, weighted: 500, unweighted: 500 });
    await setStageProbability(db, companyId, negotiation.id, null);
  });

  it('flags open deals that have not changed for the company’s number of days, and nothing when none is set', async () => {
    const { createOpportunity, listOpportunities, opportunityTotals } = await import('./opportunities');
    const { readOppFilter } = await import('@/lib/crm-opportunities');
    const cid = await customer();
    const id = await createOpportunity(db, companyId, 'u1', input(cid));
    await db.update(schema.crmOpportunities).set({ updatedAt: new Date(Date.now() - 20 * 86_400_000) }).where(eq(schema.crmOpportunities.id, id));
    const f = readOppFilter({ customerId: cid });
    const none = (await listOpportunities(db, companyId, f, viewer, null)).rows.find((r) => r.id === id);
    expect(none?.idle).toBe(false);
    const flagged = (await listOpportunities(db, companyId, f, { ...viewer, idleDays: 14 }, null)).rows.find((r) => r.id === id);
    expect(flagged?.idle).toBe(true);
    const idleOnly = (await listOpportunities(db, companyId, readOppFilter({ idle: true }), { ...viewer, idleDays: 14 }, null)).rows.map((r) => r.id);
    expect(idleOnly).toContain(id);
    expect((await listOpportunities(db, companyId, readOppFilter({ idle: true }), viewer, null)).rows).toHaveLength(0);
    expect((await opportunityTotals(db, companyId, readOppFilter({}), { ...viewer, idleDays: 14 })).idle).toBeGreaterThan(0);
  });

  it('assigns open deals, leaves closed ones, and writes each change to the customer’s timeline', async () => {
    const { createOpportunity, assignOpportunities, markLost } = await import('./opportunities');
    const { listLossReasons } = await import('./pipeline');
    const { customerTimeline } = await import('./timeline');
    const cid = await customer();
    const a = await createOpportunity(db, companyId, 'u1', input(cid));
    const b = await createOpportunity(db, companyId, 'u1', input(cid));
    await markLost(db, companyId, 'u1', b, (await listLossReasons(db, companyId))[0]?.id ?? '', null);
    expect(await assignOpportunities(db, companyId, 'u1', [a, b], 'user-7')).toBe(1);
    expect(await assignOpportunities(db, otherCompanyId, 'u1', [a], 'x')).toBe(0);
    const kinds = (await customerTimeline(db, companyId, cid)).rows.map((r) => r.kind);
    expect(kinds).toEqual(expect.arrayContaining(['opportunity.opened', 'opportunity.lost', 'opportunity.assigned']));
  });

  it('opens a deal for a converted lead, carrying its interest, source and main contact', async () => {
    const { createLead, convertLead } = await import('./leads');
    const { openDealFromLead } = await import('./opportunities');
    const make = async (d: { name: string; email: string | null; phone: string | null }) => {
      const row = await c.customers.createFromDetails(companyId, d);
      return { id: row.id, name: row.name };
    };
    const lead = await createLead(db, companyId, 'u1', { name: `Deal Lead ${tag()}`, businessName: null, phone: `+2547${String(Math.floor(10000000 + Math.random() * 89999999))}`, email: null, sourceId: null, interest: 'Bulk rice', notes: null }, null);
    await expect(openDealFromLead(db, companyId, 'u1', lead.id)).rejects.toThrow(/not a customer yet/);
    const done = await convertLead(db, make, companyId, 'u1', lead.id, null);
    const dealId = await openDealFromLead(db, companyId, 'u1', lead.id);
    const [deal] = await db.select().from(schema.crmOpportunities).where(eq(schema.crmOpportunities.id, dealId));
    expect(deal).toMatchObject({ name: 'Bulk rice', customerId: done.customerId, leadId: lead.id });
    expect(deal?.contactId).not.toBeNull();
  });

  it('lists a deal with its source, so editing the deal shows where it came from and saving keeps it', async () => {
    const { createLead, convertLead, addSource } = await import('./leads');
    const { openDealFromLead, listOpportunities, updateOpportunity } = await import('./opportunities');
    const { readOppFilter } = await import('@/lib/crm-opportunities');
    const make = async (d: { name: string; email: string | null; phone: string | null }) => {
      const row = await c.customers.createFromDetails(companyId, d);
      return { id: row.id, name: row.name };
    };
    // Through the service, which makes the company's starting sources first: a source written straight into the table would stop
    // them from ever being made, and the lead tests that run beside this one use them.
    const source = await addSource(db, companyId, `Chat ${tag()}`);
    const lead = await createLead(db, companyId, 'u1', { name: `Source Lead ${tag()}`, businessName: null, phone: `+2547${String(Math.floor(10000000 + Math.random() * 89999999))}`, email: null, sourceId: source.id, interest: 'Packaging', notes: null }, null);
    await convertLead(db, make, companyId, 'u1', lead.id, null);
    const dealId = await openDealFromLead(db, companyId, 'u1', lead.id);
    const find = async () => (await listOpportunities(db, companyId, readOppFilter({ query: '', status: '' }), viewer, null)).rows.find((r) => r.id === dealId);
    const row = await find();
    expect(row).toMatchObject({ sourceId: source.id, sourceName: source.name });
    await updateOpportunity(db, companyId, 'u1', dealId, input(row?.customerId ?? '', { name: 'Packaging deal', sourceId: row?.sourceId ?? null }), row?.version);
    expect(await find()).toMatchObject({ name: 'Packaging deal', sourceId: source.id, sourceName: source.name });
  });
});
