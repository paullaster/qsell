import { describe, expect, it } from 'vitest';
import { confirmationRefusal, taxInvoiceRefusal } from './invoice-gate';

const order = (over: Partial<Parameters<typeof taxInvoiceRefusal>[0]>) => ({ status: 'processing', paymentStatus: 'paid', paymentMethod: 'mpesa_daraja', ...over });

describe('who may be given a tax invoice', () => {
  it('a paid order, and one on account or to be paid on delivery', () => {
    expect(taxInvoiceRefusal(order({}))).toBeNull();
    expect(taxInvoiceRefusal(order({ paymentStatus: 'unpaid', paymentMethod: 'on_account' }))).toBeNull();
    expect(taxInvoiceRefusal(order({ paymentStatus: 'unpaid', paymentMethod: 'pay_on_delivery' }))).toBeNull();
  });
  it('not an order that was never paid', () => {
    for (const paymentStatus of ['unpaid', 'pending_verification', 'failed']) expect(taxInvoiceRefusal(order({ paymentStatus }))).not.toBeNull();
  });
  it('not one that was cancelled or failed, whatever its payment says', () => {
    expect(taxInvoiceRefusal(order({ status: 'cancelled' }))).not.toBeNull();
    expect(taxInvoiceRefusal(order({ status: 'failed', paymentMethod: 'on_account' }))).not.toBeNull();
  });
});


describe('a tax invoice only for a confirmed sale, whatever the channel', () => {
  const sale = (over: Record<string, string | null>) => ({ status: 'pending', approvalStatus: 'not_required', paymentStatus: 'unpaid', paymentMethod: 'mpesa_daraja', salesModule: 'sales_order', ...over });
  it('a sale a person entered is confirmed once placed, paid or not', () => {
    for (const salesModule of ['sales_order', 'credit_sale', 'sales_invoice', 'pos_cash_sale']) expect(confirmationRefusal(sale({ salesModule }))).toBeNull();
  });
  it('not while it waits for approval, was refused, or was sent back', () => {
    for (const approvalStatus of ['pending', 'rejected', 'draft']) expect(confirmationRefusal(sale({ approvalStatus }))).toMatch(/waiting for approval/);
  });
  it('a web shop order is confirmed when paid, on account or to be paid on delivery, and not before', () => {
    const shop = (over: Record<string, string | null>) => sale({ salesModule: 'ecommerce', ...over });
    expect(confirmationRefusal(shop({}))).toMatch(/before the order is confirmed/);
    expect(confirmationRefusal(shop({ paymentStatus: 'pending_verification' }))).not.toBeNull();
    expect(confirmationRefusal(shop({ paymentStatus: 'paid' }))).toBeNull();
    expect(confirmationRefusal(shop({ paymentMethod: 'on_account' }))).toBeNull();
    expect(confirmationRefusal(shop({ paymentMethod: 'pay_on_delivery' }))).toBeNull();
  });
  it('a channel left blank is read as the web shop', () => {
    expect(confirmationRefusal(sale({ salesModule: null }))).not.toBeNull();
  });
  it('a cancelled or failed order gets no new invoice, but one already issued can still be read', () => {
    expect(confirmationRefusal(sale({ status: 'cancelled' }))).toMatch(/cancelled/);
    expect(confirmationRefusal(sale({ status: 'failed' }))).not.toBeNull();
    expect(confirmationRefusal(sale({ status: 'cancelled' }), true)).toBeNull();
  });
  it('an issued invoice is still held back while the order is reopened for approval', () => {
    expect(confirmationRefusal(sale({ approvalStatus: 'draft' }), true)).not.toBeNull();
  });
});
