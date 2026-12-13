import { and, eq, sql } from 'drizzle-orm';
import { drizzleDb } from '@/server/db/drizzle/client';
import { proformaInvoices, salesQuoteEvents } from '@/server/db/drizzle/schema';
import { getContainer } from '@/server/di/container';
import { composeEmail } from '@/server/domains/email-templates/compose';
import { addressing } from '@/server/domains/email-routing/email-routes';
import { decodeCursor, escapeLike } from '@/server/domains/lookups/request';
import { PAGE_SIZE, pageOf } from '@/server/domains/settings/paging';
import { businessDate, businessTimeZone } from '@/server/kernel/numbering/business-date';
import { has, isRecord } from '@/lib/values';
import type { PrintOptions } from '@/lib/print-profiles';
import { proformaRefusal, proformaStateOf, type ProformaFacts, type ProformaFilter, type ProformaState } from '@/lib/proforma';
import type { InvoiceLineItem } from '@/server/ports/communications';
import { quotePdfItems } from './pdf-items';
import { SalesQuoteService, type QuoteInput, type SalesQuote } from './service';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** What the proforma says, as it was when it was issued. */
interface Snapshot {
  items: InvoiceLineItem[];
  paymentMethod: string;
  paymentDetails: string | null;
  paymentTerms: string | null;
  termsAndConditions: string | null;
  publicNotes: string | null;
  customerReference: string | null;
  showBillingAddress: boolean;
  billingAddress: Record<string, string>;
  customerPhone: string | null;
}

export interface ProformaView {
  id: string;
  proformaNumber: string;
  quoteId: string;
  quoteNumber: string;
  customerName: string;
  currency: string;
  total: number;
  createdAt: string;
  validUntil: string | null;
  emailedAt: string | null;
  state: ProformaState;
  /** Raised on its own in the Proforma invoices module, not made from a quotation: it has no quotation behind it for anyone to see. */
  independent: boolean;
  /** The order the quote became, once it has. */
  orderNumber: string | null;
  /** The tax invoice (or first part invoice) that settled it, once there is one. */
  settledBy: string | null;
  /** How the order stands for payment once there is one; before that the proforma itself is the request. */
  orderPayment: string | null;
}

export interface ProformaPage {
  rows: ProformaView[];
  nextCursor: string | null;
}

/** The proforma shown with a quote or an order: just enough to name it and say where it stands. */
export interface ProformaRef {
  id: string;
  proformaNumber: string;
  state: ProformaState;
  emailedAt: string | null;
}

interface RawRow extends Record<string, unknown> {
  id: string;
  proforma_number: string;
  quote_id: string;
  quote_number: string;
  customer_name: string;
  currency: string;
  total_amount: string;
  key: string;
  valid_until: string | null;
  emailed_at: string | null;
  quote_status: string;
  approval_status: string;
  converted_order_id: string | null;
  document_kind: string;
  order_number: string | null;
  payment_status: string | null;
  settled_by: string | null;
}

/** One select for the list and for one proforma: the proforma with its quote, the order the quote became and the invoice that settled it. */
const baseSelect = sql`
  SELECT p.id::text AS id, p.proforma_number, p.quote_id::text AS quote_id, q.quote_number, p.customer_name, p.currency, p.total_amount::text AS total_amount,
         p.created_at::text AS key, p.valid_until::text AS valid_until, p.emailed_at::text AS emailed_at, q.status AS quote_status, q.approval_status,
         q.converted_order_id, q.document_kind, o.order_number, o.payment_status, inv.invoice_number AS settled_by
    FROM proforma_invoices p
    JOIN sales_quotes q ON q.id = p.quote_id
    LEFT JOIN orders o ON o.id = q.converted_order_id
    LEFT JOIN LATERAL (
      SELECT d.invoice_number FROM invoice_documents d
       WHERE d.order_id = q.converted_order_id AND d.document_type IN ('tax_invoice', 'tax_invoice_part')
       ORDER BY d.created_at LIMIT 1) inv ON TRUE`;

