import { booksStart } from '@/server/testing/books-start';
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';

import { has, isRecord, readText, required } from '@/lib/values';
import { emptyBusiness, emptyFinancial, emptyProfile, type ProfileData } from '@/lib/vendor-profile';
import { emptyCategory } from '@/lib/prequalification';
import { emptyPoHeader, emptyPoLine, type PoLineForm } from '@/lib/purchase-order';
import type { RgnHeaderForm, RgnLineForm } from '@/lib/rgn';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import type * as mod_schema from '@/server/db/drizzle/schema';
import type { AppContainer } from '@/server/di/container';
import type { FinanceContext } from '@/server/domains/finance/errors';
import type { PortalActor } from './profile-service';

/** Needs a Postgres built from the migrations:  TEST_DATABASE_URL=postgres://... pnpm test */
const url = process.env.TEST_DATABASE_URL;

const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
const TODAY = new Date().toISOString().slice(0, 10);
const NO = { maySkipRfq: false, mayOverrideQualification: false };

describe.skipIf(!has(url))('the lines of a vendor invoice (database)', () => {
  let db: DrizzleDb;
  let schema: typeof mod_schema;
  let c: AppContainer;
  let companyId: string;
  let unit: { code: string; name: string };
  const run = randomUUID().slice(0, 6);
  let seq = 0;
  let catSeq = 0;
  let prodSeq = 0;

  const staff = (id: string): FinanceContext => ({ companyId, actor: { type: 'user', id }, origin: { surface: 'test', action: 'run' } });
  const codeOf = async (p: Promise<unknown>) => {
    try {
      await p;
      return 'OK';
    } catch (e) {
      if (isRecord(e) && typeof e.code === 'string') return e.code;
      const cause = isRecord(e) && isRecord(e.cause) ? readText(e.cause.code) : '';
      return cause === '' ? `OTHER:${(e as Error).message}` : cause;
    }
  };

  async function approvedVendor(): Promise<PortalActor> {
    seq += 1;
    const [u] = await db.insert(schema.users).values({ email: `si${String(seq)}.${run}@example.test`, passwordHash: 'x', name: 'Owner', role: 'vendor' }).returning();
    const vendorId = await c.vendors.registerBusiness({ companyId, userId: required(u).id, legalName: `SI Vendor ${run} ${String(seq)}`, email: `si${String(seq)}.${run}@example.test`, phone: null });
    const a: PortalActor = { vendorId, userId: required(u).id, portalRole: 'owner' };
    const p = c.vendorProfile;
    const profile: ProfileData = { ...emptyProfile(), country: 'Kenya', description: 'We supply solar panels and inverters to businesses.', physicalStreet: '1 Mombasa Road', physicalCity: '', physicalCityOther: 'Nairobi', phone: '+254 700 000 000' };
    await p.saveProfile(a, profile);
    await p.saveBusiness(a, { ...emptyBusiness(), registrationNo: 'CPR/2012/12345', registrationDate: '2012-03-04', taxId: `G${String(Date.now()).slice(-9)}${String(seq % 10)}` });
    await p.addDirector(a, { name: 'Wanjiru Kamau', idType: 'national_id', idNumber: '12345678', sharePercent: '100' });
    await p.addBank(a, { bankName: 'KCB', branch: 'Moi Avenue', accountName: 'Acme Ltd', accountNumber: `0123${String(seq).padStart(6, '0')}`, swift: '' });
    await p.saveFinancial(a, { ...emptyFinancial(), offeredPaymentTermDays: '30' });
    await p.saveContacts(a, [{ name: 'Wanjiru Kamau', role: 'management', email: `sw${String(seq)}.${run}@acme.test`, phone: '0700000000', isPrimary: true }]);
    for (const type of (await p.documentTypes(companyId)).filter((t) => t.requiredForAll)) {
      await p.addDocument(a, companyId, { documentTypeId: type.id, originalName: `${type.code}.pdf`, data: PDF, issuedOn: '2026-01-01', expiresOn: type.needsExpiry ? '2031-01-01' : '' });
    }
    await p.submit(a, companyId);
    const docs = await db.select().from(schema.vendorDocuments).where(eq(schema.vendorDocuments.vendorId, vendorId));
    for (const d of docs) await c.vendorReview.verifyDocument(staff('reviewer'), d.id, 'valid', '');
    await c.vendorReview.approve(staff('reviewer'), vendorId);
    return a;
  }

  async function product(stock: number, cost: string): Promise<string> {
    prodSeq += 1;
    const itemTypeId = `it_${run}_${String(prodSeq)}`;
    await db.insert(schema.itemTypes).values({ id: itemTypeId, code: Math.floor(Math.random() * 1e9), name: itemTypeId });
    const id = `prod_${randomUUID()}`;
    await db.insert(schema.products).values({ id, sku: `SI-${run}-${String(prodSeq)}`.toUpperCase(), stockCode: `SIS-${run}-${String(prodSeq)}`.toUpperCase(), name: `Receiving ${String(prodSeq)}`, slug: `si-${randomUUID()}`, itemTypeId, price: '999', costPrice: cost, stockQuantity: stock });
    return id;
  }

  /** A sent order with the lines given, for a qualified vendor; returns the order and its line ids. */
  async function sentOrder(v: PortalActor, lines: PoLineForm[], over: { currency?: string; confirm?: boolean; bulk?: number } = {}) {
    catSeq += 1;
    const cat = await c.categories.save(companyId, null, { ...emptyCategory(), code: `SI${String(catSeq)}_${run}`.toUpperCase(), name: `SI category ${String(catSeq)} ${run}` });
    await c.categories.setStatus(companyId, cat.id, 'open');
    const { ids } = await c.prequal.apply(v, companyId, [cat.id], TODAY);
    await c.prequal.submit(v, required(ids[0]));
    await c.prequalReview.take(staff('evaluator'), required(ids[0]));
    await c.prequalReview.approve(staff('decider'), required(ids[0]), { maxOrderValue: '', note: '' }, TODAY);
    const { id } = await c.purchaseOrders.saveDraft(staff('buyer'), null, { ...emptyPoHeader(TODAY), vendorId: v.vendorId, categoryId: cat.id, currency: over.currency ?? 'KES', noRfqReason: 'Test' }, lines, false);
    // A very large order: the extra lines are written while the order is still a draft.
    if (over.bulk !== undefined) await db.execute(sql`INSERT INTO purchase_order_lines (po_id, position, description, quantity, unit, unit_price, line_total) SELECT ${id}::uuid, n, 'Line ' || lpad(n::text, 5, '0'), 10, ${unit.code}, 10, 100 FROM generate_series(2, ${over.bulk}::int) AS n`);
    await c.purchaseOrders.submit(staff('buyer'), id, NO);
    await c.purchaseOrders.approve(staff('boss'), id);
    await c.purchaseOrders.send(staff('buyer'), id);
    if (over.confirm === true) await c.purchaseOrders.recordConfirmation(staff('buyer'), id, 'Phone', new Date());
    const got = required(await c.purchaseOrders.get(companyId, id));
    return { id, lines: got.lines.map((l) => l.id), number: required(got.po.number) };
  }

  const stockLine = (productId: string, over: Partial<PoLineForm> = {}): PoLineForm => ({ ...emptyPoLine(), productId, description: 'Solar panel 450W', quantity: '10', unit: unit.code, unitPrice: '100', discountPercent: '10', taxRate: '16', ...over });
  const header = (dn: string, date = TODAY): RgnHeaderForm => ({ receivedDate: date, deliveryNoteNo: dn, vehicle: 'KDA 123A', notes: '' });
  const rl = (poLineId: string, delivered: string, rejected = '', rejectReason = ''): RgnLineForm => ({ poLineId, delivered, rejected, rejectReason });
  const dn = () => `DN-${run}-${String(++seq)}`;
  const receive = async (poId: string, lines: RgnLineForm[], note = dn()) => {
    const { id } = await c.rgns.saveDraft(staff('storeman'), null, poId, header(note), lines);
    return { id, ...(await c.rgns.post(staff('storeman'), id)) };
  };

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    process.env.DATA_ENCRYPTION_KEY ??= Buffer.alloc(32, 7).toString('base64');
    ({ drizzleDb: db } = await import('@/server/db/drizzle/client'));
    schema = await import('@/server/db/drizzle/schema');
    const { getContainer } = await import('@/server/di/container');
    c = getContainer();
    const [company] = await db
      .insert(schema.companySettings)
      .values({ legalName: 'SI', tradingName: 'SI', email: 'buyer@si.test', phone: '1', streetAddress: 's', city: 'c', countyOrState: 'x', postalCode: '1', kraPin: 'P' })
      .returning();
    companyId = required(company).id;
    await c.reasonCodes.ensureSystemReasons(companyId);
    await c.finance.setup.applyTemplate(staff('reviewer'), 'kenya', { baseCurrency: 'KES', fiscalYearStart: booksStart(new Date(), 11) });
    await db.insert(schema.currencies).values({ code: 'KES', name: 'Kenyan shilling', symbol: 'KSh' }).onConflictDoNothing();
    const probe = await product(0, '1');
    const [p] = await db.select({ unitId: schema.products.baseUnitId }).from(schema.products).where(eq(schema.products.id, probe));
    const [u] = await db.select({ code: schema.unitsOfMeasure.code, name: schema.unitsOfMeasure.name }).from(schema.unitsOfMeasure).where(eq(schema.unitsOfMeasure.id, required(p).unitId));
    unit = required(u);
  });


  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    process.env.DATA_ENCRYPTION_KEY ??= Buffer.alloc(32, 7).toString('base64');
    ({ drizzleDb: db } = await import('@/server/db/drizzle/client'));
    schema = await import('@/server/db/drizzle/schema');
    const { getContainer } = await import('@/server/di/container');
    c = getContainer();
    const [company] = await db
      .insert(schema.companySettings)
      .values({ legalName: 'SI', tradingName: 'SI', email: 'buyer@si.test', phone: '1', streetAddress: 's', city: 'c', countyOrState: 'x', postalCode: '1', kraPin: 'P' })
      .returning();
    companyId = required(company).id;
    await c.reasonCodes.ensureSystemReasons(companyId);
    await c.finance.setup.applyTemplate(staff('reviewer'), 'kenya', { baseCurrency: 'KES', fiscalYearStart: booksStart(new Date(), 11) });
    await db.insert(schema.currencies).values({ code: 'KES', name: 'Kenyan shilling', symbol: 'KSh' }).onConflictDoNothing();
    const probe = await product(0, '1');
    const [p] = await db.select({ unitId: schema.products.baseUnitId }).from(schema.products).where(eq(schema.products.id, probe));
    const [u] = await db.select({ code: schema.unitsOfMeasure.code, name: schema.unitsOfMeasure.name }).from(schema.unitsOfMeasure).where(eq(schema.unitsOfMeasure.id, required(p).unitId));
    unit = required(u);
  });



  const open = async (v: PortalActor, poId: string) => (await c.invoicePortal.start(v, companyId, { poId, vendorInvoiceNo: `INV-${run}-${String(++seq)}` })).id;
  const rows = async (v: PortalActor, id: string, query = '', offset = 0, limit = 50) => {
    const out = await c.invoiceLines.page(v, id, { query, offset, limit });
    return out;
  };

  /** An order of three stock items, all received, and a draft invoice from it. */
  async function three() {
    const v = await approvedVendor();
    const a = await product(0, '10');
    const b = await product(0, '10');
    const d = await product(0, '10');
    const order = await sentOrder(v, [
      stockLine(a, { quantity: '10', unitPrice: '100', discountPercent: '0', taxRate: '16', description: 'Alpha' }),
      stockLine(b, { quantity: '20', unitPrice: '50', discountPercent: '10', taxRate: '0', description: 'Bravo' }),
      stockLine(d, { quantity: '5', unitPrice: '200', discountPercent: '0', taxRate: '16', description: 'Charlie' }),
    ], { confirm: true });
    await receive(order.id, order.lines.map((l, i) => rl(required(l), ['10', '20', '5'][i] ?? '1')));
    const id = await open(v, order.id);
    return { v, order, id, products: [a, b, d] };
  }

  describe('reading and saving', () => {
    it('starts from what arrived and reads it a page at a time with the amounts and the room worked out', async () => {
      const s = await three();
      const page = await rows(s.v, s.id);
      expect(page).toMatchObject({ count: 3, matching: 3, total: '3220.00' });
      expect(page.rows.map((r) => [r.no, r.description, r.quantity, r.unitPrice, r.orderPrice, r.goodsRoom])).toEqual([
        [1, 'Alpha', '10', '100.00', '100.00', '10'],
        [2, 'Bravo', '20', '45.00', '45.00', '20'],
        [3, 'Charlie', '5', '200.00', '200.00', '5'],
      ]);
      expect(page.rows[0]).toMatchObject({ net: '1000.00', tax: '160.00', total: '1160.00' });
      // 1,000 + 900 + 1,000 before tax, 160 + 0 + 160 tax.
      expect(await c.invoiceLines.summary(s.v, s.id)).toMatchObject({ lines: 3, over: 0, notOnIt: 0, subtotal: '2900.00', tax: '320.00', total: '3220.00' });
    });

    it('saves a changed quantity and price and gives the new total from the database', async () => {
      const s = await three();
      const [first] = (await rows(s.v, s.id)).rows;
      const out = await c.invoiceLines.save(s.v, s.id, [{ poLineId: required(first).id, quantity: '4', unitPrice: '120' }]);
      expect(out.problems).toEqual([]);
      expect(out.total).toBe('2616.80');
      expect(required((await rows(s.v, s.id)).rows[0])).toMatchObject({ quantity: '4', unitPrice: '120.00', net: '480.00', tax: '76.80' });
      expect((await c.invoicePortal.view(s.v, s.id)).total).toBe('2616.80');
    });

    it('names a line that cannot be saved by itself and keeps the others', async () => {
      const s = await three();
      const [x, y, z] = (await rows(s.v, s.id)).rows;
      const out = await c.invoiceLines.save(s.v, s.id, [
        { poLineId: required(x).id, quantity: '0', unitPrice: '100' },
        { poLineId: required(y).id, quantity: '7', unitPrice: '45' },
        { poLineId: required(z).id, quantity: '2', unitPrice: 'ten' },
        { poLineId: randomUUID(), quantity: '1', unitPrice: '1' },
        { poLineId: 'not an id', quantity: '1', unitPrice: '1' },
      ]);
      expect(out.problems.map((p) => p.key)).toEqual([required(x).id, required(z).id, expect.any(String), 'not an id']);
      expect((await rows(s.v, s.id)).rows.map((r) => r.quantity)).toEqual(['10', '7', '5']);
    });

    it('says on the line when it charges for more than arrived, and finds those lines', async () => {
      const s = await three();
      const [x] = (await rows(s.v, s.id)).rows;
      await c.invoiceLines.save(s.v, s.id, [{ poLineId: required(x).id, quantity: '11', unitPrice: '100' }]);
      const over = await rows(s.v, s.id, '@over');
      expect(over.matching).toBe(1);
      expect(over.rows[0]?.findings[0]).toMatchObject({ level: 'blocked' });
      expect(over.rows[0]?.findings[0]?.text).toContain('Only 10');
      expect(await c.invoiceLines.summary(s.v, s.id)).toMatchObject({ over: 1 });
      const higher = await rows(s.v, s.id, '@changed');
      expect(higher.matching).toBe(0);
    });

    it('finds lines by what the vendor types', async () => {
      const s = await three();
      expect((await rows(s.v, s.id, 'brav')).rows.map((r) => r.description)).toEqual(['Bravo']);
      expect((await rows(s.v, s.id, 'no such thing')).matching).toBe(0);
    });
  });

  describe('many lines at once', () => {
    it('takes lines off, adds back what is not on the invoice, and changes ticked, found or all lines', async () => {
      const s = await three();
      const all = (await rows(s.v, s.id)).rows;
      const gone = await c.invoiceLines.remove(s.v, s.id, { ids: [required(all[1]).id] });
      expect(gone).toMatchObject({ removed: 1, total: '2320.00' });
      expect(await c.invoiceLines.summary(s.v, s.id)).toMatchObject({ lines: 2, notOnIt: 1 });
      expect(await c.invoiceLines.addOpen(s.v, s.id)).toMatchObject({ added: 1, total: '3220.00' });
      // Half of everything, then back to all that arrived.
      await c.invoiceLines.save(s.v, s.id, all.map((r) => ({ poLineId: r.id, quantity: '1', unitPrice: '1' })));
      expect(await c.invoiceLines.change(s.v, s.id, { all: true }, { mode: 'all_room' })).toMatchObject({ changed: 3, skipped: 0 });
      // A line taken off and put back goes to the end.
      expect((await rows(s.v, s.id)).rows.map((r) => [r.description, r.quantity])).toEqual([['Alpha', '10'], ['Charlie', '5'], ['Bravo', '20']]);
      expect(await c.invoiceLines.change(s.v, s.id, { query: 'alpha' }, { mode: 'order_price' })).toMatchObject({ changed: 1 });
      expect(required((await rows(s.v, s.id)).rows[0]).unitPrice).toBe('100.00');
      expect(await c.invoiceLines.change(s.v, s.id, { all: true }, { mode: 'order_price' })).toMatchObject({ changed: 3 });
      expect((await rows(s.v, s.id)).rows.map((r) => r.unitPrice)).toEqual(['100.00', '200.00', '45.00']);
      expect((await c.invoiceLines.summary(s.v, s.id)).total).toBe('3220.00');
    });

    it('takes a pasted list by item code, adds a line that is not there and says what it could not read', async () => {
      const s = await three();
      const [a, b] = s.products;
      const skuOf = async (id: string | undefined) => required((await db.select({ sku: schema.products.sku }).from(schema.products).where(eq(schema.products.id, required(id))))[0]).sku;
      await c.invoiceLines.remove(s.v, s.id, { all: true });
      expect((await rows(s.v, s.id)).count).toBe(0);
      const out = await c.invoiceLines.importRows(s.v, s.id, [
        { row: 1, code: await skuOf(a), quantity: '6', price: '', unit: '' },
        { row: 2, code: await skuOf(b), quantity: '3', price: '44.50', unit: '' },
        { row: 3, code: 'NOPE-1', quantity: '1', price: '', unit: '' },
        { row: 4, code: await skuOf(a), quantity: 'many', price: '', unit: '' },
      ]);
      expect(out.added).toBe(2);
      expect(out.problems.map((p) => p.row)).toEqual([3, 4]);
      expect((await rows(s.v, s.id)).rows.map((r) => [r.description, r.quantity, r.unitPrice])).toEqual([['Alpha', '6', '100.00'], ['Bravo', '3', '44.50']]);
      // Pasting an item that is already there changes it.
      await c.invoiceLines.importRows(s.v, s.id, [{ row: 1, code: await skuOf(a), quantity: '9', price: '', unit: '' }]);
      expect(required((await rows(s.v, s.id)).rows[0]).quantity).toBe('9');
    });
  });

  describe('who may change them', () => {
    it('keeps another vendor out and locks an invoice that was sent', async () => {
      const s = await three();
      const other = await approvedVendor();
      expect(await codeOf(c.invoiceLines.page(other, s.id, { query: '', offset: 0, limit: 10 }))).toBe('NOT_FOUND');
      expect(await codeOf(c.invoiceLines.save(other, s.id, [{ poLineId: randomUUID(), quantity: '1', unitPrice: '1' }]))).toBe('NOT_FOUND');
      const readOnly: PortalActor = { ...s.v, portalRole: 'viewer' };
      expect(await codeOf(c.invoiceLines.remove(readOnly, s.id, { all: true }))).toBe('NOT_ALLOWED');
      await db.update(schema.supplierInvoices).set({ state: 'submitted' }).where(eq(schema.supplierInvoices.id, s.id));
      expect(await codeOf(c.invoiceLines.save(s.v, s.id, [{ poLineId: randomUUID(), quantity: '1', unitPrice: '1' }]))).toBe('LOCKED');
      expect(await codeOf(c.invoiceLines.addOpen(s.v, s.id))).toBe('LOCKED');
    });
  });

  describe('an invoice of ten thousand lines', () => {
    it('is started, read, found in, changed in bulk, saved and totalled in good time', async () => {
      const v = await approvedVendor();
      const prod = await product(0, '10');
      const order = await sentOrder(v, [stockLine(prod, { quantity: '10', unitPrice: '10', discountPercent: '0', taxRate: '0' })], { confirm: true, bulk: 10_000 });
      await db.execute(sql`UPDATE purchase_order_lines SET received_quantity = quantity WHERE po_id = ${order.id}::uuid`);
      const t0 = Date.now();
      const id = await open(v, order.id);
      expect(Date.now() - t0).toBeLessThan(30_000);
      const page = await rows(v, id, '', 9_950, 50);
      expect(page).toMatchObject({ count: 10_000, matching: 10_000 });
      expect(page.rows).toHaveLength(50);
      expect(page.rows[0]?.no).toBe(9_951);
      expect(await c.invoiceLines.summary(v, id)).toMatchObject({ lines: 10_000, over: 0, notOnIt: 0, subtotal: '1000000.00', total: '1000000.00' });
      const found = await rows(v, id, 'Line 07777');
      expect(found.matching).toBe(1);
      // Five hundred lines at once, then everything.
      const chunk = (await rows(v, id, '', 0, 200)).rows.concat((await rows(v, id, '', 200, 200)).rows, (await rows(v, id, '', 400, 100)).rows);
      const saved = await c.invoiceLines.save(v, id, chunk.map((r) => ({ poLineId: r.id, quantity: '2', unitPrice: '10' })));
      expect(saved.problems).toEqual([]);
      expect((await c.invoiceLines.summary(v, id)).subtotal).toBe('960000.00');
      const t1 = Date.now();
      expect(await c.invoiceLines.change(v, id, { all: true }, { mode: 'all_room' })).toMatchObject({ changed: 10_000, skipped: 0 });
      expect(Date.now() - t1).toBeLessThan(30_000);
      expect((await c.invoiceLines.summary(v, id)).subtotal).toBe('1000000.00');
      // Every line described "Line 0…" (2 to 9,999), found by a search and taken off at once.
      expect(await c.invoiceLines.remove(v, id, { query: 'Line 0' })).toMatchObject({ removed: 9_998 });
      expect((await c.invoiceLines.summary(v, id)).lines).toBe(2);
      expect(await c.invoiceLines.addOpen(v, id)).toMatchObject({ total: '1000000.00' });
      expect((await c.invoiceLines.summary(v, id)).lines).toBe(10_000);
    }, 240_000);
  });
});
