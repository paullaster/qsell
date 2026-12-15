import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import { emptyCategory } from '@/lib/prequalification';
import { has, required } from '@/lib/values';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import type * as mod_schema from '@/server/db/drizzle/schema';
import type { AppContainer } from '@/server/di/container';

/** Needs a Postgres built from the migrations:  TEST_DATABASE_URL=postgres://... pnpm test */
const url = process.env.TEST_DATABASE_URL;
const NOW = new Date('2026-12-14T10:00:00Z');
const TODAY = '2026-12-14';

describe.skipIf(!has(url))('the vendor portal lists (database)', () => {
  let db: DrizzleDb;
  let schema: typeof mod_schema;
  let c: AppContainer;
  let companyId: string;
  let categoryId: string;
  const ctx = () => ({
    companyId,
    actor: { type: 'user' as const, id: 'staff-1' },
    origin: { surface: 't', action: 'a' },
  });
  const vendor = async () =>
    (
      await c.vendors.createByStaff(
        ctx(),
        {
          legalName: `Lists ${randomUUID().slice(0, 5)}`,
          tradingName: '',
          vendorType: 'company',
          taxId: `LS${randomUUID().slice(0, 8).toUpperCase()}`,
          email: 'l@lists.test',
          phone: '',
          country: '',
          paymentTermDays: '30',
          currency: '',
          approvedExpenseVendor: false,
          notes: '',
        },
        false,
      )
    ).id;
  const rfq = async (
    vendorId: string,
    over: {
      title?: string;
      deadline: string;
      issuedAt?: string;
      status?: 'issued' | 'closed' | 'awarded' | 'cancelled';
      invite?: string;
      decision?: string;
      quote?: 'submitted' | 'draft';
      awardedToMe?: boolean;
    },
  ) => {
    const [r] = await db
      .insert(schema.rfqs)
      .values({
        companyId,
        title: over.title ?? `Request ${randomUUID().slice(0, 4)}`,
        categoryId,
        deadline: new Date(over.deadline),
        issuedAt: new Date(over.issuedAt ?? '2026-12-01T08:00:00Z'),
        currency: 'KES',
        status: over.awardedToMe === true ? 'draft' : (over.status ?? 'issued'),
        number: `RFQ-${randomUUID().slice(0, 5)}`,
      } as never)
      .returning();
    const id = required(r).id;
    await db
      .insert(schema.rfqInvitations)
      .values({
        rfqId: id,
        vendorId,
        status: over.invite ?? 'invited',
        decision: over.decision ?? 'pending',
      } as never);
    if (over.quote !== undefined || over.awardedToMe === true) {
      const [q] = await db.insert(schema.rfqQuotes).values({ rfqId: id, vendorId, version: 1, status: over.awardedToMe === true ? 'draft' : (over.quote ?? 'submitted') } as never).returning();
      if (over.awardedToMe === true) {
        const [line] = await db.insert(schema.rfqLines).values({ rfqId: id, position: 1, description: 'Item', quantity: '1' } as never).returning();
        const [quoteLine] = await db.insert(schema.rfqQuoteLines).values({ quoteId: required(q).id, rfqLineId: required(line).id, unitPrice: '10', quantity: '1' } as never).returning();
        await db.insert(schema.rfqAwards).values({ rfqId: id, rfqLineId: required(line).id, vendorId, quoteLineId: required(quoteLine).id, quantity: '1', unitPrice: '10' } as never);
        await db.update(schema.rfqs).set({ status: over.status ?? 'issued' }).where(eq(schema.rfqs.id, id));
        await db.update(schema.rfqQuotes).set({ status: over.quote ?? 'submitted' }).where(eq(schema.rfqQuotes.id, required(q).id));
      }
    }
    return id;
  };
  const register = (
    v: string,
    view: 'answer' | 'submitted' | 'awarded' | 'closed' | 'all',
    over: {
      sort?: 'newest' | 'closing';
      search?: string;
      before?: { key: string; id: string } | null;
      limit?: number;
    } = {},
  ) =>
    c.rfqPortal.register(v, {
      view,
      sort: over.sort ?? 'newest',
      search: over.search,
      before: over.before,
      now: NOW,
      limit: over.limit,
    });

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    ({ drizzleDb: db } = await import('@/server/db/drizzle/client'));
    schema = await import('@/server/db/drizzle/schema');
    c = (await import('@/server/di/container')).getContainer();
    const [co] = await db
      .insert(schema.companySettings)
      .values({
        legalName: 'VL',
        tradingName: 'VL',
        email: 'vl@vl.test',
        phone: '1',
        streetAddress: 's',
        city: 'c',
        countyOrState: 'x',
        postalCode: '1',
        kraPin: 'P',
      })
      .returning();
    companyId = required(co).id;
    await c.reasonCodes.ensureSystemReasons(companyId);
    categoryId = (
      await c.categories.save(companyId, null, {
        ...emptyCategory(),
        code: `LST_${randomUUID().slice(0, 6).toUpperCase()}`,
        name: 'Lists category',
      })
    ).id;
  });

  it('puts each request in the one view that says what the vendor does about it, and counts every view', async () => {
    const v = await vendor();
    const toAnswer = await rfq(v, { deadline: '2026-12-20T10:00:00Z' });
    const revise = await rfq(v, {
      deadline: '2026-12-21T10:00:00Z',
      quote: 'submitted',
      decision: 'revision_requested',
    });
    const sent = await rfq(v, { deadline: '2026-12-22T10:00:00Z', quote: 'submitted' });
    const won = await rfq(v, {
      deadline: '2026-12-05T10:00:00Z',
      status: 'awarded',
      quote: 'submitted',
      awardedToMe: true,
    });
    const lost = await rfq(v, {
      deadline: '2026-12-05T10:00:00Z',
      status: 'awarded',
      quote: 'submitted',
    });
    const lapsed = await rfq(v, { deadline: '2026-12-01T10:00:00Z' });
    const declined = await rfq(v, { deadline: '2026-12-25T10:00:00Z', invite: 'declined' });
    const cancelled = await rfq(v, { deadline: '2026-12-25T10:00:00Z', status: 'cancelled' });
    const under = await rfq(v, {
      deadline: '2026-12-05T10:00:00Z',
      status: 'closed',
      quote: 'submitted',
    });
    await rfq(await vendor(), { deadline: '2026-12-20T10:00:00Z' });
    const ids = async (view: 'answer' | 'submitted' | 'awarded' | 'closed' | 'all') =>
      (await register(v, view)).rows.map((r) => r.id).sort();
    expect(await ids('answer')).toEqual([toAnswer, revise].sort());
    expect(await ids('submitted')).toEqual([sent, under].sort());
    expect(await ids('awarded')).toEqual([won]);
    expect(await ids('closed')).toEqual([lost, lapsed, declined, cancelled].sort());
    expect((await register(v, 'all')).counts).toEqual({
      answer: 2,
      submitted: 2,
      awarded: 1,
      closed: 4,
      all: 9,
    });
  });

  it('orders newest first or closing soonest first, narrows by search, and pages by keyset in either order', async () => {
    const v = await vendor();
    const a = await rfq(v, {
      title: 'Alpha pumps',
      deadline: '2026-12-30T10:00:00Z',
      issuedAt: '2026-12-02T08:00:00Z',
    });
    const b = await rfq(v, {
      title: 'Beta valves',
      deadline: '2026-12-18T10:00:00Z',
      issuedAt: '2026-12-03T08:00:00Z',
    });
    const d = await rfq(v, {
      title: 'Gamma hoses',
      deadline: '2026-12-24T10:00:00Z',
      issuedAt: '2026-12-04T08:00:00Z',
    });
    expect((await register(v, 'answer')).rows.map((r) => r.id)).toEqual([d, b, a]);
    expect((await register(v, 'answer', { sort: 'closing' })).rows.map((r) => r.id)).toEqual([
      b,
      d,
      a,
    ]);
    expect((await register(v, 'answer', { search: 'valve' })).rows.map((r) => r.id)).toEqual([b]);
    expect((await register(v, 'answer', { search: '100%_none' })).rows).toHaveLength(0);
    for (const sort of ['newest', 'closing'] as const) {
      const one = await register(v, 'answer', { sort, limit: 2 });
      const two = await register(v, 'answer', { sort, limit: 2, before: required(one.next) });
      expect(two.next).toBeNull();
      expect([...one.rows, ...two.rows].map((r) => r.id).sort()).toEqual([a, b, d].sort());
    }
  });

  it('shows the orders to confirm first, counts every view, and narrows by number', async () => {
    const v = await vendor();
    const order = (status: string, number: string) =>
      db
        .insert(schema.purchaseOrders)
        .values({
          companyId,
          vendorId: v,
          categoryId,
          orderDate: TODAY,
          currency: 'KES',
          status,
          sentAt: NOW,
          total: '100.00',
          number,
        } as never)
        .returning();
    const tag = randomUUID().slice(0, 4).toUpperCase();
    await order('sent', `PO-${tag}-1`);
    await order('sent', `PO-${tag}-2`);
    await order('confirmed', `PO-${tag}-3`);
    await order('partially_received', `PO-${tag}-4`);
    await order('invoiced', `PO-${tag}-5`);
    await order('draft', `PO-${tag}-6`);
    const confirm = await c.poPortal.list(v, null, 50, { view: 'confirm' });
    expect(confirm.rows.map((r) => r.number).sort()).toEqual([`PO-${tag}-1`, `PO-${tag}-2`]);
    expect(confirm.counts).toEqual({ confirm: 2, open: 2, all: 5 });
    expect((await c.poPortal.list(v, null, 50, { view: 'open' })).rows).toHaveLength(2);
    expect((await c.poPortal.list(v, null, 50, { view: 'all' })).rows).toHaveLength(5);
    expect(
      (await c.poPortal.list(v, null, 50, { view: 'all', search: `${tag}-4` })).rows.map(
        (r) => r.number,
      ),
    ).toEqual([`PO-${tag}-4`]);
    expect((await c.poPortal.list(await vendor(), null, 50, { view: 'all' })).counts.all).toBe(0);
  });
});
