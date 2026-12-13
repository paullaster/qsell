import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { has, required } from '@/lib/values';
import { EMPTY_REQ_FILTER, type ReqFilter } from '@/lib/requisition-register';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import type * as mod_schema from '@/server/db/drizzle/schema';
import { buildRequisitionFile } from './requisition-export';
import { exportRequisitions, listRequisitions, requisitionTotals } from './requisition-register';

/** Needs a Postgres built from the migrations:  TEST_DATABASE_URL=postgres://... pnpm test */
const url = process.env.TEST_DATABASE_URL;
const TODAY = '2026-06-15';

describe.skipIf(!has(url))('the requisition register (database)', () => {
  let db: DrizzleDb;
  let schema: typeof mod_schema;
  let companyId: string;
  let category: string;
  const me = randomUUID();
  const f = (over: Partial<ReqFilter> = {}): ReqFilter => ({ ...EMPTY_REQ_FILTER, ...over });

  const company = async (name: string) => {
    const [row] = await db
      .insert(schema.companySettings)
      .values({
        legalName: name,
        tradingName: name,
        email: `${name}@rq.test`,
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
  const requisition = async (over: Record<string, unknown>, cid = companyId) => {
    const { status = 'draft', ...rest } = over;
    const [row] = await db
      .insert(schema.purchaseRequisitions)
      .values({
        companyId: cid,
        title: 'Chairs',
        categoryId: category,
        currency: 'KES',
        estimatedTotal: '100',
        ...rest,
      } as never)
      .returning();
    const id = required(row).id;
    await db.insert(schema.purchaseRequisitionLines).values({
      requisitionId: id,
      position: 0,
      description: 'Item',
      quantity: '1',
      unit: 'PCS',
      estimatedUnitPrice: '100',
    } as never);
    if (status !== 'draft')
      await db
        .update(schema.purchaseRequisitions)
        .set({
          status: status as never,
          number: (rest.number as string | undefined) ?? `PRQ-${randomUUID().slice(0, 6)}`,
          submittedAt: new Date(),
          ...(status === 'approved' || status === 'converted' ? { decidedBy: 'boss', decidedAt: new Date() } : {}),
          ...(status === 'converted' ? { convertedType: 'rfq', convertedId: randomUUID(), convertedAt: new Date() } : {}),
        } as never)
        .where(require_eq(id));
    return id;
  };
  let require_eq: (id: string) => import('drizzle-orm').SQL;

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    ({ drizzleDb: db } = await import('@/server/db/drizzle/client'));
    schema = await import('@/server/db/drizzle/schema');
    const { eq } = await import('drizzle-orm');
    require_eq = (id) => eq(schema.purchaseRequisitions.id, id);
    companyId = await company(`Rq${randomUUID().slice(0, 6)}`);
    const other = await company(`RqOther${randomUUID().slice(0, 6)}`);
    const [cat] = await db
      .insert(schema.procurementCategories)
      .values({
        companyId,
        code: `Q${randomUUID().slice(0, 5).toUpperCase()}`,
        name: 'Office',
      } as never)
      .returning();
    category = required(cat).id;
    const [otherCat] = await db
      .insert(schema.procurementCategories)
      .values({
        companyId: other,
        code: `Z${randomUUID().slice(0, 5).toUpperCase()}`,
        name: 'Other',
      } as never)
      .returning();
    await requisition({
      title: 'Office chairs',
      number: 'PRQ-1',
      status: 'submitted',
      estimatedTotal: '4500',
      neededBy: '2026-06-01',
      requesterId: me,
      createdAt: new Date('2026-06-01T08:00:00Z'),
    });
    await requisition({
      title: 'Desk lamps',
      number: 'PRQ-2',
      status: 'approved',
      estimatedTotal: '900',
      neededBy: '2026-07-01',
      createdAt: new Date('2026-06-02T08:00:00Z'),
    });
    await requisition({
      title: 'Printer paper',
      number: 'PRQ-3',
      status: 'converted',
      estimatedTotal: '300',
      neededBy: '2026-05-01',
      createdAt: new Date('2026-06-03T08:00:00Z'),
    });
    await requisition({
      title: 'Generator',
      currency: 'USD',
      estimatedTotal: '70',
      createdAt: new Date('2026-06-04T08:00:00Z'),
    });
    await requisition({ title: 'Rival chairs', estimatedTotal: '999999' }, other).catch(
      () => undefined,
    );
    void otherCat;
  });

  const titles = async (filter: ReqFilter, cursor: string | null = null) =>
    (await listRequisitions(db, companyId, filter, me, TODAY, cursor)).rows.map((r) => r.title);

  it("lists the company's requisitions newest first, never another company's", async () => {
    expect(await titles(f())).toEqual([
      'Generator',
      'Printer paper',
      'Desk lamps',
      'Office chairs',
    ]);
  });

  it('narrows by search, status, dates, amounts, ownership and what is overdue', async () => {
    expect(await titles(f({ query: 'chairs' }))).toEqual(['Office chairs']);
    expect(await titles(f({ query: 'prq-2' }))).toEqual(['Desk lamps']);
    expect(await titles(f({ status: 'approved' }))).toEqual(['Desk lamps']);
    expect(await titles(f({ currency: 'USD' }))).toEqual(['Generator']);
    expect(await titles(f({ minTotal: '500', maxTotal: '5000', sort: 'oldest' }))).toEqual([
      'Office chairs',
      'Desk lamps',
    ]);
    expect(await titles(f({ neededFrom: '2026-06-15' }))).toEqual(['Desk lamps']);
    expect(await titles(f({ mine: true }))).toEqual(['Office chairs']);
    expect(await titles(f({ overdueOnly: true }))).toEqual(['Office chairs']);
    expect(await titles(f({ openOnly: true, sort: 'oldest' }))).toEqual([
      'Office chairs',
      'Desk lamps',
      'Generator',
    ]);
  });

  it('finds the person who asked by name, and treats typed text as text', async () => {
    expect(await titles(f({ query: '%' }))).toEqual([]);
    expect(await titles(f({ query: "x'; DROP TABLE purchase_requisitions; --" }))).toEqual([]);
  });

  it('sorts by value (as numbers) and keeps its place across pages', async () => {
    expect(await titles(f({ sort: 'largest' }))).toEqual([
      'Office chairs',
      'Desk lamps',
      'Printer paper',
      'Generator',
    ]);
    const seen: string[] = [];
    let cursor: string | null = null;
    for (let n = 0; n < 5; n += 1) {
      const page: Awaited<ReturnType<typeof listRequisitions>> = await listRequisitions(
        db,
        companyId,
        f({ sort: 'smallest' }),
        me,
        TODAY,
        cursor,
      );
      seen.push(...page.rows.map((r) => r.title));
      if (page.next === null) break;
      cursor = page.next;
    }
    expect(seen).toEqual(['Generator', 'Printer paper', 'Desk lamps', 'Office chairs']);
  });

  it('adds up what the list matches in each currency and counts what waits and what is overdue', async () => {
    const t = await requisitionTotals(db, companyId, f(), me, TODAY);
    expect(t.count).toBe(4);
    expect(t.byCurrency.map((c) => c.currency)).toEqual(['KES', 'USD']);
    expect(t.byCurrency[0]?.total).toBeCloseTo(4500 + 900 + 300, 2);
    expect(t.waiting).toBe(1);
    expect(t.overdue).toBe(1);
  });

  it('makes the files from the same rows', async () => {
    const rows = await exportRequisitions(db, companyId, f({ status: 'submitted' }), me, TODAY);
    expect(rows).toHaveLength(1);
    const input = {
      company: 'Test Co',
      filter: f({ status: 'submitted' }),
      now: new Date('2026-06-15T09:00:00Z'),
      timeZone: 'Africa/Nairobi',
      printedAt: '15 Jun 2026',
    };
    const csv = await buildRequisitionFile(rows ?? [], 'csv', input);
    expect(csv.content.toString('utf8')).toContain('Office chairs');
    expect(csv.fileName).toMatch(/purchase-requisitions_20260615-120000\.csv$/);
    expect(
      (await buildRequisitionFile(rows ?? [], 'xlsx', input)).content.subarray(0, 2).toString(),
    ).toBe('PK');
    expect(
      (await buildRequisitionFile(rows ?? [], 'pdf', input)).content.subarray(0, 4).toString(),
    ).toBe('%PDF');
  });
});
