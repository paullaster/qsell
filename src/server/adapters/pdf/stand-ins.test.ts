import { afterEach, describe, expect, it, vi } from 'vitest';
import PDFDocument from 'pdfkit';
import type { StatementDownload } from '@/lib/customer-statement';
import type { CompanyProfile } from '@/server/ports/communications';
import { buildDeliveryNote } from '@/server/domains/delivery/delivery-note';
import type { DeliveryView } from '@/server/domains/delivery/documents';
import { renderCustomerStatementPdf } from './pdfkit-customer-statement.adapter';
import { renderDeliveryNotePdf } from './pdfkit-delivery-note.adapter';
import { buildGoodsReceivedNote } from '@/server/domains/vendors/rgn-document';
import { renderGoodsReceivedNotePdf } from './pdfkit-goods-received-note.adapter';
import { buildPaymentVoucherDocument, type PaymentVoucherInput } from '@/server/domains/vendors/payment-voucher-document';
import { renderPaymentVoucherPdf } from './pdfkit-payment-voucher.adapter';

/**
 * Every printed document, given details that were saved as stand-in words, must print without them: a missing detail is left out,
 * never written as "Not given", "N/A", "N" or a dash.
 */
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

const STAND_IN = /(^|[\s,:])(n\/a|not given|not provided|not specified|none|unknown|undefined|null|n|—)([\s,.]|$)/i;
afterEach(() => vi.restoreAllMocks());

const company: CompanyProfile = { legalName: 'Test Traders Ltd', tradingName: 'Test Traders', email: 'shop@example.test', phone: '0700000000', streetAddress: '1 Test Road', city: 'Nairobi', countyOrState: 'Nairobi', postalCode: '00100', country: 'Kenya', kraPin: 'P000000000X', primaryColor: '#111827', accentColor: '#4F46E5' };

const view = (): DeliveryView => ({
  id: 'd1', number: 'DLV-1', orderId: 'o1', orderNumber: 'ORD-77', customerName: 'Wanjiru Buyer', method: 'own_fleet', status: 'ready', statusWords: 'Ready', branch: { id: 'b1', name: 'Westlands Branch' },
  destination: { pin: null, address: { area: 'Not given', town: 'N/A', county: 'Nairobi' }, positionFrom: 'address', approximate: true },
  street: null, recipientName: null, recipientPhone: '—', notes: null, courierName: null, trackingNumber: null, receivedBy: null, failedAttempts: 0, version: 1, createdAt: '2026-11-03T09:00:00Z', releasedAt: null, dispatchedAt: null, deliveredAt: null,
  lines: [{ id: 'l1', productId: 'p1', productName: 'Salt 500g', sku: 'SALT-500', unit: 'PCS', quantity: 5, picked: 4, delivered: 0, issued: 0, back: null }],
  events: [], attempts: [], hasCode: false, scheduledFor: null, door: null, actions: [],
});

describe('a delivery note with stand-in words saved in the order', () => {
  it('draws only the real details', async () => {
    const note = buildDeliveryNote(view(), { customerPhone: 'N/A', street: 'Not given' }, company, '2026-11-04');
    expect(note.deliverTo.address).toEqual(['Nairobi']);
    const text = await drawn(() => renderDeliveryNotePdf(note));
    expect(text.filter((t) => STAND_IN.test(t))).toEqual([]);
    expect(text.some((t) => t.includes('Nairobi'))).toBe(true);
  });
});

describe('a customer statement with stand-in words saved on the customer', () => {
  it('draws only the real details', async () => {
    const statement: StatementDownload = {
      customerName: 'Test Customer', customerNumber: 'CUS-001', customerKraPin: 'N/A', customerAddress: ['Not given', 'N', 'Kenya'], paymentTerms: 'Cash', creditLimit: '', currency: 'KES',
      statementDate: '2026-09-30', ageing: [], from: '2026-09-01', to: '2026-09-30', openingBalance: '0.00', totalDebit: '0.00', totalCredit: '0.00', closingBalance: '0.00', lines: [],
    };
    const text = await drawn(() => renderCustomerStatementPdf(statement, { ...company, kraPin: 'Not given', email: 'N/A' }, '2026-09-30T12:00:00.000Z'));
    expect(text.filter((t) => STAND_IN.test(t))).toEqual([]);
    expect(text).toContain('Kenya');
  });
});

