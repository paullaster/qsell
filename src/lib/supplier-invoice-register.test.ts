import { describe, expect, it } from 'vitest';
import { EMPTY_INVOICE_FILTER, invoiceFilterQuery, isUnfiltered, narrowedBy, readInvoiceFilter } from './supplier-invoice-register';

describe('the supplier invoice register request', () => {
  it('drops what is not what it should be and never guesses', () => {
    const f = readInvoiceFilter({ state: 'nonsense', vendorId: 'not-an-id', currency: 'k1', dateFrom: '2026-02-30', minTotal: '12a', sort: 'sideways', mine: 'yes' });
    expect(f).toEqual(EMPTY_INVOICE_FILTER);
  });

  it('puts a range the wrong way round right', () => {
    const f = readInvoiceFilter({ dateFrom: '2026-12-31', dateTo: '2026-01-01', minTotal: '900', maxTotal: '100' });
    expect(f).toMatchObject({ dateFrom: '2026-01-01', dateTo: '2026-12-31', minTotal: '100', maxTotal: '900' });
  });

  it('keeps a good request, with separators taken out of an amount', () => {
    const f = readInvoiceFilter({ state: 'matched', currency: 'usd', minTotal: '1,500.50', mine: true, recorded: 'true', sort: 'largest', query: '  INV-1 ' });
    expect(f).toMatchObject({ state: 'matched', currency: 'USD', minTotal: '1500.50', mine: true, recorded: true, sort: 'largest', query: 'INV-1' });
  });

  it('counts the narrowing choices but not the search or the sort, and writes only what is set into a download link', () => {
    const f = readInvoiceFilter({ state: 'approved', mine: true, sort: 'oldest', query: 'x' });
    expect(narrowedBy(f)).toBe(2);
    expect(isUnfiltered(f)).toBe(false);
    expect(isUnfiltered({ ...EMPTY_INVOICE_FILTER, sort: 'oldest' })).toBe(true);
    expect(invoiceFilterQuery(f)).toBe('query=x&state=approved&mine=true&sort=oldest');
  });
});
