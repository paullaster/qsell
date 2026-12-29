import { testCustomerId } from '@/server/testing/order-customer';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, inArray } from 'drizzle-orm';
import { has } from '@/lib/values';
import { settleFinanceBacklog } from '@/server/domains/stock/test-support';
import type * as mod_server_di_container from '@/server/di/container';
import type * as mod_server_db_drizzle_client from '@/server/db/drizzle/client';
import type * as mod_server_db_drizzle_schema from '@/server/db/drizzle/schema';
import type { ItemFacts as ItemFactsType } from './facts';

/**
 * The facts on the item card against a real database: stock by place, what is promised, what is on order, cost and the movements
 * list. Each box answers for one item only and for one company only.
 *   TEST_DATABASE_URL=postgres://... pnpm test
 */
const url = process.env.TEST_DATABASE_URL;
if (has(url)) process.env.DATABASE_URL = url;

describe.skipIf(!has(url))('item card facts (database)', () => {
  let db: typeof mod_server_db_drizzle_client.drizzleDb;
  let schema: typeof mod_server_db_drizzle_schema;
  let c: ReturnType<typeof mod_server_di_container.getContainer>;
  let facts: ItemFactsType;
  let companyId: string;
  let itemTypeId: string;
  let main: string;
  let shed: string;
  let vendorId: string;
  let procurementCategoryId: string;

  const products: string[] = [];
  const newProduct = async (extra: Record<string, unknown> = {}) => {
    const id = `prod_ic_${randomUUID()}`;
    products.push(id);
    await db.insert(schema.products).values({
      id,
      sku: `IC-${randomUUID().slice(0, 8)}`.toUpperCase(),
      stockCode: `ICS-${randomUUID().slice(0, 8)}`.toUpperCase(),
      name: `Card item ${id.slice(-6)}`,
      slug: `ic-${randomUUID()}`,
      itemTypeId,
      price: '100',
      costPrice: '40',
      stockQuantity: 0,
      ...extra,
    });
    return id;
  };
  const post = (productId: string, quantity: number, locationId: string, type: 'receipt' | 'sale_issue' | 'adjustment' = 'receipt', unitCost?: number) =>
    db.transaction((tx) =>
      c.stockLedger.post(tx, {
        companyId,
        productId,
        locationId,
        type,
        quantity,
        ...(unitCost === undefined ? {} : { unitCost }),
        actor: { type: 'job' },
        documentType: 'test',
        documentId: randomUUID(),
        documentLineId: randomUUID(),
      }),
    );

  beforeAll(async () => {
    const mod = await import('@/server/di/container');
    db = (await import('@/server/db/drizzle/client')).drizzleDb;
    schema = await import('@/server/db/drizzle/schema');
    const { ItemFacts } = await import('./facts');
    facts = new ItemFacts(db);
    c = mod.getContainer();
    companyId = (await c.companySettings.ensureSeeded()).id;
    await db.insert(schema.currencies).values({ code: 'KES', name: 'Kenyan Shilling', symbol: 'KSh' }).onConflictDoNothing();
    await c.organizations.ensureDefaultOrgAndBranch(companyId, 'Item Card Co');
    itemTypeId = `it_ic_${randomUUID().slice(0, 8)}`;
    await db.insert(schema.itemTypes).values({ id: itemTypeId, code: Math.floor(Math.random() * 1e9), name: itemTypeId });
    main = (await c.stockLocations.ensureDefault(companyId)).id;
    shed = (await c.stockLocations.create(companyId, { code: `SH${randomUUID().slice(0, 4).toUpperCase()}`, name: 'The shed', kind: 'warehouse' })).id;
    const [v] = await db
      .insert(schema.vendors)
      .values({ companyId, legalName: `Card vendor ${randomUUID().slice(0, 6)}`, email: `v-${randomUUID().slice(0, 6)}@example.test` } as never)
      .returning({ id: schema.vendors.id });
    vendorId = v?.id ?? '';
    const [cat] = await db
      .insert(schema.procurementCategories)
      .values({ companyId, code: `IC${randomUUID().slice(0, 6)}`.toUpperCase(), name: 'Card goods' } as never)
      .returning({ id: schema.procurementCategories.id });
    procurementCategoryId = cat?.id ?? '';
  }, 60_000);

  afterAll(async () => {
    await settleFinanceBacklog(c.finance);
  }, 60_000);

  const order = async (productId: string, quantity: number, over: { received?: number; cancelled?: number; status?: string; unitSize?: string } = {}) => {
    const [po] = await db
      .insert(schema.purchaseOrders)
      .values({
        companyId,
        vendorId,
        categoryId: procurementCategoryId,
        orderDate: '2026-12-01',
        expectedDate: '2026-12-20',
        currency: 'KES',
        status: 'draft' as never,
        number: `PO-IC-${randomUUID().slice(0, 6)}`,
      } as never)
      .returning({ id: schema.purchaseOrders.id });
    const id = po?.id ?? '';
    await db.insert(schema.purchaseOrderLines).values({
      poId: id,
      position: 1,
      productId,
      description: 'Card item',
      quantity: String(quantity),
      unitPrice: '10',
      receivedQuantity: String(over.received ?? 0),
      cancelledQuantity: String(over.cancelled ?? 0),
      unitSize: over.unitSize ?? '1',
    } as never);
    // Released orders are guarded in the database: they cannot be deleted, so these rows stay (each is for an item of its own).
    if ((over.status ?? 'sent') !== 'draft') await db.update(schema.purchaseOrders).set({ status: (over.status ?? 'sent') as never }).where(eq(schema.purchaseOrders.id, id));
    return id;
  };

  it('adds up what an item holds at each place, and says what can be sold', async () => {
    const p = await newProduct();
    await post(p, 10, main);
    await post(p, 4, shed);
    await post(p, -1, main, 'sale_issue');
    const rows = await facts.locations(companyId, p);
    expect(rows.map((r) => [r.code, r.onHand])).toEqual(expect.arrayContaining([[expect.any(String), 9], [expect.any(String), 4]]));
    const head = await facts.header(companyId, p);
    expect(head?.onHand).toBe(13);
    expect(head?.available).toBe(13);
    expect(head?.reserved).toBe(0);
  });

  it('takes what is promised off what is available, and an unsellable place off the sellable total', async () => {
    const p = await newProduct();
    await post(p, 10, main);
    await post(p, 6, shed);
    await db.update(schema.stockBalances).set({ reserved: 3 }).where(eq(schema.stockBalances.productId, p));
    const head = await facts.header(companyId, p);
    expect(head?.reserved).toBe(6);
    expect(head?.available).toBe(10);
    await db.update(schema.stockLocations).set({ isSellable: false }).where(eq(schema.stockLocations.id, shed));
    try {
      const after = await facts.header(companyId, p);
      expect(after?.onHand).toBe(16);
      expect(after?.available).toBe(7);
    } finally {
      await db.update(schema.stockLocations).set({ isSellable: true }).where(eq(schema.stockLocations.id, shed));
    }
  });

  it('knows no item that does not exist, and an item that was deleted', async () => {
    expect(await facts.header(companyId, 'prod_nobody')).toBeNull();
    expect(await facts.cost(companyId, 'prod_nobody')).toBeNull();
    expect(await facts.coverage(companyId, 'prod_nobody')).toBeNull();
    const p = await newProduct();
    await db.update(schema.products).set({ deletedAt: new Date() }).where(eq(schema.products.id, p));
    expect(await facts.header(companyId, p)).toBeNull();
  });

  it('shows another company nothing of this one', async () => {
    const p = await newProduct();
    await post(p, 5, main);
    const other = randomUUID();
    expect(await facts.locations(other, p)).toEqual([]);
    expect(await facts.batches(other, p)).toEqual([]);
    expect(await facts.onOrder(other, p)).toEqual([]);
    expect((await facts.movements(other, p, null)).rows).toEqual([]);
  });

  it('counts what is still to come on open orders only', async () => {
    const p = await newProduct();
    await order(p, 20, { received: 5, cancelled: 3 });
    await order(p, 8, { status: 'draft' });
    await order(p, 8, { status: 'cancelled' });
    await order(p, 8, { status: 'closed' });
    await order(p, 6, { received: 6 });
    const rows = await facts.onOrder(companyId, p);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ ordered: 20, received: 5, cancelled: 3, open: 12, expectedDate: '2026-12-20' });
    expect((await facts.header(companyId, p))?.onOrder).toBe(12);
  });

  it('counts what is still to come in the item’s own unit when the order is in a case', async () => {
    const p = await newProduct();
    // 10 cases of 6, 4 received: 36 pieces still to come.
    await order(p, 10, { received: 4, unitSize: '6' });
    const rows = await facts.onOrder(companyId, p);
    expect(rows[0]).toMatchObject({ ordered: 60, received: 24, open: 36 });
    expect((await facts.header(companyId, p))?.onOrder).toBe(36);
  });

  it('gives the average cost, the last receipt and what the stock is worth', async () => {
    const p = await newProduct({ costPrice: '45.5' });
    expect((await facts.cost(companyId, p))?.lastReceiptCost).toBeNull();
    await post(p, 4, main, 'receipt', 30);
    await post(p, 2, main, 'receipt', 50);
    const cost = await facts.cost(companyId, p);
    expect(cost?.average).toBe(45.5);
    expect(cost?.lastReceiptCost).toBe(50);
    expect(cost?.stockValue).toBe(273);
  });

  it('pages the item ledger newest first with no repeats and no gaps', async () => {
    const p = await newProduct();
    for (let i = 0; i < 7; i += 1) await post(p, 1, main);
    const first = await facts.movements(companyId, p, null, 3);
    const second = await facts.movements(companyId, p, first.nextCursor, 3);
    const third = await facts.movements(companyId, p, second.nextCursor, 3);
    const ids = [...first.rows, ...second.rows, ...third.rows].map((r) => r.id);
    expect(ids).toHaveLength(7);
    expect(new Set(ids).size).toBe(7);
    expect([...ids].sort((a, b) => b - a)).toEqual(ids);
    expect(third.nextCursor).toBeNull();
  });

  it('finds the discounts and price lists that reach the item, and not the ones that do not', async () => {
    const p = await newProduct();
    const other = await newProduct();
    const code = (s: string) => `IC-${s}-${randomUUID().slice(0, 5)}`.toUpperCase();
    const rule = async (name: string, target: Record<string, unknown>, status = 'active') => {
      const [r] = await db
        .insert(schema.discountRules)
        .values({ companyId, code: code(name), name, kind: 'line', status, target, createdBy: 'test', reward: { type: 'percent', value: 5 } } as never)
        .returning({ id: schema.discountRules.id });
      return r?.id ?? '';
    };
    const named = await rule('named', { productIds: [p] });
    const elsewhere = await rule('elsewhere', { productIds: [other] });
    const retired = await rule('retired', { productIds: [p] }, 'retired');
    const cover = await facts.coverage(companyId, p);
    const ids = cover?.discounts.map((d) => d.id) ?? [];
    expect(ids).toContain(named);
    expect(ids).not.toContain(elsewhere);
    expect(ids).not.toContain(retired);
    expect(cover?.discounts.find((d) => d.id === named)?.via).toBe('product');
    await db.delete(schema.discountRules).where(inArray(schema.discountRules.id, [named, elsewhere, retired]));
  });

  describe('the documents that carry the item', () => {
    const stamp = (n: number) => new Date(Date.UTC(2026, 10, 1, 8, 0, n));
    const salesOrder = async (productId: string, quantity: number, at: Date) => {
      const id = `ord_ic_${randomUUID()}`;
      await db.insert(schema.orders).values({ currency: 'KES',
        tradeCustomerId: await testCustomerId(db),
        id,
        orderNumber: `ORD-IC-${randomUUID().slice(0, 6)}`,
        customerName: 'Card customer',
        customerEmail: 'c@example.test',
        customerPhone: '0700000000',
        shippingAddress: { street: 's', city: 'c', countyOrState: 'k', country: 'KE' },
        subtotal: '100',
        tax: '0',
        shippingFee: '0',
        totalAmount: '100',
        paymentMethod: 'cash',
        createdAt: at,
      } as never);
      await db.insert(schema.orderItems).values({ orderId: id, productId, productName: 'Card item', sku: 'X', quantity, unitPrice: '10', totalPrice: String(10 * quantity) } as never);
      return id;
    };
    const quote = async (productId: string, quantity: number, at: Date, forCompany = companyId) => {
      const [card] = await db.insert(schema.customers).values({ companyId: forCompany, number: `QIC-${randomUUID().slice(0, 10)}`, name: 'Quote customer', accountType: 'cash' }).returning();
      const [q] = await db
        .insert(schema.salesQuotes)
        .values({ currency: 'KES', companyId: forCompany, customerId: card?.id ?? null, quoteNumber: `Q-IC-${randomUUID().slice(0, 6)}`, customerName: 'Quote customer', createdAt: at } as never)
        .returning({ id: schema.salesQuotes.id });
      await db.insert(schema.salesQuoteLines).values({ quoteId: q?.id ?? '', productId, lineNumber: 1, description: 'Card item', quantity: String(quantity), unitPrice: '10', unitCost: '5', netAmount: '10', taxAmount: '0', lineAmount: '10', costAmount: '5' } as never);
      return q?.id ?? '';
    };
    const stockDocument = async (productId: string, kind: 'transfer' | 'count', quantity: number, at: Date) => {
      const [d] = await db
        .insert(schema.stockDocuments)
        .values({
          companyId,
          number: `SD-IC-${randomUUID().slice(0, 6)}`,
          kind,
          state: kind === 'count' ? 'counting' : 'draft',
          createdBy: 'test',
          fromLocationId: main,
          ...(kind === 'transfer' ? { toLocationId: shed } : { countMode: 'cycle' }),
          createdAt: at,
        } as never)
        .returning({ id: schema.stockDocuments.id });
      await db.insert(schema.stockDocumentLines).values({ documentId: d?.id ?? '', lineNo: 1, productId, quantity: String(quantity) } as never);
      return d?.id ?? '';
    };

    it('lists orders, quotes, purchase orders, transfers and counts together, newest first, and adds up a document\'s lines', async () => {
      const p = await newProduct();
      const o = await salesOrder(p, 3, stamp(1));
      await db.insert(schema.orderItems).values({ orderId: o, productId: p, productName: 'Card item', sku: 'X', quantity: 2, unitPrice: '10', totalPrice: '20' } as never);
      const q = await quote(p, 4, stamp(2));
      const po = await order(p, 20);
      const t = await stockDocument(p, 'transfer', 6, stamp(4));
      const c = await stockDocument(p, 'count', 7, stamp(5));
      await db.update(schema.purchaseOrders).set({ createdAt: stamp(3) }).where(eq(schema.purchaseOrders.id, po));
      const page = await facts.documents(companyId, p, null);
      expect(page.rows.map((r) => `${r.kind}:${r.id}`)).toEqual([`count:${c}`, `transfer:${t}`, `purchase_order:${po}`, `quote:${q}`, `sales_order:${o}`]);
      expect(page.rows.find((r) => r.kind === 'sales_order')?.quantity).toBe(5);
      expect(page.rows.find((r) => r.kind === 'purchase_order')).toMatchObject({ quantity: 20, status: 'sent' });
      expect(page.nextCursor).toBeNull();
    });

    it('also lists credit notes, deliveries and returns to vendors that carry the item', async () => {
      const p = await newProduct();
      const o = await salesOrder(p, 2, stamp(50));
      const [cn] = await db
        .insert(schema.creditNotes)
        .values({ companyId, module: 'ecommerce', sourceKind: 'order', sourceId: o, sourceRef: 'ORD-REF', creditNoteNo: `CN-IC-${randomUUID().slice(0, 6)}`, originalDocumentKey: `k:${o}`, reasonCode: 'returned_goods', currency: 'KES', totalAmount: '10', issuedBy: 'test', createdAt: stamp(51) } as never)
        .returning({ id: schema.creditNotes.id });
      await db.insert(schema.creditNoteLines).values({ creditNoteId: cn?.id ?? '', productId: p, description: 'Card item', quantity: 3, unitPrice: '10', amount: '30' } as never);
      const [dv] = await db
        .insert(schema.deliveries)
        .values({ companyId, orderId: o, number: `DLV-IC-${randomUUID().slice(0, 6)}`, method: 'own_fleet', branchId: (await db.select({ id: schema.branches.id }).from(schema.branches).limit(1))[0]?.id, destination: {}, createdAt: stamp(52) } as never)
        .returning({ id: schema.deliveries.id });
      await db.insert(schema.deliveryLines).values({ deliveryId: dv?.id ?? '', productId: p, quantity: '4' } as never);
      const [vr] = await db.insert(schema.vendorStockReturns).values({ companyId, vendorId, returnDate: '2026-11-01', reason: 'Damaged', createdAt: stamp(53) } as never).returning({ id: schema.vendorStockReturns.id });
      await db.insert(schema.vendorStockReturnLines).values({ returnId: vr?.id ?? '', productId: p, quantity: '5', unitCost: '4' } as never);
      const page = await facts.documents(companyId, p, null);
      expect(page.rows.map((r) => `${r.kind}:${r.id}`)).toEqual([`vendor_return:${vr?.id ?? ''}`, `delivery:${dv?.id ?? ''}`, `credit_note:${cn?.id ?? ''}`, `sales_order:${o}`]);
      expect(page.rows.map((r) => r.quantity)).toEqual([5, 4, 3, 2]);
      expect(page.rows.find((r) => r.kind === 'credit_note')?.party).toBe('ORD-REF');
      expect((await facts.documents(randomUUID(), p, null)).rows.map((r) => r.kind)).toEqual(['sales_order']);
    });

    it('pages with no repeats and no gaps, even when documents share one instant', async () => {
      const p = await newProduct();
      const same = stamp(30);
      for (let i = 0; i < 4; i += 1) await salesOrder(p, 1, same);
      for (let i = 0; i < 3; i += 1) await quote(p, 1, same);
      await stockDocument(p, 'count', 1, same);
      await stockDocument(p, 'transfer', 1, stamp(31));
      const seen: string[] = [];
      let cursor: string | null = null;
      for (let guard = 0; guard < 10; guard += 1) {
        const page = await facts.documents(companyId, p, cursor, 3);
        seen.push(...page.rows.map((r) => `${r.kind}:${r.id}`));
        cursor = page.nextCursor;
        if (cursor === null) break;
      }
      expect(seen).toHaveLength(9);
      expect(new Set(seen).size).toBe(9);
    });

    it('shows only documents of this item and of this company, and refuses a made-up cursor quietly', async () => {
      const p = await newProduct();
      const other = await newProduct();
      await salesOrder(other, 1, stamp(40));
      await quote(p, 1, stamp(41));
      expect((await facts.documents(companyId, p, null)).rows.map((r) => r.kind)).toEqual(['quote']);
      expect((await facts.documents(randomUUID(), p, null)).rows).toEqual([]);
      expect((await facts.documents(companyId, p, "x'; DROP TABLE orders;--")).rows).toHaveLength(1);
    });
  });
});
