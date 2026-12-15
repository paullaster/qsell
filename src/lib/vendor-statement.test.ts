import { describe, expect, it } from 'vitest';
import { ageingIndex, statementPeriods, buildSupplierStatementCsv, statementFigures, supplierStatementAddsUp, supplierStatementFileName, type LedgerRow, type SupplierStatement } from './vendor-statement';

const row = (id: string, date: string, type: string, amountCents: number, over: Partial<LedgerRow> = {}): LedgerRow => ({ id, date, type, documentNo: `D-${id}`, theirNumber: null, description: null, dueDate: null, amountCents, remainingCents: 0, ...over });

describe('the supplier statement', () => {
  it('carries the balance forward, adds charges, takes off payments and credits, and ends on what is owed', () => {
    const f = statementFigures(50_000, [row('1', '2026-12-01', 'invoice', 120_000, { theirNumber: 'INV-9' }), row('2', '2026-12-05', 'payment', -70_000), row('3', '2026-12-09', 'credit_memo', -10_000)]);
    expect(f.openingBalance).toBe('500.00');
    expect(f.totalCharges).toBe('1200.00');
    expect(f.totalPayments).toBe('800.00');
    expect(f.closingBalance).toBe('900.00');
    expect(f.lines.map((l) => l.balance)).toEqual(['1700.00', '1000.00', '900.00']);
    expect(f.lines[0]).toMatchObject({ kind: 'Invoice', charge: '1200.00', payment: '', theirNumber: 'INV-9' });
    expect(f.lines[2]).toMatchObject({ kind: 'Credit note', charge: '', payment: '100.00' });
  });

  it('shows a credit balance with a minus sign when payments run ahead of invoices', () => {
    expect(statementFigures(0, [row('1', '2026-12-01', 'advance', -25_000)]).closingBalance).toBe('-250.00');
  });

  it('is never issued when it does not add up', () => {
    const f = statementFigures(10_000, [row('1', '2026-12-01', 'invoice', 5_000)]);
    expect(supplierStatementAddsUp(f)).toBe(true);
    expect(supplierStatementAddsUp({ ...f, closingBalance: '999.00' })).toBe(false);
    expect(supplierStatementAddsUp({ ...f, lines: [{ ...(f.lines[0] ?? ({} as never)), balance: '1.00' }] })).toBe(false);
  });

  it('sorts open invoices into ageing buckets by days late', () => {
    expect([0, -5, 1, 30, 31, 60, 61, 90, 91].map(ageingIndex)).toEqual([0, 0, 1, 1, 2, 2, 3, 3, 4]);
  });

  it('names the file safely and writes a CSV that cannot run as a formula', () => {
    expect(supplierStatementFileName('V-000012', 'pdf', '2026-12-01', '2026-12-31')).toBe('supplier-statement-V-000012-2026-12-01-2026-12-31.pdf');
    expect(supplierStatementFileName('', 'csv', '', '')).toBe('supplier-statement-supplier.csv');
    const s: SupplierStatement = {
      vendorName: '=cmd()', vendorNumber: 'V-1', vendorTaxId: '', vendorAddress: [], vendorContact: '', paymentTerms: '30 days', currency: 'KES', statementDate: '2026-12-14', from: '', to: '',
      ageing: [{ label: 'Not yet due', amount: '10.00', count: 1 }], openingBalance: '0.00', totalCharges: '10.00', totalPayments: '0.00', closingBalance: '10.00',
      lines: statementFigures(0, [row('1', '2026-12-01', 'invoice', 1000)]).lines,
    };
    const csv = buildSupplierStatementCsv(s);
    expect(csv).toContain("'=cmd()");
    expect(csv).toContain('Supplier Statement');
    expect(csv).toContain('Closing balance owed');
    expect(csv).not.toMatch(/N\/A|Not given|Unknown/);
  });

  it('works out the usual periods from today, across a year end too', () => {
    const p = (today: string) => Object.fromEntries(statementPeriods(today).map((x) => [x.id, [x.from, x.to]]));
    expect(p('2026-12-14')).toMatchObject({ month: ['2026-12-01', '2026-12-14'], 'last-month': ['2026-11-01', '2026-11-30'], quarter: ['2026-10-01', '2026-12-14'], year: ['2026-01-01', '2026-12-14'], all: ['', ''] });
    expect(p('2026-01-09')['last-month']).toEqual(['2025-12-01', '2025-12-31']);
    expect(p('2026-03-31')['last-month']).toEqual(['2026-02-01', '2026-02-28']);
  });
});
