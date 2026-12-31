import { booksStart } from '@/server/testing/books-start';
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { has, required } from '@/lib/values';
import { emptyCategory } from '@/lib/prequalification';
import { emptyVendorCreation } from '@/lib/vendor-forms';
import type { ContractHeaderForm } from '@/lib/vendor-contract';
import { IMPORT_CHUNK, inChunks, type ImportRow } from '@/lib/line-import';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import type * as mod_schema from '@/server/db/drizzle/schema';
import type { AppContainer } from '@/server/di/container';
import type { FinanceContext } from '@/server/domains/finance/errors';
import { ContractLinesService } from './contract-lines-service';

/** Needs a Postgres built from the migrations:  TEST_DATABASE_URL=postgres://... pnpm test */
const url = process.env.TEST_DATABASE_URL;
const PRODUCTS = 600;
const ROWS = 10_000;

describe.skipIf(!has(url))('vendor contract lines at 10,000 (database)', () => {
  let db: DrizzleDb;
  let schema: typeof mod_schema;
  let c: AppContainer;
  let companyId: string;
  let categoryId: string;
  let vendorId: string;
  let svc: ContractLinesService;
  let unitCode = '';
  const run = randomUUID().slice(0, 6).toUpperCase();
  const ctx = (id: string): FinanceContext => ({ companyId, actor: { type: 'user', id }, origin: { surface: 'test', action: 'run' } });
  const header = (over: Partial<ContractHeaderForm> = {}): ContractHeaderForm => ({ vendorId, categoryId, title: 'Whole range', currency: 'KES', validFrom: '2026-01-01', validTo: '2030-12-31', maxValue: '', terms: '', ...over });
  const draft = async () => (await c.contracts.saveHeader(ctx('buyer'), null, header())).id;
  const rows = (n: number, over: Partial<ImportRow> = {}): ImportRow[] =>
    Array.from({ length: n }, (_, i) => ({ row: i + 1, code: `CTL-${run}-${String(i % PRODUCTS)}`, quantity: i % 3 === 0 ? '' : String(1000 + (i % 9)), price: '100', unit: '', ...over }));
  const codeOf = async (p: Promise<unknown>) => {
    try {
      await p;
      return 'OK';
    } catch (e) {
      return (e as { code?: string }).code ?? `OTHER:${(e as Error).message}`;
    }
  };
  const paste = async (id: string, list: ImportRow[]) => {
    let added = 0;
    for (const part of inChunks(list, IMPORT_CHUNK * 4)) added += (await svc.importRows(ctx('buyer'), id, part)).added;
    return added;
  };
  const first = async (id: string, query = '') => required((await svc.page(companyId, id, { query, offset: 0, limit: 1 })).rows[0]);

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    process.env.DATA_ENCRYPTION_KEY ??= Buffer.alloc(32, 7).toString('base64');
    ({ drizzleDb: db } = await import('@/server/db/drizzle/client'));
    schema = await import('@/server/db/drizzle/schema');
    const { getContainer } = await import('@/server/di/container');
    c = getContainer();
    const [company] = await db.insert(schema.companySettings).values({ legalName: 'CT', tradingName: 'CT', email: 'ct@ct.test', phone: '1', streetAddress: 's', city: 'c', countyOrState: 'x', postalCode: '1', kraPin: 'P', isActive: false }).returning();
    companyId = required(company).id;
    await c.reasonCodes.ensureSystemReasons(companyId);
    await c.finance.setup.applyTemplate(ctx('reviewer'), 'kenya', { baseCurrency: 'KES', fiscalYearStart: booksStart(new Date(), 11) });
    const cat = await c.categories.save(companyId, null, { ...emptyCategory(), code: `CT${run}`, name: `Contract lines ${run}` });
    await c.categories.setStatus(companyId, cat.id, 'open');
    categoryId = cat.id;
    vendorId = (await c.vendors.createByStaff(ctx('buyer'), { ...emptyVendorCreation(), legalName: `Contract vendor ${run}`, email: `ct.${run}@example.test` }, true)).id;
    const itemTypeId = `itc_${run}`;
    await db.insert(schema.itemTypes).values({ id: itemTypeId, code: Math.floor(Math.random() * 1e9), name: itemTypeId });
    await db.insert(schema.products).values(
      Array.from({ length: PRODUCTS }, (_, i) => ({ id: `prod_ct_${run}_${String(i)}`, sku: `CTL-${run}-${String(i)}`, stockCode: `CTLS-${run}-${String(i)}`, name: `Contract item ${String(i)}`, slug: `ct-${run}-${String(i)}`, itemTypeId, price: '100', costPrice: '40', stockQuantity: 10 })),
    );
    const [one] = await db.select({ unit: schema.products.baseUnitId }).from(schema.products).where(eq(schema.products.id, `prod_ct_${run}_0`));
    const [u] = await db.select({ code: schema.unitsOfMeasure.code }).from(schema.unitsOfMeasure).where(eq(schema.unitsOfMeasure.id, required(one).unit));
    unitCode = required(u).code;
    svc = new ContractLinesService(db);
  }, 120_000);

  it('takes 10,000 items from a pasted list, reports the rows it could not read, and pages through them', async () => {
    const id = await draft();
    const started = Date.now();
    const bad: ImportRow[] = [
      { row: ROWS + 1, code: 'NO-SUCH-CODE', quantity: '', price: '10', unit: '' },
      { row: ROWS + 2, code: `CTL-${run}-1`, quantity: '', price: '10', unit: 'bucketful' },
      { row: ROWS + 3, code: `CTL-${run}-2`, quantity: '', price: '', unit: '' },
    ];
    let added = 0;
    const problems: number[] = [];
    for (const part of inChunks([...rows(ROWS), ...bad], IMPORT_CHUNK * 4)) {
      const r = await svc.importRows(ctx('buyer'), id, part);
      added += r.added;
      problems.push(...r.problems.map((p) => p.row));
    }
    expect(added).toBe(ROWS);
    expect(problems).toEqual([ROWS + 1, ROWS + 2, ROWS + 3]);
    expect(Date.now() - started).toBeLessThan(60_000);
    const page = await svc.page(companyId, id, { query: '', offset: 9_950, limit: 50 });
    expect(page.count).toBe(ROWS);
    expect(page.rows.at(-1)?.no).toBe(ROWS);
    // The unit is its own column and is the item's own when none was given; an empty limit stays empty, never a made-up one.
    expect(page.rows[0]).toMatchObject({ unit: unitCode, unitPrice: '100.00' });
    const open = await first(id);
    expect(open).toMatchObject({ maxQuantity: '', left: '' });
    const found = await svc.page(companyId, id, { query: 'Contract item 7', offset: 0, limit: 50 });
    expect(found.matching).toBeGreaterThan(0);
    expect(found.matching).toBeLessThan(ROWS);
    expect((await c.contracts.get(companyId, id))?.lineCount).toBe(ROWS);
  }, 180_000);

  it('changes and removes many lines at once, in single statements', async () => {
    const id = await draft();
    await paste(id, rows(3_000));
    expect((await svc.change(ctx('buyer'), id, { all: true }, { priceChangePercent: '5' })).changed).toBe(3_000);
    expect((await first(id)).unitPrice).toBe('105.00');
    expect((await svc.change(ctx('buyer'), id, { all: true }, { priceChangePercent: '-10' })).changed).toBe(3_000);
    expect((await first(id)).unitPrice).toBe('94.50');
    expect((await svc.change(ctx('buyer'), id, { query: 'Contract item 1' }, { unitPrice: '77.25' })).changed).toBeGreaterThan(0);
    expect((await first(id, 'Contract item 1')).unitPrice).toBe('77.25');
    expect((await svc.change(ctx('buyer'), id, { all: true }, { taxRate: '16' })).changed).toBe(3_000);
    expect((await svc.change(ctx('buyer'), id, { all: true }, { discountPercent: '2.5' })).changed).toBe(3_000);
    expect((await svc.change(ctx('buyer'), id, { all: true }, { maxQuantity: '500' })).changed).toBe(3_000);
    expect((await first(id)).maxQuantity).toBe('500.000');
    expect((await svc.change(ctx('buyer'), id, { all: true }, { maxQuantity: '' })).changed).toBe(3_000);
    expect((await first(id)).maxQuantity).toBe('');
    for (const patch of [{ unit: 'bucketful' }, { priceChangePercent: '-100' }, { unitPrice: 'free' }, { discountPercent: '101' }, { taxRate: '-1' }, { maxQuantity: '0' }, { unitPrice: '1', taxRate: '1' }]) {
      expect(await codeOf(svc.change(ctx('buyer'), id, { all: true }, patch))).toBe('INVALID');
    }
    const gone = await svc.remove(ctx('buyer'), id, { query: 'Contract item 1' });
    expect(gone.removed).toBeGreaterThan(0);
    expect((await svc.page(companyId, id, { query: '', offset: 0, limit: 1 })).count).toBe(3_000 - gone.removed);
  }, 180_000);

  it('saves edited lines by id, names each problem by line, and only the writer, on a draft', async () => {
    const id = await draft();
    await paste(id, rows(5));
    const page = await svc.page(companyId, id, { query: '', offset: 0, limit: 10 });
    const asForm = (r: (typeof page.rows)[number], over: Record<string, string> = {}) => ({ id: r.id, productId: r.productId, description: r.description, specification: '', unit: r.unit, unitPrice: r.unitPrice, discountPercent: r.discountPercent, taxRate: r.taxRate, maxQuantity: r.maxQuantity, ...over });
    const refused = await svc.upsert(ctx('buyer'), id, [asForm(required(page.rows[0]), { unitPrice: 'free' }), asForm(required(page.rows[1]), { unit: 'bucketful' }), asForm(required(page.rows[2]))]);
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(refused.problems.map((p) => p.key).sort()).toEqual([required(page.rows[0]).id, required(page.rows[1]).id].sort());
    const saved = await svc.upsert(ctx('buyer'), id, [asForm(required(page.rows[0]), { unitPrice: '250.50', taxRate: '16' }), { productId: '', description: 'Installation', specification: '', unit: unitCode, unitPrice: '5000', discountPercent: '0', taxRate: '16', maxQuantity: '' }]);
    expect(saved.ok).toBe(true);
    const after = await svc.page(companyId, id, { query: '', offset: 0, limit: 10 });
    expect(after.count).toBe(6);
    expect(after.rows[0]).toMatchObject({ unitPrice: '250.50', taxRate: '16.00' });
    expect(after.rows.at(-1)).toMatchObject({ description: 'Installation', productId: '' });
    expect(await codeOf(svc.importRows(ctx('someone-else'), id, rows(1)))).toBe('NOT_YOURS');
    expect(await codeOf(svc.remove(ctx('someone-else'), id, { all: true }))).toBe('NOT_YOURS');
    expect(await codeOf(svc.importRows(ctx('buyer'), randomUUID(), rows(1)))).toBe('NOT_FOUND');
  });

  it('adds stock items with their agreed price, refuses a missing one, and keeps the item’s own unit', async () => {
    const id = await draft();
    const none = await svc.addItems(ctx('buyer'), id, [{ productId: `prod_ct_${run}_3`, unitPrice: '', maxQuantity: '' }, { productId: 'prod_missing', unitPrice: '5', maxQuantity: '' }]);
    expect(none.ok).toBe(false);
    if (!none.ok) expect(none.problems.map((p) => p.key)).toEqual(['new-0', 'new-1']);
    expect(await svc.count(companyId, id)).toBe(0);
    const ok = await svc.addItems(ctx('buyer'), id, [{ productId: `prod_ct_${run}_3`, unitPrice: '12.50', maxQuantity: '40' }]);
    expect(ok).toEqual({ ok: true, added: 1 });
    expect(await first(id)).toMatchObject({ unit: unitCode, unitPrice: '12.50', maxQuantity: '40.000', description: 'Contract item 3' });
  });

  it('cannot be sent without a line, and once it is sent or approved its lines are fixed, in the service and in the database', async () => {
    const id = await draft();
    expect(await codeOf(c.contracts.submit(ctx('buyer'), id))).toBe('INVALID');
    await paste(id, rows(3));
    await c.contracts.submit(ctx('buyer'), id);
    expect(await codeOf(svc.importRows(ctx('buyer'), id, rows(1)))).toBe('NOT_DRAFT');
    expect(await codeOf(svc.change(ctx('buyer'), id, { all: true }, { priceChangePercent: '5' }))).toBe('NOT_DRAFT');
    await c.contracts.approve(ctx('boss'), id);
    expect(await codeOf(svc.remove(ctx('buyer'), id, { all: true }))).toBe('NOT_DRAFT');
    expect(await codeOf(db.execute(sql`UPDATE vendor_contract_lines SET unit_price = 1 WHERE contract_id = ${id}::uuid`))).not.toBe('OK');
    // What is read is still readable, with what has been ordered on each line.
    expect((await svc.page(companyId, id, { query: '', offset: 0, limit: 10 })).rows[0]).toMatchObject({ used: '0' });
  });

  it('is called off for 10,000 items in one order at its prices, and counts what each line has used', async () => {
    const id = await draft();
    await paste(id, rows(ROWS, { quantity: '' }));
    await c.contracts.submit(ctx('buyer'), id);
    await c.contracts.approve(ctx('boss'), id);
    const all = await db.select({ id: schema.vendorContractLines.id }).from(schema.vendorContractLines).where(eq(schema.vendorContractLines.contractId, id));
    expect(all).toHaveLength(ROWS);
    const started = Date.now();
    const order = await c.purchaseOrders.createFromContract(ctx('buyer'), id, all.map((l) => ({ contractLineId: l.id, quantity: '2' })), { expectedDate: '', notes: '' });
    expect(Date.now() - started).toBeLessThan(60_000);
    const [{ n } = { n: 0 }] = await db.execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM purchase_order_lines WHERE po_id = ${order.id}::uuid AND contract_line_id IS NOT NULL`);
    expect(n).toBe(ROWS);
    const used = await svc.page(companyId, id, { query: '', offset: 0, limit: 50 });
    expect(used.rows.every((r) => r.used === '2')).toBe(true);
    // A line that is not on the contract, or one asked twice, is refused by name.
    expect(await codeOf(c.purchaseOrders.createFromContract(ctx('buyer'), id, [{ contractLineId: randomUUID(), quantity: '1' }], { expectedDate: '', notes: '' }))).toBe('OVER_CONTRACT');
    const line = required(all[0]);
    expect(await codeOf(c.purchaseOrders.createFromContract(ctx('buyer'), id, [{ contractLineId: line.id, quantity: '1' }, { contractLineId: line.id, quantity: '1' }], { expectedDate: '', notes: '' }))).toBe('OVER_CONTRACT');
  }, 240_000);

  it('refuses a call-off beyond a line’s limit, and names the line', async () => {
    const id = await draft();
    await paste(id, [{ row: 1, code: `CTL-${run}-5`, quantity: '10', price: '100', unit: '' }]);
    await c.contracts.submit(ctx('buyer'), id);
    await c.contracts.approve(ctx('boss'), id);
    const line = required((await svc.page(companyId, id, { query: '', offset: 0, limit: 1 })).rows[0]);
    expect(await codeOf(c.purchaseOrders.createFromContract(ctx('buyer'), id, [{ contractLineId: line.id, quantity: '11' }], { expectedDate: '', notes: '' }))).toBe('OVER_CONTRACT');
    await c.purchaseOrders.createFromContract(ctx('buyer'), id, [{ contractLineId: line.id, quantity: '4' }], { expectedDate: '', notes: '' });
    expect(await first(id)).toMatchObject({ used: '4', left: '6' });
  });
});
