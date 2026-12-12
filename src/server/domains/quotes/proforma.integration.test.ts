import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';

import { has, nth } from '@/lib/values';
import type * as mod_client from '@/server/db/drizzle/client';
import type * as mod_schema from '@/server/db/drizzle/schema';
import type * as mod_service from './service';
import type * as mod_proforma from './proforma-service';
import type * as mod_container from '@/server/di/container';

/**
 * The proforma invoice of a quote: made once and numbered once, given out only while the quote is a quote, closed the moment it
 * becomes an order, and settled by the tax invoice that follows. No order ever has a proforma, and no tax invoice is made for a sale
 * that is not confirmed (database).
 *   TEST_DATABASE_URL=postgres://... pnpm test
 */
const url = process.env.TEST_DATABASE_URL;
if (has(url)) process.env.DATABASE_URL = url;

describe.skipIf(!has(url))('proforma invoices from quotes (database)', () => {
  let db: typeof mod_client.drizzleDb;
  let schema: typeof mod_schema;
  let c: ReturnType<typeof mod_container.getContainer>;
  let quotes: mod_service.SalesQuoteService;
  let proformas: mod_proforma.ProformaService;
  let userId: string;
  let itemTypeId: string;
  let sent: ReturnType<typeof vi.fn>;
  let spy: { mockRestore: () => void };

  /** A sent quote for one product at 100, to a new customer with an email. */
  const quote = async (over: Record<string, unknown> = {}, status = 'sent') => {
    const id = `prod_${randomUUID()}`;
    await db.insert(schema.products).values({ id, sku: `PF-${randomUUID().slice(0, 8)}`.toUpperCase(), stockCode: `PFS-${randomUUID().slice(0, 8)}`.toUpperCase(), name: 'Proforma tea', slug: `pf-${randomUUID()}`, itemTypeId, price: '100', costPrice: '50', taxRate: '0', isTaxInclusive: true, stockQuantity: 100 });
    const made = await quotes.create(userId, {
      customerName: 'Proforma Buyer',
      customerEmail: `${randomUUID().slice(0, 8)}@customer.test`,
      currency: 'KES',
      paymentMethod: 'mpesa_daraja',
      discountPercent: 0,
      shippingFee: 0,
      deliveryAddress: { street: '1 Rd', city: 'Nairobi', countyOrState: 'Nairobi', country: 'Kenya' },
      sections: [],
      lines: [{ productId: id, quantity: 1, unitPrice: 100, discountPercent: 0 }],
      ...over,
    } as never);
    await db.update(schema.salesQuotes).set({ status }).where(eq(schema.salesQuotes.id, made.id));
    return made;
  };
  const pdf = (quoteId: string, mayIssue = true) => proformas.pdf(userId, quoteId, { mayIssue });

  beforeAll(async () => {
    process.env.DATA_ENCRYPTION_KEY ??= Buffer.alloc(32, 7).toString('base64');
    const mod = await import('@/server/di/container');
    db = (await import('@/server/db/drizzle/client')).drizzleDb;
    schema = await import('@/server/db/drizzle/schema');
    c = mod.getContainer();
    const settings = await c.companySettings.ensureSeeded();
    await c.reasonCodes.ensureSystemReasons(settings.id);
    itemTypeId = `it_pf_${randomUUID().slice(0, 8)}`;
    await db.insert(schema.itemTypes).values({ id: itemTypeId, code: Math.floor(Math.random() * 1e9), name: itemTypeId });
    await db.insert(schema.currencies).values({ code: 'KES', name: 'Kenyan Shilling', symbol: 'KSh', isBaseCurrency: true }).onConflictDoNothing();
    await c.organizations.ensureDefaultOrgAndBranch(settings.id, 'Proforma Co');
    userId = nth(await db.insert(schema.users).values({ email: `pf-${randomUUID()}@t.test`, passwordHash: 'x', name: 'Proforma Staff', role: 'manager' }).returning(), 0).id;
    quotes = new (await import('./service')).SalesQuoteService();
    proformas = new (await import('./proforma-service')).ProformaService();
    sent = vi.fn().mockResolvedValue({ messageId: '<pf@mail.test>' });
    spy = vi.spyOn(c.email, 'send').mockImplementation(sent as never);
  });

  afterAll(() => spy.mockRestore());

  it('numbers the proforma once: asking again gives the same number and the same one document', async () => {
    const made = await quote();
    const first = await pdf(made.id);
    const second = await pdf(made.id);
    expect(first.proformaNumber).toMatch(/^PRO-/);
    expect(second.proformaNumber).toBe(first.proformaNumber);
    expect(Buffer.from(first.pdfBase64, 'base64').subarray(0, 4).toString()).toBe('%PDF');
    const rows = await db.select().from(schema.proformaInvoices).where(eq(schema.proformaInvoices.quoteId, made.id));
    expect(rows).toHaveLength(1);
    expect(Number(rows[0]?.totalAmount)).toBe(100);
    expect((await quotes.get(made.id))?.proforma?.proformaNumber).toBe(first.proformaNumber);
  });

  it('two people asking at once still get one document and one number', async () => {
    const made = await quote();
    const [a, b] = await Promise.all([pdf(made.id), pdf(made.id)]);
    expect(a.proformaNumber).toBe(b.proformaNumber);
    expect(await db.select().from(schema.proformaInvoices).where(eq(schema.proformaInvoices.quoteId, made.id))).toHaveLength(1);
  });

  it('someone who may only read quotes can download one that exists but not make one', async () => {
    const made = await quote();
    await expect(pdf(made.id, false)).rejects.toThrow(/Someone who can change quotes/);
    const number = (await pdf(made.id)).proformaNumber;
    expect((await pdf(made.id, false)).proformaNumber).toBe(number);
  });

  it('is not made from a quote still waiting for approval, a lapsed one, a cancelled one or one with a malformed id', async () => {
    await expect(pdf((await quote({}, 'pending_approval')).id)).rejects.toThrow(/approval/);
    const old = await quote();
    await db.update(schema.salesQuotes).set({ validUntil: new Date(Date.now() - 86_400_000) }).where(eq(schema.salesQuotes.id, old.id));
    await expect(pdf(old.id)).rejects.toThrow(/valid-until/);
    await expect(pdf((await quote({}, 'cancelled')).id)).rejects.toThrow(/cancelled or turned down/);
    await expect(pdf('not-an-id')).rejects.toThrow(/Quote not found/);
    await expect(pdf(randomUUID())).rejects.toThrow(/Quote not found/);
  });

  it('keeps the document as it was given out: the quote cannot be changed afterwards, and the amounts cannot be rewritten', async () => {
    const made = await quote({}, 'approved');
    const number = (await pdf(made.id)).proformaNumber;
    await expect(quotes.update(userId, made.id, { customerName: 'Someone else', currency: 'KES', paymentMethod: 'mpesa_daraja', discountPercent: 0, shippingFee: 0, deliveryAddress: {}, sections: [], lines: [] } as never)).rejects.toThrow(new RegExp(`${number}.*can no longer be changed`));
    await expect(db.update(schema.proformaInvoices).set({ totalAmount: '1' }).where(eq(schema.proformaInvoices.quoteId, made.id))).rejects.toThrow();
    await expect(db.update(schema.proformaInvoices).set({ proformaNumber: 'PRO-FAKE' }).where(eq(schema.proformaInvoices.quoteId, made.id))).rejects.toThrow();
  });

  it('emails the proforma once the customer is known, records it, and sends nothing when there is nobody to send to', async () => {
    const made = await quote();
    sent.mockClear();
    const done = await proformas.email(userId, made.id, { mayIssue: true });
    expect(done.proformaNumber).toMatch(/^PRO-/);
    expect(sent).toHaveBeenCalledTimes(1);
    const mail = nth(sent.mock.calls, 0)[0] as { subject: string; attachments: { filename: string }[] };
    expect(mail.subject).toContain(done.proformaNumber);
    expect(mail.attachments[0]?.filename).toBe(`${done.proformaNumber}.pdf`);
    expect((await quotes.get(made.id))?.proforma?.emailedAt).not.toBeNull();
    const bare = await quote({ customerEmail: null });
    sent.mockClear();
    await expect(proformas.email(userId, bare.id, { mayIssue: true })).rejects.toThrow(/customer email/);
    expect(sent).not.toHaveBeenCalled();
  });

  it('is closed to printing and sending the moment the quote becomes an order, and says what to use instead', async () => {
    const made = await quote({}, 'accepted');
    const number = (await pdf(made.id)).proformaNumber;
    const order = await quotes.convertToOrder(userId, made.id, 'sales_order');
    expect(order).not.toBeNull();
    await expect(pdf(made.id)).rejects.toThrow(/can no longer be printed or sent/);
    await expect(proformas.email(userId, made.id, { mayIssue: true })).rejects.toThrow(/can no longer be printed or sent/);
    const [row] = (await proformas.page({ query: number })).rows;
    expect(row?.state).toBe('order_placed');
    expect(row?.orderNumber).toBe(order?.orderNumber);
    // The order's own documents name the proforma but never offer it.
    const docs = await c.orderDocuments.of((await c.companySettings.ensureSeeded()).id, order?.id ?? '');
    expect(docs?.proforma?.number).toBe(number);
    expect(docs?.invoices.some((i) => i.type === 'proforma')).toBe(false);
  });

  it('an order never gets a proforma, however it is asked for', async () => {
    const made = await quote({}, 'accepted');
    const order = await quotes.convertToOrder(userId, made.id, 'sales_order');
    await expect(c.invoices.generatePdf(order?.id ?? '', 'proforma')).rejects.toThrow(/made from a quote, never from an order/);
    await expect(c.invoices.generateAndEmail(order?.id ?? '', 'proforma')).rejects.toThrow(/made from a quote, never from an order/);
  });

  it('is settled by the tax invoice of the order, and the invoice says what it settled', async () => {
    const made = await quote({}, 'accepted');
    const number = (await pdf(made.id)).proformaNumber;
    const order = await quotes.convertToOrder(userId, made.id, 'sales_order');
    const invoice = await c.invoices.generatePdf(order?.id ?? '', 'tax_invoice');
    const [row] = (await proformas.page({ query: number })).rows;
    expect(row?.state).toBe('settled');
    expect(row?.settledBy).toBe(invoice.invoiceNumber);
    await expect(pdf(made.id)).rejects.toThrow(new RegExp(`settled by tax invoice ${invoice.invoiceNumber}`));
    const detail = await c.salesInvoices.detail(invoice.invoiceNumber);
    expect(detail?.settlesProforma).toBe(number);
  });

  it('lists the proformas newest first by where they stand, found by number, quote or customer, a page at a time', async () => {
    const open = await quote();
    const lapsed = await quote();
    const openNo = (await pdf(open.id)).proformaNumber;
    const lapsedNo = (await pdf(lapsed.id)).proformaNumber;
    // The date a proforma stands until is the one it was given out with.
    await db.update(schema.proformaInvoices).set({ validUntil: new Date(Date.now() - 86_400_000) }).where(eq(schema.proformaInvoices.quoteId, lapsed.id));
    const numbers = async (filter: 'all' | 'open' | 'order_placed' | 'settled' | 'closed') => (await proformas.page({ filter })).rows.map((r) => r.proformaNumber);
    expect(await numbers('open')).toContain(openNo);
    expect(await numbers('open')).not.toContain(lapsedNo);
    expect(await numbers('closed')).toContain(lapsedNo);
    expect(await numbers('closed')).not.toContain(openNo);
    const all = await proformas.page({});
    expect(all.rows.map((r) => r.proformaNumber)).toEqual(expect.arrayContaining([openNo, lapsedNo]));
    expect(all.rows.map((r) => r.createdAt)).toEqual([...all.rows.map((r) => r.createdAt)].sort().reverse());
    expect((await proformas.page({ query: open.quoteNumber })).rows.map((r) => r.proformaNumber)).toEqual([openNo]);
    expect((await proformas.page({ query: '100%_' })).rows).toEqual([]);
    // Every row's state is the one its filter promised: the list and each row are read by the same rule.
    const promised = { open: ['open'], order_placed: ['order_placed'], settled: ['settled'], closed: ['lapsed', 'withdrawn'] } as const;
    for (const filter of ['open', 'order_placed', 'settled', 'closed'] as const) {
      for (const r of (await proformas.page({ filter })).rows) expect(promised[filter]).toContain(r.state);
    }
  });

  it('a malformed or foreign id is simply not found', async () => {
    expect(await proformas.get('nope')).toBeNull();
    expect(await proformas.get(randomUUID())).toBeNull();
    expect(await proformas.refForQuote('nope')).toBeNull();
  });
});