const factsOfRow = (r: RawRow): ProformaFacts => ({
  quoteStatus: r.quote_status,
  approvalStatus: r.approval_status,
  orderId: r.converted_order_id,
  settledBy: r.settled_by,
  validUntil: r.valid_until === null ? null : new Date(r.valid_until),
});

const viewOf = (r: RawRow, now: Date): ProformaView => ({
  id: r.id,
  proformaNumber: r.proforma_number,
  quoteId: r.quote_id,
  quoteNumber: r.quote_number,
  customerName: r.customer_name,
  currency: r.currency,
  total: Number(r.total_amount),
  createdAt: r.key,
  validUntil: r.valid_until,
  emailedAt: r.emailed_at,
  state: proformaStateOf(factsOfRow(r), now),
  independent: r.document_kind === 'proforma',
  orderNumber: r.order_number,
  settledBy: r.settled_by,
  orderPayment: r.payment_status,
});

/** The states of the list's filter, written as the same partition `proformaStateOf` makes, so the list and each row agree. */
const GONE = sql`q.status IN ('converted', 'converting')`;
const filterSql = (filter: ProformaFilter, now: Date) => {
  const lapsed = sql`(q.status = 'expired' OR (p.valid_until IS NOT NULL AND p.valid_until < ${now.toISOString()}::timestamptz))`;
  const withdrawn = sql`q.status IN ('cancelled', 'rejected')`;
  const ordered = sql`(q.converted_order_id IS NOT NULL OR ${GONE})`;
  if (filter === 'open') return sql`AND NOT ${ordered} AND NOT ${withdrawn} AND NOT ${lapsed}`;
  if (filter === 'order_placed') return sql`AND ${ordered} AND inv.invoice_number IS NULL`;
  if (filter === 'settled') return sql`AND inv.invoice_number IS NOT NULL`;
  if (filter === 'closed') return sql`AND inv.invoice_number IS NULL AND NOT ${ordered} AND (${withdrawn} OR ${lapsed})`;
  return sql``;
};

function readSnapshot(raw: unknown): Snapshot {
  if (!isRecord(raw) || !Array.isArray(raw.items)) throw new Error('This proforma invoice is damaged and cannot be printed.');
  const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v : null);
  const address: Record<string, string> = {};
  if (isRecord(raw.billingAddress)) for (const [k, v] of Object.entries(raw.billingAddress)) if (typeof v === 'string') address[k] = v;
  return {
    items: raw.items as InvoiceLineItem[],
    paymentMethod: typeof raw.paymentMethod === 'string' ? raw.paymentMethod : 'bank_transfer',
    paymentDetails: text(raw.paymentDetails),
    paymentTerms: text(raw.paymentTerms),
    termsAndConditions: text(raw.termsAndConditions),
    publicNotes: text(raw.publicNotes),
    customerReference: text(raw.customerReference),
    showBillingAddress: raw.showBillingAddress !== false,
    billingAddress: address,
    customerPhone: text(raw.customerPhone),
  };
}

const snapshotOf = (quote: SalesQuote): Snapshot => ({
  items: quotePdfItems(quote),
  paymentMethod: quote.paymentMethod,
  paymentDetails: has(quote.paymentDetails) ? quote.paymentDetails : null,
  paymentTerms: has(quote.paymentTerms) ? quote.paymentTerms : null,
  termsAndConditions: has(quote.termsAndConditions) ? quote.termsAndConditions : null,
  publicNotes: has(quote.publicNotes) ? quote.publicNotes : null,
  customerReference: has(quote.customerReference) ? quote.customerReference : null,
  showBillingAddress: quote.showBillingAddress,
  billingAddress: quote.billingAddress,
  customerPhone: has(quote.customerPhone) ? quote.customerPhone : null,
});

