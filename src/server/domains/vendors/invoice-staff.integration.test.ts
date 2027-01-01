import { booksStart } from '@/server/testing/books-start';
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { INVOICE_STATE } from '@/lib/supplier-invoice';
import { EMPTY_INVOICE_FILTER, type InvoiceFilter } from '@/lib/supplier-invoice-register';
import { listSupplierInvoices, supplierInvoiceTotals, exportSupplierInvoices } from './invoice-register';
import { buildInvoiceFile } from './invoice-export';
import { emptyInvoiceHeader } from '@/lib/supplier-invoice';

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

describe.skipIf(!has(url))('supplier invoices recorded by staff, and the register (database)', () => {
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



  const PDFB = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
  const filter = (over: Partial<InvoiceFilter> = {}): InvoiceFilter => ({ ...EMPTY_INVOICE_FILTER, ...over });
  const list = async (f: InvoiceFilter, me = 'clerk', cursor: string | null = null) => await listSupplierInvoices(db, companyId, f, me, TODAY, cursor);

  /** An order of one item received in full. */
  async function received(price = '100', qty = '10') {
    const v = await approvedVendor();
    const prod = await product(0, '10');
    const order = await sentOrder(v, [stockLine(prod, { quantity: qty, unitPrice: price, discountPercent: '0', taxRate: '16' })], { confirm: true });
    const note = dn();
    await receive(order.id, [rl(required(order.lines[0]), qty)], note);
    return { v, order, note, line: required(order.lines[0]) };
  }

  /** What the vendor sends through the portal: started, finished and submitted. */
  async function vendorSends(s: Awaited<ReturnType<typeof received>>, no = `V-${run}-${String(++seq)}`) {
    const { id } = await c.invoicePortal.start(s.v, companyId, { poId: s.order.id, vendorInvoiceNo: no });
    const scan = (await c.invoicePortal.addFile(s.v, companyId, { originalName: 'scan.pdf', data: PDFB })).id;
    const dnFile = (await c.invoicePortal.addFile(s.v, companyId, { originalName: 'dn.pdf', data: PDFB })).id;
    await c.invoicePortal.saveDetails(s.v, id, { header: { ...emptyInvoiceHeader(TODAY), vendorInvoiceNo: no, declaration: true }, deliveryNotes: [{ noteNo: s.note, noteDate: TODAY, fileId: dnFile }], invoiceFileId: scan });
    const { number } = await c.invoicePortal.submit(s.v, companyId, id);
    return { id, no, number };
  }

  describe('the register', () => {
    it('lists what is being worked on by default, narrows by what is asked, and finds by the numbers people know', async () => {
      const a = await vendorSends(await received('100'));
      const b = await vendorSends(await received('500'));
      const closed = await received('7');
      const { id: closedId } = await c.invoicePortal.start(closed.v, companyId, { poId: closed.order.id, vendorInvoiceNo: `X-${run}-1` });
      await c.invoicePortal.close(closed.v, closedId, 'Not needed');
      const all = await list(filter({ query: run }));
      expect(all.rows.map((r) => r.id)).toEqual(expect.arrayContaining([a.id, b.id]));
      expect(all.rows.map((r) => r.id)).not.toContain(closedId);
      expect(all.rows.every((r) => r.state === 'submitted')).toBe(true);
      expect((await list(filter({ state: 'closed' }))).rows.map((r) => r.id)).toContain(closedId);
      expect((await list(filter({ query: a.number }))).rows.map((r) => r.id)).toEqual([a.id]);
      // The CU invoice number the vendor printed is shown with the invoice, and found by.
      await db.update(schema.supplierInvoices).set({ etimsInvoiceNo: `KRAMW${run}/0001` }).where(eq(schema.supplierInvoices.id, a.id));
      const found = await list(filter({ query: `KRAMW${run}` }));
      expect(found.rows.map((r) => [r.id, r.cuInvoiceNo])).toEqual([[a.id, `KRAMW${run}/0001`]]);
      expect(required((await list(filter({ query: b.number }))).rows[0]).cuInvoiceNo).toBeNull();
      expect((await list(filter({ query: a.no }))).rows.map((r) => r.id)).toEqual([a.id]);
      const big = await list(filter({ query: run, sort: 'largest' }));
      expect(big.rows[0]?.id).toBe(b.id);
      expect(required(big.rows[0]).total).toBeGreaterThan(required(big.rows[1]).total);
      expect((await list(filter({ query: run, minTotal: '1000', maxTotal: '1999' }))).rows.map((r) => r.id)).toEqual([a.id]);
    });

    it('pages by a cursor without repeating or missing a row', async () => {
      const s = await received();
      const first = await vendorSends(s);
      const [inv] = await db.select().from(schema.supplierInvoices).where(eq(schema.supplierInvoices.id, first.id));
      const base = required(inv);
      await db.execute(sql`INSERT INTO supplier_invoices (company_id, vendor_id, po_id, vendor_invoice_no, currency, invoice_date, state, submitted_at, number)
        SELECT ${base.companyId}::uuid, ${base.vendorId}::uuid, ${base.poId}::uuid, 'PG-' || ${run} || '-' || n, 'KES', ${TODAY}::date, 'submitted', now() - (n || ' minutes')::interval, 'PGN-' || ${run} || '-' || n FROM generate_series(1, 34) AS n`);
      const one = await list(filter({ query: `PG-${run}` }));
      expect(one.rows).toHaveLength(30);
      expect(one.next).not.toBeNull();
      const two = await list(filter({ query: `PG-${run}` }), 'clerk', one.next);
      expect(two.rows).toHaveLength(4);
      expect(two.next).toBeNull();
      expect(new Set([...one.rows, ...two.rows].map((r) => r.id)).size).toBe(34);
    });

    it('gives the figures over everything it matches, one line for each currency', async () => {
      const s = await received('200');
      const sent = await vendorSends(s);
      const t = await supplierInvoiceTotals(db, companyId, filter({ query: sent.number }), 'clerk', TODAY);
      expect(t).toMatchObject({ count: 1, notPickedUp: 1, waitingForApproval: 0, pastDue: 0 });
      expect(t.byCurrency).toEqual([{ currency: 'KES', total: 2320 }]);
    });

    it('shows a draft only to the person who is recording it', async () => {
      const s = await received();
      const { id } = await c.invoiceEntry.start(staff('clerk'), { poId: s.order.id, vendorInvoiceNo: `D-${run}-1` });
      expect((await list(filter({ state: 'draft' }), 'clerk')).rows.map((r) => r.id)).toContain(id);
      expect((await list(filter({ state: 'draft' }), 'someone-else')).rows.map((r) => r.id)).not.toContain(id);
      expect((await list(filter({ query: `D-${run}-1` }), 'clerk')).rows).toHaveLength(0);
    });

    it('lists the files of an invoice with what each is and who added it, and counts them on the list', async () => {
      const s = await received();
      const sent = await vendorSends(s);
      const files = await c.supplierInvoices.attachments(companyId, sent.id);
      expect(files.map((f) => f.kind).sort()).toEqual([`Delivery note ${s.note} dated ${TODAY}`, 'The vendor’s invoice'].sort());
      expect(files.every((f) => f.addedBy === 'The vendor' && f.mime === 'application/pdf' && f.size > 0)).toBe(true);
      expect(required((await list(filter({ query: sent.number }))).rows[0]).files).toBe(2);
      const { id } = await c.invoiceEntry.start(staff('clerk'), { poId: (await received()).order.id, vendorInvoiceNo: `F-${run}` });
      expect(await codeOf(c.supplierInvoices.attachments(companyId, id))).toBe('NOT_FOUND');
      expect(await codeOf(c.supplierInvoices.attachments(companyId, randomUUID()))).toBe('NOT_FOUND');
    });

    it('makes a file of exactly what the list shows, and refuses nothing it can hold', async () => {
      const sent = await vendorSends(await received('300'));
      const rows = required(await exportSupplierInvoices(db, companyId, filter({ query: sent.number }), 'clerk', TODAY));
      expect(rows).toHaveLength(1);
      const file = await buildInvoiceFile(rows, 'csv', { company: 'SI', filter: filter({ query: sent.number }), names: {}, now: new Date(), timeZone: 'Africa/Nairobi', printedAt: 'now' });
      const text = file.content.toString('utf8');
      expect(text).toContain(sent.number);
      expect(text).toContain('Amount'.slice(0, 0) + 'Before tax');
      expect(text).toContain('3480');
      expect(INVOICE_STATE.submitted.label).toBe('Submitted');
    });
  });

  describe('a staff member recording an invoice for a vendor', () => {
    it('starts a draft only the company sees, from the order, with the staff member as the one who recorded it', async () => {
      const s = await received('100', '10');
      const { id } = await c.invoiceEntry.start(staff('clerk'), { poId: s.order.id, vendorInvoiceNo: `E-${run}-1` });
      const [row] = await db.select().from(schema.supplierInvoices).where(eq(schema.supplierInvoices.id, id));
      expect(row).toMatchObject({ state: 'draft', enteredBy: 'clerk', vendorId: s.v.vendorId, createdByPortalUser: null, total: '1160.00' });
      // The vendor neither lists nor opens it.
      expect((await c.invoicePortal.list(s.v.vendorId)).rows.map((r) => r.id)).not.toContain(id);
      expect(await codeOf(c.invoicePortal.load(s.v, id))).toBe('NOT_FOUND');
      expect(await codeOf(c.invoiceLines.page(s.v, id, { query: '', offset: 0, limit: 10 }))).toBe('NOT_FOUND');
      // The staff member reads and changes the lines through the vendor's own service.
      const me = await c.invoiceEntry.actorFor(staff('clerk'), id);
      expect((await c.invoiceLines.page(me, id, { query: '', offset: 0, limit: 10 })).rows).toHaveLength(1);
      const out = await c.invoiceLines.save(me, id, [{ poLineId: s.line, quantity: '6', unitPrice: '100' }]);
      expect(out).toMatchObject({ problems: [], total: '696.00' });
    });

    it('does not start one for an order that is not the company’s, not sent yet, or for a vendor’s number already used', async () => {
      const s = await received();
      expect(await codeOf(c.invoiceEntry.start(staff('clerk'), { poId: randomUUID(), vendorInvoiceNo: 'Z-1' }))).toBe('NOT_FOUND');
      expect(await codeOf(c.invoiceEntry.start(staff('clerk'), { poId: s.order.id, vendorInvoiceNo: '  ' }))).toBe('INVALID');
      await c.invoiceEntry.start(staff('clerk'), { poId: s.order.id, vendorInvoiceNo: `U-${run}` });
      expect(await codeOf(c.invoiceEntry.start(staff('clerk'), { poId: s.order.id, vendorInvoiceNo: `u-${run}` }))).toBe('DUPLICATE');
      const draft = await db.insert(schema.purchaseOrders).values({ companyId, vendorId: s.v.vendorId, categoryId: (await db.select({ id: schema.procurementCategories.id }).from(schema.procurementCategories).limit(1))[0]?.id ?? '', currency: 'KES', orderDate: TODAY, status: 'draft' }).returning({ id: schema.purchaseOrders.id }).catch(() => []);
      if (draft.length > 0) expect(await codeOf(c.invoiceEntry.start(staff('clerk'), { poId: required(draft[0]).id, vendorInvoiceNo: 'D-1' }))).toBe('NOT_INVOICEABLE');
    });

    it('is recorded as Submitted like a vendor’s, cannot be changed or taken back by the vendor, and is approved by another person', async () => {
      const s = await received('100', '10');
      const { id } = await c.invoiceEntry.start(staff('clerk'), { poId: s.order.id, vendorInvoiceNo: `R-${run}-1` });
      const me = await c.invoiceEntry.actorFor(staff('clerk'), id);
      const scan = (await c.invoicePortal.addFile(me, companyId, { originalName: 'scan.pdf', data: PDFB })).id;
      const dnFile = (await c.invoicePortal.addFile(me, companyId, { originalName: 'dn.pdf', data: PDFB })).id;
      const [file] = await db.select().from(schema.vendorFiles).where(eq(schema.vendorFiles.id, scan));
      expect(required(file).createdBy).toBe('staff:clerk');
      // Nothing is sent until it is complete.
      expect(await codeOf(c.invoicePortal.submit(me, companyId, id))).toBe('INVALID');
      await c.invoicePortal.saveDetails(me, id, { header: { ...emptyInvoiceHeader(TODAY), vendorInvoiceNo: `R-${run}-1`, declaration: true }, deliveryNotes: [{ noteNo: s.note, noteDate: TODAY, fileId: dnFile }], invoiceFileId: scan });
      const { number } = await c.invoicePortal.submit(me, companyId, id);
      expect(number).toMatch(/^SINV-/);
      const [row] = await db.select().from(schema.supplierInvoices).where(eq(schema.supplierInvoices.id, id));
      expect(row).toMatchObject({ state: 'submitted', enteredBy: 'clerk', number });
      const events = await db.select().from(schema.supplierInvoiceEvents).where(eq(schema.supplierInvoiceEvents.invoiceId, id));
      expect(events.find((e) => e.event === 'submitted')).toMatchObject({ actorType: 'user', actorId: 'clerk' });
      // The vendor now reads it, and can neither change nor take it back.
      const view = await c.invoicePortal.view(s.v, id);
      expect(view).toMatchObject({ state: 'submitted', recordedByStaff: true, editable: false, canRecall: false });
      expect(await codeOf(c.invoicePortal.recall(s.v, id))).toBe('TOO_LATE');
      expect(await codeOf(c.invoiceLines.save(s.v, id, [{ poLineId: s.line, quantity: '1', unitPrice: '1' }]))).toBe('LOCKED');
      // It goes through the queue like any other; the one who recorded it may not approve it.
      await c.supplierInvoices.pickUp(staff('picker'), id);
      expect((await c.supplierInvoices.autoLink(staff('picker'), id)).complete).toBe(true);
      expect(await c.supplierInvoices.runMatch(staff('picker'), id)).toMatchObject({ ok: true });
      await c.supplierInvoices.sendForApproval(staff('picker'), id);
      expect(await codeOf(c.supplierInvoices.approve(staff('clerk'), id))).toBe('FOUR_EYES');
      await c.supplierInvoices.approve(staff('boss'), id);
      expect((await c.supplierInvoices.get(companyId, id))?.invoice.state).toBe('approved');
    });

    it('lets the one who recorded it approve it when the company has allowed that, and not before', async () => {
      const s = await received('100', '10');
      const { id } = await c.invoiceEntry.start(staff('clerk2'), { poId: s.order.id, vendorInvoiceNo: `S-${run}-1` });
      const me = await c.invoiceEntry.actorFor(staff('clerk2'), id);
      const scan = (await c.invoicePortal.addFile(me, companyId, { originalName: 'scan.pdf', data: PDFB })).id;
      const dnFile = (await c.invoicePortal.addFile(me, companyId, { originalName: 'dn.pdf', data: PDFB })).id;
      await c.invoicePortal.saveDetails(me, id, { header: { ...emptyInvoiceHeader(TODAY), vendorInvoiceNo: `S-${run}-1`, declaration: true }, deliveryNotes: [{ noteNo: s.note, noteDate: TODAY, fileId: dnFile }], invoiceFileId: scan });
      await c.invoicePortal.submit(me, companyId, id);
      await c.supplierInvoices.pickUp(staff('picker'), id);
      await c.supplierInvoices.autoLink(staff('picker'), id);
      await c.supplierInvoices.runMatch(staff('picker'), id);
      await c.supplierInvoices.sendForApproval(staff('picker'), id);
      expect(await codeOf(c.supplierInvoices.approve(staff('clerk2'), id))).toBe('FOUR_EYES');
      const { setControl } = await import('@/server/domains/controls/controls');
      await setControl(db, staff('admin'), 'invoice_enterer_approves', true);
      try {
        await c.supplierInvoices.approve(staff('clerk2'), id);
        expect((await c.supplierInvoices.get(companyId, id))?.invoice.state).toBe('approved');
      } finally {
        await setControl(db, staff('admin'), 'invoice_enterer_approves', false);
      }
    });

    it('goes back to the desk that recorded it, not to the vendor, when it is returned, and is recorded again as a new version', async () => {
      const s = await received('100', '10');
      const { id } = await c.invoiceEntry.start(staff('clerk'), { poId: s.order.id, vendorInvoiceNo: `B-${run}-1` });
      const me = await c.invoiceEntry.actorFor(staff('clerk'), id);
      const scan = (await c.invoicePortal.addFile(me, companyId, { originalName: 'scan.pdf', data: PDFB })).id;
      const dnFile = (await c.invoicePortal.addFile(me, companyId, { originalName: 'dn.pdf', data: PDFB })).id;
      await c.invoicePortal.saveDetails(me, id, { header: { ...emptyInvoiceHeader(TODAY), vendorInvoiceNo: `B-${run}-1`, declaration: true }, deliveryNotes: [{ noteNo: s.note, noteDate: TODAY, fileId: dnFile }], invoiceFileId: scan });
      await c.invoicePortal.submit(me, companyId, id);
      await c.supplierInvoices.pickUp(staff('picker'), id);
      await c.supplierInvoices.returnToVendor(staff('picker'), id, 'wrong_price', 'The price does not match the paper.');
      const [row] = await db.select().from(schema.supplierInvoices).where(eq(schema.supplierInvoices.id, id));
      expect(row).toMatchObject({ state: 'draft', enteredBy: 'clerk', returnReasonCode: 'wrong_price' });
      expect(await codeOf(c.invoicePortal.load(s.v, id))).toBe('NOT_FOUND');
      const again = await c.invoicePortal.view(me, id);
      expect(again).toMatchObject({ editable: true });
      expect(again.returnReason?.note).toContain('does not match');
      await c.invoicePortal.submit(me, companyId, id);
      expect((await c.invoicePortal.view(s.v, id)).revision).toBe(2);
    });
  });
});
