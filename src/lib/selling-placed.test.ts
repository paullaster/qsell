import { describe, expect, it } from 'vitest';
import { listAfterPlacing, placedFromSearch, placedWords } from './selling-placed';

describe('what the list says after a document was placed', () => {
  it('goes to the register of its kind, carrying only numbers', () => {
    expect(listAfterPlacing('sales_order', { number: 'ORD-2026-1', invoiceNumber: null, waitingForApproval: false })).toBe('/admin/sales-orders?placed=ORD-2026-1');
    expect(listAfterPlacing('credit_sale', { number: 'ORD-2', invoiceNumber: 'INV-9', waitingForApproval: true })).toBe('/admin/credit-sales?placed=ORD-2&placedInvoice=INV-9&waiting=1');
    expect(listAfterPlacing('sales_invoice', { number: 'ORD-3', invoiceNumber: 'INV-1', waitingForApproval: false })).toBe('/admin/sales-invoices?placed=ORD-3&placedInvoice=INV-1');
  });
  it('reads the note back, and ignores anything that is not a document number', () => {
    expect(placedFromSearch({ placed: 'ORD-1', placedInvoice: 'INV-1', waiting: '1' })).toEqual({ number: 'ORD-1', invoiceNumber: 'INV-1', waitingForApproval: true });
    expect(placedFromSearch({})).toBeNull();
    expect(placedFromSearch({ placed: '<script>alert(1)</script>' })).toBeNull();
    expect(placedFromSearch({ placed: ['a', 'b'] })).toBeNull();
    expect(placedFromSearch({ placed: 'ORD-1', placedInvoice: 'bad value!' })).toEqual({ number: 'ORD-1', invoiceNumber: null, waitingForApproval: false });
  });
  it('says it in a sentence for each kind', () => {
    expect(placedWords('sales_order', { number: 'ORD-1', invoiceNumber: null, waitingForApproval: true })).toBe('Sales order ORD-1 was placed. It is waiting for approval.');
    expect(placedWords('credit_sale', { number: 'ORD-2', invoiceNumber: 'INV-2', waitingForApproval: false })).toBe('Credit sale ORD-2 was placed with invoice INV-2.');
    expect(placedWords('sales_invoice', { number: 'ORD-3', invoiceNumber: 'INV-3', waitingForApproval: false })).toBe('Invoice INV-3 was issued for order ORD-3.');
    expect(placedWords('sales_invoice', { number: 'ORD-3', invoiceNumber: null, waitingForApproval: false })).toMatch(/order ORD-3 was issued/);
  });
});
