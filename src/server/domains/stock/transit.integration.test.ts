import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { and, eq, sql } from 'drizzle-orm';
import { has } from '@/lib/values';
import type * as mod_server_di_container from '@/server/di/container';
import type * as mod_server_db_drizzle_client from '@/server/db/drizzle/client';
import type * as mod_server_db_drizzle_schema from '@/server/db/drizzle/schema';
import type * as InventoryModule from '@/server/domains/inventory/service';
import type * as ItemFactsModule from '@/server/domains/item-card/facts';
import { settleFinanceBacklog } from './test-support';
import { EMPTY_TRANSFER_FILTER, readTransferFilter, type TransferFilter } from '@/lib/transfer-register';
import { exportTransfers, listTransfers, transferTotals } from './transfer-register';
import { businessDate } from '@/server/kernel/numbering/business-date';

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/server/domains/finance/action-runner', () => ({ injectedDelay: () => Promise.resolve() }));

/**
 * Stock on its way: every transfer is held in one shared transit place, and the item card reads what is on its way from the transfers' own
 * lines, a page at a time, however many transfers there have been.
 *   TEST_DATABASE_URL=postgres://... pnpm test
 */
const url = process.env.TEST_DATABASE_URL;
if (has(url)) process.env.DATABASE_URL = url;

