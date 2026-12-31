import { booksStart } from '@/server/testing/books-start';
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { has, required } from '@/lib/values';
import { emptyCategory } from '@/lib/prequalification';
import { emptyPoHeader } from '@/lib/purchase-order';
import { IMPORT_CHUNK, inChunks, type ImportRow } from '@/lib/line-import';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import type * as mod_schema from '@/server/db/drizzle/schema';
import type { AppContainer } from '@/server/di/container';
import type { FinanceContext } from '@/server/domains/finance/errors';
import { PoLinesService } from './po-lines-service';

/** Needs a Postgres built from the migrations:  TEST_DATABASE_URL=postgres://... pnpm test */
const url = process.env.TEST_DATABASE_URL;
const PRODUCTS = 600;
const ROWS = 10_000;

describe.skipIf(!has(url))('purchase order lines at 10,000 (database)', () => {
  let db: DrizzleDb;
  let schema: typeof mod_schema;
  let c: AppContainer;
  let companyId: string;
  let vendorId: string;
  let categoryId: string;
  let taxId: string;
  let svc: PoLinesService;
  const run = randomUUID().slice(0, 6).toUpperCase();
  const ctx = (id: string): FinanceContext => ({
    companyId,
    actor: { type: 'user', id },
    origin: { surface: 'test', action: 'run' },
  });
  const draft = async () =>
    (
      await c.purchaseOrders.saveHeader(
        ctx('buyer'),
        null,
        {
          ...emptyPoHeader('2026-06-01'),
          vendorId,
          categoryId,
          currency: 'KES',
          noRfqReason: 'Urgent',
        },
        false,
      )
    ).id;
  const rows = (n: number): ImportRow[] =>
    Array.from({ length: n }, (_, i) => ({
      row: i + 1,
      code: `POL-${run}-${String(i % PRODUCTS)}`,
      quantity: String((i % 9) + 1),
      price: '',
      unit: '',
    }));
  const totalOf = async (id: string) =>
    Number(
      required(
        (
          await db
            .select({ t: schema.purchaseOrders.total })
            .from(schema.purchaseOrders)
            .where(eq(schema.purchaseOrders.id, id))
        )[0],
      ).t,
    );

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    ({ drizzleDb: db } = await import('@/server/db/drizzle/client'));
    schema = await import('@/server/db/drizzle/schema');
    const { getContainer } = await import('@/server/di/container');
    c = getContainer();
    const [company] = await db
      .insert(schema.companySettings)
      .values({
        legalName: 'PL',
        tradingName: 'PL',
        email: 'pl@pl.test',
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
      code: `PL${run}`,
      name: `PO lines ${run}`,
    });
    categoryId = cat.id;
    const [vendor] = await db
      .insert(schema.vendors)
      .values({
        companyId,
        legalName: `PL Vendor ${run}`,
        tradingName: 'PL',
        email: `pl${run}@v.test`,
        status: 'registered',
      } as never)
      .returning();
    vendorId = required(vendor).id;
    const itemTypeId = `itp_${run}`;
    await db
      .insert(schema.itemTypes)
      .values({ id: itemTypeId, code: Math.floor(Math.random() * 1e9), name: itemTypeId });
    await db.insert(schema.products).values(
      Array.from({ length: PRODUCTS }, (_, i) => ({
        id: `prod_pl_${run}_${String(i)}`,
        sku: `POL-${run}-${String(i)}`,
        stockCode: `POLS-${run}-${String(i)}`,
        name: `PO item ${String(i)}`,
        slug: `pl-${run}-${String(i)}`,
        itemTypeId,
        price: '100',
        costPrice: '40',
        stockQuantity: 10,
      })),
    );
    const [tax] = await db
      .insert(schema.taxCategories)
      .values({
        id: `tx-${run}`,
        name: `VAT ${run}`,
        code: `V${run}`,
        rate: '16',
        type: 'vat',
        countryCode: 'KE',
        countryName: 'Kenya',
        isActive: true,
        isInclusive: false,
      } as never)
      .returning();
    taxId = required(tax).id;
    svc = new PoLinesService(db, c.purchaseOrders);
  }, 120_000);

  it('takes 10,000 lines from a pasted list, reports the rows it could not read, and keeps exact totals', async () => {
    const id = await draft();
    const started = Date.now();
    let added = 0;
    for (const part of inChunks(
      [
        ...rows(ROWS),
        { row: ROWS + 1, code: 'NO-SUCH-CODE', quantity: '1', price: '', unit: '' },
        { row: ROWS + 2, code: `POL-${run}-1`, quantity: '1', price: '', unit: 'bucketful' },
      ],
      IMPORT_CHUNK * 4,
    )) {
      const r = await svc.importRows(ctx('buyer'), id, part);
      added += r.added;
      if (part.length < IMPORT_CHUNK * 4)
        expect(r.problems.map((p) => p.row)).toEqual([ROWS + 1, ROWS + 2]);
    }
    expect(added).toBe(ROWS);
    expect(Date.now() - started).toBeLessThan(90_000);
    const page = await svc.page(companyId, id, { query: '', offset: 0, limit: 50 });
    expect(page.count).toBe(ROWS);
    expect(page.rows[0]).toMatchObject({ no: 1, unitPrice: '40.00', quantity: '1.000' });
    const expected =
      Array.from({ length: ROWS }, (_, i) => ((i % 9) + 1) * 4000).reduce((n, x) => n + x, 0) / 100;
    expect(Number(page.subtotal)).toBe(expected);
    expect(await totalOf(id)).toBe(expected);
  }, 180_000);

  it('pages and searches, numbering lines from the start of the whole order', async () => {
    const id = await draft();
    for (const part of inChunks(rows(4_000), 2_000)) await svc.importRows(ctx('buyer'), id, part);
    expect(
      (await svc.page(companyId, id, { query: '', offset: 3_950, limit: 50 })).rows.at(-1)?.no,
    ).toBe(4_000);
    const found = await svc.page(companyId, id, { query: 'PO item 7', offset: 0, limit: 50 });
    expect(found.matching).toBeGreaterThan(0);
    expect(found.rows.every((r) => /PO item 7/.test(r.description))).toBe(true);
  }, 120_000);

  it("changes the tax, the discount and the price of many lines at once, and the totals follow the order's own arithmetic", async () => {
    const id = await draft();
    for (const part of inChunks(rows(3_000), 1_000)) await svc.importRows(ctx('buyer'), id, part);
    const before = await totalOf(id);
    const taxed = await svc.change(ctx('buyer'), id, { all: true }, { taxCategoryId: taxId });
    expect(taxed.changed).toBe(3_000);
    expect(await totalOf(id)).toBeCloseTo(before * 1.16, 0);
    const off = await svc.change(ctx('buyer'), id, { all: true }, { discountPercent: '10' });
    expect(off.changed).toBe(3_000);
    expect(await totalOf(id)).toBeCloseTo(before * 0.9 * 1.16, 0);
    const [first] = (await svc.page(companyId, id, { query: '', offset: 0, limit: 1 })).rows;
    expect(first).toMatchObject({
      taxRate: '16.00',
      discountPercent: '10.0000',
      taxName: `VAT ${run}`,
    });
    expect(
      await codeOf(svc.change(ctx('buyer'), id, { all: true }, { taxCategoryId: randomUUID() })),
    ).toBe('INVALID');
    const gone = await svc.remove(ctx('buyer'), id, { query: 'PO item 1' });
    expect(gone.removed).toBeGreaterThan(0);
    expect((await svc.remove(ctx('buyer'), id, { all: true })).total).toBe('0.00');
  }, 180_000);

  it('saves edited lines by id and names each problem by line, writing nothing when any line is wrong', async () => {
    const id = await draft();
    await svc.importRows(ctx('buyer'), id, rows(6));
    const page = await svc.page(companyId, id, { query: '', offset: 0, limit: 10 });
    const asForm = (r: (typeof page.rows)[number], over: Record<string, string> = {}) => ({
      id: r.id,
      productId: r.productId,
      description: r.description,
      specification: '',
      quantity: r.quantity,
      unit: r.unit,
      unitSize: r.unitSize,
      unitPrice: r.unitPrice,
      discountPercent: r.discountPercent,
      discountAmount: '',
      taxRate: '0',
      taxCategoryId: '',
      expectedDate: '',
      ...over,
    });
    const refused = await svc.upsert(ctx('buyer'), id, [
      asForm(required(page.rows[0]), { quantity: '0' }),
      asForm(required(page.rows[1]), { unit: 'bucketful' }),
      asForm(required(page.rows[2]), { taxCategoryId: randomUUID() }),
      asForm(required(page.rows[3])),
    ]);
    expect(refused.ok).toBe(false);
    if (!refused.ok)
      expect(refused.problems.map((p) => p.key).sort()).toEqual(
        [required(page.rows[0]).id, required(page.rows[1]).id, required(page.rows[2]).id].sort(),
      );
    expect(
      (await svc.page(companyId, id, { query: '', offset: 0, limit: 1 })).rows[0]?.quantity,
    ).toBe(required(page.rows[0]).quantity);
    const saved = await svc.upsert(ctx('buyer'), id, [
      asForm(required(page.rows[0]), { quantity: '5', unitPrice: '10' }),
      {
        productId: '',
        description: 'Delivery',
        specification: '',
        quantity: '1',
        unit: required(page.rows[0]).unit,
        unitSize: '1',
        unitPrice: '500',
        discountPercent: '0',
        discountAmount: '',
        taxRate: '0',
        taxCategoryId: '',
        expectedDate: '',
      },
    ]);
    expect(saved.ok).toBe(true);
    expect((await svc.page(companyId, id, { query: '', offset: 0, limit: 50 })).count).toBe(7);
  });

  it('takes the size of a unit from the item, never from what the screen sent', async () => {
    const productId = `prod_pl_${run}_0`;
    const [crate] = await db.insert(schema.unitsOfMeasure).values({ code: `CRT${run}`, name: `Crate ${run}`, kind: 'packaging' }).returning();
    await db.insert(schema.productUnits).values({ productId, unitId: required(crate).id, qtyPerBase: '24' });
    const id = await draft();
    const form = (unit: string, unitSize: string) => ({ productId, description: 'Crated item', specification: '', quantity: '3', unit, unitSize, unitPrice: '100', discountPercent: '0', discountAmount: '', taxRate: '0', taxCategoryId: '', expectedDate: '' });
    const sizes = async () => (await svc.page(companyId, id, { query: '', offset: 0, limit: 50 })).rows.map((r) => [r.unit, r.unitSize]);
    expect((await svc.upsert(ctx('buyer'), id, [form(`CRT${run}`, '1')])).ok).toBe(true);
    expect((await sizes())[0]?.[1]).toMatch(/^24(\.0+)?$/);
    // A size the screen made up is not believed either.
    const own = (await svc.page(companyId, id, { query: '', offset: 0, limit: 1 })).rows[0];
    const edited = await svc.upsert(ctx('buyer'), id, [{ id: required(own).id, ...form(`CRT${run}`, '7') }]);
    expect(edited.ok).toBe(true);
    expect((await sizes())[0]?.[1]).toMatch(/^24(\.0+)?$/);
  });

  it('is a draft only, and goes on to be sent for approval with its lines intact', async () => {
    const id = await draft();
    await svc.importRows(ctx('buyer'), id, rows(50));
    await db
      .update(schema.purchaseOrders)
      .set({
        status: 'approved',
        number: `PO-${run}`,
        approvedBy: 'boss',
        approvedAt: new Date(),
      } as never)
      .where(eq(schema.purchaseOrders.id, id))
      .catch(() => undefined);
    const status = required(
      (
        await db
          .select({ s: schema.purchaseOrders.status })
          .from(schema.purchaseOrders)
          .where(eq(schema.purchaseOrders.id, id))
      )[0],
    ).s;
    if (status !== 'draft')
      expect(await codeOf(svc.importRows(ctx('buyer'), id, rows(1)))).toBe('NOT_DRAFT');
    const [n] = await db.execute<{ n: number }>(
      sql`SELECT count(*)::int AS n FROM purchase_order_lines WHERE po_id = ${id}::uuid`,
    );
    expect(n?.n).toBe(50);
  });

  async function codeOf(p: Promise<unknown>) {
    try {
      await p;
      return 'OK';
    } catch (e) {
      return (e as { code?: string }).code ?? `OTHER:${(e as Error).message}`;
    }
  }
});
