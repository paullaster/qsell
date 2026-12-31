import { booksStart } from '@/server/testing/books-start';
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { has, required } from '@/lib/values';
import { emptyCategory } from '@/lib/prequalification';
import { IMPORT_CHUNK, inChunks, type ImportRow } from '@/lib/line-import';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import type * as mod_schema from '@/server/db/drizzle/schema';
import type { AppContainer } from '@/server/di/container';
import type { FinanceContext } from '@/server/domains/finance/errors';
import { RequisitionLinesService } from './requisition-lines-service';

/** Needs a Postgres built from the migrations:  TEST_DATABASE_URL=postgres://... pnpm test */
const url = process.env.TEST_DATABASE_URL;
const PRODUCTS = 1_000;
const ROWS = 10_000;

describe.skipIf(!has(url))('requisition lines at 10,000 (database)', () => {
  let db: DrizzleDb;
  let schema: typeof mod_schema;
  let c: AppContainer;
  let companyId: string;
  let svc: RequisitionLinesService;
  let categoryId: string;
  let unitCode = '';
  const run = randomUUID().slice(0, 6).toUpperCase();
  const ctx = (id: string): FinanceContext => ({
    companyId,
    actor: { type: 'user', id },
    origin: { surface: 'test', action: 'run' },
  });
  const header = (over: Record<string, string> = {}) => ({
    title: 'Quarter stock-up',
    purpose: 'A big one',
    categoryId,
    currency: 'KES',
    neededBy: '',
    branchId: '',
    ...over,
  });
  const draft = async (who = 'asker') =>
    (await c.requisitions.saveHeader(ctx(who), null, header())).id;
  const codeOf = async (p: Promise<unknown>) => {
    try {
      await p;
      return 'OK';
    } catch (e) {
      return (e as { code?: string }).code ?? `OTHER:${(e as Error).message}`;
    }
  };
  const rows = (n: number): ImportRow[] =>
    Array.from({ length: n }, (_, i) => ({
      row: i + 1,
      code: `RQL-${run}-${String(i % PRODUCTS)}`,
      quantity: String((i % 9) + 1),
      price: '',
      unit: '',
    }));

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    ({ drizzleDb: db } = await import('@/server/db/drizzle/client'));
    schema = await import('@/server/db/drizzle/schema');
    const { getContainer } = await import('@/server/di/container');
    c = getContainer();
    const [company] = await db
      .insert(schema.companySettings)
      .values({
        legalName: 'RL',
        tradingName: 'RL',
        email: 'rl@rl.test',
        phone: '1',
        streetAddress: 's',
        city: 'c',
        countyOrState: 'x',
        postalCode: '1',
        kraPin: 'P',
      })
      .returning();
    companyId = required(company).id;
    await c.reasonCodes.ensureSystemReasons(companyId);
    await c.finance.setup.applyTemplate(ctx('reviewer'), 'kenya', { baseCurrency: 'KES', fiscalYearStart: booksStart(new Date(), 11),
    });
    const cat = await c.categories.save(companyId, null, {
      ...emptyCategory(),
      code: `RL${run}`,
      name: `Lines category ${run}`,
    });
    await c.categories.setStatus(companyId, cat.id, 'open');
    categoryId = cat.id;
    const itemTypeId = `itl_${run}`;
    await db
      .insert(schema.itemTypes)
      .values({ id: itemTypeId, code: Math.floor(Math.random() * 1e9), name: itemTypeId });
    for (const part of inChunks(
      Array.from({ length: PRODUCTS }, (_, i) => i),
      500,
    )) {
      await db.insert(schema.products).values(
        part.map((i) => ({
          id: `prod_rl_${run}_${String(i)}`,
          sku: `RQL-${run}-${String(i)}`,
          stockCode: `RQLS-${run}-${String(i)}`,
          name: `Bulk item ${String(i)}`,
          slug: `rl-${run}-${String(i)}`,
          itemTypeId,
          price: '100',
          costPrice: '40',
          stockQuantity: 10,
        })),
      );
    }
    const [one] = await db
      .select({ unit: schema.products.baseUnitId })
      .from(schema.products)
      .where(eq(schema.products.id, `prod_rl_${run}_0`));
    const [u] = await db
      .select({ code: schema.unitsOfMeasure.code })
      .from(schema.unitsOfMeasure)
      .where(eq(schema.unitsOfMeasure.id, required(one).unit));
    unitCode = required(u).code;
    svc = new RequisitionLinesService(db);
  }, 120_000);

  it('takes 10,000 lines from a pasted list, reports what it could not read by row, and keeps an exact total', async () => {
    const id = await draft();
    const started = Date.now();
    let added = 0;
    for (const part of inChunks(
      [
        ...rows(ROWS),
        { row: ROWS + 1, code: 'NO-SUCH-CODE', quantity: '1', price: '', unit: '' },
        { row: ROWS + 2, code: `RQL-${run}-1`, quantity: '1', price: '', unit: 'bucketful' },
      ],
      IMPORT_CHUNK * 4,
    )) {
      const r = await svc.importRows(ctx('asker'), id, part);
      added += r.added;
      if (part.length < IMPORT_CHUNK * 4)
        expect(r.problems.map((p) => p.row)).toEqual([ROWS + 1, ROWS + 2]);
    }
    expect(added).toBe(ROWS);
    expect(Date.now() - started).toBeLessThan(60_000);
    const page = await svc.page(companyId, id, { query: '', offset: 0, limit: 50 });
    expect(page.count).toBe(ROWS);
    expect(page.rows).toHaveLength(50);
    expect(page.rows[0]).toMatchObject({
      no: 1,
      unit: unitCode,
      quantity: '1.000',
      estimatedUnitPrice: '40.00',
      amount: '40.00',
    });
    // The total is the database's own sum: quantities 1..9 repeating, at 40 each.
    const expected = Array.from({ length: ROWS }, (_, i) => ((i % 9) + 1) * 40).reduce(
      (n, x) => n + x,
      0,
    );
    expect(Number(page.total)).toBe(expected);
  }, 120_000);

  it('pages, searches and numbers lines from the start of the whole document', async () => {
    const id = await draft();
    for (const part of inChunks(rows(5_000), 2_000)) await svc.importRows(ctx('asker'), id, part);
    const last = await svc.page(companyId, id, { query: '', offset: 4_950, limit: 50 });
    expect(last.rows.at(-1)?.no).toBe(5_000);
    const found = await svc.page(companyId, id, { query: 'Bulk item 7', offset: 0, limit: 50 });
    expect(found.matching).toBeGreaterThan(0);
    expect(found.matching).toBeLessThan(5_000);
    expect(found.rows.every((r) => /Bulk item 7/.test(r.description))).toBe(true);
    expect(found.count).toBe(5_000);
    const byCode = await svc.page(companyId, id, { query: `RQL-${run}-12`, offset: 0, limit: 5 });
    expect(byCode.matching).toBeGreaterThan(0);
  }, 120_000);

  it('changes and removes many lines at once, in single statements, and keeps the total right', async () => {
    const id = await draft();
    for (const part of inChunks(rows(3_000), 1_000)) await svc.importRows(ctx('asker'), id, part);
    const before = Number(
      (await svc.page(companyId, id, { query: '', offset: 0, limit: 1 })).total,
    );
    const raised = await svc.change(ctx('asker'), id, { all: true }, { priceChangePercent: '10' });
    expect(raised.changed).toBe(3_000);
    expect(Number(raised.total)).toBeCloseTo(before * 1.1, 0);
    const set = await svc.change(
      ctx('asker'),
      id,
      { query: 'Bulk item 1' },
      { estimatedUnitPrice: '50' },
    );
    expect(set.changed).toBeGreaterThan(0);
    // A unit that the stock items do not count in is skipped for them, never forced.
    const [other] = await db
      .select({ code: schema.unitsOfMeasure.code })
      .from(schema.unitsOfMeasure)
      .where(eq(schema.unitsOfMeasure.isActive, true))
      .limit(50);
    const odd =
      (await db.select({ code: schema.unitsOfMeasure.code }).from(schema.unitsOfMeasure)).find(
        (x) => x.code !== unitCode && x.code !== other?.code,
      ) ?? other;
    const units = await svc.change(ctx('asker'), id, { all: true }, { unit: required(odd).code });
    expect(units.skipped).toBe(3_000);
    expect(await codeOf(svc.change(ctx('asker'), id, { all: true }, { unit: 'bucketful' }))).toBe(
      'INVALID',
    );
    const gone = await svc.remove(ctx('asker'), id, { query: 'Bulk item 1' });
    expect(gone.removed).toBe(set.changed);
    const after = await svc.page(companyId, id, { query: '', offset: 0, limit: 1 });
    expect(after.count).toBe(3_000 - gone.removed);
    expect((await svc.remove(ctx('asker'), id, { all: true })).removed).toBe(after.count);
    expect(Number((await svc.page(companyId, id, { query: '', offset: 0, limit: 1 })).total)).toBe(
      0,
    );
  }, 120_000);

  it('saves edited lines by id and returns each problem by line, writing nothing when any line is wrong', async () => {
    const id = await draft();
    await svc.importRows(ctx('asker'), id, rows(10));
    const page = await svc.page(companyId, id, { query: '', offset: 0, limit: 10 });
    const good = page.rows.map((r) => ({
      id: r.id,
      productId: r.productId,
      description: r.description,
      specification: '',
      quantity: '2',
      unit: r.unit,
      estimatedUnitPrice: '10',
    }));
    const bad = [
      { ...required(good[0]), quantity: '0' },
      { ...required(good[1]), unit: 'bucketful' },
      { ...required(good[2]), id: randomUUID() },
      { ...required(good[3]), productId: 'prod_nope' },
      required(good[4]),
    ];
    const refused = await svc.upsert(ctx('asker'), id, bad);
    expect(refused.ok).toBe(false);
    if (!refused.ok)
      expect(refused.problems.map((p) => p.key).sort()).toEqual(
        [bad[0]?.id, bad[1]?.id, bad[2]?.id, bad[3]?.id].sort(),
      );
    expect(
      (await svc.page(companyId, id, { query: '', offset: 4, limit: 1 })).rows[0]?.quantity,
    ).toBe(page.rows[4]?.quantity);
    const saved = await svc.upsert(ctx('asker'), id, [
      ...good,
      {
        productId: '',
        description: 'A service',
        specification: '',
        quantity: '3',
        unit: unitCode,
        estimatedUnitPrice: '100',
      },
    ]);
    expect(saved).toMatchObject({ ok: true });
    const after = await svc.page(companyId, id, { query: '', offset: 0, limit: 50 });
    expect(after.count).toBe(11);
    expect(Number(after.total)).toBe(10 * 2 * 10 + 300);
  });

  it('becomes an order of the same 10,000 lines, in one transaction, within a stated time', async () => {
    const [vendor] = await db.insert(schema.vendors).values({ companyId, legalName: `Big Vendor ${run}`, tradingName: 'Big', email: `bv${run}@v.test`, status: 'registered' } as never).returning();
    const id = await draft('asker');
    for (const part of inChunks(rows(ROWS), 2_000)) await svc.importRows(ctx('asker'), id, part);
    await c.requisitions.submit(ctx('asker'), id);
    await c.requisitions.approve(ctx('boss'), id);
    const started = Date.now();
    const made = await c.requisitions.convertToOrder(ctx('boss'), id, { vendorId: required(vendor).id });
    expect(Date.now() - started).toBeLessThan(90_000);
    const [count] = await db.execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM purchase_order_lines WHERE po_id = ${made.orderId}::uuid`);
    expect(count?.n).toBe(ROWS);
    const [po] = await db.select({ total: schema.purchaseOrders.total }).from(schema.purchaseOrders).where(eq(schema.purchaseOrders.id, made.orderId));
    expect(Number(required(po).total)).toBeGreaterThan(0);
  }, 180_000);

  it("is the writer's own draft only, and is checked again, line by line, before it is sent for approval", async () => {
    const id = await draft('asker');
    expect(await codeOf(svc.importRows(ctx('other'), id, rows(1)))).toBe('NOT_YOURS');
    expect(await codeOf(c.requisitions.submit(ctx('asker'), id))).toBe('INVALID');
    await svc.importRows(ctx('asker'), id, rows(300));
    // A line made wrong behind the screen's back is caught at the door.
    await db
      .update(schema.purchaseRequisitionLines)
      .set({ unit: 'bucketful' })
      .where(eq(schema.purchaseRequisitionLines.requisitionId, id));
    expect(await codeOf(c.requisitions.submit(ctx('asker'), id))).toBe('INVALID');
    await svc.change(ctx('asker'), id, { all: true }, { unit: unitCode });
    expect((await c.requisitions.submit(ctx('asker'), id)).number).toMatch(/^PRQ-/);
    expect(await codeOf(svc.importRows(ctx('asker'), id, rows(1)))).toBe('NOT_DRAFT');
  }, 60_000);
});
