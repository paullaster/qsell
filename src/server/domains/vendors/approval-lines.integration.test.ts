import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { has, required } from '@/lib/values';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import type * as mod_schema from '@/server/db/drizzle/schema';
import type { ApprovalLine } from '@/server/kernel/approvals/document-lines';
import { requisitionLines } from './approval-lines';

/** Needs a Postgres built from the migrations:  TEST_DATABASE_URL=postgres://... pnpm test */
const url = process.env.TEST_DATABASE_URL;
const LINES = 10_000;

describe.skipIf(!has(url))('an approver reads the lines of a large document', () => {
  let db: DrizzleDb;
  let schema: typeof mod_schema;
  let companyId: string;
  let otherCompanyId: string;
  let requisitionId: string;

  const company = async (name: string) => {
    const [row] = await db
      .insert(schema.companySettings)
      .values({ legalName: name, tradingName: name, email: `${name}@ap.test`, phone: '1', streetAddress: 's', city: 'c', countyOrState: 'x', postalCode: '1', kraPin: 'P' })
      .returning();
    return required(row).id;
  };

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    ({ drizzleDb: db } = await import('@/server/db/drizzle/client'));
    schema = await import('@/server/db/drizzle/schema');
    companyId = await company(`Ap${randomUUID().slice(0, 6)}`);
    otherCompanyId = await company(`ApOther${randomUUID().slice(0, 6)}`);
    const [cat] = await db.insert(schema.procurementCategories).values({ companyId, code: `A${randomUUID().slice(0, 5).toUpperCase()}`, name: 'Stock' } as never).returning();
    const [req] = await db.insert(schema.purchaseRequisitions).values({ companyId, title: 'Stock eggs', categoryId: required(cat).id, currency: 'TST', estimatedTotal: '0' } as never).returning();
    requisitionId = required(req).id;
    // Ten thousand lines in a few inserts, each worth something different (quantity i, price 2), so the order is unambiguous.
    for (let from = 0; from < LINES; from += 2_000) {
      await db.insert(schema.purchaseRequisitionLines).values(
        Array.from({ length: 2_000 }, (_, k) => ({ requisitionId, position: from + k, description: `Item ${String(from + k + 1)}`, quantity: String(from + k + 1), unit: 'PCS', estimatedUnitPrice: '2' })) as never,
      );
    }
  }, 120_000);

  const walk = async (id: string, company: string) => {
    const rows: ApprovalLine[] = [];
    let cursor: string | null = null;
    let first: Awaited<ReturnType<typeof requisitionLines.read>> = null;
    let pages = 0;
    do {
      const page = await requisitionLines.read(db, company, id, cursor, 500);
      if (page === null) return { first: null, rows, pages };
      first ??= page;
      rows.push(...page.rows);
      cursor = page.nextCursor;
      pages += 1;
    } while (cursor !== null);
    return { first, rows, pages };
  };

  it('counts and adds every line in the database, and reads them largest first, every one once, in a bounded time', async () => {
    const started = Date.now();
    const { first, rows, pages } = await walk(requisitionId, companyId);
    expect(first?.count).toBe(LINES);
    expect(first?.currency).toBe('TST');
    // Quantity 1..10,000 at 2 each: the total is 2 * 10,000 * 10,001 / 2.
    expect(first?.total).toBe(`${String(LINES * (LINES + 1))}.00`);
    expect(pages).toBe(20);
    expect(rows).toHaveLength(LINES);
    expect(new Set(rows.map((r) => r.id)).size).toBe(LINES);
    expect(rows[0]?.description).toBe(`Item ${String(LINES)}`);
    expect(rows[0]?.amount).toBe('20000.00');
    expect(rows[0]?.unit).toBe('PCS');
    const amounts = rows.map((r) => Number(r.amount));
    expect(amounts).toEqual([...amounts].sort((a, b) => b - a));
    expect(Date.now() - started).toBeLessThan(20_000);
  }, 60_000);

  it('reads a first page of ten without reading the rest', async () => {
    const page = await requisitionLines.read(db, companyId, requisitionId, null, 10);
    expect(page?.rows).toHaveLength(10);
    expect(page?.nextCursor).not.toBeNull();
  });

  it('refuses another company, and an id that is not one', async () => {
    expect((await walk(requisitionId, otherCompanyId)).first).toBeNull();
    expect(await requisitionLines.read(db, companyId, 'not-an-id', null, 10)).toBeNull();
  });
});
