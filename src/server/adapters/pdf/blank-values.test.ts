import { afterEach, describe, expect, it, vi } from 'vitest';
import PDFDocument from 'pdfkit';
import type { InvoicePayload } from '@/server/ports/communications';
import { PdfKitInvoiceAdapter } from './pdfkit-invoice.adapter';
import { invoiceSlip } from './invoice-slip';

/** What a printed page says is read from the text the PDF was asked to draw. */
async function drawn(run: () => Promise<unknown>): Promise<string[]> {
  const text: string[] = [];
  const real = (PDFDocument.prototype as unknown as { text: (...a: unknown[]) => unknown }).text;
  vi.spyOn(PDFDocument.prototype, 'text').mockImplementation(function (this: unknown, value: string, ...rest: unknown[]) {
    text.push(value);
    return real.call(this, value, ...rest) as never;
  } as never);
  await run();
  return text;
}

const bare: InvoicePayload = {
  documentType: 'tax_invoice',
  invoiceNumber: 'INV-1',
  issuedAt: '2026-11-20T08:00:00Z',
  orderId: 'o1',
  orderNumber: 'ORD-1',
  currency: 'KES',
  company: { legalName: 'Acme Ltd', tradingName: 'Acme', email: '', phone: '', streetAddress: '', city: '', countyOrState: '', postalCode: '', country: '', kraPin: '', primaryColor: '#111827', accentColor: '#4F46E5' },
  customer: { name: 'Alice', email: '', phone: '', shippingAddress: { street: '', city: '', countyOrState: '', country: '' } },
  items: [{ sku: 's', name: 'Sugar', quantity: 1, unitPrice: 100, totalPrice: 100 }],
  subtotal: 100,
  tax: 0,
  shippingFee: 0,
  totalAmount: 100,
  paymentMethod: 'cash',
  paymentStatus: 'paid',
};

const PLACEHOLDERS = /(^|\W)(n\/a|not given|not provided|not specified|none|unknown|undefined|null)(\W|$)/i;
const LABEL_ALONE = /^(Tel|Email|Web|KRA PIN|Tax PIN|Reference|Customer)\s*:?\s*$/;

afterEach(() => vi.restoreAllMocks());

describe('a printout with details missing', () => {
  it('prints no label without its value and no stand-in words on an invoice', async () => {
    const text = await drawn(() => new PdfKitInvoiceAdapter().generate(bare));
    expect(text.filter((t) => LABEL_ALONE.test(t.trim()))).toEqual([]);
    expect(text.filter((t) => PLACEHOLDERS.test(t))).toEqual([]);
  });

  it('leaves out a stand-in that an older order saved where an address was missing', async () => {
    const old = { ...bare, customer: { ...bare.customer, shippingAddress: { street: 'Not given', city: 'Not given', countyOrState: 'Not given', postalCode: 'N', country: 'Kenya' } } };
    const text = await drawn(() => new PdfKitInvoiceAdapter().generate(old));
    expect(text.filter((t) => PLACEHOLDERS.test(t) || /(^|, )N(,|$)/.test(t))).toEqual([]);
    expect(text).toContain('Kenya');
  });

  it('does the same on a slip', () => {
    const slip = invoiceSlip(bare);
    const lines = [...slip.heading, ...slip.facts.map(([, value]) => value), ...slip.notes];
    expect(lines.filter((t) => LABEL_ALONE.test(t.trim()))).toEqual([]);
    expect(lines.filter((t) => PLACEHOLDERS.test(t))).toEqual([]);
  });

  it('shows a detail when it is there', async () => {
    const full = { ...bare, company: { ...bare.company, email: 'a@acme.test', kraPin: 'P051' } };
    const text = await drawn(() => new PdfKitInvoiceAdapter().generate(full));
    expect(text).toContain('Email: a@acme.test');
    expect(text).toContain('KRA PIN: P051');
  });
});

describe('an invoice on other paper', () => {
  const pages = (b: Buffer) => (b.toString('latin1').match(/\/Type \/Page\b(?!s)/g) ?? []).length;
  it('is drawn once for each copy with page numbers of its own', async () => {
    const adapter = new PdfKitInvoiceAdapter();
    const text = await drawn(() => adapter.generate(bare, { paper: { preset: 'a5', widthMm: 148, heightMm: 210 }, marks: ['ORIGINAL', 'COPY 2'] }));
    expect(text.filter((t) => /^Page \d+ of \d+$/.test(t))).toEqual(['Page 1 of 1', 'Page 1 of 1']);
    expect(text).toContain('ORIGINAL');
    expect(text).toContain('COPY 2');
    const pdf = await adapter.generate(bare, { paper: { preset: 'roll80', widthMm: 80, heightMm: null }, marks: ['ORIGINAL', 'COPY 2', 'COPY 3'] });
    expect(pages(pdf)).toBe(3);
  });
});
