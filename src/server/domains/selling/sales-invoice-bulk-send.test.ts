import { beforeEach, describe, expect, it, vi } from 'vitest';

const requirePermission = vi.fn<(key: string) => Promise<string>>();
const send = vi.fn<(orderId: string, kind: string) => Promise<{ invoiceNumber: string; emailed: boolean }>>();

vi.mock('@/server/domains/access-control/guard', () => ({
  requirePermission: (key: string) => requirePermission(key),
  canPermission: () => Promise.resolve(true),
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/server/domains/printing/invoice-printing', () => ({ invoicePrinting: () => Promise.resolve(undefined) }));
vi.mock('@/server/di/container', () => ({ getContainer: () => ({ salesInvoices: { send: (orderId: string, kind: string) => send(orderId, kind) } }) }));

import { BULK_SEND_MAX } from '@/lib/selling-register';
import { sendSalesInvoicesBulkAction } from './sales-invoice-actions';

describe('sending several invoices again', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    requirePermission.mockResolvedValue('staff-1');
    send.mockImplementation((orderId) => Promise.resolve({ invoiceNumber: `INV-${orderId}`, emailed: true }));
  });

  it('needs the right to send invoices, and sends nothing without it', async () => {
    requirePermission.mockRejectedValue(new Error('not allowed'));
    await expect(sendSalesInvoicesBulkAction({ items: [{ orderId: 'o1', kind: 'tax_invoice' }] })).rejects.toThrow('not allowed');
    expect(requirePermission).toHaveBeenCalledWith('sales_invoices:send');
    expect(send).not.toHaveBeenCalled();
  });

  it('sends each one on its own and says what happened to each', async () => {
    const r = await sendSalesInvoicesBulkAction({ items: [{ orderId: 'o1', kind: 'tax_invoice' }, { orderId: 'o2', kind: 'delivery_invoice' }] });
    expect(r).toEqual({ ok: true, data: { results: [
      { orderId: 'o1', kind: 'tax_invoice', ok: true, invoiceNumber: 'INV-o1', emailed: true, error: null },
      { orderId: 'o2', kind: 'delivery_invoice', ok: true, invoiceNumber: 'INV-o2', emailed: true, error: null },
    ] } });
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('goes on after one fails, and says why in the words the person reads, never an internal error', async () => {
    send.mockImplementationOnce(() => Promise.reject(new Error('connect ECONNREFUSED 10.0.0.1:5432')));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const r = await sendSalesInvoicesBulkAction({ items: [{ orderId: 'o1', kind: 'tax_invoice' }, { orderId: 'o2', kind: 'tax_invoice' }] });
    expect(r.ok && r.data.results.map((x) => x.ok)).toEqual([false, true]);
    expect(r.ok && r.data.results[0]?.error).toBe('The invoice could not be sent just now. Please try again.');
  });

  it('sends a repeated invoice once, and refuses a part invoice in words without sending it', async () => {
    const r = await sendSalesInvoicesBulkAction({ items: [{ orderId: 'o1', kind: 'tax_invoice' }, { orderId: 'o1', kind: 'tax_invoice' }, { orderId: 'o3', kind: 'tax_invoice_part' }] });
    expect(send).toHaveBeenCalledTimes(1);
    expect(r.ok && r.data.results).toHaveLength(2);
    expect(r.ok && r.data.results[1]).toMatchObject({ ok: false, error: 'A part invoice is sent from its order.' });
  });

  it('refuses a request that is empty, too long, or has an entry that is not an invoice, before sending anything', async () => {
    expect(await sendSalesInvoicesBulkAction({ items: [] })).toEqual({ ok: false, error: 'Choose the invoices to send.' });
    expect(await sendSalesInvoicesBulkAction('nonsense')).toEqual({ ok: false, error: 'Choose the invoices to send.' });
    const many = Array.from({ length: BULK_SEND_MAX + 1 }, (_, i) => ({ orderId: `o${String(i)}`, kind: 'tax_invoice' }));
    expect(await sendSalesInvoicesBulkAction({ items: many })).toEqual({ ok: false, error: `Choose at most ${String(BULK_SEND_MAX)} invoices at a time.` });
    expect(await sendSalesInvoicesBulkAction({ items: [{ orderId: 'o1', kind: 'tax_invoice' }, { orderId: '../etc/passwd', kind: 'tax_invoice' }] })).toEqual({ ok: false, error: 'One of the invoices could not be found.' });
    expect(await sendSalesInvoicesBulkAction({ items: [{ orderId: 'o1', kind: 7 }] })).toEqual({ ok: false, error: 'One of the invoices could not be found.' });
    expect(send).not.toHaveBeenCalled();
  });
});