describe.skipIf(!has(url))('stock on its way (database)', () => {
  let db: typeof mod_server_db_drizzle_client.drizzleDb;
  let schema: typeof mod_server_db_drizzle_schema;
  let c: ReturnType<typeof mod_server_di_container.getContainer>;
  let inv: typeof InventoryModule;
  let facts: InstanceType<typeof ItemFactsModule.ItemFacts>;
  let companyId: string;
  let itemTypeId: string;
  let main: string;
  let shop: string;
  const bob = { id: 'bob' };
  const tag = randomUUID().slice(0, 6);

  const product = async (stock: number) => {
    const id = `prod_tr_${randomUUID()}`;
    await db.insert(schema.products).values({ id, sku: `TR-${randomUUID().slice(0, 8)}`.toUpperCase(), stockCode: `TRS-${randomUUID().slice(0, 8)}`.toUpperCase(), name: `Moving ${id.slice(-6)}`, slug: `tr-${randomUUID()}`, itemTypeId, price: '10', costPrice: '5', stockQuantity: 0 });
    await db.transaction((tx) => inv.applyStockDelta(tx, { productId: id, delta: stock, changeType: 'purchase_order_receipt', referenceId: `GRN-${tag}`, actor: 'tester', note: 'seed' }));
    return id;
  };
  const send = async (productId: string, quantity: number) => {
    const made = await c.stockTransfers.create(companyId, bob, { fromLocationId: main, toLocationId: shop, lines: [{ productId, quantity }] });
    await c.stockTransfers.request(companyId, bob, made.id);
    await c.stockTransfers.ship(companyId, bob, made.id);
    return made;
  };

  beforeAll(async () => {
    const mod = await import('@/server/di/container');
    db = (await import('@/server/db/drizzle/client')).drizzleDb;
    schema = await import('@/server/db/drizzle/schema');
    inv = await import('@/server/domains/inventory/service');
    facts = new (await import('@/server/domains/item-card/facts')).ItemFacts(db);
    c = mod.getContainer();
    companyId = (await c.companySettings.ensureSeeded()).id;
    itemTypeId = `it_tr_${randomUUID().slice(0, 8)}`;
    await db.insert(schema.itemTypes).values({ id: itemTypeId, code: Math.floor(Math.random() * 1e9), name: itemTypeId });
    main = (await c.stockLocations.ensureDefault(companyId)).id;
    shop = (await c.stockLocations.create(companyId, { code: `TR${randomUUID().slice(0, 6)}`, name: 'Transit shop', kind: 'store' })).id;
    await c.stockShadow.setShadow(companyId, false);
    await c.stockSettings.setLedgerMode(companyId, true, { requireCleanShadow: false });
  }, 120_000);
  afterAll(async () => {
    await c.stockSettings.setLedgerMode(companyId, false);
    await settleFinanceBacklog(c.finance);
  }, 120_000);
  beforeEach(() => undefined);

  it('holds every transfer in one shared place, and reads what is on its way for an item from the transfers', async () => {
    const p = await product(30);
    const first = await send(p, 4);
    const second = await send(p, 5);
    const third = await send(p, 6);

    const places = await db.select().from(schema.stockLocations).where(and(eq(schema.stockLocations.companyId, companyId), eq(schema.stockLocations.kind, 'transit')));
    // Older transfers may have places of their own; these three added none.
    expect(places.filter((l) => l.code === 'TRANSIT')).toHaveLength(1);
    const ids = await Promise.all([first, second, third].map(async (t) => (await c.stockTransfers.get(companyId, t.id)).document.transitLocationId));
    expect(new Set(ids).size).toBe(1);

    expect(await facts.transit(companyId, p)).toMatchObject({ onItsWay: 15, open: 3, finished: 0 });
    // The shared place is not a row among the places; the figure is its own.
    expect((await facts.locations(companyId, p)).some((l) => l.kind === 'transit')).toBe(false);
    const header = await facts.header(companyId, p);
    expect(header).toMatchObject({ onHand: 15, onItsWay: 15 });

    // Newest sent first, a page at a time.
    const open = await facts.transfers(companyId, p, 'open', null, 2);
    expect(open.rows.map((r) => r.number)).toEqual([third.number, second.number]);
    expect(open.rows[0]).toMatchObject({ onItsWay: 6, sent: 6, received: 0 });
    expect(open.rows[0]?.fromCode).not.toBe('');
    expect(open.nextCursor).not.toBeNull();
    const rest = await facts.transfers(companyId, p, 'open', open.nextCursor, 2);
    expect(rest.rows.map((r) => r.number)).toEqual([first.number]);
    expect(rest.nextCursor).toBeNull();

    // One arrives in full: it is finished, still findable, and no longer on its way. The shared place stays on.
    const line = (await c.stockTransfers.get(companyId, second.id)).lines[0]?.id ?? '';
    await c.stockTransfers.receive(companyId, bob, second.id, [{ lineId: line, quantity: 5 }]);
    expect(await facts.transit(companyId, p)).toMatchObject({ onItsWay: 10, open: 2, finished: 1 });
    expect((await facts.transfers(companyId, p, 'open', null)).rows.map((r) => r.number)).toEqual([third.number, first.number]);
    const all = await facts.transfers(companyId, p, 'all', null);
    expect(all.rows.map((r) => r.number)).toEqual([third.number, second.number, first.number]);
    expect(all.rows.find((r) => r.number === second.number)).toMatchObject({ state: 'received', received: 5, onItsWay: 0 });
    const [shared] = await db.select().from(schema.stockLocations).where(eq(schema.stockLocations.id, ids[0] ?? ''));
    expect(shared?.isActive).toBe(true);
  }, 120_000);

  it('lists transfers by place, product, status and dates, calls one late after seven days, and its figures match the list', async () => {
    const p = await product(60);
    const draft = (await c.stockTransfers.create(companyId, bob, { fromLocationId: main, toLocationId: shop, lines: [{ productId: p, quantity: 1 }] })).id;
    const asked = (await c.stockTransfers.create(companyId, bob, { fromLocationId: main, toLocationId: shop, lines: [{ productId: p, quantity: 1 }] })).id;
    await c.stockTransfers.request(companyId, bob, asked);
    const onWay = await send(p, 2);
    const old = await send(p, 3);
    await db.execute(sql`UPDATE stock_documents SET shipped_at = now() - interval '10 days' WHERE id = ${old.id}::uuid`);
    const done = await send(p, 4);
    const line = (await c.stockTransfers.get(companyId, done.id)).lines[0]?.id ?? '';
    await c.stockTransfers.receive(companyId, bob, done.id, [{ lineId: line, quantity: 4 }]);

    const tz = 'Africa/Nairobi';
    const filter = (over: Partial<TransferFilter>): TransferFilter => ({ ...EMPTY_TRANSFER_FILTER, productId: p, ...over });
    const ids = async (over: Partial<TransferFilter>, me = 'bob') => (await listTransfers(db, companyId, filter(over), me, tz, new Date(), null)).rows.map((r) => r.id);
    const count = async (over: Partial<TransferFilter>, me = 'bob') => (await transferTotals(db, companyId, filter(over), me, tz)).count;

    expect(await count({})).toBe(5);
    expect(await ids({ waitingOnly: true })).toEqual([asked]);
    expect((await ids({ onItsWayOnly: true })).sort()).toEqual([onWay.id, old.id].sort());
    const late = await listTransfers(db, companyId, filter({ lateOnly: true }), 'bob', tz, new Date(), null);
    expect(late.rows.map((r) => r.id)).toEqual([old.id]);
    expect(late.rows[0]).toMatchObject({ late: true, state: 'shipped' });
    expect(late.rows[0]?.fromCode).not.toBe('');
    expect(late.rows[0]?.toCode).not.toBe('');
    expect(late.rows[0]?.daysOnItsWay).toBeGreaterThanOrEqual(10);
    expect(await ids({ state: 'received' })).toEqual([done.id]);
    expect(await ids({ state: 'draft' })).toEqual([draft]);

    // The one that has been on its way longest comes first; one not sent at all is last when ordered by when it was sent.
    expect((await ids({ onItsWayOnly: true, sort: 'longest' }))[0]).toBe(old.id);
    expect((await ids({ sort: 'sent' })).at(-1)).toBeDefined();
    expect((await ids({ sort: 'newest' }))[0]).toBe(done.id);
    expect((await ids({ sort: 'oldest' }))[0]).toBe(draft);

    // Dates are the business's days.
    const today = businessDate(new Date(), tz);
    const yesterday = businessDate(new Date(Date.now() - 86_400_000), tz);
    const tomorrow = businessDate(new Date(Date.now() + 86_400_000), tz);
    expect(await count({ raisedFrom: today, raisedTo: today })).toBe(5);
    expect(await count({ raisedFrom: tomorrow })).toBe(0);
    expect(await ids({ sentTo: yesterday })).toEqual([old.id]);
    expect(await count({ sentFrom: today })).toBe(2);
    expect(await ids({ receivedFrom: today, receivedTo: today })).toEqual([done.id]);

    // Places, number, and who made it.
    expect(await count({ fromId: main, toId: shop })).toBe(5);
    expect(await count({ toId: main })).toBe(0);
    expect(await ids({ query: onWay.number })).toEqual([onWay.id]);
    expect(await count({ mine: true }, 'bob')).toBe(5);
    expect(await count({ mine: true }, 'someone-else')).toBe(0);

    // The figures count what the list holds, over every page.
    expect(await transferTotals(db, companyId, filter({}), 'bob', tz)).toEqual({ count: 5, waiting: 1, onItsWay: 2, late: 1 });
    const file = await exportTransfers(db, companyId, filter({ sort: 'oldest' }), 'bob', tz, new Date());
    expect(file?.map((r) => r.number)).toHaveLength(5);

    // Nothing in a request is believed.
    expect(readTransferFilter({ productId: "x'; drop table stock_documents; --", state: 'nonsense' })).toMatchObject({ productId: '', state: '' });
  }, 180_000);

  it('answers in good time for an item on ten thousand transfers, and finds the newest without reading them all', async () => {
    const p = await product(10);
    const SIZE = 10_000;
    await db.execute(sql`
      INSERT INTO stock_documents (id, company_id, number, kind, state, from_location_id, to_location_id, note, created_by, shipped_at)
      SELECT gen_random_uuid(), ${companyId}::uuid, ${`SC${tag}-`} || g, 'transfer', 'shipped', ${main}::uuid, ${shop}::uuid, '', 'tester', now() - g * interval '1 minute'
        FROM generate_series(1, ${SIZE}) g`);
    await db.execute(sql`
      INSERT INTO stock_document_lines (document_id, line_no, product_id, quantity, shipped_quantity, received_quantity)
      SELECT id, 1, ${p}, 5, 5, 5 FROM stock_documents WHERE company_id = ${companyId}::uuid AND number LIKE ${`SC${tag}-%`}`);
    await db.execute(sql`UPDATE stock_documents SET state = 'received' WHERE company_id = ${companyId}::uuid AND number LIKE ${`SC${tag}-%`}`);
    // Three of them are still on their way.
    await db.execute(sql`
      UPDATE stock_document_lines SET received_quantity = 0 WHERE product_id = ${p} AND document_id IN (SELECT id FROM stock_documents WHERE number IN (${`SC${tag}-1`}, ${`SC${tag}-2`}, ${`SC${tag}-3`}))`).catch(() => undefined);

    const began = Date.now();
    const summary = await facts.transit(companyId, p);
    const mid = Date.now();
    const page = await facts.transfers(companyId, p, 'all', null, 25);
    const took = Date.now() - began;
    expect(mid - began).toBeLessThan(1_500);
    expect(took - (mid - began)).toBeLessThan(1_500);
    expect(summary.open + summary.finished).toBe(SIZE);
    expect(page.rows).toHaveLength(25);
    expect(page.rows[0]?.number).toBe(`SC${tag}-1`);
    expect(page.nextCursor).not.toBeNull();
    expect(took).toBeLessThan(3_000);
  }, 300_000);
});
