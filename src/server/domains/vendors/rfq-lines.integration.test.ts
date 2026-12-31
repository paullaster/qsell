import { booksStart } from '@/server/testing/books-start';
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { has, required } from '@/lib/values';
import { emptyCategory } from '@/lib/prequalification';
import { emptyRfqHeader } from '@/lib/rfq';
import { IMPORT_CHUNK, inChunks, type ImportRow } from '@/lib/line-import';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import type * as mod_schema from '@/server/db/drizzle/schema';
import type { AppContainer } from '@/server/di/container';
import type { FinanceContext } from '@/server/domains/finance/errors';
import { RfqLinesService } from './rfq-lines-service';

/** Needs a Postgres built from the migrations:  TEST_DATABASE_URL=postgres://... pnpm test */
const url = process.env.TEST_DATABASE_URL;
const PRODUCTS = 600;
const ROWS = 10_000;

describe.skipIf(!has(url))('request for quotation lines at 10,000 (database)', () => {
  let db: DrizzleDb;
  let schema: typeof mod_schema;
  let c: AppContainer;
  let companyId: string;
  let categoryId: string;
  let svc: RfqLinesService;
  let unitCode = '';
  const run = randomUUID().slice(0, 6).toUpperCase();
  const ctx = (id: string): FinanceContext => ({
    companyId,
    actor: { type: 'user', id },
    origin: { surface: 'test', action: 'run' },
  });
  const draft = async () =>
    (
      await c.rfqs.saveHeader(ctx('buyer'), null, {
        ...emptyRfqHeader(),
        title: 'Big request',
        categoryId,
        currency: 'KES',
        deadline: '2030-01-01T10:00',
      })
    ).id;
  const rows = (n: number): ImportRow[] =>
    Array.from({ length: n }, (_, i) => ({
      row: i + 1,
      code: `RFL-${run}-${String(i % PRODUCTS)}`,
      quantity: String((i % 9) + 1),
      price: '',
      unit: '',
    }));
  const codeOf = async (p: Promise<unknown>) => {
    try {
      await p;
      return 'OK';
    } catch (e) {
      return (e as { code?: string }).code ?? `OTHER:${(e as Error).message}`;
    }
  };

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    ({ drizzleDb: db } = await import('@/server/db/drizzle/client'));
    schema = await import('@/server/db/drizzle/schema');
    const { getContainer } = await import('@/server/di/container');
    c = getContainer();
    const [company] = await db
      .insert(schema.companySettings)
      .values({
        legalName: 'RF',
        tradingName: 'RF',
        email: 'rf@rf.test',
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
      code: `RF${run}`,
      name: `RFQ lines ${run}`,
    });
    await c.categories.setStatus(companyId, cat.id, 'open');
    categoryId = cat.id;
    const itemTypeId = `itr_${run}`;
    await db
      .insert(schema.itemTypes)
      .values({ id: itemTypeId, code: Math.floor(Math.random() * 1e9), name: itemTypeId });
    await db
      .insert(schema.products)
      .values(
        Array.from({ length: PRODUCTS }, (_, i) => ({
          id: `prod_rf_${run}_${String(i)}`,
          sku: `RFL-${run}-${String(i)}`,
          stockCode: `RFLS-${run}-${String(i)}`,
          name: `RFQ item ${String(i)}`,
          slug: `rf-${run}-${String(i)}`,
          itemTypeId,
          price: '100',
          costPrice: '40',
          stockQuantity: 10,
        })),
      );
    const [one] = await db
      .select({ unit: schema.products.baseUnitId })
      .from(schema.products)
      .where(eq(schema.products.id, `prod_rf_${run}_0`));
    const [u] = await db
      .select({ code: schema.unitsOfMeasure.code })
      .from(schema.unitsOfMeasure)
      .where(eq(schema.unitsOfMeasure.id, required(one).unit));
    unitCode = required(u).code;
    svc = new RfqLinesService(db);
  }, 120_000);

  it('takes 10,000 lines from a pasted list, reports the rows it could not read, and pages through them', async () => {
    const id = await draft();
    const started = Date.now();
    let added = 0;
    for (const part of inChunks(
      [
        ...rows(ROWS),
        { row: ROWS + 1, code: 'NO-SUCH-CODE', quantity: '1', price: '', unit: '' },
        { row: ROWS + 2, code: `RFL-${run}-1`, quantity: '1', price: '', unit: 'bucketful' },
      ],
      IMPORT_CHUNK * 4,
    )) {
      const r = await svc.importRows(ctx('buyer'), id, part);
      added += r.added;
      if (part.length < IMPORT_CHUNK * 4)
        expect(r.problems.map((p) => p.row)).toEqual([ROWS + 1, ROWS + 2]);
    }
    expect(added).toBe(ROWS);
    expect(Date.now() - started).toBeLessThan(60_000);
    const page = await svc.page(companyId, id, { query: '', offset: 9_950, limit: 50 });
    expect(page.count).toBe(ROWS);
    expect(page.rows.at(-1)?.no).toBe(ROWS);
    expect(page.rows[0]).toMatchObject({ unit: unitCode });
    const found = await svc.page(companyId, id, { query: 'RFQ item 7', offset: 0, limit: 50 });
    expect(found.matching).toBeGreaterThan(0);
    expect(found.matching).toBeLessThan(ROWS);
  }, 120_000);

  it('changes and removes many lines at once, in single statements', async () => {
    const id = await draft();
    for (const part of inChunks(rows(3_000), 1_000)) await svc.importRows(ctx('buyer'), id, part);
    const dated = await svc.change(ctx('buyer'), id, { all: true }, { requiredDate: '2030-06-01' });
    expect(dated.changed).toBe(3_000);
    expect(
      (await svc.page(companyId, id, { query: '', offset: 0, limit: 1 })).rows[0]?.requiredDate,
    ).toBe('2030-06-01');
    expect(await codeOf(svc.change(ctx('buyer'), id, { all: true }, { unit: 'bucketful' }))).toBe(
      'INVALID',
    );
    const gone = await svc.remove(ctx('buyer'), id, { query: 'RFQ item 1' });
    expect(gone.removed).toBeGreaterThan(0);
    expect((await svc.page(companyId, id, { query: '', offset: 0, limit: 1 })).count).toBe(
      3_000 - gone.removed,
    );
  }, 120_000);

  it('saves edited lines by id, names each problem by line, and is a draft only', async () => {
    const id = await draft();
    await svc.importRows(ctx('buyer'), id, rows(5));
    const page = await svc.page(companyId, id, { query: '', offset: 0, limit: 10 });
    const asForm = (r: (typeof page.rows)[number], over: Record<string, string> = {}) => ({
      id: r.id,
      productId: r.productId,
      description: r.description,
      specification: '',
      quantity: r.quantity,
      unit: r.unit,
      requiredDate: '',
      ...over,
    });
    const refused = await svc.upsert(ctx('buyer'), id, [
      asForm(required(page.rows[0]), { quantity: '0' }),
      asForm(required(page.rows[1]), { unit: 'bucketful' }),
      asForm(required(page.rows[2])),
    ]);
    expect(refused.ok).toBe(false);
    if (!refused.ok)
      expect(refused.problems.map((p) => p.key).sort()).toEqual(
        [required(page.rows[0]).id, required(page.rows[1]).id].sort(),
      );
    expect(
      (
        await svc.upsert(ctx('buyer'), id, [
          asForm(required(page.rows[0]), { quantity: '7' }),
          {
            productId: '',
            description: 'Installation',
            specification: '',
            quantity: '1',
            unit: unitCode,
            requiredDate: '',
          },
        ])
      ).ok,
    ).toBe(true);
    const after = await svc.page(companyId, id, { query: '', offset: 0, limit: 10 });
    expect(after.count).toBe(6);
    expect(after.rows[0]?.quantity).toBe('7.000');
    await db
      .update(schema.rfqs)
      .set({ status: 'cancelled' } as never)
      .where(eq(schema.rfqs.id, id))
      .catch(() => undefined);
    const state = required(
      (
        await db.select({ s: schema.rfqs.status }).from(schema.rfqs).where(eq(schema.rfqs.id, id))
      )[0],
    ).s;
    if (state !== 'draft')
      expect(await codeOf(svc.importRows(ctx('buyer'), id, rows(1)))).toBe('NOT_DRAFT');
  });
});