export interface ProformaPdf {
  proformaNumber: string;
  filename: string;
  pdfBase64: string;
}

/**
 * The proforma invoice of a quote: made the first time it is asked for and numbered once, so asking again (a second download, an
 * email afterwards) gives the same number and the same document. It lives only while the quote is a quote; the moment the quote
 * becomes an order it can no longer be printed or sent, and the tax invoice that follows is what settles it.
 */
export class ProformaService {
  private readonly quotes = new SalesQuoteService();

  private async companyId(): Promise<string> {
    return (await getContainer().companySettings.ensureSeeded()).id;
  }

  /** One proforma with where it stands, found by its own id or by the quote it was made from. */
  private async load(companyId: string, by: { id: string } | { quoteId: string }): Promise<RawRow | null> {
    const where = 'id' in by ? sql`p.id = ${by.id}::uuid` : sql`p.quote_id = ${by.quoteId}::uuid`;
    const [row] = await drizzleDb.execute<RawRow>(sql`${baseSelect} WHERE p.company_id = ${companyId}::uuid AND ${where}`);
    return row ?? null;
  }

  /** The proforma made from a quote, if there is one, for the quote's own screen. */
  async refForQuote(quoteId: string): Promise<ProformaRef | null> {
    if (!UUID.test(quoteId)) return null;
    const row = await this.load(await this.companyId(), { quoteId });
    if (row === null) return null;
    return { id: row.id, proformaNumber: row.proforma_number, state: viewOf(row, new Date()).state, emailedAt: row.emailed_at };
  }

  /** One page of the proformas, newest first, narrowed by words (number, quote, customer) or by where they stand. */
  async page(input: { query?: string; filter?: ProformaFilter; cursor?: string | null }): Promise<ProformaPage> {
    const companyId = await this.companyId();
    const now = new Date();
    const query = (input.query ?? '').trim().slice(0, 100);
    const pattern = `%${escapeLike(query)}%`;
    const after = typeof input.cursor === 'string' && input.cursor !== '' ? decodeCursor(input.cursor) : null;
    const found = await drizzleDb.execute<RawRow>(sql`
      ${baseSelect}
      WHERE p.company_id = ${companyId}::uuid
        ${filterSql(input.filter ?? 'all', now)}
        ${query === '' ? sql`` : sql`AND (p.proforma_number ILIKE ${pattern} OR q.quote_number ILIKE ${pattern} OR p.customer_name ILIKE ${pattern})`}
        ${after === null ? sql`` : sql`AND (p.created_at, p.id) < (${after.k}::timestamptz, ${after.id}::uuid)`}
      ORDER BY p.created_at DESC, p.id DESC
      LIMIT ${PAGE_SIZE + 1}`);
    const page = pageOf(found, PAGE_SIZE, (r) => ({ k: r.key, id: r.id }));
    return { rows: page.rows.map((r) => viewOf(r, now)), nextCursor: page.nextCursor };
  }

  /** One proforma by its id, for a person who may read quotes. */
  async get(id: string): Promise<ProformaView | null> {
    if (!UUID.test(id)) return null;
    const row = await this.load(await this.companyId(), { id });
    return row === null ? null : viewOf(row, new Date());
  }

