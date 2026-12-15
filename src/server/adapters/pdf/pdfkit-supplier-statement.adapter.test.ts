import { describe, expect, it } from 'vitest';
import { statementFigures, type LedgerRow, type SupplierStatement } from '@/lib/vendor-statement';
import type { CompanyProfile } from '@/server/ports/communications';
import { renderSupplierStatementPdf } from './pdfkit-supplier-statement.adapter';

const company: CompanyProfile = {
  legalName: 'Test Company Ltd',
  tradingName: 'Test Company',
  email: 'admin@example.test',
  phone: '0700000000',
  streetAddress: '1 Test Street',
  city: 'Nairobi',
  countyOrState: 'Nairobi',
  postalCode: '00100',
  country: 'Kenya',
  kraPin: 'P000000000X',
  primaryColor: '#111827',
  accentColor: '#4F46E5',
};

const rows = (n: number): LedgerRow[] =>
  Array.from({ length: n }, (_, i) => ({
    id: String(i),
    date: '2026-12-01',
    type: i % 3 === 0 ? 'payment' : 'invoice',
    documentNo: `D-${String(i)}`,
    theirNumber: i % 3 === 0 ? null : `INV-${String(i)}`,
    description: null,
    dueDate: null,
    amountCents: i % 3 === 0 ? -5_000 : 10_000,
    remainingCents: 0,
  }));

const statement = (n: number): SupplierStatement => ({
  vendorName: 'Acme Supplies Ltd',
  vendorNumber: 'V-000001',
  vendorTaxId: 'P051234567A',
  vendorAddress: ['1 Market Road', 'Nairobi'],
  vendorContact: 'sales@acme.test',
  paymentTerms: '30 days',
  currency: 'KES',
  statementDate: '2026-12-14',
  from: '2026-12-01',
  to: '2026-12-31',
  ageing: [
    { label: 'Not yet due', amount: '100.00', count: 1 },
    { label: '1–30 days late', amount: '200.00', count: 2 },
  ],
  ...statementFigures(10_000, rows(n)),
});

describe('the supplier statement PDF', () => {
  it('is a PDF, whether it has no lines or a few hundred', async () => {
    const empty = await renderSupplierStatementPdf(statement(0), company, '2026-12-14T08:00:00Z');
    const long = await renderSupplierStatementPdf(statement(300), company, '2026-12-14T08:00:00Z');
    expect(empty.subarray(0, 5).toString()).toBe('%PDF-');
    expect(long.subarray(0, 5).toString()).toBe('%PDF-');
    expect(long.length).toBeGreaterThan(empty.length);
  });

  it('prints no stand-in for a detail that is missing', async () => {
    const pdf = await renderSupplierStatementPdf(
      { ...statement(2), vendorTaxId: '', vendorAddress: [], vendorContact: '' },
      company,
      '2026-12-14T08:00:00Z',
    );
    const text = pdf.toString('latin1');
    expect(text).not.toMatch(/Not given|N\/A|Unknown/);
  });
});
