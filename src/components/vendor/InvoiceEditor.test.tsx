// @vitest-environment jsdom
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InvoiceEditor, type EditorView } from './InvoiceEditor';
import type { InvoiceOps } from './invoice-ops';

const push = vi.fn();
vi.mock('@/components/ui/useMediaQuery', () => ({ useMediaQuery: () => true }));
vi.mock('@/components/ui/useDebouncedValue', () => ({ useDebouncedValue: (v: string) => v }));
vi.mock('@/components/business-time', () => ({ useWhen: () => (iso: string) => iso }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push }) }));
vi.mock('@/server/domains/vendors/invoice-portal-actions', () => ({}));
vi.mock('@/server/domains/vendors/invoice-entry-actions', () => ({}));

const row = { id: 'l1', no: 1, description: 'Solar panel 450W', sku: 'SP-450', unit: 'PCS', orderPrice: '100.00', taxRate: '16', goodsRoom: '10', advanceRoom: '10', quantity: '10', unitPrice: '100.00', net: '1000.00', tax: '160.00', total: '1160.00', findings: [] };
const ops = (): InvoiceOps => ({
  lines: vi.fn().mockResolvedValue({ ok: true, data: { rows: [row], matching: 1, count: 1, total: '1160.00' } }),
  summary: vi.fn().mockResolvedValue({ ok: true, data: { lines: 1, over: 0, notOnIt: 0, subtotal: '1000.00', tax: '160.00', total: '1160.00', advance: false } }),
  saveLines: vi.fn().mockResolvedValue({ ok: true, data: { problems: [], total: '1160.00' } }),
  importRows: vi.fn(), addOpen: vi.fn(), change: vi.fn(), remove: vi.fn(),
  saveDetails: vi.fn().mockResolvedValue({ ok: true, data: undefined }),
  submit: vi.fn().mockResolvedValue({ ok: true, data: { number: 'SINV-2026-00007' } }),
  close: vi.fn().mockResolvedValue({ ok: true, data: undefined }),
  upload: vi.fn(),
  fileHref: (id) => `/api/admin/vendors/invoice-files/${id}`,
});
const view = (over: Partial<EditorView> = {}): EditorView => ({
  id: 'i1', number: null, vendorInvoiceNo: 'VINV-001', state: 'draft', stateLabel: 'Draft', stateWords: 'You are still preparing this invoice.', revision: 1, orderId: 'o1', orderNumber: 'PO-2026-00021', currency: 'KES',
  invoiceDate: '2026-12-21', dueDate: '', notes: '', declaration: true, etimsInvoiceNo: '', etimsVerificationUrl: '', subtotal: '1000.00', taxTotal: '160.00', total: '1160.00', invoiceFile: { id: 'f1', name: 'invoice.pdf' },
  advanceAllowed: false, noteRuleReason: '', recordedByStaff: true, editable: true, canWrite: true, canRecall: false, canClose: true, returnReason: null, rejectReason: null, deliveryNotes: [], timeline: [], lineCount: 1, vendorName: 'Skyshape Limited', ...over,
} as EditorView);
beforeEach(() => push.mockClear());
afterEach(cleanup);

describe('recording an invoice for a vendor', () => {
  it('says whose invoice it is, calls the vendor’s price the vendor’s, and records instead of sending', async () => {
    const out = render(<InvoiceEditor view={view()} ops={ops()} mode="staff" />);
    expect(out.getByRole('heading', { name: 'Record invoice VINV-001' })).toBeTruthy();
    expect(out.getByText('From Skyshape Limited')).toBeTruthy();
    expect((await out.findAllByText('Vendor’s price')).length).toBeGreaterThan(0);
    expect(out.getByRole('button', { name: 'Record the invoice' })).toBeTruthy();
    expect(out.queryByRole('button', { name: 'Send invoice' })).toBeNull();
    expect(out.getByText('The vendor’s invoice number')).toBeTruthy();
    expect(out.getByText(/another person picks it up/)).toBeTruthy();
    expect(out.getByRole('link', { name: 'invoice.pdf' }).getAttribute('href')).toBe('/api/admin/vendors/invoice-files/f1');
  });

  it('records it and goes to the queue’s page for the invoice, where another person picks it up', async () => {
    const o = ops();
    const out = render(<InvoiceEditor view={view({ deliveryNotes: [{ id: 'n1', noteNo: 'DN1', noteDate: '2026-12-20', fileId: 'f2', fileName: 'dn.pdf' }] })} ops={o} mode="staff" />);
    await out.findAllByText('Solar panel 450W');
    fireEvent.click(out.getByRole('button', { name: 'Record the invoice' }));
    await waitFor(() => expect(push).toHaveBeenCalledWith('/admin/vendors/invoices/i1'));
    expect(o.saveDetails).toHaveBeenCalledTimes(1);
    expect(o.submit).toHaveBeenCalledTimes(1);
  });

  it('discards a draft and goes back to the list', async () => {
    const o = ops();
    const out = render(<InvoiceEditor view={view()} ops={o} mode="staff" />);
    await out.findAllByText('Solar panel 450W');
    fireEvent.change(out.getByLabelText('Discard this draft: why?'), { target: { value: 'Entered twice' } });
    fireEvent.click(out.getByRole('button', { name: 'Close invoice VINV-001' }));
    fireEvent.click(await out.findByRole('button', { name: 'Confirm: Close invoice VINV-001' }));
    await waitFor(() => expect(push).toHaveBeenCalledWith('/admin/vendors/invoices'));
    expect(o.close).toHaveBeenCalledWith('Entered twice');
  });

  it('shows why it came back when a checker returned it to this desk', async () => {
    const out = render(<InvoiceEditor view={view({ returnReason: { label: 'Prices differ from the order', note: 'The price does not match the paper.' } })} ops={ops()} mode="staff" />);
    await out.findAllByText('Solar panel 450W');
    expect(out.getByText(/The price does not match the paper/)).toBeTruthy();
  });
});