  /**
   * Makes the quote's proforma if it has none yet. Only a person who may change quotes numbers a new one; anyone who may read them gets
   * the one that exists. The rule for what can be made is `proformaRefusal`, the same one that stops a closed one from being printed.
   */
  private async ensure(userId: string, quoteId: string, mayIssue: boolean): Promise<{ row: RawRow; quote: SalesQuote }> {
    if (!UUID.test(quoteId)) throw new Error('Quote not found.');
    const companyId = await this.companyId();
    const quote = await this.quotes.get(quoteId);
    if (quote === null) throw new Error('Quote not found.');
    const existing = await this.load(companyId, { quoteId });
    const now = new Date();
    const facts: ProformaFacts = existing === null
      ? { quoteStatus: quote.status, approvalStatus: quote.approvalStatus, orderId: quote.convertedOrderId, settledBy: null, validUntil: quote.validUntil }
      : factsOfRow(existing);
    const refusal = proformaRefusal(facts, now, existing?.order_number ?? quote.convertedOrderNumber ?? null);
    if (refusal !== null) throw new Error(refusal);
    if (existing !== null) return { row: existing, quote };

    if (!mayIssue) throw new Error('This quote has no proforma invoice yet. Someone who can change quotes has to make it.');
    if (quote.lines.length === 0 || Number(quote.totalAmount) <= 0) throw new Error('Add the products to the quote before making a proforma invoice from it.');
    try {
      await drizzleDb.transaction(async (tx) => {
        // A proforma raised on its own was numbered when it was made, and that is its number; one made from a quotation is numbered now.
        const number = quote.documentKind === 'proforma'
          ? quote.quoteNumber
          : (await getContainer().numbering.assign(
              'proforma_invoice',
              { companyId, branchId: quote.branchId, date: businessDate(), document: { kind: 'proforma_invoice', id: quote.id }, actor: { type: 'user', id: userId } },
              tx,
            )).number;
        const [made] = await tx
          .insert(proformaInvoices)
          .values({
            companyId,
            quoteId: quote.id,
            proformaNumber: number,
            customerName: quote.customerName,
            customerEmail: quote.customerEmail,
            currency: quote.currency,
            subtotal: quote.subtotal,
            tax: quote.taxAmount,
            shippingFee: quote.shippingFee,
            totalAmount: quote.totalAmount,
            validUntil: quote.validUntil,
            snapshot: snapshotOf(quote) as unknown as Record<string, unknown>,
            issuedBy: userId,
          })
          // Two people asking at once: one document, one number.
          .onConflictDoNothing({ target: proformaInvoices.quoteId })
          .returning({ id: proformaInvoices.id });
        if (made !== undefined) await tx.insert(salesQuoteEvents).values({ quoteId: quote.id, eventType: 'proforma_issued', actorId: userId, details: { proformaNumber: number } });
      });
    } catch (error: unknown) {
      console.error('[proforma] not saved', quoteId, error);
      throw new Error('The proforma invoice could not be made just now. Please try again.', { cause: error });
    }
    const row = await this.load(companyId, { quoteId });
    if (row === null) throw new Error('The proforma invoice could not be made just now. Please try again.');
    return { row, quote };
  }

