import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq, like, sql } from 'drizzle-orm';
import { has } from '@/lib/values';
import type * as mod_server_di_container from '@/server/di/container';
import type * as mod_server_db_drizzle_client from '@/server/db/drizzle/client';
import type * as mod_server_db_drizzle_schema from '@/server/db/drizzle/schema';
import type * as InventoryModule from '@/server/domains/inventory/service';
import type * as TransferActions from './transfer-actions';
import { settleFinanceBacklog } from './test-support';

const { requirePermission, canPermission } = vi.hoisted(() => ({ requirePermission: vi.fn(), canPermission: vi.fn() }));
vi.mock('@/server/domains/access-control/guard', async (original) => ({ ...(await original<Record<string, unknown>>()), requirePermission, canPermission }));
vi.mock('@/server/domains/finance/action-runner', () => ({ injectedDelay: () => Promise.resolve() }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

/**
 * A transfer of ten thousand products against a real database: made empty, filled from a pasted list in chunks, paged, searched, changed
 * and emptied in bulk, with every call checked again on the server; and a transfer of a thousand products sent and received as a whole.
 *   TEST_DATABASE_URL=postgres://... pnpm test
 */
const url = process.env.TEST_DATABASE_URL;
if (has(url)) process.env.DATABASE_URL = url;

const SIZE = 10_000;

describe.skipIf(!has(url))('a transfer of ten thousand products (database)', () => {
  let db: typeof mod_server_db_drizzle_client.drizzleDb;
  let schema: typeof mod_server_db_drizzle_schema;
  let c: ReturnType<typeof mod_server_di_container.getContainer>;
  let inv: typeof InventoryModule;
  let a: typeof TransferActions;
  let main: string;
  let shop: string;
  let itemTypeId: string;
  const tag = randomUUID().slice(0, 6).toUpperCase();
  const skus: string[] = [];

  const ok = async <T>(p: Promise<{ ok: true; data: T } | { ok: false; error: string }>): Promise<T> => {
    const r = await p;
    if (!r.ok) throw new Error(r.error);
    return r.data;
  };
  const start = async () => (await ok(a.startStockTransferAction({ fromLocationId: main, toLocationId: shop, note: '' }))).id;

  beforeAll(async () => {
    const mod = await import('@/server/di/container');
    db = (await import('@/server/db/drizzle/client')).drizzleDb;
    schema = await import('@/server/db/drizzle/schema');
    inv = await import('@/server/domains/inventory/service');
    a = await import('./transfer-actions');
    c = mod.getContainer();
    const companyId = (await c.companySettings.ensureSeeded()).id;
    itemTypeId = `it_tl_${randomUUID().slice(0, 8)}`;
    await db.insert(schema.itemTypes).values({ id: itemTypeId, code: Math.floor(Math.random() * 1e9), name: itemTypeId });
    main = (await c.stockLocations.ensureDefault(companyId)).id;
    shop = (await c.stockLocations.create(companyId, { code: `TL${randomUUID().slice(0, 6)}`, name: 'Lines shop', kind: 'store' })).id;
    await c.stockShadow.setShadow(companyId, false);
    await c.stockSettings.setLedgerMode(companyId, true, { requireCleanShadow: false });
    for (let from = 0; from < SIZE; from += 1_000) {
      const rows = Array.from({ length: 1_000 }, (_, i) => {
        const n = from + i;
        const sku = `TL${tag}-${String(n).padStart(5, '0')}`;
        skus.push(sku);
        return { id: `prod_tl_${tag}_${String(n)}`, sku, stockCode: `${sku}S`, name: `Bulk item ${String(n)}`, slug: `tl-${tag}-${String(n)}`, itemTypeId, price: '10', costPrice: '5', stockQuantity: 0 };
      });
      await db.insert(schema.products).values(rows);
    }
  }, 300_000);
  afterAll(async () => {
    // The files share one company and one database. Ten thousand live, zero-stock products would fill the stock reports (500 rows) and
    // the till's product list (5,000) for every file that runs after this one, so they are retired first, before anything that can wait.
    await db.update(schema.products).set({ isActive: false, deletedAt: new Date() }).where(like(schema.products.id, `prod_tl_${tag}_%`));
    await c.stockSettings.setLedgerMode((await c.companySettings.ensureSeeded()).id, false);
    await settleFinanceBacklog(c.finance);
  }, 300_000);
  beforeEach(() => {
    requirePermission.mockResolvedValue('user-a');
    canPermission.mockResolvedValue(true);
  });

  it('is filled from a pasted list in chunks, then paged, searched, changed and emptied in bulk', async () => {
    const id = await start();
    const began = Date.now();
    for (let from = 0; from < SIZE; from += 2_000) {
      const rows = skus.slice(from, from + 2_000).map((code, i) => ({ row: from + i + 1, code, quantity: '3', price: '', unit: '' }));
      const res = await ok(a.importTransferRowsAction(id, rows));
      expect(res.added).toBe(rows.length);
      expect(res.problems).toEqual([]);
    }
    expect(Date.now() - began).toBeLessThan(60_000);

    const first = await ok(a.transferLinesAction(id, { query: '', offset: 0, limit: 50 }));
    expect(first.count).toBe(SIZE);
    expect(Number(first.total)).toBe(SIZE * 3);
    expect(first.rows).toHaveLength(50);
    expect(first.rows[0]).toMatchObject({ no: 1, quantity: '3.000', from: { onHand: 0, available: 0, onOrder: 0 } });
    const last = await ok(a.transferLinesAction(id, { query: '', offset: SIZE - 50, limit: 50 }));
    expect(last.rows.at(-1)?.no).toBe(SIZE);

    const found = await ok(a.transferLinesAction(id, { query: skus[4_321] ?? '', offset: 0, limit: 50 }));
    expect(found.matching).toBe(1);
    expect(found.rows[0]?.productId).toBe(`prod_tl_${tag}_4321`);

    const summary = await ok(a.transferSummaryAction(id));
    expect(summary).toMatchObject({ lines: SIZE, short: SIZE, none: SIZE });

    const changed = await ok(a.changeTransferLinesAction(id, { all: true }, { quantity: '5' }));
    expect(changed.changed).toBe(SIZE);
    expect(Number((await ok(a.transferLinesAction(id, { query: '', offset: 0, limit: 1 }))).total)).toBe(SIZE * 5);

    const gone = await ok(a.removeTransferLinesAction(id, { query: `TL${tag}-00` }));
    expect(gone.removed).toBe(1_000);
    const rest = await ok(a.removeTransferLinesAction(id, { all: true }));
    expect(rest.removed).toBe(SIZE - 1_000);
    expect((await ok(a.transferSummaryAction(id))).lines).toBe(0);
  }, 300_000);

  it('adds a product that is already on the transfer to its line, and says by row what in a pasted list is wrong', async () => {
    const id = await start();
    const res = await ok(a.importTransferRowsAction(id, [
      { row: 1, code: skus[0] ?? '', quantity: '2', price: '', unit: '' },
      { row: 2, code: skus[0] ?? '', quantity: '3', price: '', unit: '' },
      { row: 3, code: 'NO-SUCH-CODE', quantity: '1', price: '', unit: '' },
      { row: 4, code: skus[1] ?? '', quantity: '1.5', price: '', unit: '' },
      { row: 5, code: skus[1] ?? '', quantity: '1', price: '', unit: '' },
    ]));
    // Row 4 asks for half a piece of something counted in whole pieces.
    expect(res.problems.map((p) => p.row)).toEqual([3, 4]);
    expect(res.problems[1]?.message).toMatch(/whole/);
    const page = await ok(a.transferLinesAction(id, { query: '', offset: 0, limit: 50 }));
    expect(page.rows.map((r) => r.quantity)).toEqual(['5.000', '1.000']);
  });

  it('refuses a bad quantity by line, changes nothing then, and refuses any change once the transfer is no longer a draft', async () => {
    const id = await start();
    await ok(a.importTransferRowsAction(id, [{ row: 1, code: skus[2] ?? '', quantity: '1', price: '', unit: '' }]));
    const [line] = (await ok(a.transferLinesAction(id, { query: '', offset: 0, limit: 5 }))).rows;
    const bad = await ok(a.saveTransferLinesAction(id, [{ id: line?.id ?? '', quantity: '-4' }]));
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.problems[0]).toMatchObject({ key: line?.id });
    expect((await ok(a.transferLinesAction(id, { query: '', offset: 0, limit: 5 }))).rows[0]?.quantity).toBe('1.000');
    const stranger = await ok(a.saveTransferLinesAction(id, [{ id: randomUUID(), quantity: '2' }]));
    expect(stranger.ok).toBe(false);

    await db.update(schema.stockDocuments).set({ state: 'cancelled' }).where(eq(schema.stockDocuments.id, id));
    const late = await a.removeTransferLinesAction(id, { all: true });
    expect(late.ok).toBe(false);
  });

  it('takes a quantity in a case or pack the product is kept in, keeps what was written, and never rounds a count away', async () => {
    const id = await start();
    const productId = `prod_tl_${tag}_10`;
    const [box] = await db.select({ id: schema.unitsOfMeasure.id }).from(schema.unitsOfMeasure).where(eq(schema.unitsOfMeasure.code, 'BOX'));
    await db.insert(schema.productUnits).values({ productId, unitId: box?.id ?? '', qtyPerBase: '12' });
    const row = async () => (await ok(a.transferLinesAction(id, { query: '', offset: 0, limit: 5 }))).rows[0];

    const first = await ok(a.importTransferRowsAction(id, [
      { row: 1, code: skus[10] ?? '', quantity: '2', price: '', unit: 'BOX' },
      { row: 2, code: skus[11] ?? '', quantity: '1', price: '', unit: 'CTN' },
    ]));
    expect(first.added).toBe(1);
    expect(first.problems.map((p) => p.row)).toEqual([2]);
    expect(first.problems[0]?.message).toMatch(/not kept in/);
    expect(await row()).toMatchObject({ unit: 'BOX', quantity: '2.000', baseUnit: 'PCS', baseQuantity: '24.000' });
    expect(Number((await row())?.perBase)).toBe(12);

    // The same unit adds up in that unit; another unit brings the line back to the product's own.
    await ok(a.addTransferItemsAction(id, [{ productId, quantity: '1', unit: 'BOX' }]));
    expect(await row()).toMatchObject({ unit: 'BOX', baseQuantity: '36.000' });
    expect(Number((await row())?.quantity)).toBe(3);
    await ok(a.addTransferItemsAction(id, [{ productId, quantity: '5', unit: 'PCS' }]));
    expect(await row()).toMatchObject({ unit: 'PCS', quantity: '41.000', baseQuantity: '41.000' });

    // Half a box is not a whole count of pieces of a box that counts in whole boxes; nothing is saved.
    const line = (await row())?.id ?? '';
    const half = await ok(a.saveTransferLinesAction(id, [{ id: line, quantity: '0.5', unit: 'BOX' }]));
    expect(half.ok).toBe(false);
    if (!half.ok) expect(half.problems[0]?.message).toMatch(/whole/);
    const notKept = await ok(a.saveTransferLinesAction(id, [{ id: line, quantity: '1', unit: 'CTN' }]));
    expect(notKept.ok).toBe(false);
    expect((await row())?.baseQuantity).toBe('41.000');

    // 41 pieces are not a whole number of boxes, so a bulk change to boxes leaves the line alone; 36 are.
    expect((await ok(a.changeTransferLinesAction(id, { all: true }, { unit: 'BOX' }))).changed).toBe(0);
    await ok(a.saveTransferLinesAction(id, [{ id: line, quantity: '36', unit: 'PCS' }]));
    expect((await ok(a.changeTransferLinesAction(id, { all: true }, { unit: 'BOX' }))).changed).toBe(1);
    expect(await row()).toMatchObject({ unit: 'BOX', baseQuantity: '36.000' });
    expect(Number((await row())?.quantity)).toBe(3);
    // A quantity set on all lines is in each line's own unit.
    await ok(a.changeTransferLinesAction(id, { all: true }, { quantity: '5' }));
    expect(await row()).toMatchObject({ unit: 'BOX', baseQuantity: '60.000' });
  });

  it('cannot be asked for with no products, and a company other than the transfer’s sees nothing of it', async () => {
    const id = await start();
    const asked = await a.requestStockTransferAction(id);
    expect(asked.ok).toBe(false);
    if (!asked.ok) expect(asked.error).toMatch(/at least one product/i);
    const none = await a.transferLinesAction(randomUUID(), { query: '', offset: 0, limit: 5 });
    expect(none.ok).toBe(false);
  });

  it('counts what arrived on the lines, a page at a time, then records it and settles what is short as chosen', async () => {
    const id = await start();
    const some = skus.slice(2_000, 2_050);
    for (const sku of some) {
      const p = await db.select({ id: schema.products.id }).from(schema.products).where(eq(schema.products.sku, sku));
      await db.transaction((tx) => inv.applyStockDelta(tx, { productId: p[0]?.id ?? '', delta: 10, changeType: 'purchase_order_receipt', referenceId: `GRN-${tag}`, actor: 'tester', note: 'seed' }));
    }
    await ok(a.importTransferRowsAction(id, some.map((code, i) => ({ row: i + 1, code, quantity: '10', price: '', unit: '' }))));
    // Counting before it has left is refused.
    expect((await a.saveArrivalsAction(id, [{ id: randomUUID(), quantity: '1' }])).ok).toBe(false);
    await ok(a.requestStockTransferAction(id));
    await ok(a.shipStockTransferAction(id, undefined));

    const first = await ok(a.arrivalSummaryAction(id));
    expect(first).toMatchObject({ waiting: 50, short: 0 });
    expect(Number(first.units)).toBe(500);

    const rows = (await ok(a.transferLinesAction(id, { query: '', offset: 0, limit: 5 }))).rows;
    expect(rows[0]?.arriving).toBeNull();
    // Three short, one none, one more than is on its way (refused, nothing saved from that call).
    const bad = await ok(a.saveArrivalsAction(id, [{ id: rows[0]?.id ?? '', quantity: '7' }, { id: rows[1]?.id ?? '', quantity: '11' }]));
    expect(bad.ok).toBe(false);
    expect((await ok(a.transferLinesAction(id, { query: '', offset: 0, limit: 1 }))).rows[0]?.arriving).toBeNull();
    expect((await ok(a.saveArrivalsAction(id, [{ id: rows[0]?.id ?? '', quantity: '7' }, { id: rows[1]?.id ?? '', quantity: '0' }]))).ok).toBe(true);
    // A count equal to what is on its way is the same as none given.
    await ok(a.saveArrivalsAction(id, [{ id: rows[2]?.id ?? '', quantity: '10' }]));
    const counted = await ok(a.arrivalSummaryAction(id));
    expect(counted.short).toBe(2);
    expect(Number(counted.shortUnits)).toBe(13);

    // The short lines can be listed and counted by a pasted list or a scan.
    const shortOnes = await ok(a.transferLinesAction(id, { query: '@short', offset: 0, limit: 50 }));
    expect(shortOnes.matching).toBe(2);
    const pasted = await ok(a.importArrivalsAction(id, [{ row: 1, code: some[3] ?? '', quantity: '9', price: '', unit: '' }, { row: 2, code: 'NOT-ON-IT', quantity: '1', price: '', unit: '' }, { row: 3, code: some[4] ?? '', quantity: '99', price: '', unit: '' }]));
    expect(pasted.counted).toBe(1);
    expect(pasted.problems).toHaveLength(2);
    // All arrived resets the lines found; none sets them to nothing.
    expect((await ok(a.changeArrivalsAction(id, { query: '@short' }, { mode: 'all' }))).changed).toBe(3);
    expect((await ok(a.arrivalSummaryAction(id))).short).toBe(0);
    await ok(a.saveArrivalsAction(id, [{ id: rows[0]?.id ?? '', quantity: '7' }, { id: rows[1]?.id ?? '', quantity: '0' }]));

    // Recording without a reason is refused when something short is to be written off.
    expect((await a.receiveCountedAction(id, 'write_off', '')).ok).toBe(false);
    const done = await ok(a.receiveCountedAction(id, 'leave', ''));
    expect(done).toMatchObject({ state: 'partly_received', short: 2 });
    expect((await ok(a.arrivalSummaryAction(id))).short).toBe(0);
    expect(Number((await ok(a.arrivalSummaryAction(id))).units)).toBe(13);
    const got = await db.execute<{ n: string }>(sql`SELECT coalesce(sum(on_hand), 0)::text AS n FROM stock_balances WHERE location_id = ${shop}::uuid AND product_id IN (SELECT product_id FROM stock_document_lines WHERE document_id = ${id}::uuid)`);
    expect(Number(got[0]?.n)).toBe(487);

    // What is left is counted as none arrived, then written off with a reason.
    expect((await ok(a.changeArrivalsAction(id, { query: '@waiting' }, { mode: 'none' }))).changed).toBe(2);
    const closed = await ok(a.receiveCountedAction(id, 'write_off', 'The van was stopped'));
    expect(closed.state).toBe('closed');
    expect((await ok(a.stockTransferAction(id))).state).toBe('closed');
  }, 300_000);

  it('sends and receives a thousand products as a whole', async () => {
    const id = await start();
    const some = skus.slice(0, 1_000);
    for (const sku of some) {
      const p = await db.select({ id: schema.products.id }).from(schema.products).where(eq(schema.products.sku, sku));
      await db.transaction((tx) => inv.applyStockDelta(tx, { productId: p[0]?.id ?? '', delta: 10, changeType: 'purchase_order_receipt', referenceId: `GRN-${tag}`, actor: 'tester', note: 'seed' }));
    }
    for (let from = 0; from < 1_000; from += 500) await ok(a.importTransferRowsAction(id, some.slice(from, from + 500).map((code, i) => ({ row: from + i + 1, code, quantity: '4', price: '', unit: '' }))));
    expect((await ok(a.transferSummaryAction(id))).short).toBe(0);
    const began = Date.now();
    await ok(a.requestStockTransferAction(id));
    await ok(a.shipStockTransferAction(id, undefined));
    const sent = Date.now();
    await ok(a.receiveStockTransferAction(id, undefined));
    const done = Date.now();
    const d = await ok(a.stockTransferAction(id));
    expect(d.state).toBe('received');
    expect(d.lineCount).toBe(1_000);
    expect(d.lines).toHaveLength(0);
    const onShop = await db.execute<{ n: string }>(sql`SELECT coalesce(sum(on_hand), 0)::text AS n FROM stock_balances WHERE location_id = ${shop}::uuid AND product_id IN (SELECT product_id FROM stock_document_lines WHERE document_id = ${id}::uuid)`);
    expect(Number(onShop[0]?.n)).toBe(4_000);
    expect(sent - began).toBeLessThan(60_000);
    expect(done - sent).toBeLessThan(60_000);
  }, 600_000);
});
