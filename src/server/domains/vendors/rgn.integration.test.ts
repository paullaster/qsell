import { booksStart } from '@/server/testing/books-start';
import { businessDate } from '@/server/kernel/numbering/business-date';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { and, eq, inArray, sql } from 'drizzle-orm';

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
import { RgnLinesService } from './rgn-lines-service';

/** Needs a Postgres built from the migrations:  TEST_DATABASE_URL=postgres://... pnpm test */
const url = process.env.TEST_DATABASE_URL;

const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
const TODAY = businessDate();
const NO = { maySkipRfq: false, mayOverrideQualification: false };

describe.skipIf(!has(url))('received goods notes (database)', () => {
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
    const [u] = await db.insert(schema.users).values({ email: `rg${String(seq)}.${run}@example.test`, passwordHash: 'x', name: 'Owner', role: 'vendor' }).returning();
    const vendorId = await c.vendors.registerBusiness({ companyId, userId: required(u).id, legalName: `RGN Vendor ${run} ${String(seq)}`, email: `rg${String(seq)}.${run}@example.test`, phone: null });
    const a: PortalActor = { vendorId, userId: required(u).id, portalRole: 'owner' };
    const p = c.vendorProfile;
    const profile: ProfileData = { ...emptyProfile(), country: 'Kenya', description: 'We supply solar panels and inverters to businesses.', physicalStreet: '1 Mombasa Road', physicalCity: '', physicalCityOther: 'Nairobi', phone: '+254 700 000 000' };
    await p.saveProfile(a, profile);
    await p.saveBusiness(a, { ...emptyBusiness(), registrationNo: 'CPR/2012/12345', registrationDate: '2012-03-04', taxId: `G${String(Date.now()).slice(-9)}${String(seq % 10)}` });
    await p.addDirector(a, { name: 'Wanjiru Kamau', idType: 'national_id', idNumber: '12345678', sharePercent: '100' });
    await p.addBank(a, { bankName: 'KCB', branch: 'Moi Avenue', accountName: 'Acme Ltd', accountNumber: `0123${String(seq).padStart(6, '0')}`, swift: '' });
    await p.saveFinancial(a, { ...emptyFinancial(), offeredPaymentTermDays: '30' });
    await p.saveContacts(a, [{ name: 'Wanjiru Kamau', role: 'management', email: `w${String(seq)}.${run}@acme.test`, phone: '0700000000', isPrimary: true }]);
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
    await db.insert(schema.products).values({ id, sku: `RG-${run}-${String(prodSeq)}`.toUpperCase(), stockCode: `RGS-${run}-${String(prodSeq)}`.toUpperCase(), name: `Receiving ${String(prodSeq)}`, slug: `rg-${randomUUID()}`, itemTypeId, price: '999', costPrice: cost, stockQuantity: stock });
    return id;
  }

  const stockOf = async (id: string) => required((await db.select().from(schema.products).where(eq(schema.products.id, id)))[0]);

  /** A sent order with the lines given, for a qualified vendor; returns the order and its line ids. */
  async function sentOrder(v: PortalActor, lines: PoLineForm[], over: { currency?: string; confirm?: boolean; bulk?: number } = {}) {
    catSeq += 1;
    const cat = await c.categories.save(companyId, null, { ...emptyCategory(), code: `RG${String(catSeq)}_${run}`.toUpperCase(), name: `RGN category ${String(catSeq)} ${run}` });
    await c.categories.setStatus(companyId, cat.id, 'open');
    const { ids } = await c.prequal.apply(v, companyId, [cat.id], TODAY);
    await c.prequal.submit(v, required(ids[0]));
    await c.prequalReview.take(staff('evaluator'), required(ids[0]));
    await c.prequalReview.approve(staff('decider'), required(ids[0]), { maxOrderValue: '', note: '' }, TODAY);
    const { id } = await c.purchaseOrders.saveDraft(staff('buyer'), null, { ...emptyPoHeader(TODAY), vendorId: v.vendorId, categoryId: cat.id, currency: over.currency ?? 'KES', noRfqReason: 'Test' }, lines, false);
    // A very large order: the extra lines are written while the order is still a draft, with no price so its value is the first line's alone.
    if (over.bulk !== undefined) await db.execute(sql`INSERT INTO purchase_order_lines (po_id, position, description, quantity, unit, unit_price, line_total) SELECT ${id}::uuid, n, 'Line ' || lpad(n::text, 5, '0'), 10, ${unit.code}, 0, 0 FROM generate_series(2, ${over.bulk}::int) AS n`);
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
      .values({ legalName: 'RG', tradingName: 'RG', email: 'buyer@rg.test', phone: '1', streetAddress: 's', city: 'c', countyOrState: 'x', postalCode: '1', kraPin: 'P' })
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

  describe('batches', () => {
    it('asks for no batch while receipts do not go into bins, and keeps what is written on a draft', async () => {
      const v = await approvedVendor();
      const prod = await product(0, '10');
      await db.update(schema.products).set({ tracking: 'lot_expiry' }).where(eq(schema.products.id, prod));
      const order = await sentOrder(v, [stockLine(prod)]);
      const out = await c.rgns.outstanding(companyId, order.id);
      expect(out.lines[0]).toMatchObject({ tracking: 'lot_expiry' });
      const line = { ...rl(required(order.lines[0]), '4'), lotCode: 'K2411', expiresOn: '2027-03-12', supplierLot: 'V-77' };
      const { id } = await c.rgns.saveDraft(staff('storeman'), null, order.id, header(dn()), [line]);
      const saved = required(await c.rgns.get(companyId, id));
      expect(saved.lines[0]?.l).toMatchObject({ lotCode: 'K2411', lotExpiresOn: '2027-03-12', supplierLot: 'V-77' });
      await c.rgns.post(staff('storeman'), id);
      expect((await stockOf(prod)).stockQuantity).toBe(4);
    });

    it('refuses a batch that makes no sense when the draft is saved', async () => {
      const v = await approvedVendor();
      const prod = await product(0, '10');
      const order = await sentOrder(v, [stockLine(prod)]);
      const bad = { ...rl(required(order.lines[0]), '4'), lotCode: 'K2411', expiresOn: '2027-02-30' };
      expect(await codeOf(c.rgns.saveDraft(staff('storeman'), null, order.id, header(dn()), [bad]))).toBe('INVALID');
    });
  });

  describe('receiving', () => {
    it('puts accepted stock in at the order’s net cost, raises the order’s counters, and moves the order along', async () => {
      const v = await approvedVendor();
      const prod = await product(5, '50');
      const order = await sentOrder(v, [stockLine(prod)]);
      const out = await c.rgns.outstanding(companyId, order.id);
      expect(out.lines[0]).toMatchObject({ toCome: '10', mostAcceptable: '10' });
      const first = await receive(order.id, [rl(required(order.lines[0]), '4')]);
      expect(first.number).toMatch(/^RGN-\d{4}-\d{5}$/);
      expect(await stockOf(prod)).toMatchObject({ stockQuantity: 9, costPrice: '90.00' });
      const moves = await db.select().from(schema.inventoryMovements).where(eq(schema.inventoryMovements.productId, prod));
      expect(moves.find((m) => m.changeType === 'purchase_order_receipt')).toMatchObject({ referenceId: first.number, changeAmount: 4 });
      let po = required(await c.purchaseOrders.get(companyId, order.id));
      expect(po.po.status).toBe('partially_received');
      expect(po.lines[0]?.receivedQuantity).toBe('4.000');
      await receive(order.id, [rl(required(order.lines[0]), '6')]);
      po = required(await c.purchaseOrders.get(companyId, order.id));
      expect(po.po.status).toBe('received');
      expect((await stockOf(prod)).stockQuantity).toBe(15);
      expect(po.events.map((e) => e.event)).toEqual(expect.arrayContaining(['goods_received']));
      expect(await codeOf(c.rgns.saveDraft(staff('storeman'), null, order.id, header(dn()), [rl(required(order.lines[0]), '1')]))).toBe('NOT_RECEIVABLE');
    });

    it('does not put refused goods into stock, and asks why they were refused', async () => {
      const v = await approvedVendor();
      const prod = await product(0, '10');
      const order = await sentOrder(v, [stockLine(prod, { discountPercent: '0' })]);
      const line = required(order.lines[0]);
      expect(await codeOf(c.rgns.saveDraft(staff('storeman'), null, order.id, header(dn()), [rl(line, '10', '3', '')]))).toBe('INVALID');
      expect(await codeOf(c.rgns.saveDraft(staff('storeman'), null, order.id, header(dn()), [rl(line, '10', '11', 'damaged')]))).toBe('INVALID');
      await receive(order.id, [rl(line, '10', '3', 'damaged')]);
      expect((await stockOf(prod)).stockQuantity).toBe(7);
      const po = required(await c.purchaseOrders.get(companyId, order.id));
      expect(po.lines[0]?.receivedQuantity).toBe('7.000');
      expect(po.po.status).toBe('partially_received');
    });

    it('refuses more than ordered beyond the tolerance, and accepts it within', async () => {
      const v = await approvedVendor();
      const prod = await product(0, '10');
      const order = await sentOrder(v, [stockLine(prod)]);
      const line = required(order.lines[0]);
      const over = await c.rgns.saveDraft(staff('storeman'), null, order.id, header(dn()), [rl(line, '11')]);
      expect(await codeOf(c.rgns.post(staff('storeman'), over.id))).toBe('OVER_RECEIPT');
      await c.purchaseOrders.saveSettings(staff('admin'), { rfqRequiredAbove: '', amendmentTolerancePercent: '0', receiptTolerancePercent: '10' });
      expect(await codeOf(c.rgns.post(staff('storeman'), over.id))).toBe('OK');
      expect((await stockOf(prod)).stockQuantity).toBe(11);
      await c.purchaseOrders.saveSettings(staff('admin'), { rfqRequiredAbove: '', amendmentTolerancePercent: '0', receiptTolerancePercent: '0' });
    });

    it('a delivery note number is received once, an order is received only once sent, and a blocked vendor is refused', async () => {
      const v = await approvedVendor();
      const prod = await product(0, '10');
      const order = await sentOrder(v, [stockLine(prod, { quantity: '20' })]);
      const line = required(order.lines[0]);
      const note = dn();
      await receive(order.id, [rl(line, '5')], note);
      const again = await c.rgns.saveDraft(staff('storeman'), null, order.id, header(note.toLowerCase()), [rl(line, '5')]);
      expect(await codeOf(c.rgns.post(staff('storeman'), again.id))).toBe('DUPLICATE_NOTE');
      expect((await stockOf(prod)).stockQuantity).toBe(5);
      await db.update(schema.vendors).set({ block: 'all' }).where(eq(schema.vendors.id, v.vendorId));
      const other = await c.rgns.saveDraft(staff('storeman'), null, order.id, header(dn()), [rl(line, '5')]);
      expect(await codeOf(c.rgns.post(staff('storeman'), other.id))).toBe('VENDOR_BLOCKED');
      await db.update(schema.vendors).set({ block: 'none' }).where(eq(schema.vendors.id, v.vendorId));
      // Not yet sent: an approved order takes no goods.
      const v2 = await approvedVendor();
      catSeq += 1;
      const cat = await c.categories.save(companyId, null, { ...emptyCategory(), code: `RGX${String(catSeq)}_${run}`.toUpperCase(), name: `RGN x ${String(catSeq)} ${run}` });
      await c.categories.setStatus(companyId, cat.id, 'open');
      const { ids } = await c.prequal.apply(v2, companyId, [cat.id], TODAY);
      await c.prequal.submit(v2, required(ids[0]));
      await c.prequalReview.take(staff('evaluator'), required(ids[0]));
      await c.prequalReview.approve(staff('decider'), required(ids[0]), { maxOrderValue: '', note: '' }, TODAY);
      const draft = await c.purchaseOrders.saveDraft(staff('buyer'), null, { ...emptyPoHeader(TODAY), vendorId: v2.vendorId, categoryId: cat.id, currency: 'KES', noRfqReason: 'x' }, [stockLine(prod)], false);
      expect(await codeOf(c.rgns.saveDraft(staff('storeman'), null, draft.id, header(dn()), [rl('00000000-0000-4000-8000-000000000000', '1')]))).toBe('NOT_RECEIVABLE');
    });

    it('refuses a unit that is not the one the product is counted in, and stock from a foreign-currency order; a line with no product needs neither', async () => {
      const v = await approvedVendor();
      const prod = await product(0, '10');
      const wrongUnit = await sentOrder(v, [stockLine(prod, { unit: 'DOZ' })]);
      const bad = await c.rgns.saveDraft(staff('storeman'), null, wrongUnit.id, header(dn()), [rl(required(wrongUnit.lines[0]), '1')]);
      expect(await codeOf(c.rgns.post(staff('storeman'), bad.id))).toBe('UNIT_MISMATCH');
      await db.insert(schema.currencies).values({ code: 'USD', name: 'US dollar', symbol: '$' }).onConflictDoNothing();
      const dollars = await sentOrder(v, [stockLine(prod)], { currency: 'USD' });
      const foreign = await c.rgns.saveDraft(staff('storeman'), null, dollars.id, header(dn()), [rl(required(dollars.lines[0]), '1')]);
      // Stock from a foreign-currency order needs the day's rate, and then costs what it is worth in the books' currency.
      expect(await codeOf(c.rgns.post(staff('storeman'), foreign.id))).toBe('NO_RATE');
      await c.finance.fx.setRate(staff('reviewer'), { currency: 'USD', effectiveOn: TODAY, rate: '130', note: 'test' });
      await c.rgns.post(staff('storeman'), foreign.id);
      const [costed] = await db.select().from(schema.rgnLines).where(eq(schema.rgnLines.rgnId, foreign.id));
      expect(Number(required(costed).unitCost)).toBe(90 * 130);
      const service = await sentOrder(v, [{ ...emptyPoLine(), description: 'Installation labour', quantity: '3', unit: 'DAY', unitPrice: '5000' }], { currency: 'USD' });
      await receive(service.id, [rl(required(service.lines[0]), '3')]);
      expect(required(await c.purchaseOrders.get(companyId, service.id)).po.status).toBe('received');
    });
  });

  describe('a posted note', () => {
    it('is fixed by the database, and a draft can be edited or cancelled', async () => {
      const v = await approvedVendor();
      const prod = await product(0, '10');
      const order = await sentOrder(v, [stockLine(prod)]);
      const line = required(order.lines[0]);
      const draft = await c.rgns.saveDraft(staff('storeman'), null, order.id, header(dn()), [rl(line, '2')]);
      await c.rgns.saveDraft(staff('storeman'), draft.id, order.id, header(dn()), [rl(line, '3')]);
      await c.rgns.cancelDraft(staff('storeman'), draft.id);
      expect(await codeOf(c.rgns.post(staff('storeman'), draft.id))).toBe('NOT_DRAFT');
      const posted = await receive(order.id, [rl(line, '2')]);
      expect(await codeOf(c.rgns.saveDraft(staff('storeman'), posted.id, order.id, header(dn()), [rl(line, '1')]))).toBe('NOT_DRAFT');
      expect(await codeOf(db.update(schema.rgnLines).set({ accepted: '9', delivered: '9' }).where(eq(schema.rgnLines.rgnId, posted.id)))).toBe('23001');
      expect(await codeOf(db.update(schema.rgns).set({ deliveryNoteNo: 'CHANGED' }).where(eq(schema.rgns.id, posted.id)))).toBe('23001');
      expect(await codeOf(db.delete(schema.rgns).where(eq(schema.rgns.id, posted.id)))).toBe('23001');
      expect(await codeOf(db.update(schema.purchaseOrderLines).set({ quantity: '99' }).where(eq(schema.purchaseOrderLines.id, line)))).toBe('23001');
    });
  });

  describe('reversing', () => {
    it('takes the stock out and reopens the order, with a reason, unless it was invoiced or the stock is gone', async () => {
      const v = await approvedVendor();
      const prod = await product(0, '10');
      const order = await sentOrder(v, [stockLine(prod)], { confirm: true });
      const line = required(order.lines[0]);
      const note = await receive(order.id, [rl(line, '10')]);
      expect(await codeOf(c.rgns.reverse(staff('storeman'), note.id, ' '))).toBe('NOTE_REQUIRED');
      // Some of it has been sold: the stock cannot be taken out.
      await db.update(schema.products).set({ stockQuantity: 6 }).where(eq(schema.products.id, prod));
      expect(await codeOf(c.rgns.reverse(staff('storeman'), note.id, 'Wrong order'))).toBe('STOCK_GONE');
      await db.update(schema.products).set({ stockQuantity: 10 }).where(eq(schema.products.id, prod));
      await db.update(schema.rgnLines).set({ invoicedQuantity: '4' }).where(eq(schema.rgnLines.rgnId, note.id));
      expect(await codeOf(c.rgns.reverse(staff('storeman'), note.id, 'Wrong order'))).toBe('ALREADY_INVOICED');
      await db.update(schema.rgnLines).set({ invoicedQuantity: '0' }).where(eq(schema.rgnLines.rgnId, note.id));
      await c.rgns.reverse(staff('storeman'), note.id, 'Wrong order');
      expect((await stockOf(prod)).stockQuantity).toBe(0);
      const po = required(await c.purchaseOrders.get(companyId, order.id));
      expect(po.po.status).toBe('confirmed');
      expect(po.lines[0]?.receivedQuantity).toBe('0.000');
      const moves = await db.select().from(schema.inventoryMovements).where(and(eq(schema.inventoryMovements.productId, prod), eq(schema.inventoryMovements.changeType, 'purchase_receipt_reversal')));
      expect(moves).toHaveLength(1);
      expect(await codeOf(c.rgns.reverse(staff('storeman'), note.id, 'again'))).toBe('NOT_POSTED');
      // The delivery note number is free to be received again after a reversal.
      const second = await c.rgns.saveDraft(staff('storeman'), null, order.id, header(required((await c.rgns.get(companyId, note.id))?.rgn.deliveryNoteNo)), [rl(line, '10')]);
      expect(await codeOf(c.rgns.post(staff('storeman'), second.id))).toBe('OK');
    });
  });

  describe('reports and the vendor’s view', () => {
    it('lists what was received and not invoiced, with its value and age, and drops it when invoiced', async () => {
      const v = await approvedVendor();
      const prod = await product(0, '10');
      const order = await sentOrder(v, [stockLine(prod)]);
      const note = await receive(order.id, [rl(required(order.lines[0]), '5')]);
      const report = await c.rgns.notInvoiced(companyId, TODAY);
      const row = report.rows.find((r) => r.rgn === note.number);
      expect(row).toMatchObject({ openQuantity: '5.000', value: '450.00', ageDays: 0, po: order.number });
      expect(report.totalValue).toBeGreaterThanOrEqual(450);
      const later = await c.rgns.notInvoiced(companyId, businessDate(new Date(Date.now() + 40 * 86_400_000)));
      expect(later.rows.find((r) => r.rgn === note.number)?.ageDays).toBe(40);
      await db.update(schema.rgnLines).set({ invoicedQuantity: '5' }).where(eq(schema.rgnLines.rgnId, note.id));
      expect((await c.rgns.notInvoiced(companyId, TODAY)).rows.some((r) => r.rgn === note.number)).toBe(false);
    });

    it('shows the vendor what was accepted and refused, and why, on its own orders only', async () => {
      const v = await approvedVendor();
      const other = await approvedVendor();
      const prod = await product(0, '10');
      const order = await sentOrder(v, [stockLine(prod)]);
      await receive(order.id, [rl(required(order.lines[0]), '10', '2', 'damaged')]);
      const view = await c.poPortal.load(v, order.id);
      expect(view.deliveries).toHaveLength(1);
      expect(view.deliveries[0]?.lines[0]).toMatchObject({ delivered: '10.000', accepted: '8.000', rejected: '2.000', rejectReason: 'damaged' });
      expect(await codeOf(c.poPortal.load(other, order.id))).toBe('NOT_FOUND');
    });
  });
  describe('counting at the dock in another unit', () => {
    /** An item kept in whole pieces that also comes in a case of 12. */
    async function withCase(size = '12') {
      const prod = await product(0, '10');
      const [base] = await db.select({ unitId: schema.products.baseUnitId }).from(schema.products).where(eq(schema.products.id, prod));
      const [cs] = await db.insert(schema.unitsOfMeasure).values({ code: `CS${run}${String(++seq)}`.toUpperCase(), name: `Case ${run} ${String(seq)}`, kind: 'packaging', decimals: 0 }).returning({ id: schema.unitsOfMeasure.id });
      await db.insert(schema.productUnits).values({ productId: prod, unitId: required(cs).id, qtyPerBase: size });
      return { prod, caseId: required(cs).id, baseId: required(base).unitId };
    }
    const saveSettings = (over: Partial<{ locationId: string; blindReceiving: boolean; otherUnits: boolean }> = {}) => c.rgns.saveSettings(staff('boss'), { locationId: '', blindReceiving: false, otherUnits: true, ...over });

    it('keeps the settings, with units on and the order showing by default', async () => {
      expect(await c.rgns.settings(companyId)).toMatchObject({ locationId: null, blindReceiving: false, otherUnits: true });
      await saveSettings({ blindReceiving: true, otherUnits: false });
      expect(await c.rgns.settings(companyId)).toMatchObject({ locationId: null, blindReceiving: true, otherUnits: false });
      expect(await codeOf(saveSettings({ locationId: randomUUID() }))).toBe('INVALID');
      await saveSettings();
    });

    it('offers the units of each item on the order, and none when other units are off', async () => {
      const v = await approvedVendor();
      const { prod, caseId, baseId } = await withCase();
      const order = await sentOrder(v, [stockLine(prod)]);
      const units = (await c.rgns.outstanding(companyId, order.id)).lines[0]?.units;
      expect(units?.map((u) => [u.id, u.size])).toEqual([[baseId, '1'], [caseId, '12.0000000000']]);
      await saveSettings({ otherUnits: false });
      expect((await c.rgns.outstanding(companyId, order.id)).lines[0]?.units).toEqual([]);
      await saveSettings();
    });

    it('takes a delivery counted in cases into stock as pieces, and shows it again as cases', async () => {
      const v = await approvedVendor();
      const { prod, caseId } = await withCase();
      const order = await sentOrder(v, [stockLine(prod, { quantity: '48' })]);
      const { id } = await c.rgns.saveDraft(staff('storeman'), null, order.id, header(dn()), [{ ...rl(required(order.lines[0]), '2', '1', 'damaged'), unitId: caseId }]);
      const saved = required(await c.rgns.get(companyId, id));
      expect(saved.lines[0]?.l).toMatchObject({ delivered: '24.000', rejected: '12.000', accepted: '12.000', unitId: caseId });
      expect(Number(saved.lines[0]?.l.unitSize)).toBe(12);
      await c.rgns.post(staff('storeman'), id);
      expect((await stockOf(prod)).stockQuantity).toBe(12);
      const po = required(await c.purchaseOrders.get(companyId, order.id));
      expect(po.lines[0]?.receivedQuantity).toBe('12.000');
    });

    it('does not call a delivery over the order when an order in cases is counted in cases', async () => {
      const v = await approvedVendor();
      const { prod, caseId } = await withCase('24');
      const [cs] = await db.select({ code: schema.unitsOfMeasure.code }).from(schema.unitsOfMeasure).where(eq(schema.unitsOfMeasure.id, caseId));
      const order = await sentOrder(v, [stockLine(prod, { quantity: '1000', unit: required(cs).code, unitPrice: '100', discountPercent: '0', taxRate: '0' })]);
      const lines = () => new RgnLinesService(db, c.rgns);
      const q = { query: '', offset: 0, limit: 50 };
      const id = (await c.rgns.saveHeader(staff('storeman'), null, order.id, header(dn()))).id;
      await lines().save(staff('storeman'), id, [rl(required(order.lines[0]), '1000')]);
      expect(required((await lines().page(companyId, id, q)).rows[0]).findings).toEqual([]);
      expect((await lines().summary(companyId, id)).findings).toEqual([]);
      await lines().save(staff('storeman'), id, [rl(required(order.lines[0]), '1500')]);
      const over = required((await lines().page(companyId, id, q)).rows[0]).findings;
      expect(over[0]?.text).toContain('500 ');
    });

    it('takes an order written in a case into stock as pieces: size fixed on the line, cost per piece, counts in cases or pieces, reversal and landed cost in pieces', async () => {
      const v = await approvedVendor();
      const { prod, caseId } = await withCase('5');
      const [cs] = await db.select({ code: schema.unitsOfMeasure.code }).from(schema.unitsOfMeasure).where(eq(schema.unitsOfMeasure.id, caseId));
      // 4 cases at 100 a case, no discount or tax: 20 a piece.
      const order = await sentOrder(v, [stockLine(prod, { quantity: '4', unit: required(cs).code, unitPrice: '100', discountPercent: '0', taxRate: '0' })]);
      const line = required(order.lines[0]);
      const stored = required((await db.select().from(schema.purchaseOrderLines).where(eq(schema.purchaseOrderLines.id, line)))[0]);
      expect(Number(stored.unitSize)).toBe(5);
      // Three cases arrive: 15 pieces in stock, at 20 each.
      const first = await receive(order.id, [rl(line, '3')]);
      expect(first.number).toMatch(/^RGN-/);
      const after = await stockOf(prod);
      expect(after.stockQuantity).toBe(15);
      expect(Number(after.costPrice)).toBe(20);
      expect(required((await db.select().from(schema.purchaseOrderLines).where(eq(schema.purchaseOrderLines.id, line)))[0]).receivedQuantity).toBe('3.000');
      // The last case is counted in pieces: 5 pieces are one case.
      const second = await c.rgns.saveDraft(staff('storeman'), null, order.id, header(dn()), [{ ...rl(line, '5'), unitId: (await db.select({ b: schema.products.baseUnitId }).from(schema.products).where(eq(schema.products.id, prod)))[0]?.b ?? '' }]);
      await c.rgns.post(staff('storeman'), second.id);
      expect((await stockOf(prod)).stockQuantity).toBe(20);
      expect(required((await db.select().from(schema.purchaseOrderLines).where(eq(schema.purchaseOrderLines.id, line)))[0]).receivedQuantity).toBe('4.000');
      // A charge on the first note is spread over the 15 pieces it brought in.
      const eligible = await c.landedCosts.eligibleLines(db, first.id);
      expect(eligible[0]?.quantity).toBe(15);
      expect(Number(eligible[0]?.unitCost)).toBe(20);
      // Reversing the second note takes 5 pieces out, and the order is back to three cases received.
      await c.rgns.reverse(staff('storeman'), second.id, 'Counted twice');
      expect((await stockOf(prod)).stockQuantity).toBe(15);
      expect(required((await db.select().from(schema.purchaseOrderLines).where(eq(schema.purchaseOrderLines.id, line)))[0]).receivedQuantity).toBe('3.000');
    });

    it('refuses a unit the item is not kept in, units that are switched off, and a count the item’s unit cannot hold', async () => {
      const v = await approvedVendor();
      const { prod, caseId } = await withCase();
      const stranger = (await db.insert(schema.unitsOfMeasure).values({ code: `PL${run}${String(++seq)}`.toUpperCase(), name: `Pallet ${run} ${String(seq)}`, kind: 'packaging', decimals: 0 }).returning({ id: schema.unitsOfMeasure.id }))[0];
      const order = await sentOrder(v, [stockLine(prod, { quantity: '48' })]);
      const line = required(order.lines[0]);
      expect(await codeOf(c.rgns.saveDraft(staff('storeman'), null, order.id, header(dn()), [{ ...rl(line, '1'), unitId: required(stranger).id }]))).toBe('INVALID');
      expect(await codeOf(c.rgns.saveDraft(staff('storeman'), null, order.id, header(dn()), [{ ...rl(line, '1'), unitId: randomUUID() }]))).toBe('INVALID');
      // Half a case of 5 pieces would be 2.5 pieces.
      const odd = await withCase('5');
      const order2 = await sentOrder(v, [stockLine(odd.prod, { quantity: '20' })]);
      expect(await codeOf(c.rgns.saveDraft(staff('storeman'), null, order2.id, header(dn()), [{ ...rl(required(order2.lines[0]), '0.5'), unitId: odd.caseId }]))).toBe('INVALID');
      await saveSettings({ otherUnits: false });
      expect(await codeOf(c.rgns.saveDraft(staff('storeman'), null, order.id, header(dn()), [{ ...rl(line, '1'), unitId: caseId }]))).toBe('INVALID');
      await saveSettings();
    });
  });

  describe('where the goods go', () => {
    let main: string;
    const place = async (name: string) => (await c.stockLocations.create(companyId, { code: `RC${run}${String(++seq)}`.toUpperCase(), name, kind: 'warehouse' })).id;
    const at = async (productId: string, locationId: string) => (await db.select().from(schema.stockBalances).where(and(eq(schema.stockBalances.productId, productId), eq(schema.stockBalances.locationId, locationId))))[0]?.onHand ?? 0;
    const note = (dnNo: string, locationId: string): RgnHeaderForm => ({ ...header(dnNo), locationId });

    beforeAll(async () => {
      main = (await c.stockLocations.ensureDefault(companyId)).id;
      await c.stockShadow.setShadow(companyId, false);
      await c.stockSettings.setLedgerMode(companyId, true, { requireCleanShadow: false });
    }, 60_000);
    afterAll(async () => {
      await c.rgns.saveSettings(staff('boss'), { locationId: '', blindReceiving: false, otherUnits: true });
      await c.stockSettings.setLedgerMode(companyId, false);
    }, 60_000);

    it('puts goods in the default location, then in the company’s receiving place, then in the place the note names', async () => {
      const v = await approvedVendor();
      const prod = await product(0, '10');
      const order = await sentOrder(v, [stockLine(prod, { quantity: '30' })]);
      const line = required(order.lines[0]);
      await receive(order.id, [rl(line, '1')]);
      expect(await at(prod, main)).toBe(1);
      const shed = await place('Receiving shed');
      await c.rgns.saveSettings(staff('boss'), { locationId: shed, blindReceiving: false, otherUnits: true });
      const second = await receive(order.id, [rl(line, '2')]);
      expect(await at(prod, shed)).toBe(2);
      expect((await db.select().from(schema.rgns).where(eq(schema.rgns.id, second.id)))[0]?.locationId).toBe(shed);
      const cold = await place('Cold room');
      const { id } = await c.rgns.saveDraft(staff('storeman'), null, order.id, note(dn(), cold), [rl(line, '4')]);
      await c.rgns.post(staff('storeman'), id);
      expect(await at(prod, cold)).toBe(4);
      expect(await at(prod, shed)).toBe(2);
      await c.rgns.reverse(staff('boss'), id, 'Wrong place');
      expect(await at(prod, cold)).toBe(0);
      await c.rgns.saveSettings(staff('boss'), { locationId: '', blindReceiving: false, otherUnits: true });
    });

    it('refuses a place that is not in use or does not exist', async () => {
      const v = await approvedVendor();
      const prod = await product(0, '10');
      const order = await sentOrder(v, [stockLine(prod)]);
      const gone = await place('Closed shed');
      await c.stockLocations.deactivate(companyId, gone);
      expect(await codeOf(c.rgns.saveDraft(staff('storeman'), null, order.id, note(dn(), gone), [rl(required(order.lines[0]), '1')]))).toBe('INVALID');
      expect(await codeOf(c.rgns.saveDraft(staff('storeman'), null, order.id, note(dn(), randomUUID()), [rl(required(order.lines[0]), '1')]))).toBe('INVALID');
    });

    it('puts goods into the bin named, with their batch, and refuses a bin of another place or a place without bins', async () => {
      const v = await approvedVendor();
      const prod = await product(0, '10');
      await db.update(schema.products).set({ tracking: 'lot_expiry' }).where(eq(schema.products.id, prod));
      const order = await sentOrder(v, [stockLine(prod, { quantity: '30' })]);
      const line = required(order.lines[0]);
      const racked = await place('Racked store');
      await c.stockBins.saveSetup(companyId, racked, { levels: ['Zone', 'Shelf'] }, 'tester');
      const storage = (await c.stockBins.ensureTypes(companyId)).find((t) => t.isSystem && t.role === 'storage')?.id;
      await c.stockBins.createLayout(companyId, racked, { patterns: ['A', '1 to 2'], binTypeId: storage }, 'tester');
      await c.stockBinModes.goLive(companyId, racked, 'tester');
      const bins = await db.select().from(schema.stockBins).where(and(eq(schema.stockBins.locationId, racked), eq(schema.stockBins.isLeaf, true)));
      const bin = required(bins[0]);
      const batch = { lotCode: `K${run}`, expiresOn: '2027-06-30' };
      const { id } = await c.rgns.saveDraft(staff('storeman'), null, order.id, note(dn(), racked), [{ ...rl(line, '5'), ...batch, binId: bin.id }]);
      await c.rgns.post(staff('storeman'), id);
      const held = await db.select().from(schema.stockBinBalances).where(and(eq(schema.stockBinBalances.locationId, racked), eq(schema.stockBinBalances.productId, prod)));
      expect(held.map((h) => [h.binId, h.onHand])).toEqual([[bin.id, 5]]);
      expect((await db.select().from(schema.rgnLines).where(eq(schema.rgnLines.rgnId, id)))[0]?.binId).toBe(bin.id);
      // A bin that belongs to another place, and a bin named for a place that has none.
      const other = await place('Other store');
      expect(await codeOf(c.rgns.saveDraft(staff('storeman'), null, order.id, note(dn(), other), [{ ...rl(line, '1'), ...batch, binId: bin.id }]))).toBe('INVALID');
      expect(await codeOf(c.rgns.saveDraft(staff('storeman'), null, order.id, note(dn(), racked), [{ ...rl(line, '1'), ...batch, binId: randomUUID() }]))).toBe('INVALID');
    });
  });
  describe('refusing goods, holding goods and asking a second person', () => {
    const all = (over: Record<string, unknown> = {}) => ({ locationId: '', blindReceiving: false, otherUnits: true, quarantineLocationId: '', minShelfLifeDays: 0, overDeliveryAction: 'refuse', approvalValue: 0, approverMustDiffer: true, allowNoOrder: false, noOrderMaxValue: 0, ...over });
    const settings = (over: Record<string, unknown> = {}) => c.rgns.saveSettings(staff('boss'), all(over));
    const asNote = async (poId: string, lines: RgnLineForm[], by = 'storeman') => (await c.rgns.saveDraft(staff(by), null, poId, header(dn()), lines)).id;

    it('starts a company with the usual reasons, keeps what it changes, and stops and restores one', async () => {
      const list = await c.rgns.reasons(companyId);
      expect(list.map((r) => r.code)).toEqual(['damaged', 'wrong_item', 'poor_quality', 'expired', 'short_shelf_life', 'other']);
      expect(list.find((r) => r.code === 'damaged')?.disposition).toBe('dispose');
      await c.rgns.saveReason(companyId, { code: `spill_${run}`, name: 'Spilled in transit', disposition: 'dispose' });
      expect(await codeOf(c.rgns.saveReason(companyId, { code: 'Bad Code', name: 'x', disposition: 'dispose' }))).toBe('INVALID');
      expect(await codeOf(c.rgns.saveReason(companyId, { code: `x_${run}`, name: 'x', disposition: 'burn' }))).toBe('INVALID');
      await c.rgns.setReasonActive(companyId, `spill_${run}`, false);
      expect((await c.rgns.reasons(companyId)).some((r) => r.code === `spill_${run}`)).toBe(false);
      expect((await c.rgns.reasons(companyId, { stopped: true })).some((r) => r.code === `spill_${run}`)).toBe(true);
    });

    it('keeps what happens to refused goods on the line, and refuses a reason that is not in the list', async () => {
      const v = await approvedVendor();
      const prod = await product(0, '10');
      const order = await sentOrder(v, [stockLine(prod)]);
      const line = required(order.lines[0]);
      expect(await codeOf(c.rgns.saveDraft(staff('storeman'), null, order.id, header(dn()), [rl(line, '10', '2', 'made_up')]))).toBe('INVALID');
      const id = await asNote(order.id, [rl(line, '10', '2', 'damaged')]);
      expect((await db.select().from(schema.rgnLines).where(eq(schema.rgnLines.rgnId, id)))[0]).toMatchObject({ disposition: 'dispose', rejectReason: 'damaged' });
      const id2 = await asNote(order.id, [rl(line, '10', '2', 'wrong_item')]);
      expect((await db.select().from(schema.rgnLines).where(eq(schema.rgnLines.rgnId, id2)))[0]?.disposition).toBe('return');
    });

    it('waits for a second person when more arrives than the order allows, if the company asks for one', async () => {
      const v = await approvedVendor();
      const prod = await product(0, '10');
      const order = await sentOrder(v, [stockLine(prod)]);
      const line = required(order.lines[0]);
      await settings();
      const refused = await asNote(order.id, [rl(line, '12')]);
      expect(await codeOf(c.rgns.post(staff('storeman'), refused))).toBe('OVER_RECEIPT');
      await settings({ overDeliveryAction: 'approval' });
      const id = await asNote(order.id, [rl(line, '12')]);
      const waiting = await c.rgns.post(staff('storeman'), id);
      expect(waiting).toMatchObject({ number: null, waiting: true });
      expect((await db.select().from(schema.rgns).where(eq(schema.rgns.id, id)))[0]).toMatchObject({ status: 'awaiting_approval', submittedBy: 'storeman' });
      expect((await stockOf(prod)).stockQuantity).toBe(0);
      expect(await codeOf(c.rgns.approve(staff('storeman'), id))).toBe('SAME_PERSON');
      const done = await c.rgns.approve(staff('manager'), id);
      expect(done.number).toMatch(/^RGN-/);
      expect((await stockOf(prod)).stockQuantity).toBe(12);
      expect((await db.select().from(schema.rgns).where(eq(schema.rgns.id, id)))[0]).toMatchObject({ status: 'posted', approvedBy: 'manager' });
      await settings();
    });

    it('sends a note back to its writer with what has to change, and lets the writer fix it', async () => {
      const v = await approvedVendor();
      const prod = await product(0, '10');
      const order = await sentOrder(v, [stockLine(prod)]);
      const line = required(order.lines[0]);
      await settings({ overDeliveryAction: 'approval' });
      const id = await asNote(order.id, [rl(line, '12')]);
      await c.rgns.post(staff('storeman'), id);
      expect(await codeOf(c.rgns.sendBack(staff('manager'), id, ' '))).toBe('NOTE_REQUIRED');
      await c.rgns.sendBack(staff('manager'), id, 'Refuse the two extra');
      expect((await db.select().from(schema.rgns).where(eq(schema.rgns.id, id)))[0]).toMatchObject({ status: 'draft', approvalReasons: 'Sent back: Refuse the two extra' });
      await c.rgns.saveDraft(staff('storeman'), id, order.id, header(dn()), [rl(line, '12', '2', 'wrong_item')]);
      expect((await c.rgns.post(staff('storeman'), id)).number).toMatch(/^RGN-/);
      await settings();
    });

    it('waits for a second person when a note is worth more than the company’s limit, unless the poster may approve and the company allows it', async () => {
      const v = await approvedVendor();
      const prod = await product(0, '10');
      const order = await sentOrder(v, [stockLine(prod)]);
      const line = required(order.lines[0]);
      await settings({ approvalValue: 50 });
      expect(await c.rgns.post(staff('storeman'), await asNote(order.id, [rl(line, '5')]))).toMatchObject({ waiting: true });
      await settings({ approvalValue: 50, approverMustDiffer: false });
      const own = await asNote(order.id, [rl(line, '1')]);
      expect(await c.rgns.post(staff('storeman'), own)).toMatchObject({ waiting: true });
      const mine = await asNote(order.id, [rl(line, '5')]);
      expect((await c.rgns.post(staff('boss'), mine, { mayApprove: true })).number).toMatch(/^RGN-/);
      await settings();
    });

    it('takes a lower tolerance and a longer shelf life for one vendor and one category than the company’s', async () => {
      const v = await approvedVendor();
      const prod = await product(0, '10');
      const order = await sentOrder(v, [stockLine(prod, { quantity: '100' })]);
      const line = required(order.lines[0]);
      await db.update(schema.products).set({ tracking: 'lot_expiry' }).where(eq(schema.products.id, prod));
      await c.rgns.saveRule(companyId, { vendorId: v.vendorId, categoryId: '', overPercent: '0', minShelfLifeDays: '90' });
      expect(await codeOf(c.rgns.saveRule(companyId, { vendorId: '', categoryId: '', overPercent: '1', minShelfLifeDays: '' }))).toBe('INVALID');
      expect(await codeOf(c.rgns.saveRule(companyId, { vendorId: v.vendorId, categoryId: '', overPercent: '', minShelfLifeDays: '' }))).toBe('INVALID');
      expect((await c.rgns.rules(companyId)).find((x) => x.vendorId === v.vendorId)).toMatchObject({ overPercent: 0, minShelfLifeDays: 90 });
      const soon = businessDate(new Date(Date.now() + 30 * 86_400_000));
      const short = await asNote(order.id, [{ ...rl(line, '10'), lotCode: 'S1', expiresOn: soon }]);
      expect(await c.rgns.post(staff('storeman'), short)).toMatchObject({ waiting: true });
      const expired = await asNote(order.id, [{ ...rl(line, '10'), lotCode: 'S2', expiresOn: '2020-01-01' }]);
      expect(await codeOf(c.rgns.post(staff('storeman'), expired))).toBe('REFUSED_BY_RULE');
      const rule = (await c.rgns.rules(companyId)).find((x) => x.vendorId === v.vendorId);
      await c.rgns.deleteRule(companyId, required(rule).id);
      expect((await c.rgns.rules(companyId)).some((x) => x.vendorId === v.vendorId)).toBe(false);
    });
  });

  describe('goods held for inspection', () => {
    let main: string;
    beforeAll(async () => {
      main = (await c.stockLocations.ensureDefault(companyId)).id;
      await c.stockShadow.setShadow(companyId, false);
      await c.stockSettings.setLedgerMode(companyId, true, { requireCleanShadow: false });
    }, 60_000);
    afterAll(async () => {
      await c.rgns.saveSettings(staff('boss'), { locationId: '', blindReceiving: false, otherUnits: true });
      await c.stockSettings.setLedgerMode(companyId, false);
    }, 60_000);
    const at = async (productId: string, locationId: string) => (await db.select().from(schema.stockBalances).where(and(eq(schema.stockBalances.productId, productId), eq(schema.stockBalances.locationId, locationId))))[0]?.onHand ?? 0;

    it('puts the held part into the quarantine place and the rest on the shelf, and takes both out on a reversal', async () => {
      const v = await approvedVendor();
      const prod = await product(0, '10');
      const order = await sentOrder(v, [stockLine(prod, { quantity: '30' })]);
      const line = required(order.lines[0]);
      const held = await c.stockLocations.create(companyId, { code: `QH${run}${String(++seq)}`.toUpperCase(), name: 'Quarantine', kind: 'warehouse' });
      expect(await codeOf(c.rgns.saveDraft(staff('storeman'), null, order.id, header(dn()), [{ ...rl(line, '10'), held: '4' }]))).toBe('INVALID');
      await c.rgns.saveSettings(staff('boss'), { locationId: '', blindReceiving: false, otherUnits: true, quarantineLocationId: held.id });
      expect(await codeOf(c.rgns.saveDraft(staff('storeman'), null, order.id, header(dn()), [{ ...rl(line, '10'), held: '11' }]))).toBe('INVALID');
      const { id } = await c.rgns.saveDraft(staff('storeman'), null, order.id, header(dn()), [{ ...rl(line, '10'), held: '4' }]);
      await c.rgns.post(staff('storeman'), id);
      expect(await at(prod, main)).toBe(6);
      expect(await at(prod, held.id)).toBe(4);
      expect((await db.select().from(schema.rgnLines).where(eq(schema.rgnLines.rgnId, id)))[0]).toMatchObject({ heldLocationId: held.id });
      await c.rgns.reverse(staff('boss'), id, 'Wrong delivery');
      expect(await at(prod, main)).toBe(0);
      expect(await at(prod, held.id)).toBe(0);
      await c.rgns.saveSettings(staff('boss'), { locationId: '', blindReceiving: false, otherUnits: true });
    });

    it('puts goods under duty suspension into the bonded place, refuses it where none is set, and takes them out from there on a reversal', async () => {
      const v = await approvedVendor();
      const prod = await product(0, '10');
      const order = await sentOrder(v, [stockLine(prod, { quantity: '30' })]);
      const line = required(order.lines[0]);
      const bondedPlace = await c.stockLocations.create(companyId, { code: `BD${run}${String(++seq)}`.toUpperCase(), name: 'Bonded store', kind: 'warehouse' });
      expect(await codeOf(c.rgns.saveDraft(staff('storeman'), null, order.id, header(dn()), [{ ...rl(line, '10'), inBond: true }]))).toBe('INVALID');
      await c.rgns.saveSettings(staff('boss'), { locationId: '', blindReceiving: false, otherUnits: true, bondedLocationId: bondedPlace.id });
      const { id } = await c.rgns.saveDraft(staff('storeman'), null, order.id, header(dn()), [{ ...rl(line, '10'), inBond: true }]);
      await c.rgns.post(staff('storeman'), id);
      expect(await at(prod, bondedPlace.id)).toBe(10);
      expect(await at(prod, main)).toBe(0);
      await c.rgns.reverse(staff('boss'), id, 'Not ours');
      expect(await at(prod, bondedPlace.id)).toBe(0);
      await c.rgns.saveSettings(staff('boss'), { locationId: '', blindReceiving: false, otherUnits: true });
    });
  });
  describe('goods that arrive without an order', () => {
    const category = async () => {
      catSeq += 1;
      return (await c.categories.save(companyId, null, { ...emptyCategory(), code: `NO${String(catSeq)}_${run}`.toUpperCase(), name: `No order category ${String(catSeq)} ${run}` })).id;
    };
    const set = (over: Record<string, unknown>) => c.rgns.saveSettings(staff('boss'), { locationId: '', blindReceiving: false, otherUnits: true, ...over });
    afterAll(async () => { await set({}); });

    it('is refused unless the company allows it', async () => {
      const v = await approvedVendor();
      const prod = await product(0, '10');
      await set({ allowNoOrder: false });
      expect(await codeOf(c.rgns.receiveWithoutOrder(staff('storeman'), c.purchaseOrders, { vendorId: v.vendorId, categoryId: await category(), header: header(dn()), items: [{ productId: prod, quantity: '5', unitPrice: '20' }] }))).toBe('NOT_ALLOWED');
    });

    it('makes a sent order marked as made at the dock, writes the note against it, and posts like any other', async () => {
      const v = await approvedVendor();
      const prod = await product(0, '10');
      await set({ allowNoOrder: true });
      const { id } = await c.rgns.receiveWithoutOrder(staff('storeman'), c.purchaseOrders, { vendorId: v.vendorId, categoryId: await category(), header: header(dn()), items: [{ productId: prod, quantity: '5', unitPrice: '20' }] });
      const note = required(await c.rgns.get(companyId, id));
      expect(note.poStatus).toBe('sent');
      const po = required(await c.purchaseOrders.get(companyId, note.rgn.poId));
      expect(po.po).toMatchObject({ noRfq: true, noRfqReason: 'Goods arrived without an order' });
      expect(po.po.number).toMatch(/^PO-/);
      expect(note.lines[0]?.l).toMatchObject({ delivered: '5.000', accepted: '5.000' });
      await c.rgns.post(staff('storeman'), id);
      expect((await stockOf(prod)).stockQuantity).toBe(5);
      expect(required(await c.purchaseOrders.get(companyId, note.rgn.poId)).po.status).toBe('received');
    });

    it('refuses a delivery worth more than the limit, an item twice, and a service that is not kept in stock', async () => {
      const v = await approvedVendor();
      const prod = await product(0, '10');
      await set({ allowNoOrder: true, noOrderMaxValue: 50 });
      const cat = await category();
      expect(await codeOf(c.rgns.receiveWithoutOrder(staff('storeman'), c.purchaseOrders, { vendorId: v.vendorId, categoryId: cat, header: header(dn()), items: [{ productId: prod, quantity: '5', unitPrice: '20' }] }))).toBe('TOO_MUCH');
      expect(await codeOf(c.rgns.receiveWithoutOrder(staff('storeman'), c.purchaseOrders, { vendorId: v.vendorId, categoryId: cat, header: header(dn()), items: [{ productId: prod, quantity: '1', unitPrice: '1' }, { productId: prod, quantity: '1', unitPrice: '1' }] }))).toBe('INVALID');
      expect(await codeOf(c.rgns.receiveWithoutOrder(staff('storeman'), c.purchaseOrders, { vendorId: v.vendorId, categoryId: cat, header: header(dn()), items: [{ productId: 'prod_nobody', quantity: '1', unitPrice: '1' }] }))).toBe('INVALID');
    });

    it('cancels the order it made when the note cannot be written', async () => {
      const v = await approvedVendor();
      const prod = await product(0, '10');
      await set({ allowNoOrder: true });
      const before = await db.select().from(schema.purchaseOrders).where(eq(schema.purchaseOrders.vendorId, v.vendorId));
      expect(await codeOf(c.rgns.receiveWithoutOrder(staff('storeman'), c.purchaseOrders, { vendorId: v.vendorId, categoryId: await category(), header: { ...header(''), deliveryNoteNo: '' }, items: [{ productId: prod, quantity: '5', unitPrice: '20' }] }))).toBe('INVALID');
      const after = await db.select().from(schema.purchaseOrders).where(eq(schema.purchaseOrders.vendorId, v.vendorId));
      expect(after.length - before.length).toBe(1);
      expect(after.find((p) => !before.some((b) => b.id === p.id))?.status).toBe('cancelled');
    });
  });
  describe('one delivery carrying goods for several orders', () => {
    it('lets one delivery note be received once for each order, groups the notes, and shows each the others', async () => {
      const v = await approvedVendor();
      const a = await product(0, '10');
      const b = await product(0, '10');
      const first = await sentOrder(v, [stockLine(a)]);
      const second = await sentOrder(v, [stockLine(b)]);
      const shared = dn();
      const one = await c.rgns.saveDraft(staff('storeman'), null, first.id, header(shared), [rl(required(first.lines[0]), '4')]);
      await c.rgns.post(staff('storeman'), one.id);
      const two = await c.rgns.saveDraft(staff('storeman'), null, second.id, header(shared), [rl(required(second.lines[0]), '6')], one.id);
      await c.rgns.post(staff('storeman'), two.id);
      const notes = await db.select().from(schema.rgns).where(inArray(schema.rgns.id, [one.id, two.id]));
      expect(new Set(notes.map((n) => n.groupId))).toEqual(new Set([one.id]));
      expect((await c.rgns.sameDelivery(companyId, two.id)).map((n) => n.id)).toEqual([one.id]);
      expect((await c.rgns.sameDelivery(companyId, one.id)).map((n) => n.id)).toEqual([two.id]);
      expect((await stockOf(a)).stockQuantity).toBe(4);
      expect((await stockOf(b)).stockQuantity).toBe(6);
      // The same note again for the same order is still refused.
      const again = await c.rgns.saveDraft(staff('storeman'), null, first.id, header(shared), [rl(required(first.lines[0]), '1')]);
      expect(await codeOf(c.rgns.post(staff('storeman'), again.id))).toBe('DUPLICATE_NOTE');
    });

    it('posts the whole delivery together, and posts none of it when one order stops', async () => {
      const v = await approvedVendor();
      const a = await product(0, '10');
      const b = await product(0, '10');
      const first = await sentOrder(v, [stockLine(a)]);
      const second = await sentOrder(v, [stockLine(b)]);
      const shared = dn();
      const one = await c.rgns.saveDraft(staff('storeman'), null, first.id, header(shared), [rl(required(first.lines[0]), '4')]);
      const two = await c.rgns.saveDraft(staff('storeman'), null, second.id, header(shared), [rl(required(second.lines[0]), '9999')], one.id);
      // The second order cannot take that much: the first is not posted either.
      expect(await codeOf(c.rgns.postDelivery(staff('storeman'), one.id))).toMatch(/REFUSED_BY_RULE|OVER_RECEIPT/);
      expect((await stockOf(a)).stockQuantity).toBe(0);
      const kept = await db.select({ status: schema.rgns.status }).from(schema.rgns).where(inArray(schema.rgns.id, [one.id, two.id]));
      expect(kept.map((n) => n.status)).toEqual(['draft', 'draft']);
      // Put right, the delivery goes in whole.
      await c.rgns.saveDraft(staff('storeman'), two.id, second.id, header(shared), [rl(required(second.lines[0]), '6')], one.id);
      const done = await c.rgns.postDelivery(staff('storeman'), one.id);
      expect(done.posted).toHaveLength(2);
      expect(done.waiting).toBeNull();
      expect((await stockOf(a)).stockQuantity).toBe(4);
      expect((await stockOf(b)).stockQuantity).toBe(6);
      expect(await codeOf(c.rgns.postDelivery(staff('storeman'), one.id))).toBe('NOT_DRAFT');
    });

    it('refuses to put an order of another vendor into a delivery', async () => {
      const v = await approvedVendor();
      const other = await approvedVendor();
      const a = await product(0, '10');
      const first = await sentOrder(v, [stockLine(a)]);
      const foreign = await sentOrder(other, [stockLine(a)]);
      const one = await c.rgns.saveDraft(staff('storeman'), null, first.id, header(dn()), [rl(required(first.lines[0]), '1')]);
      expect(await codeOf(c.rgns.saveDraft(staff('storeman'), null, foreign.id, header(dn()), [rl(required(foreign.lines[0]), '1')], one.id))).toBe('INVALID');
    });
  });
  describe('how a vendor delivered', () => {
    it('counts refused lines, late deliveries and orders closed short, for the period asked', async () => {
      const v = await approvedVendor();
      const a = await product(0, '10');
      const b = await product(0, '10');
      const first = await sentOrder(v, [stockLine(a)]);
      const second = await sentOrder(v, [stockLine(b)]);
      await db.update(schema.purchaseOrders).set({ expectedDate: '2000-01-01' }).where(eq(schema.purchaseOrders.id, first.id));
      await receive(first.id, [rl(required(first.lines[0]), '10', '2', 'damaged')]);
      await receive(second.id, [rl(required(second.lines[0]), '5')]);
      const mine = async (from: string, to: string) => (await c.rgns.performance(companyId, { from, to, limit: 50 })).rows.find((r) => r.vendorId === v.vendorId);
      const row = await mine('2000-01-01', '2100-01-01');
      expect(row).toMatchObject({ notes: 2, lines: 2, refusedLines: 1, refusedPercent: 50, datedNotes: 1, lateNotes: 1, latePercent: 100, shortPercent: null });
      expect(row?.mostDaysLate).toBeGreaterThan(1000);
      // Closing the second order with part of it still missing counts as short.
      await db.update(schema.purchaseOrders).set({ status: 'closed' }).where(eq(schema.purchaseOrders.id, second.id));
      expect(await mine('2000-01-01', '2100-01-01')).toMatchObject({ shortLines: 1, closedLines: 1, shortPercent: 100 });
      // A period before any delivery has no row for the vendor.
      expect(await mine('1990-01-01', '1990-12-31')).toBeUndefined();
    });
  });

  describe('charges listed on a delivery', () => {
    const charge = (over: Partial<{ kind: string; description: string; reference: string; amount: string; method: 'value' | 'quantity' }> = {}) => ({ kind: 'freight', description: 'Truck from the port', reference: `INV-${run}-${String(++seq)}`, amount: '1200', method: 'value' as const, ...over });

    it('keeps the charges on the draft and makes each a landed cost draft when the note is posted, for another person to post', async () => {
      const v = await approvedVendor();
      const prod = await product(0, '10');
      const order = await sentOrder(v, [stockLine(prod)]);
      const line = required(order.lines[0]);
      const { id } = await c.rgns.saveDraft(staff('storeman'), null, order.id, header(dn()), [rl(line, '10')], null, [charge(), charge({ kind: 'excise', description: 'Excise on the spirits', amount: '3000.50', method: 'quantity' })]);
      expect((await c.rgns.charges(companyId, id)).listed.map((x) => [x.kind, x.amount])).toEqual([['freight', '1200.00'], ['excise', '3000.50']]);
      expect((await c.rgns.charges(companyId, id)).made).toEqual([]);
      await c.rgns.post(staff('storeman'), id);
      const made = (await c.rgns.charges(companyId, id)).made;
      expect(made.map((x) => [x.kind, x.status, x.amount])).toEqual([['freight', 'draft', '1200.00'], ['excise', 'draft', '3000.50']]);
      expect(await codeOf(c.landedCosts.post(staff('storeman'), required(made[0]).id))).toBe('FOUR_EYES');
      expect((await c.landedCosts.post(staff('boss'), required(made[0]).id)).number).toMatch(/^LCA-/);
    });

    it('refuses a charge that is not an amount, has no document number, or is listed twice', async () => {
      const v = await approvedVendor();
      const prod = await product(0, '10');
      const order = await sentOrder(v, [stockLine(prod)]);
      const line = required(order.lines[0]);
      const save = (charges: ReturnType<typeof charge>[]) => c.rgns.saveDraft(staff('storeman'), null, order.id, header(dn()), [rl(line, '10')], null, charges);
      expect(await codeOf(save([charge({ amount: '0' })]))).toBe('INVALID');
      expect(await codeOf(save([charge({ reference: '' })]))).toBe('INVALID');
      expect(await codeOf(save([charge({ kind: 'bribe' })]))).toBe('INVALID');
      const same = charge();
      expect(await codeOf(save([same, same]))).toBe('INVALID');
    });
  });
  describe('excise stamps and returnable containers', () => {
    const stamped = (poLineId: string, delivered: string, stamps: { prefix: string; from: string; to: string }[]): RgnLineForm => ({ ...rl(poLineId, delivered), stamps });
    const series = () => `S${String(Date.now()).slice(-6)}${String(++seq)}`.slice(0, 10);

    it('keeps stamp ranges on the line, lists them on the register once posted, and counts stamps off', async () => {
      const v = await approvedVendor();
      const prod = await product(0, '10');
      const order = await sentOrder(v, [stockLine(prod, { quantity: '100' })]);
      const line = required(order.lines[0]);
      const sr = series();
      const { id } = await c.rgns.saveDraft(staff('storeman'), null, order.id, header(dn()), [stamped(line, '100', [{ prefix: sr, from: '1000', to: '1099' }])]);
      expect([...(await c.rgns.stampsOf(id)).values()][0]?.[0]).toMatchObject({ prefix: sr.toUpperCase(), from: 1000, to: 1099 });
      expect((await c.rgns.stampRegister(companyId, { query: sr })).rows).toEqual([]);
      await c.rgns.post(staff('storeman'), id);
      const found = (await c.rgns.stampRegister(companyId, { query: sr })).rows;
      expect(found).toHaveLength(1);
      expect(found[0]).toMatchObject({ size: 100, used: 0, destroyed: 0, left: 100 });
      const rangeId = required(found[0]).id;
      await c.rgns.recordStamps(staff('storeman'), rangeId, { used: 60, destroyed: 0, note: '' });
      expect(await codeOf(c.rgns.recordStamps(staff('storeman'), rangeId, { used: 0, destroyed: 5, note: '' }))).toBe('NOTE_REQUIRED');
      expect(await codeOf(c.rgns.recordStamps(staff('storeman'), rangeId, { used: 41, destroyed: 0, note: '' }))).toBe('INVALID');
      await c.rgns.recordStamps(staff('storeman'), rangeId, { used: 0, destroyed: 5, note: 'Torn in the packing' });
      expect((await c.rgns.stampRegister(companyId, { query: sr })).rows[0]).toMatchObject({ used: 60, destroyed: 5, left: 35, lastNote: 'Torn in the packing' });
      expect(await codeOf(c.rgns.reverse(staff('boss'), id, 'Wrong delivery'))).toBe('STAMPS_USED');
    });

    it('refuses ranges that are backwards, more than the goods accepted, share a serial number, or are already on another note', async () => {
      const v = await approvedVendor();
      const prod = await product(0, '10');
      const order = await sentOrder(v, [stockLine(prod, { quantity: '100' })]);
      const line = required(order.lines[0]);
      const sr = series();
      const save = (delivered: string, stamps: { prefix: string; from: string; to: string }[]) => c.rgns.saveDraft(staff('storeman'), null, order.id, header(dn()), [stamped(line, delivered, stamps)]);
      expect(await codeOf(save('10', [{ prefix: sr, from: '50', to: '40' }]))).toBe('INVALID');
      expect(await codeOf(save('10', [{ prefix: sr, from: '1', to: '11' }]))).toBe('INVALID');
      expect(await codeOf(save('20', [{ prefix: sr, from: '1', to: '10' }, { prefix: sr, from: '10', to: '12' }]))).toBe('INVALID');
      const first = await save('10', [{ prefix: sr, from: '1', to: '10' }]);
      expect(await codeOf(save('10', [{ prefix: sr, from: '5', to: '14' }]))).toBe('INVALID');
      expect((await save('10', [{ prefix: `T${sr.slice(1)}`, from: '5', to: '14' }])).id).toBeTruthy();
      await c.rgns.cancelDraft(staff('storeman'), first.id);
      expect((await save('10', [{ prefix: sr, from: '5', to: '14' }])).id).toBeTruthy();
    });

    it('lists the containers a vendor holds, less what was sent back, once the category is chosen', async () => {
      const v = await approvedVendor();
      const crate = await product(0, '300');
      const catId = `cat_cr_${run}`;
      await db.insert(schema.categories).values({ id: catId, name: `Crates ${run}`, slug: `crates-${run}` });
      await db.update(schema.products).set({ categoryId: catId }).where(eq(schema.products.id, crate));
      await c.rgns.saveSettings(staff('boss'), { locationId: '', blindReceiving: false, otherUnits: true, containerCategoryId: '' });
      expect(await c.rgns.containers(companyId)).toEqual({ configured: false, rows: [] });
      await c.rgns.saveSettings(staff('boss'), { locationId: '', blindReceiving: false, otherUnits: true, containerCategoryId: catId });
      const order = await sentOrder(v, [stockLine(crate, { quantity: '20', unitPrice: '300', discountPercent: '0' })]);
      const note = await receive(order.id, [rl(required(order.lines[0]), '12')]);
      const mine = (await c.rgns.containers(companyId)).rows.filter((r) => r.vendorId === v.vendorId);
      expect(mine).toHaveLength(1);
      expect(mine[0]).toMatchObject({ quantity: '12.000', value: '3600.00' });
      await db.update(schema.rgnLines).set({ returnedQuantity: '12' }).where(eq(schema.rgnLines.rgnId, note.id));
      expect((await c.rgns.containers(companyId)).rows.filter((r) => r.vendorId === v.vendorId)).toEqual([]);
      await c.rgns.saveSettings(staff('boss'), { locationId: '', blindReceiving: false, otherUnits: true, containerCategoryId: '' });
    });
  });
  describe('telling the vendor what differed', () => {
    const set = (over: Record<string, unknown>) => c.rgns.saveSettings(staff('boss'), { locationId: '', blindReceiving: false, otherUnits: true, ...over });
    afterAll(async () => { await set({}); });

    it('sends the differences after the note is posted, nothing for an exact delivery, and nothing when the company turns it off', async () => {
      const spy = vi.spyOn(c.vendorNotifier, 'deliveryNotice').mockResolvedValue(undefined);
      try {
        const v = await approvedVendor();
        const prod = await product(0, '10');
        const order = await sentOrder(v, [stockLine(prod, { quantity: '20' })]);
        const line = required(order.lines[0]);
        const exact = await receive(order.id, [rl(line, '10')]);
        expect(exact.number).toMatch(/^RGN-/);
        spy.mockClear();
        await set({ notifyVendor: true });
        const short = await receive(order.id, [rl(line, '6', '2', 'damaged')]);
        expect(spy).toHaveBeenCalledTimes(1);
        const call = spy.mock.calls[0] ?? [];
        expect(call[0]).toBe(v.vendorId);
        expect(call[1]).toBe(short.number);
        expect(call[4]?.some((t) => t.includes('2 PCS refused'))).toBe(true);
        spy.mockClear();
        await set({ notifyVendor: false });
        await receive(order.id, [rl(line, '2', '1', 'damaged')]);
        expect(spy).not.toHaveBeenCalled();
        spy.mockClear();
        await set({ notifyVendor: true });
        spy.mockRejectedValueOnce(new Error('mail is down'));
        const down = await receive(order.id, [rl(line, '1', '1', 'damaged')]);
        expect(down.number).toMatch(/^RGN-/);
      } finally {
        spy.mockRestore();
      }
    });
  });
  describe('evidence, temperature and charges by weight', () => {
    const set = (over: Record<string, unknown>) => c.rgns.saveSettings(staff('boss'), { locationId: '', blindReceiving: false, otherUnits: true, ...over });
    afterAll(async () => { await set({}); });
    const paper = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');

    it('keeps a file with a note, serves it only through that note, and takes it off a draft only', async () => {
      const v = await approvedVendor();
      const prod = await product(0, '10');
      const order = await sentOrder(v, [stockLine(prod)]);
      const other = await sentOrder(v, [stockLine(prod)]);
      const { id } = await c.rgns.saveDraft(staff('storeman'), null, order.id, header(dn()), [rl(required(order.lines[0]), '10', '2', 'damaged')]);
      const { id: elsewhere } = await c.rgns.saveDraft(staff('storeman'), null, other.id, header(dn()), [rl(required(other.lines[0]), '1')]);
      expect(await codeOf(c.rgns.attach(staff('storeman'), id, { kind: 'damage', note: '', originalName: 'x.pdf', data: Buffer.from('not a file') }))).toBe('INVALID');
      expect(await codeOf(c.rgns.attach(staff('storeman'), id, { kind: 'selfie', note: '', originalName: 'x.pdf', data: paper }))).toBe('INVALID');
      const made = await c.rgns.attach(staff('storeman'), id, { kind: 'damage', note: 'Two crates crushed', originalName: '../../etc/passwd.pdf', data: paper });
      const list = await c.rgns.attachments(id);
      expect(list).toHaveLength(1);
      expect(list[0]).toMatchObject({ kind: 'damage', note: 'Two crates crushed', mime: 'application/pdf', name: 'passwd.pdf' });
      expect((await c.rgns.readAttachment(companyId, id, required(list[0]).fileId))?.mime).toBe('application/pdf');
      expect(await c.rgns.readAttachment(companyId, elsewhere, required(list[0]).fileId)).toBeNull();
      await c.rgns.post(staff('storeman'), id);
      expect(await codeOf(c.rgns.detach(staff('storeman'), id, made.id))).toBe('NOT_DRAFT');
    });

    it('does not let goods be refused without a photograph or paper when the company asks for one', async () => {
      const v = await approvedVendor();
      const prod = await product(0, '10');
      const order = await sentOrder(v, [stockLine(prod)]);
      await set({ photoForRefusals: true });
      const { id } = await c.rgns.saveDraft(staff('storeman'), null, order.id, header(dn()), [rl(required(order.lines[0]), '10', '2', 'damaged')]);
      expect(await codeOf(c.rgns.post(staff('storeman'), id))).toBe('REFUSED_BY_RULE');
      const made = await c.rgns.attach(staff('storeman'), id, { kind: 'damage', note: '', originalName: 'crates.pdf', data: paper });
      expect((await c.rgns.post(staff('storeman'), id)).number).toMatch(/^RGN-/);
      expect(made.id).toBeTruthy();
      await set({});
    });

    it('keeps the temperature and seal, and waits for a second person when goods arrive warmer than the limit', async () => {
      const v = await approvedVendor();
      const prod = await product(0, '10');
      const order = await sentOrder(v, [stockLine(prod, { quantity: '30' })]);
      const line = required(order.lines[0]);
      await set({ temperatureLimitC: 5 });
      const bad = await c.rgns.saveDraft(staff('storeman'), null, order.id, { ...header(dn()), temperatureC: 'warm' }, [rl(line, '5')]).catch((e: unknown) => e);
      expect(isRecord(bad) && bad.code).toBe('INVALID');
      const warm = await c.rgns.saveDraft(staff('storeman'), null, order.id, { ...header(dn()), temperatureC: '9.5', sealNo: 'SEAL-77' }, [rl(line, '5')]);
      expect((await db.select().from(schema.rgns).where(eq(schema.rgns.id, warm.id)))[0]).toMatchObject({ temperatureC: '9.5', sealNo: 'SEAL-77' });
      const result = await c.rgns.post(staff('storeman'), warm.id);
      expect(result).toMatchObject({ waiting: true });
      expect(result.waiting === true && result.reasons[0]).toContain('9.5°C');
      const cold = await c.rgns.saveDraft(staff('storeman'), null, order.id, { ...header(dn()), temperatureC: '3' }, [rl(line, '5')]);
      expect((await c.rgns.post(staff('storeman'), cold.id)).number).toMatch(/^RGN-/);
      await set({});
    });

    it('spreads a charge by weight or volume from the item cards, and says so when none has one', async () => {
      const v = await approvedVendor();
      const heavy = await product(0, '10');
      const light = await product(0, '10');
      await db.update(schema.products).set({ weight: '3', volumeLitres: '1' }).where(eq(schema.products.id, heavy));
      await db.update(schema.products).set({ weight: '1', volumeLitres: '3' }).where(eq(schema.products.id, light));
      const order = await sentOrder(v, [stockLine(heavy, { quantity: '10' }), stockLine(light, { quantity: '10' })]);
      const note = await receive(order.id, [rl(required(order.lines[0]), '10'), rl(required(order.lines[1]), '10')]);
      const byWeight = await c.landedCosts.preview(companyId, note.id, '400', 'weight');
      expect(byWeight?.lines.map((l) => l.share)).toEqual(['300.00', '100.00']);
      const byVolume = await c.landedCosts.preview(companyId, note.id, '400', 'volume');
      expect(byVolume?.lines.map((l) => l.share)).toEqual(['100.00', '300.00']);
      await db.update(schema.products).set({ weight: null }).where(inArray(schema.products.id, [heavy, light]));
      const draft = await c.landedCosts.saveDraft(staff('storeman'), null, note.id, { kind: 'freight', description: 'Truck', reference: `W-${run}-${String(++seq)}`, amount: '400', method: 'weight' });
      expect(await codeOf(c.landedCosts.post(staff('boss'), draft.id))).toBe('NO_WEIGHT');
    });
  });
  describe('the lines of a note, a page at a time', () => {
    const lines = () => new RgnLinesService(db, c.rgns);
    const q = (query = '', offset = 0, limit = 50) => ({ query, offset, limit });
    const start = async (poId: string) => (await c.rgns.saveHeader(staff('storeman'), null, poId, header(dn()))).id;

    it('lists every line of the order that expects goods before anything is counted, and keeps what is counted as it is saved', async () => {
      const v = await approvedVendor();
      const [a, b, d] = [await product(0, '10'), await product(0, '10'), await product(0, '10')];
      const order = await sentOrder(v, [stockLine(a, { description: 'Alpha panel' }), stockLine(b, { description: 'Beta panel' }), stockLine(d, { description: 'Gamma panel' })]);
      const id = await start(order.id);
      const first = await lines().page(companyId, id, q());
      expect(first).toMatchObject({ matching: 3, count: 3, total: '0' });
      expect(first.rows.map((r) => r.description)).toEqual(['Alpha panel', 'Beta panel', 'Gamma panel']);
      expect(first.rows[0]).toMatchObject({ ordered: '10', toCome: '10', delivered: '', unit: unit.code });
      const saved = await lines().save(staff('storeman'), id, [rl(required(order.lines[0]), '4'), rl(required(order.lines[1]), '10', '2', 'damaged')]);
      expect(saved).toEqual({ problems: [], total: '2' });
      const counted = await lines().page(companyId, id, q('@counted'));
      expect(counted.rows.map((r) => [r.description, r.delivered, r.rejected, r.accepted])).toEqual([['Alpha panel', '4', '', '4.000'], ['Beta panel', '10', '2', '8.000']]);
      expect((await lines().page(companyId, id, q('@uncounted'))).rows.map((r) => r.description)).toEqual(['Gamma panel']);
      expect((await lines().page(companyId, id, q('@refused'))).rows.map((r) => r.description)).toEqual(['Beta panel']);
      expect((await lines().page(companyId, id, q('gamma'))).rows).toHaveLength(1);
      const cleared = await lines().save(staff('storeman'), id, [rl(required(order.lines[0]), '')]);
      expect(cleared.total).toBe('1');
    });

    it('names a line that cannot be kept and keeps the others', async () => {
      const v = await approvedVendor();
      const [a, b] = [await product(0, '10'), await product(0, '10')];
      const order = await sentOrder(v, [stockLine(a), stockLine(b)]);
      const id = await start(order.id);
      const out = await lines().save(staff('storeman'), id, [rl(required(order.lines[0]), '5'), rl(required(order.lines[1]), '5', '2', '')]);
      expect(out.total).toBe('1');
      expect(out.problems).toEqual([{ key: required(order.lines[1]), message: 'Say why the goods were refused.' }]);
      const fake = randomUUID();
      expect((await lines().save(staff('storeman'), id, [rl(fake, '1')])).problems).toEqual([{ key: fake, message: 'This line is not on the order.' }]);
    });

    it('is posted from the lines counted on it, and a posted note is no longer counted', async () => {
      const v = await approvedVendor();
      const prod = await product(0, '10');
      const order = await sentOrder(v, [stockLine(prod)]);
      const id = await start(order.id);
      expect(await codeOf(c.rgns.post(staff('storeman'), id))).not.toBe('OK');
      await lines().save(staff('storeman'), id, [rl(required(order.lines[0]), '7')]);
      await c.rgns.post(staff('storeman'), id);
      expect((await stockOf(prod)).stockQuantity).toBe(7);
      expect(await codeOf(lines().save(staff('storeman'), id, [rl(required(order.lines[0]), '1')]))).toBe('NOT_DRAFT');
      expect((await lines().page(companyId, id, q())).rows.map((r) => r.delivered)).toEqual(['7']);
    });

    it('takes a pasted list by item code, and says which rows it could not use', async () => {
      const v = await approvedVendor();
      const [a, b] = [await product(0, '10'), await product(0, '10')];
      const order = await sentOrder(v, [stockLine(a), stockLine(b)]);
      const id = await start(order.id);
      const skuOf = async (p: string) => required((await db.select().from(schema.products).where(eq(schema.products.id, p)))[0]).sku;
      const out = await lines().importRows(staff('storeman'), id, [
        { row: 1, code: await skuOf(a), quantity: '6', price: '', unit: '' },
        { row: 2, code: 'NOT-A-CODE', quantity: '1', price: '', unit: '' },
        { row: 3, code: await skuOf(b), quantity: 'x', price: '', unit: '' },
      ]);
      expect(out.added).toBe(1);
      expect(out.problems.map((p) => [p.row, p.message])).toEqual([[2, 'This item is not on the order.'], [3, 'Write the quantity that arrived, like 12 or 2.5.']]);
      expect(out.total).toBe('1');
    });

    it('counts everything still to come on many lines in one step, leaves tracked items to be counted by hand, and clears the count', async () => {
      const v = await approvedVendor();
      const [a, b] = [await product(0, '10'), await product(0, '10')];
      await db.update(schema.products).set({ tracking: 'lot_expiry' }).where(eq(schema.products.id, b));
      const order = await sentOrder(v, [stockLine(a), stockLine(b)]);
      const id = await start(order.id);
      expect(await lines().change(staff('storeman'), id, { all: true }, { mode: 'as_ordered' })).toEqual({ changed: 1, skipped: 1, total: '1' });
      expect((await lines().page(companyId, id, q('@counted'))).rows[0]).toMatchObject({ delivered: '10' });
      expect(await lines().change(staff('storeman'), id, { all: true }, { mode: 'clear' })).toMatchObject({ changed: 1, total: '0' });
    });

    it('does not fill in a blind count from the order', async () => {
      const v = await approvedVendor();
      const a = await product(0, '10');
      const order = await sentOrder(v, [stockLine(a)]);
      await db.insert(schema.receivingSettings).values({ companyId, blindReceiving: true }).onConflictDoUpdate({ target: schema.receivingSettings.companyId, set: { blindReceiving: true } });
      try {
        const id = await start(order.id);
        expect((await lines().page(companyId, id, q())).rows[0]).toMatchObject({ ordered: '', received: '', toCome: '' });
        expect(await codeOf(lines().change(staff('storeman'), id, { all: true }, { mode: 'as_ordered' }))).toBe('INVALID');
      } finally {
        await db.update(schema.receivingSettings).set({ blindReceiving: false }).where(eq(schema.receivingSettings.companyId, companyId));
      }
    });

    it('says on the line itself that it is ordered in a unit the item is not counted in', async () => {
      const v = await approvedVendor();
      const a = await product(0, '10');
      const order = await sentOrder(v, [stockLine(a, { unit: 'crate' })]);
      const id = await start(order.id);
      const row = required((await lines().page(companyId, id, q())).rows[0]);
      expect(row.findings.map((f) => f.level)).toEqual(['blocked']);
      expect(row.findings[0]?.text).toContain('ordered in crate');
      await lines().save(staff('storeman'), id, [rl(required(order.lines[0]), '2')]);
      expect(await codeOf(c.rgns.post(staff('storeman'), id))).toBe('UNIT_MISMATCH');
      expect((await lines().summary(companyId, id)).findings[0]?.text).toContain('Amend the order line');
    });

    it('sums up what needs a look before posting', async () => {
      const v = await approvedVendor();
      const a = await product(0, '10');
      const order = await sentOrder(v, [stockLine(a)]);
      const id = await start(order.id);
      await lines().save(staff('storeman'), id, [rl(required(order.lines[0]), '14')]);
      const sum = await lines().summary(companyId, id);
      expect(sum).toMatchObject({ counted: 1, refused: 0, attention: 1 });
      expect(sum.findings[0]?.text).toContain('Solar panel 450W');
    });

    it('moves a note with ten thousand lines: found in, counted in bulk, paged, and read back, within stated times', async () => {
      const v = await approvedVendor();
      const a = await product(0, '10');
      const order = await sentOrder(v, [stockLine(a, { description: 'Line 00001' })], { bulk: 10_000 });
      const id = await start(order.id);
      const t0 = Date.now();
      const everything = await lines().page(companyId, id, q('', 4950));
      expect(everything).toMatchObject({ matching: 10_000, count: 10_000, total: '0' });
      expect(everything.rows[0]?.description).toBe('Line 04951');
      expect((await lines().page(companyId, id, q('Line 07777'))).rows.map((r) => r.description)).toEqual(['Line 07777']);
      expect(Date.now() - t0).toBeLessThan(10_000);
      const t1 = Date.now();
      const bulk = await lines().change(staff('storeman'), id, { all: true }, { mode: 'as_ordered' });
      expect(bulk).toMatchObject({ changed: 10_000, total: '10000' });
      expect(Date.now() - t1).toBeLessThan(120_000);
      expect((await lines().page(companyId, id, q('@counted', 9_950))).rows).toHaveLength(50);
      expect((await lines().summary(companyId, id)).counted).toBe(10_000);
      expect(await lines().change(staff('storeman'), id, { query: 'Line 0000' }, { mode: 'clear' })).toMatchObject({ changed: 9 });
      await c.rgns.cancelDraft(staff('storeman'), id);
    }, 300_000);
  });

  describe('what the vendor says is on its way', () => {
    const notice = (poLineId: string, quantity: string, over: Record<string, unknown> = {}) => ({ deliveryNoteNo: dn(), shipsOn: '', expectedOn: '2026-12-20', vehicle: 'KDA 123A', notes: '', lines: [{ poLineId, quantity, lotCode: '', expiresOn: '' }], ...over });

    it('is kept for the vendor’s own order, shown to the receiving clerk, and closed when the note with that number is posted', async () => {
      const v = await approvedVendor();
      const prod = await product(0, '10');
      const order = await sentOrder(v, [stockLine(prod)]);
      const line = required(order.lines[0]);
      const shared = dn();
      const made = await c.asns.declare(v, order.id, notice(line, '6', { deliveryNoteNo: shared }));
      expect((await c.asns.openForVendor(v.vendorId, order.id)).map((a) => a.deliveryNoteNo)).toEqual([shared]);
      const seen = (await c.asns.openForOrders(companyId, [order.id])).get(order.id);
      expect(seen?.[0]).toMatchObject({ id: made.id, deliveryNoteNo: shared, vehicle: 'KDA 123A' });
      expect(seen?.[0]?.lines[0]).toMatchObject({ poLineId: line, quantity: '6.000' });
      await receive(order.id, [rl(line, '6')], shared.toUpperCase());
      expect((await c.asns.openForOrders(companyId, [order.id])).get(order.id) ?? []).toEqual([]);
      expect((await db.select().from(schema.poAsns).where(eq(schema.poAsns.id, made.id)))[0]?.status).toBe('received');
    });

    it('refuses more than is still to come, a note told twice, an order that is not the vendor’s, and a line that is not on it', async () => {
      const v = await approvedVendor();
      const other = await approvedVendor();
      const prod = await product(0, '10');
      const order = await sentOrder(v, [stockLine(prod)]);
      const line = required(order.lines[0]);
      expect(await codeOf(c.asns.declare(v, order.id, notice(line, '11')))).toBe('INVALID');
      expect(await codeOf(c.asns.declare(v, order.id, notice(line, '0')))).toBe('INVALID');
      expect(await codeOf(c.asns.declare(v, order.id, notice(line, '5', { deliveryNoteNo: '  ' })))).toBe('INVALID');
      expect(await codeOf(c.asns.declare(other, order.id, notice(line, '5')))).toBe('NOT_FOUND');
      expect(await codeOf(c.asns.declare(v, order.id, notice(randomUUID(), '5')))).toBe('NOT_FOUND');
      const same = dn();
      await c.asns.declare(v, order.id, notice(line, '5', { deliveryNoteNo: same }));
      expect(await codeOf(c.asns.declare(v, order.id, notice(line, '5', { deliveryNoteNo: same.toLowerCase() })))).toBe('DUPLICATE');
    });

    it('lets the vendor cancel its own open notice and nobody else’s', async () => {
      const v = await approvedVendor();
      const other = await approvedVendor();
      const prod = await product(0, '10');
      const order = await sentOrder(v, [stockLine(prod)]);
      const made = await c.asns.declare(v, order.id, notice(required(order.lines[0]), '5'));
      expect(await codeOf(c.asns.cancel(other, made.id))).toBe('NOT_FOUND');
      await c.asns.cancel(v, made.id);
      expect(await c.asns.openForVendor(v.vendorId, order.id)).toEqual([]);
      expect(await codeOf(c.asns.cancel(v, made.id))).toBe('NOT_FOUND');
    });
  });
});
