import { booksStart } from '@/server/testing/books-start';
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { RgnLinesService } from './rgn-lines-service';

import { has, isRecord, readText, required } from '@/lib/values';
import { emptyBusiness, emptyFinancial, emptyProfile, type ProfileData } from '@/lib/vendor-profile';
import { emptyCategory } from '@/lib/prequalification';
import { emptyPoHeader, emptyPoLine, type PoLineForm } from '@/lib/purchase-order';
import type { RgnHeaderForm, RgnLineForm } from '@/lib/rgn';
import { emptyInvoiceHeader, type DeliveryNoteForm, type InvoiceLineForm } from '@/lib/supplier-invoice';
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

describe.skipIf(!has(url))('processing the lines of a supplier invoice (database)', () => {
  let db: DrizzleDb;
  let schema: typeof mod_schema;
  let c: AppContainer;
  let companyId: string;
  let unit: { code: string; name: string };
  let inputTax = '';
  let expense = '';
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
    await db.update(schema.financeSettings).set({ inventoryGlGoLive: '2026-01-01' }).where(eq(schema.financeSettings.companyId, companyId));
    const accounts = await db.select().from(schema.glAccounts).where(eq(schema.glAccounts.companyId, companyId));
    inputTax = required(accounts.find((a) => a.no === '1410')).id;
    expense = required(accounts.find((a) => a.no === '6200')).id;
    await db.insert(schema.vendorSettings).values({ companyId, inputTaxAccountId: inputTax }).onConflictDoUpdate({ target: schema.vendorSettings.companyId, set: { inputTaxAccountId: inputTax } });
    const probe = await product(0, '1');
    const [p] = await db.select({ unitId: schema.products.baseUnitId }).from(schema.products).where(eq(schema.products.id, probe));
    const [u] = await db.select({ code: schema.unitsOfMeasure.code, name: schema.unitsOfMeasure.name }).from(schema.unitsOfMeasure).where(eq(schema.unitsOfMeasure.id, required(p).unitId));
    unit = required(u);
  });

  const noteForm = (noteNo: string, fileId: string): DeliveryNoteForm => ({ noteNo, noteDate: TODAY, fileId });
  async function file(v: PortalActor): Promise<string> {
    return (await c.invoicePortal.addFile(v, companyId, { originalName: 'scan.pdf', data: PDF })).id;
  }

  const proc = () => c.invoiceProcessing;
  const rows = async (id: string, query = '', offset = 0, limit = 50) => await proc().page(staff('clerk'), id, { query, offset, limit });

  /** An order of three stock items received in two deliveries (6 then 4 of the first), and the invoice the vendor sent for it, picked up. */
  async function twoDeliveries() {
    const v = await approvedVendor();
    const [a, b, d] = [await product(0, '10'), await product(0, '10'), await product(0, '10')];
    const order = await sentOrder(v, [
      stockLine(a, { quantity: '10', unitPrice: '100', discountPercent: '0', taxRate: '16', description: 'Alpha' }),
      stockLine(b, { quantity: '20', unitPrice: '50', discountPercent: '0', taxRate: '0', description: 'Bravo' }),
      stockLine(d, { quantity: '5', unitPrice: '200', discountPercent: '0', taxRate: '16', description: 'Charlie' }),
    ], { confirm: true });
    const note1 = dn();
    await receive(order.id, [rl(required(order.lines[0]), '6'), rl(required(order.lines[1]), '20'), rl(required(order.lines[2]), '5')], note1);
    const note2 = dn();
    await receive(order.id, [rl(required(order.lines[0]), '4')], note2);
    const no = `PRC-${run}-${String(++seq)}`;
    const { id } = await c.invoicePortal.start(v, companyId, { poId: order.id, vendorInvoiceNo: no });
    const scan = await file(v);
    const dn1 = await file(v);
    const dn2 = await file(v);
    await c.invoicePortal.saveDetails(v, id, { header: { ...emptyInvoiceHeader(TODAY), vendorInvoiceNo: no, declaration: true }, deliveryNotes: [noteForm(note1, dn1), noteForm(note2, dn2)], invoiceFileId: scan });
    await c.invoicePortal.submit(v, companyId, id);
    await c.supplierInvoices.pickUp(staff('clerk'), id);
    return { v, order, id, note1, note2 };
  }
  const matchNotesAll = async (id: string) => {
    const view = required(await c.supplierInvoices.get(companyId, id, false));
    return await proc().matchNotes(staff('clerk'), id, view.deliveryNotes.map((n) => ({ noteId: n.id, rgnId: view.receipts.find((r) => r.noteNo === n.noteNo)?.rgnId ?? null })));
  };
  const stateOf = async (id: string) => required((await db.select().from(schema.supplierInvoices).where(eq(schema.supplierInvoices.id, id)))[0]);

  describe('linking the goods', () => {
    it('reads a page with what is free, linked and checked, and gives the figures for the whole invoice', async () => {
      const s = await twoDeliveries();
      const page = await rows(s.id);
      expect(page).toMatchObject({ count: 3, matching: 3 });
      expect(page.rows.map((r) => [r.no, r.description, r.quantity, r.linked, r.free, r.match])).toEqual([[1, 'Alpha', '10', '0', '10', null], [2, 'Bravo', '20', '0', '20', null], [3, 'Charlie', '5', '0', '5', null]]);
      expect(await proc().summary(staff('clerk'), s.id)).toMatchObject({ lines: 3, linked: 0, unlinked: 3, checked: 0, unchecked: 3, exceptions: 0, notes: 2, notesUnmatched: 2 });
      expect((await rows(s.id, '@unlinked')).matching).toBe(3);
      expect((await rows(s.id, 'brav')).rows.map((r) => r.description)).toEqual(['Bravo']);
      // Each line says which received goods notes accepted it, oldest first, with the vendor's delivery note number.
      const [alpha, bravo] = page.rows;
      expect(alpha?.receipts.map((r) => [r.rgnNumber.startsWith('RGN-'), r.noteNo, r.delivered, r.rejected, r.accepted, r.returned, r.invoiced, r.linked])).toEqual([[true, s.note1, '6', '0', '6', '0', '0', '0'], [true, s.note2, '4', '0', '4', '0', '0', '0']]);
      expect(alpha?.received).toEqual({ delivered: '10', rejected: '0', accepted: '10', returned: '0', invoiced: '0' });
      expect(bravo?.receipts.map((r) => [r.noteNo, r.accepted])).toEqual([[s.note1, '20']]);
      expect(required(alpha?.receipts[0]).rgnId).toMatch(/^[0-9a-f-]{36}$/);
      await proc().autoLink(staff('clerk'), s.id, { all: true });
      expect((await rows(s.id)).rows[0]?.receipts.map((r) => r.linked)).toEqual(['6', '4']);
    });

    it('links the goods that arrived oldest delivery first, in one step for every line it reaches', async () => {
      const s = await twoDeliveries();
      expect(await proc().autoLink(staff('clerk'), s.id, { all: true })).toMatchObject({ changed: 3, skipped: 0, complete: true });
      expect((await rows(s.id)).rows.map((r) => r.linked)).toEqual(['10', '20', '5']);
      const alpha = required((await rows(s.id)).rows[0]);
      const split = await proc().deliveries(staff('clerk'), s.id, alpha.id);
      expect(split.map((d) => [d.noteNo, d.linked])).toEqual([[s.note1, '6'], [s.note2, '4']]);
      // The delivery notes were matched by their numbers, so the goods count as linked.
      expect((await stateOf(s.id)).state).toBe('rgn_linked');
      expect(await proc().summary(staff('clerk'), s.id)).toMatchObject({ notes: 2, notesUnmatched: 0 });
      // A note taken off its goods holds the invoice at "picked up" until it is matched again, by hand.
      const view = required(await c.supplierInvoices.get(companyId, s.id, false));
      expect(await proc().matchNotes(staff('clerk'), s.id, view.deliveryNotes.map((n) => ({ noteId: n.id, rgnId: null })))).toEqual({ complete: false });
      expect((await stateOf(s.id)).state).toBe('received');
      expect(await codeOf(proc().matchNotes(staff('clerk'), s.id, [{ noteId: required(view.deliveryNotes[0]).id, rgnId: required(view.receipts.find((r) => r.noteNo !== required(view.deliveryNotes[0]).noteNo)).rgnId }]))).toBe('INVALID');
      expect(await matchNotesAll(s.id)).toEqual({ complete: true });
      expect((await stateOf(s.id)).state).toBe('rgn_linked');
    });

    it('takes a typed quantity from the oldest delivery first, and refuses one the goods cannot meet, naming the line', async () => {
      const s = await twoDeliveries();
      const [alpha, bravo] = (await rows(s.id)).rows;
      const out = await proc().save(staff('clerk'), s.id, [{ lineId: required(alpha).id, quantity: '7', accountId: '' }, { lineId: required(bravo).id, quantity: '99', accountId: '' }, { lineId: randomUUID(), quantity: '1', accountId: '' }]);
      expect(out.problems.map((p) => p.key)).toEqual([required(bravo).id, expect.any(String)]);
      expect(out.problems[0]?.message).toContain('more than the invoice charges for');
      const split = await proc().deliveries(staff('clerk'), s.id, required(alpha).id);
      expect(split.map((d) => d.linked)).toEqual(['6', '1']);
      expect((await rows(s.id)).rows.map((r) => r.linked)).toEqual(['7', '0', '0']);
      expect(required((await rows(s.id)).rows[0]).findings[0]?.text).toContain('Only 7 of 10 is linked');
    });

    it('splits a line across the deliveries by hand, and refuses more than a delivery has free', async () => {
      const s = await twoDeliveries();
      const alpha = required((await rows(s.id)).rows[0]);
      const [d1, d2] = await proc().deliveries(staff('clerk'), s.id, alpha.id);
      expect(await codeOf(proc().saveAllocations(staff('clerk'), s.id, alpha.id, [{ rgnLineId: required(d2).rgnLineId, quantity: '5' }]))).toBe('TOO_MUCH');
      await proc().saveAllocations(staff('clerk'), s.id, alpha.id, [{ rgnLineId: required(d1).rgnLineId, quantity: '3' }, { rgnLineId: required(d2).rgnLineId, quantity: '4' }]);
      expect((await proc().deliveries(staff('clerk'), s.id, alpha.id)).map((d) => d.linked)).toEqual(['3', '4']);
    });

    it('does not link before the invoice is picked up, or for an advance, and a step can take links off', async () => {
      const s = await twoDeliveries();
      await db.update(schema.supplierInvoices).set({ state: 'submitted' }).where(eq(schema.supplierInvoices.id, s.id));
      expect(await codeOf(proc().autoLink(staff('clerk'), s.id, { all: true }))).toBe('WRONG_STATE');
      await db.update(schema.supplierInvoices).set({ state: 'received' }).where(eq(schema.supplierInvoices.id, s.id));
      await proc().autoLink(staff('clerk'), s.id, { all: true });
      expect(await proc().clearLinks(staff('clerk'), s.id, { query: 'alpha' })).toMatchObject({ changed: 1 });
      expect((await rows(s.id)).rows.map((r) => r.linked)).toEqual(['0', '20', '5']);
      expect((await rows(s.id, '@unlinked')).rows.map((r) => r.description)).toEqual(['Alpha']);
      await db.update(schema.supplierInvoices).set({ advanceBasis: true }).where(eq(schema.supplierInvoices.id, s.id));
      expect(await codeOf(proc().autoLink(staff('clerk'), s.id, { all: true }))).toBe('ADVANCE_INVOICE');
    });
  });

  describe('checking again after a change', () => {
    it('clears the check of the changed line only, sends the invoice back to be checked, and checks only that line', async () => {
      const s = await twoDeliveries();
      await proc().autoLink(staff('clerk'), s.id, { all: true });
      await matchNotesAll(s.id);
      expect(await c.supplierInvoices.runMatch(staff('checker'), s.id)).toMatchObject({ ok: true });
      expect((await stateOf(s.id)).state).toBe('matched');
      const before = await db.select().from(schema.supplierInvoiceMatches);
      const mine = before.filter((m) => m.invoiceLineId !== undefined);
      expect(await proc().summary(staff('clerk'), s.id)).toMatchObject({ checked: 3, unchecked: 0 });
      const charlie = required((await rows(s.id)).rows[2]);
      await proc().save(staff('clerk'), s.id, [{ lineId: charlie.id, quantity: '4', accountId: '' }]);
      const now = await stateOf(s.id);
      expect(now).toMatchObject({ state: 'rgn_linked', matchedBy: null });
      expect(await proc().summary(staff('clerk'), s.id)).toMatchObject({ checked: 2, unchecked: 1 });
      const keptAt = new Map(mine.map((m) => [m.invoiceLineId, m.createdAt.getTime()]));
      const after = await db.select().from(schema.supplierInvoiceMatches);
      for (const m of after) if (m.invoiceLineId !== charlie.id && keptAt.has(m.invoiceLineId)) expect(m.createdAt.getTime()).toBe(keptAt.get(m.invoiceLineId));
      // Charlie now has 4 of 5 linked: the check says so for that line only.
      const result = await c.supplierInvoices.runMatch(staff('checker'), s.id);
      expect(result.ok).toBe(false);
      expect((await rows(s.id, '@differences')).rows.map((r) => r.description)).toEqual(['Charlie']);
      expect((await rows(s.id, '@unchecked')).matching).toBe(0);
      // Everything again, when it is asked for.
      expect(await c.supplierInvoices.runMatch(staff('checker'), s.id, new Date(), true)).toMatchObject({ ok: false, exceptions: 1 });
    });
  });

  describe('an invoice of ten thousand lines', () => {
    it('is linked, checked, approved and booked in good time, a page at a time', async () => {
      const v = await approvedVendor();
      const prod = await product(0, '10');
      const order = await sentOrder(v, [stockLine(prod, { quantity: '10', unitPrice: '10', discountPercent: '0', taxRate: '0' })], { confirm: true, bulk: 10_000 });
      const note = dn();
      const rgnLines = new RgnLinesService(db, c.rgns);
      const rid = (await c.rgns.saveHeader(staff('storeman'), null, order.id, header(note))).id;
      await rgnLines.change(staff('storeman'), rid, { all: true }, { mode: 'as_ordered' });
      await c.rgns.post(staff('storeman'), rid);
      const no = `BIG-${run}`;
      const { id } = await c.invoicePortal.start(v, companyId, { poId: order.id, vendorInvoiceNo: no });
      const scan = await file(v);
      const dnFile = await file(v);
      await c.invoicePortal.saveDetails(v, id, { header: { ...emptyInvoiceHeader(TODAY), vendorInvoiceNo: no, declaration: true }, deliveryNotes: [noteForm(note, dnFile)], invoiceFileId: scan });
      await c.invoicePortal.submit(v, companyId, id);
      await c.supplierInvoices.pickUp(staff('clerk'), id);
      expect(await proc().summary(staff('clerk'), id)).toMatchObject({ lines: 10_000, unlinked: 10_000 });
      const t0 = Date.now();
      expect(await proc().autoLink(staff('clerk'), id, { all: true })).toMatchObject({ changed: 10_000, skipped: 0 });
      // A line that is not stock is booked to an account.
      await db.execute(sql`UPDATE supplier_invoice_lines SET gl_account_id = ${expense}::uuid WHERE invoice_id = ${id}::uuid AND gl_account_id IS NULL AND position > 1`);
      expect(Date.now() - t0).toBeLessThan(60_000);
      const page = await rows(id, '', 9_950, 50);
      expect(page).toMatchObject({ count: 10_000, matching: 10_000 });
      expect(page.rows[0]?.no).toBe(9_951);
      expect(page.rows).toHaveLength(50);
      expect((await rows(id, 'Line 07777')).matching).toBe(1);
      expect(await matchNotesAll(id)).toEqual({ complete: true });
      expect((await stateOf(id)).state).toBe('rgn_linked');
      const t1 = Date.now();
      expect(await c.supplierInvoices.runMatch(staff('checker'), id)).toMatchObject({ ok: true });
      expect(Date.now() - t1).toBeLessThan(60_000);
      expect(await proc().summary(staff('clerk'), id)).toMatchObject({ lines: 10_000, linked: 10_000, checked: 10_000, exceptions: 0 });
      await c.supplierInvoices.sendForApproval(staff('checker'), id);
      await c.supplierInvoices.approve(staff('boss'), id);
      const t2 = Date.now();
      expect(await codeOf(c.invoicePosting.post(staff('finance'), id))).toBe('OK');
      expect(Date.now() - t2).toBeLessThan(60_000);
      expect((await stateOf(id)).state).toBe('posted');
      const [po] = await db.select().from(schema.purchaseOrders).where(eq(schema.purchaseOrders.id, order.id));
      expect(required(po).status).toBe('invoiced');
      const [one] = await db.select({ n: sql<number>`count(*)::int` }).from(schema.rgnLines).where(sql`${schema.rgnLines.rgnId} = ${rid}::uuid AND ${schema.rgnLines.invoicedQuantity} = ${schema.rgnLines.accepted}`);
      expect(one?.n).toBe(10_000);
    }, 280_000);
  });
});