describe('a goods received note with stand-in words saved on it', () => {
  it('draws only the real details', async () => {
    const note = buildGoodsReceivedNote(
      { number: 'RGN-2026-00007', receivedDate: '2026-12-08', deliveryNoteNo: 'DN-88192', orderNumber: 'N/A', vendorName: 'Highland Distillers Ltd', vehicle: 'Not given', place: '—', notes: 'None', lines: [{ description: 'Gin 750ml', unit: 'bottle', delivered: '120', accepted: '118', rejected: '2', rejectReason: 'damaged', held: '0', lotCode: 'N/A', lotExpiresOn: null }], charges: [] },
      { ...company, kraPin: 'Not given', email: 'N/A' },
      (code) => (code === 'damaged' ? 'Damaged' : null),
    );
    expect(note.orderNumber).toBeNull();
    expect(note.vehicle).toBeNull();
    const text = await drawn(() => renderGoodsReceivedNotePdf(note));
    expect(text.filter((t) => STAND_IN.test(t))).toEqual([]);
    expect(text.some((t) => t.includes('Gin 750ml'))).toBe(true);
    expect(text.some((t) => t.includes('2 refused: Damaged'))).toBe(true);
  });
});

describe('a payment voucher with stand-in words saved on it', () => {
  const input: PaymentVoucherInput = {
    voucher: { number: 'PV-2026-00007', status: 'paid', kind: 'invoices', currency: 'KES', amount: '100000', discountAmount: '0', withholdingAmount: '5000', toleranceAmount: '0', cashAmount: '95000', destination: 'Not given', chequeNo: 'N/A', paymentReference: 'RTGS-1', paidOn: '2026-12-17', narration: 'None', createdAt: '2026-12-15T07:00:00Z', approvedAt: '2026-12-16T08:00:00Z', paidAt: '2026-12-17T09:00:00Z' },
    vendorName: 'Highland Distillers Ltd', methodName: 'Bank transfer', createdName: 'Wanjiru', approvedName: 'Otieno', paidName: null, advance: null,
    lines: [{ vendorInvoiceNo: 'INV-88', number: 'PI-1', invoiceTotal: '100000', amount: '100000' }],
  };
  const format = { day: (iso: string) => iso.slice(0, 10), at: (iso: string) => iso.slice(0, 16) };
  it('prints the lines of a payee that is not a supplier without invoice columns', async () => {
    const payee: PaymentVoucherInput = { ...input, voucher: { ...input.voucher, kind: 'source' }, lines: [{ vendorInvoiceNo: 'Mileage claim', number: '', invoiceTotal: '95000', amount: '95000' }] };
    const document = buildPaymentVoucherDocument('voucher', payee, company, format);
    expect(document.layout).toBe('items');
    const text = await drawn(() => renderPaymentVoucherPdf(document));
    expect(text).toContain('What it is for');
    expect(text).not.toContain('Vendor invoice');
    expect(text.filter((t) => STAND_IN.test(t))).toEqual([]);
  });

  for (const mode of ['voucher', 'remittance'] as const) {
    it(`draws only the real details on the ${mode}`, async () => {
      const document = buildPaymentVoucherDocument(mode, input, { ...company, kraPin: 'Not given', email: 'N/A' }, format);
      expect(document.destination).toBeNull();
      expect(document.cheque).toBeNull();
      expect(document.narration).toBeNull();
      const text = await drawn(() => renderPaymentVoucherPdf(document));
      expect(text.filter((t) => STAND_IN.test(t))).toEqual([]);
      expect(text.some((t) => t.includes('Highland Distillers Ltd'))).toBe(true);
      expect(text.some((t) => t.includes('95,000.00'))).toBe(true);
      expect(text.some((t) => t.includes('Received by payee'))).toBe(mode === 'voucher');
    });
  }
});
