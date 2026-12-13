import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import { has, required } from '@/lib/values';
import { EMPTY_PO_FILTER, readPoFilter, type PoFilter } from '@/lib/po-register';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import type * as mod_schema from '@/server/db/drizzle/schema';
import { buildPoFile } from './po-export';
import { exportPurchaseOrders, listPurchaseOrders, purchaseOrderTotals } from './po-register';

/** Needs a Postgres built from the migrations:  TEST_DATABASE_URL=postgres://... pnpm test */
const url = process.env.TEST_DATABASE_URL;
const TODAY = '2026-06-15';

describe.skipIf(!has(url))('the purchase order register (database)', () => {
  let db: DrizzleDb;
  let schema: typeof mod_schema;
  let companyId: string;
  let otherCompanyId: string;
  let vendorA: string;
  let vendorB: string;
  let category: string;
  const me = randomUUID();
  const f = (over: Partial<PoFilter> = {}): PoFilter => ({ ...EMPTY_PO_FILTER, ...over });

  const company = async (name: string) => {
    const [row] = await db
      .insert(schema.companySettings)
      .values({
        legalName: name,
        tradingName: name,
        email: `${name}@po.test`,
        phone: '1',
        streetAddress: 's',
        city: 'c',
        countyOrState: 'x',
        postalCode: '1',
        kraPin: 'P',
      })
      .returning();
    return required(row).id;
  };
  const vendor = async (cid: string, name: string) => {
    const [row] = await db
      .insert(schema.vendors)
      .values({
        companyId: cid,
        legalName: name,
        tradingName: name,
        email: `${randomUUID().slice(0, 8)}@v.test`,
        status: 'registered',
      } as never)
      .returning();
    return required(row).id;
  };
  const order = async (
    cid: string,
    vendorId: string,
    over: Record<string, unknown> = {},
    qty?: { ordered: number; received: number },
  ) => {
    const { status = 'sent', ...rest } = over;
    const [row] = await db
      .insert(schema.purchaseOrders)
      .values({
        companyId: cid,
        vendorId,
        categoryId: category,
        orderDate: '2026-06-01',
        currency: 'KES',
        subtotal: '100',
        taxTotal: '16',
        total: '116',
        ...rest,
        status: 'draft',
      } as never)
      .returning();
    const po = required(row);
    // Lines can only be written while the order is a draft; it is released after.
    if (qty !== undefined)
      await db
        .insert(schema.purchaseOrderLines)
        .values({
          poId: po.id,
          position: 1,
          description: 'Item',
          quantity: String(qty.ordered),
          unit: 'each',
          unitPrice: '10',
          lineTotal: '100',
          receivedQuantity: String(qty.received),
        } as never);
    if (status !== 'draft')
      await db
        .update(schema.purchaseOrders)
        .set({ status: status as never })
        .where(eq(schema.purchaseOrders.id, po.id));
    return po.id;
  };

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    ({ drizzleDb: db } = await import('@/server/db/drizzle/client'));
    schema = await import('@/server/db/drizzle/schema');
    companyId = await company(`PoReg${randomUUID().slice(0, 6)}`);
    otherCompanyId = await company(`PoOther${randomUUID().slice(0, 6)}`);
    vendorA = await vendor(companyId, 'Alpha Supplies Ltd');
    vendorB = await vendor(companyId, 'Baraka Traders');
    const [cat] = await db
      .insert(schema.procurementCategories)
      .values({
        companyId,
        code: `C${randomUUID().slice(0, 5).toUpperCase()}`,
        name: 'General',
      } as never)
      .returning();
    category = required(cat).id;
    await order(
      companyId,
      vendorA,
      { number: 'PO-R1', total: '116', createdAt: new Date('2026-06-01T08:00:00Z') },
      { ordered: 10, received: 5 },
    );
    await order(
      companyId,
      vendorA,
      {
        number: 'PO-R2',
        total: '5000',
        subtotal: '4310.34',
        taxTotal: '689.66',
        status: 'received',
        expectedDate: '2026-05-01',
        createdAt: new Date('2026-06-02T08:00:00Z'),
      },
      { ordered: 10, received: 10 },
    );
    await order(companyId, vendorB, {
      number: 'PO-R3',
      total: '900',
      expectedDate: '2026-06-10',
      status: 'confirmed',
      createdAt: new Date('2026-06-03T08:00:00Z'),
    });
    await order(companyId, vendorB, {
      number: 'PO-R4',
      total: '70',
      currency: 'USD',
      status: 'pending_approval',
      createdBy: me,
      createdAt: new Date('2026-06-04T08:00:00Z'),
    });
    await order(companyId, vendorB, {
      status: 'draft',
      total: '10',
      createdAt: new Date('2026-06-05T08:00:00Z'),
    });
    await order(otherCompanyId, await vendor(otherCompanyId, 'Alpha Rival'), {
      number: 'PO-OTHER',
      total: '999999',
    });
  });

  const numbers = async (filter: PoFilter, cursor: string | null = null) =>
    (await listPurchaseOrders(db, companyId, filter, me, TODAY, cursor)).rows.map((r) => r.number);

  it("lists the company's orders newest first and never another company's", async () => {
    const all = await numbers(f());
    expect(all).toEqual([null, 'PO-R4', 'PO-R3', 'PO-R2', 'PO-R1']);
    expect(all).not.toContain('PO-OTHER');
  });

  it('reads how much has come in and which orders are late', async () => {
    const page = await listPurchaseOrders(db, companyId, f({ sort: 'oldest' }), me, TODAY, null);
    const byNumber = Object.fromEntries(page.rows.map((r) => [r.number, r]));
    expect(byNumber['PO-R1']?.receivedPercent).toBe(50);
    expect(byNumber['PO-R2']?.receivedPercent).toBe(100);
    expect(byNumber['PO-R2']?.late).toBe(false);
    expect(byNumber['PO-R3']?.late).toBe(true);
  });

  it('narrows by search, status, vendor, currency, dates and amounts', async () => {
    expect(await numbers(f({ query: 'alpha' }))).toEqual(['PO-R2', 'PO-R1']);
    expect(await numbers(f({ query: 'po-r3' }))).toEqual(['PO-R3']);
    expect(await numbers(f({ status: 'received' }))).toEqual(['PO-R2']);
    expect(await numbers(f({ vendorId: vendorB, sort: 'oldest' }))).toEqual([
      'PO-R3',
      'PO-R4',
      null,
    ]);
    expect(await numbers(f({ currency: 'USD' }))).toEqual(['PO-R4']);
    expect(await numbers(f({ orderFrom: '2026-06-01', orderTo: '2026-06-01' }))).toHaveLength(5);
    expect(await numbers(f({ minTotal: '500', maxTotal: '1000' }))).toEqual(['PO-R3']);
    expect(await numbers(f({ lateOnly: true }))).toEqual(['PO-R3']);
    expect(await numbers(f({ mine: true }))).toEqual(['PO-R4']);
    expect(await numbers(f({ openOnly: true, vendorId: vendorA }))).toEqual(['PO-R1']);
  });

  it('treats typed search text as text, not as a pattern or a command', async () => {
    expect(await numbers(f({ query: '%' }))).toEqual([]);
    expect(await numbers(f({ query: "x'; DROP TABLE purchase_orders; --" }))).toEqual([]);
    expect(await numbers(readPoFilter({ status: "sent' OR '1'='1" }))).toHaveLength(5);
  });

  it('sorts by value and by vendor, and keeps its place across pages', async () => {
    expect(await numbers(f({ sort: 'largest' }))).toEqual([
      'PO-R2',
      'PO-R3',
      'PO-R1',
      'PO-R4',
      null,
    ]);
    expect(await numbers(f({ sort: 'vendor', vendorId: vendorA }))).toHaveLength(2);
    const seen: (string | null)[] = [];
    let cursor: string | null = null;
    // Pages of the whole list in a sort: no order twice, none missed.
    for (let n = 0; n < 5; n += 1) {
      const page: Awaited<ReturnType<typeof listPurchaseOrders>> = await listPurchaseOrders(
        db,
        companyId,
        f({ sort: 'smallest' }),
        me,
        TODAY,
        cursor,
      );
      seen.push(...page.rows.map((r) => r.number));
      if (page.next === null) break;
      cursor = page.next;
    }
    expect(seen).toEqual([null, 'PO-R4', 'PO-R1', 'PO-R3', 'PO-R2']);
  });

  it('starts from the top when the cursor is not ours', async () => {
    expect(await numbers(f(), 'not-a-cursor')).toEqual([null, 'PO-R4', 'PO-R3', 'PO-R2', 'PO-R1']);
  });

  it('adds up what the list matches, one line for each currency', async () => {
    const t = await purchaseOrderTotals(db, companyId, f(), me, TODAY);
    expect(t.count).toBe(5);
    expect(t.byCurrency.map((c) => c.currency)).toEqual(['KES', 'USD']);
    expect(t.byCurrency[0]?.total).toBeCloseTo(116 + 5000 + 900 + 10, 2);
    expect(t.late).toBe(1);
    expect(t.waitingForApproval).toBe(1);
    expect(
      (await purchaseOrderTotals(db, companyId, f({ vendorId: vendorA }), me, TODAY)).count,
    ).toBe(2);
  });

  it('makes the files from the same rows, in all three formats', async () => {
    const rows = await exportPurchaseOrders(db, companyId, f({ vendorId: vendorA }), me, TODAY);
    expect(rows).toHaveLength(2);
    const now = new Date('2026-06-15T09:00:00Z');
    const input = {
      company: 'Test Co',
      filter: f({ vendorId: vendorA }),
      names: { vendor: 'Alpha Supplies Ltd' },
      now,
      timeZone: 'Africa/Nairobi',
      printedAt: '15 Jun 2026',
    };
    const csv = await buildPoFile(rows ?? [], 'csv', input);
    const text = csv.content.toString('utf8');
    expect(csv.fileName).toMatch(/^test-co_purchase-orders_20260615-120000\.csv$/);
    expect(text).toContain('PO-R1');
    expect(text).toContain('Alpha Supplies Ltd');
    expect(text).not.toContain('PO-R3');
    expect((await buildPoFile(rows ?? [], 'xlsx', input)).content.subarray(0, 2).toString()).toBe(
      'PK',
    );
    expect((await buildPoFile(rows ?? [], 'pdf', input)).content.subarray(0, 4).toString()).toBe(
      '%PDF',
    );
  });
});