  /** The document as a PDF; made first if the quote has none. `printing` is asked once the number is known. */
  async pdf(userId: string, quoteId: string, options: { mayIssue: boolean; printing?: (proformaNumber: string) => Promise<PrintOptions> }): Promise<ProformaPdf> {
    const { row, quote } = await this.ensure(userId, quoteId, options.mayIssue);
    const [stored] = await drizzleDb.select({ snapshot: proformaInvoices.snapshot, subtotal: proformaInvoices.subtotal, tax: proformaInvoices.tax, shippingFee: proformaInvoices.shippingFee, total: proformaInvoices.totalAmount }).from(proformaInvoices).where(eq(proformaInvoices.id, row.id)).limit(1);
    if (stored === undefined) throw new Error('Proforma invoice not found.');
    const snapshot = readSnapshot(stored.snapshot);
    const company = await getContainer().companySettings.getProfile();
    const contacts = await getContainer().emailRoutes.quoteContacts((await this.companyId()), quote);
    const printed = options.printing === undefined ? undefined : await options.printing(row.proforma_number);
    const billing = snapshot.billingAddress;
    const pdf = await getContainer().invoicePdf.generate(
      {
        documentType: 'proforma',
        quoteLayout: true,
        invoiceNumber: row.proforma_number,
        issuedAt: row.key,
        orderId: quote.id,
        orderNumber: quote.quoteNumber,
        currency: row.currency,
        company: contacts.length === 0 ? company : { ...company, email: contacts.join(', ') },
        customer: {
          name: row.customer_name,
          email: quote.customerEmail ?? '',
          phone: snapshot.customerPhone ?? '',
          kraPin: null,
          shippingAddress: { street: billing.street ?? '', city: billing.city ?? '', countyOrState: billing.countyOrState ?? '', postalCode: billing.postalCode, country: billing.country ?? '' },
        },
        items: snapshot.items,
        subtotal: Number(stored.subtotal),
        tax: Number(stored.tax),
        taxLabel: 'Tax',
        shippingFee: Number(stored.shippingFee),
        totalAmount: Number(stored.total),
        paymentMethod: snapshot.paymentMethod,
        paymentReference: null,
        paymentStatus: 'unpaid',
        customerReference: snapshot.customerReference,
        notes: snapshot.publicNotes,
        // With no one named there is no "bill to" to draw: the block is left out, not filled with a stand-in.
        showBillingAddress: snapshot.showBillingAddress && has(row.customer_name),
        billingInformation: snapshot.showBillingAddress && has(row.customer_name)
          ? { name: row.customer_name, email: quote.customerEmail, phone: snapshot.customerPhone, address: [billing.street, billing.city, billing.countyOrState, billing.postalCode, billing.country].filter(has).join(', ') }
          : null,
        paymentDetails: snapshot.paymentDetails,
        paymentTerms: snapshot.paymentTerms,
        termsAndConditions: snapshot.termsAndConditions,
        validUntil: row.valid_until === null ? null : new Date(row.valid_until).toLocaleDateString('en-GB', { timeZone: businessTimeZone() }),
      },
      printed,
    );
    // The signing log records that the proforma was considered and why it is never signed; it never holds the document up.
    void getContainer().kraSigning.processQuoteProforma(quote.id).catch((error: unknown) => console.error('[kra-signing] hook failed', error));
    return { proformaNumber: row.proforma_number, filename: `${row.proforma_number}.pdf`, pdfBase64: pdf.toString('base64') };
  }

