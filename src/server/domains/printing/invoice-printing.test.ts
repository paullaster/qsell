import { beforeEach, describe, expect, it, vi } from 'vitest';

const issuePrintouts = vi.fn();
vi.mock('./issue', () => ({ issuePrintouts: (...a: unknown[]): Promise<unknown> => issuePrintouts(...a) as Promise<unknown> }));
vi.mock('@/server/di/container', () => ({ getContainer: () => ({ companySettings: { ensureSeeded: () => Promise.resolve({ id: 'company-1' }) } }) }));

const { invoicePrinting, partInvoicePrinting } = await import('./invoice-printing');

beforeEach(() => {
  issuePrintouts.mockReset();
  issuePrintouts.mockResolvedValue({ options: { paper: { preset: 'a4', widthMm: 210, heightMm: 297 }, marks: [''] } });
});

describe('what a part invoice is counted as', () => {
  it('is counted on its own, under the part invoice and not the order', async () => {
    const options = await (await partInvoicePrinting({ billingId: 'bill-9', channel: 'download', userId: 'user-1' }))('INV-0007-1');
    expect(options).toEqual({ paper: { preset: 'a4', widthMm: 210, heightMm: 297 }, marks: [''] });
    expect(issuePrintouts).toHaveBeenCalledWith({
      companyId: 'company-1',
      userId: 'user-1',
      kind: 'invoice',
      documentId: 'part:bill-9',
      documentNumber: 'INV-0007-1',
      channel: 'download',
      copies: null,
      customer: false,
    });
  });

  it('gives two part invoices of one order two different documents', async () => {
    const one = await partInvoicePrinting({ billingId: 'a', channel: 'print', userId: 'u' });
    const two = await partInvoicePrinting({ billingId: 'b', channel: 'print', userId: 'u' });
    await one('INV-1-1');
    await two('INV-1-2');
    const ids = issuePrintouts.mock.calls.map((c) => (c[0] as { documentId: string }).documentId);
    expect(ids).toEqual(['part:a', 'part:b']);
  });

  it('leaves the order invoice under the order, so the two never share a count', async () => {
    await (await invoicePrinting({ orderId: 'order-5', type: 'tax_invoice', channel: 'print', userId: 'u', customer: false }))('INV-0005');
    expect((issuePrintouts.mock.calls[0]?.[0] as { documentId: string }).documentId).toBe('order-5');
  });

  it('asks for nothing until the invoice has its number', async () => {
    await partInvoicePrinting({ billingId: 'bill-1', channel: 'email', userId: 'u' });
    expect(issuePrintouts).not.toHaveBeenCalled();
  });
});
