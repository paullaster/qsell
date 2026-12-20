import { describe, expect, it } from 'vitest';
import { EMPTY_VOUCHER_FILTER } from '@/lib/vendor-payment';
import { voucherFilterWords, voucherTable } from './payment-export';
import type { VoucherExportRow } from './payment-register';

const row = (over: Partial<VoucherExportRow> = {}): VoucherExportRow => ({
  number: 'PV-1', status: 'paid', kind: 'invoices', vendorName: 'Skyshape Limited', methodName: 'Bank transfer', currency: 'KES', amount: '1000.00', withholding: '50.00', discount: '0.00', cash: '950.00', createdOn: '2026-12-18', paidOn: '2026-12-19', reference: 'RTGS-1', ...over,
});

describe('voucher download', () => {
  it('writes labels for people and numbers a spreadsheet can add', () => {
    const t = voucherTable([row(), row({ number: null, status: 'draft', paidOn: null, reference: null, amount: '500.00', cash: '500.00', withholding: '0.00' })]);
    expect(t.rows[0]?.slice(0, 3)).toEqual(['PV-1', 'Paid', 'Payment of invoices']);
    expect(t.rows[1]?.[0]).toBe('Draft');
    expect(t.rows[1]?.[6]).toBe('');
    expect(t.totals?.[9]).toBe(1500);
    expect(t.totals?.[12]).toBe(1450);
  });
  it('draws no total across currencies', () => {
    expect(voucherTable([row(), row({ currency: 'USD' })]).totals).toBeUndefined();
  });
  it('says in words what the list was narrowed by', () => {
    expect(voucherFilterWords(EMPTY_VOUCHER_FILTER)).toBe('All payment vouchers');
    expect(voucherFilterWords({ ...EMPTY_VOUCHER_FILTER, view: 'pay', kind: 'advance', from: '2026-12-01' })).toBe('Payment vouchers to pay, for advance payment, written from 2026-12-01');
  });
});