  /** Sends the proforma to the customer, to whoever the company's quote email routing says (the customer when nothing is set). */
  async email(userId: string, quoteId: string, options: { mayIssue: boolean; printing?: (proformaNumber: string) => Promise<PrintOptions> }): Promise<{ proformaNumber: string; sentTo: string }> {
    const made = await this.pdf(userId, quoteId, options);
    const companyId = await this.companyId();
    const quote = await this.quotes.get(quoteId);
    if (quote === null) throw new Error('Quote not found.');
    const company = await getContainer().companySettings.getProfile();
    const route = await getContainer().emailRoutes.resolve(companyId, 'quote_sent', {
      customerEmail: quote.customerEmail,
      actorUserId: UUID.test(userId) ? userId : null,
      ownerUserId: quote.createdBy !== null && UUID.test(quote.createdBy) ? quote.createdBy : null,
    });
    if (!route.send) throw new Error(route.reason === 'This email is switched off.' ? 'Emailing quotes is switched off in Settings, Email routing.' : 'Add a customer email to the quote before sending the proforma invoice.');
    const contacts = await getContainer().emailRoutes.quoteContacts(companyId, quote);
    const message = await composeEmail({
      key: 'proforma_send',
      vars: {
        tradingName: company.tradingName,
        proformaNumber: made.proformaNumber,
        quoteNumber: quote.documentKind === 'proforma' ? '' : quote.quoteNumber,
        currency: quote.currency,
        total: Number(quote.totalAmount).toLocaleString('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
        validUntil: quote.validUntil === null ? '' : quote.validUntil.toLocaleDateString('en-GB', { timeZone: businessTimeZone() }),
        contacts: contacts.join(', '),
      },
    });
    await getContainer().email.send({
      ...addressing(route),
      ...message,
      sender: { name: company.tradingName, address: company.email },
      attachments: [{ filename: made.filename, content: Buffer.from(made.pdfBase64, 'base64'), contentType: 'application/pdf' }],
    });
    const sentTo = route.to.join(', ');
    await drizzleDb.transaction(async (tx) => {
      await tx.update(proformaInvoices).set({ emailedAt: new Date(), emailedBy: userId, emailedTo: sentTo }).where(and(eq(proformaInvoices.companyId, companyId), eq(proformaInvoices.quoteId, quoteId)));
      await tx.insert(salesQuoteEvents).values({ quoteId, eventType: 'proforma_sent', actorId: userId, details: { proformaNumber: made.proformaNumber, recipient: sentTo } });
    });
    return { proformaNumber: made.proformaNumber, sentTo };
  }

  /**
   * Raises a proforma invoice on its own: the lines, prices and customer are checked and priced exactly as a quotation's are (the same rules,
   * the same margin floor), it is numbered from the proforma series and given out at once, so it is locked from the moment it exists. To
   * change one, make a revision: the new one is saved and the old one is withdrawn with it.
   */
  async create(userId: string, input: QuoteInput, supersedes?: string): Promise<ProformaView> {
    const old = supersedes === undefined ? null : await this.quotes.get(supersedes);
    if (supersedes !== undefined && (old?.documentKind !== 'proforma')) throw new Error('The proforma invoice to replace could not be found.');
    if (old !== null && proformaStateOf(await this.factsOf(old), new Date()) !== 'open') throw new Error('The proforma invoice to replace is no longer open, so it cannot be replaced.');
    const made = await this.quotes.create(userId, input, 'proforma');
    if (['pending', 'rejected', 'draft'].includes(made.approvalStatus) || made.status === 'pending_approval') {
      // Its prices need someone's approval, and a proforma is given out at once: it is not made, and the person is told why.
      await this.quotes.changeStatus(made.id, userId, 'cancelled');
      throw new Error('This proforma invoice is priced below the margin floor, so it needs approval first. Raise the prices, or have the prices approved on a quotation.');
    }
    try {
      const { row } = await this.ensure(userId, made.id, true);
      if (old !== null) await this.quotes.changeStatus(old.id, userId, 'cancelled');
      return viewOf(row, new Date());
    } catch (error) {
      await this.quotes.changeStatus(made.id, userId, 'cancelled').catch(() => undefined);
      throw error;
    }
  }

  /** Withdraws a proforma invoice raised on its own while it is still open. The ones made from a quotation go with the quote. */
  async withdraw(userId: string, quoteId: string): Promise<void> {
    if (!UUID.test(quoteId)) throw new Error('Quote not found.');
    const quote = await this.quotes.get(quoteId);
    if (quote?.documentKind !== 'proforma') throw new Error('Quote not found.');
    const refusal = proformaRefusal(await this.factsOf(quote), new Date(), quote.convertedOrderNumber ?? null);
    if (refusal !== null) throw new Error(refusal);
    await this.quotes.changeStatus(quoteId, userId, 'cancelled');
  }

  private async factsOf(quote: SalesQuote): Promise<ProformaFacts> {
    const row = await this.load(await this.companyId(), { quoteId: quote.id });
    return row === null ? { quoteStatus: quote.status, approvalStatus: quote.approvalStatus, orderId: quote.convertedOrderId, settledBy: null, validUntil: quote.validUntil } : factsOfRow(row);
  }

  /** The proforma of the quote an order was made from, so the order and its tax invoice can say what they settled. */
  async forOrder(orderId: string): Promise<{ proformaNumber: string } | null> {
    const [row] = await drizzleDb.execute<{ proforma_number: string }>(sql`
      SELECT p.proforma_number FROM proforma_invoices p JOIN sales_quotes q ON q.id = p.quote_id WHERE q.converted_order_id = ${orderId} LIMIT 1`);
    return row === undefined ? null : { proformaNumber: row.proforma_number };
  }
}
