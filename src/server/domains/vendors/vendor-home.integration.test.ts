import { randomUUID } from 'node:crypto';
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

describe.skipIf(!has(url))('what is waiting for a vendor (database)', () => {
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
          legalName: `Home ${randomUUID().slice(0, 5)}`,
          tradingName: '',
          vendorType: 'company',
          taxId: `HM${randomUUID().slice(0, 8).toUpperCase()}`,
          email: 'h@home.test',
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
    deadline: string,
    over: {
      status?: 'issued' | 'closed';
      invite?: string;
      decision?: string;
      quote?: 'submitted' | 'draft';
    } = {},
  ) => {
    const [r] = await db
      .insert(schema.rfqs)
      .values({
        companyId,
        title: `Request ${randomUUID().slice(0, 4)}`,
        categoryId,
        deadline: new Date(deadline),
        currency: 'KES',
        status: over.status ?? 'issued',
      } as never)
      .returning();
    await db
      .insert(schema.rfqInvitations)
      .values({
        rfqId: required(r).id,
        vendorId,
        status: over.invite ?? 'invited',
        decision: over.decision ?? 'pending',
      } as never);
    if (over.quote !== undefined)
      await db
        .insert(schema.rfqQuotes)
        .values({ rfqId: required(r).id, vendorId, version: 1, status: over.quote } as never);
    return required(r).id;
  };

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    ({ drizzleDb: db } = await import('@/server/db/drizzle/client'));
    schema = await import('@/server/db/drizzle/schema');
    c = (await import('@/server/di/container')).getContainer();
    const [co] = await db
      .insert(schema.companySettings)
      .values({
        legalName: 'VH',
        tradingName: 'VH',
        email: 'vh@vh.test',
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
        code: `HOME_${randomUUID().slice(0, 6).toUpperCase()}`,
        name: 'Home category',
      })
    ).id;
  });

  it('is empty for a vendor with nothing going on', async () => {
    const v = await vendor();
    const h = await c.vendorHome.summary(companyId, v, NOW, TODAY);
    expect(h).toMatchObject({
      requests: { toAnswer: 0, items: [] },
      orders: { toConfirm: 0 },
      invoices: { needAction: 0, inDraft: 0 },
      documents: { expiring: 0, notAccepted: 0, next: null },
      owed: [],
      lastPayment: null,
    });
  });

  it('lists the requests still open to answer, soonest first, and leaves out the ones that are answered, declined, closed or past', async () => {
    const v = await vendor();
    const soon = await rfq(v, '2026-12-16T10:00:00Z');
    const later = await rfq(v, '2026-12-30T10:00:00Z', { quote: 'draft' });
    await rfq(v, '2026-12-20T10:00:00Z', { quote: 'submitted' });
    await rfq(v, '2026-12-20T10:00:00Z', { invite: 'declined' });
    await rfq(v, '2026-12-20T10:00:00Z', { decision: 'rejected' });
    await rfq(v, '2026-12-20T10:00:00Z', { status: 'closed' });
    await rfq(v, '2026-12-01T10:00:00Z');
    await rfq(await vendor(), '2026-12-17T10:00:00Z');
    const h = await c.vendorHome.summary(companyId, v, NOW, TODAY);
    expect(h.requests.toAnswer).toBe(2);
    expect(h.requests.items.map((r) => r.id)).toEqual([soon, later]);
  });

  it('counts the orders waiting for confirmation, and nobody else’s', async () => {
    const v = await vendor();
    const mine = await db
      .insert(schema.purchaseOrders)
      .values({
        companyId,
        vendorId: v,
        categoryId,
        orderDate: TODAY,
        currency: 'KES',
        status: 'sent',
        sentAt: NOW,
        total: '500.00',
        number: `PO-${randomUUID().slice(0, 5)}`,
      } as never)
      .returning();
    await db
      .insert(schema.purchaseOrders)
      .values({
        companyId,
        vendorId: v,
        categoryId,
        orderDate: TODAY,
        currency: 'KES',
        status: 'confirmed',
      } as never);
    await db
      .insert(schema.purchaseOrders)
      .values({
        companyId,
        vendorId: await vendor(),
        categoryId,
        orderDate: TODAY,
        currency: 'KES',
        status: 'sent',
        sentAt: NOW,
      } as never);
    const h = await c.vendorHome.summary(companyId, v, NOW, TODAY);
    expect(h.orders.toConfirm).toBe(1);
    expect(h.orders.items).toMatchObject([
      { id: required(mine[0]).id, total: '500.00', currency: 'KES' },
    ]);
  });

  it('counts documents about to lapse and documents that were not accepted, and names the first to lapse', async () => {
    const v = await vendor();
    const [t1] = await db
      .insert(schema.vendorDocumentTypes)
      .values({
        companyId,
        code: `H${randomUUID().slice(0, 7).toUpperCase()}`,
        name: 'Tax certificate',
      })
      .returning();
    const [t2] = await db
      .insert(schema.vendorDocumentTypes)
      .values({ companyId, code: `H${randomUUID().slice(0, 7).toUpperCase()}`, name: 'Insurance' })
      .returning();
    const [t3] = await db
      .insert(schema.vendorDocumentTypes)
      .values({ companyId, code: `H${randomUUID().slice(0, 7).toUpperCase()}`, name: 'Permit' })
      .returning();
    const file = async () =>
      required(
        (
          await db
            .insert(schema.vendorFiles)
            .values({
              companyId,
              vendorId: v,
              fileName: 'f.pdf',
              mime: 'application/pdf',
              sizeBytes: 5,
              sha256: randomUUID(),
              data: Buffer.from('%PDF-'),
            })
            .returning()
        )[0],
      ).id;
    await db.insert(schema.vendorDocuments).values([
      {
        vendorId: v,
        documentTypeId: required(t1).id,
        fileId: await file(),
        status: 'valid',
        expiresOn: '2026-12-31',
      },
      {
        vendorId: v,
        documentTypeId: required(t2).id,
        fileId: await file(),
        status: 'valid',
        expiresOn: '2030-01-01',
      },
      { vendorId: v, documentTypeId: required(t3).id, fileId: await file(), status: 'invalid' },
    ]);
    const h = await c.vendorHome.summary(companyId, v, NOW, TODAY);
    expect(h.documents).toEqual({
      expiring: 1,
      notAccepted: 1,
      next: { name: 'Tax certificate', expiresOn: '2026-12-31' },
    });
  });

  it('adds up what is owed per currency from open invoices, with the first due date, and leaves out payments', async () => {
    const v = await vendor();
    const row = (
      amount: string,
      remaining: string,
      type: 'invoice' | 'payment',
      due: string | null,
      currency = 'KES',
    ) => ({
      companyId,
      vendorId: v,
      documentType: type,
      documentNo: `D-${randomUUID().slice(0, 6)}`,
      amount,
      remainingAmount: remaining,
      currency,
      postingDate: '2026-12-01',
      dueDate: due,
    });
    await db
      .insert(schema.vendorLedgerEntries)
      .values([
        row('1000.00', '1000.00', 'invoice', '2026-12-20'),
        row('500.00', '300.00', 'invoice', '2026-12-10'),
        row('-200.00', '-200.00', 'payment', null),
        row('50.00', '50.00', 'invoice', '2026-12-25', 'USD'),
        row('700.00', '0.00', 'invoice', '2026-11-01'),
      ]);
    const h = await c.vendorHome.summary(companyId, v, NOW, TODAY);
    expect(h.owed.sort((a, b) => a.currency.localeCompare(b.currency))).toEqual([
      { currency: 'KES', amount: '1300.00', count: 2, nextDue: '2026-12-10' },
      { currency: 'USD', amount: '50.00', count: 1, nextDue: '2026-12-25' },
    ]);
  });

  it('counts prequalification still to finish and the categories open to apply for', async () => {
    const v = await vendor();
    const before = (await c.vendorHome.summary(companyId, v, NOW, TODAY)).prequal;
    expect(before.toFinish).toBe(0);
    await c.categories.setStatus(companyId, categoryId, 'open');
    const open = (await c.vendorHome.summary(companyId, v, NOW, TODAY)).prequal.open;
    expect(open).toBeGreaterThanOrEqual(1);
    await db
      .insert(schema.prequalEntries)
      .values({ companyId, vendorId: v, categoryId, status: 'revision_requested' } as never);
    const after = (await c.vendorHome.summary(companyId, v, NOW, TODAY)).prequal;
    expect(after.toFinish).toBe(1);
    expect(after.open).toBe(open - 1);
  });
});
