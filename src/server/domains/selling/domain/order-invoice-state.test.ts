import { describe, expect, it } from 'vitest';
import { orderInvoiceStateOf, type OrderInvoiceFacts } from './order-invoice-state';

const order = (over: Partial<OrderInvoiceFacts> = {}): OrderInvoiceFacts => ({
  status: 'pending',
  approvalStatus: 'none',
  paymentStatus: 'unpaid',
  paymentMethod: 'on_account',
  salesModule: 'sales_order',
  wholeInvoiceNumber: null,
  partInvoices: 0,
  lineCount: 2,
  ...over,
});

describe('orderInvoiceStateOf', () => {
  it('says an order that has its invoice has it, with the number', () => {
    expect(orderInvoiceStateOf(order({ wholeInvoiceNumber: 'INV-1' }))).toEqual({ state: 'issued', invoiceNumber: 'INV-1' });
  });
  it('lets a confirmed sales order be invoiced', () => {
    expect(orderInvoiceStateOf(order())).toEqual({ state: 'ready' });
  });
  it('gives the reason while the order waits for approval', () => {
    const s = orderInvoiceStateOf(order({ approvalStatus: 'pending' }));
    expect(s.state).toBe('blocked');
    expect(s.state === 'blocked' && s.reason).toMatch(/waiting for approval/);
  });
  it('gives the reason for a cancelled order', () => {
    const s = orderInvoiceStateOf(order({ status: 'cancelled' }));
    expect(s.state === 'blocked' && s.reason).toMatch(/cancelled/);
  });
  it('gives the reason for a web shop order that is not paid', () => {
    const s = orderInvoiceStateOf(order({ salesModule: 'ecommerce', paymentMethod: 'mpesa_daraja' }));
    expect(s.state === 'blocked' && s.reason).toMatch(/confirmed/);
  });
  it('lets a paid web shop order be invoiced', () => {
    expect(orderInvoiceStateOf(order({ salesModule: 'ecommerce', paymentMethod: 'mpesa_daraja', paymentStatus: 'paid' }))).toEqual({ state: 'ready' });
  });
  it('says an order already invoiced in parts is finished with another part, not a second whole invoice', () => {
    const s = orderInvoiceStateOf(order({ partInvoices: 2 }));
    expect(s).toMatchObject({ state: 'in_parts', parts: 2 });
    expect(s.state === 'in_parts' && s.reason).toMatch(/in parts/);
  });
  it('says an order with no items has nothing to invoice', () => {
    const s = orderInvoiceStateOf(order({ lineCount: 0 }));
    expect(s.state === 'blocked' && s.reason).toMatch(/no items/);
  });
  it('puts the invoice already made before every other reason', () => {
    expect(orderInvoiceStateOf(order({ wholeInvoiceNumber: 'INV-2', status: 'cancelled', partInvoices: 1 }))).toEqual({ state: 'issued', invoiceNumber: 'INV-2' });
  });
});
