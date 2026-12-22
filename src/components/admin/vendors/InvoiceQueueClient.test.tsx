// @vitest-environment jsdom
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { Suspense } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { required } from '@/lib/values';
import { InvoiceQueueClient } from './InvoiceQueueClient';

const register = vi.fn();
const totals = vi.fn();
const pickUp = vi.fn();
const attachments = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/components/ui/useMediaQuery', () => ({ useMediaQuery: () => true }));
vi.mock('@/components/ui/autocomplete/ChoicePicker', () => ({ ChoicePicker: ({ label }: { label: string }) => <input aria-label={label} readOnly /> }));
vi.mock('@/server/domains/vendors/invoice-actions', () => ({
  invoiceRegisterAction: (...a: unknown[]) => register(...a) as unknown,
  invoiceRegisterTotalsAction: (...a: unknown[]) => totals(...a) as unknown,
  pickUpInvoicesAction: (...a: unknown[]) => pickUp(...a) as unknown,
  invoiceAttachmentsAction: (...a: unknown[]) => attachments(...a) as unknown,
}));

const row = (over: Record<string, unknown> = {}) => ({
  id: 'i1', number: 'SINV-2026-00001', vendorInvoiceNo: 'VINV-001', cuInvoiceNo: 'KRAMW0010000001/0001', state: 'submitted', vendorName: 'Skyshape Limited', vendorNumber: 'V-000041', orderNumber: 'PO-2026-00021', currency: 'KES',
  subtotal: 1375000, tax: 220000, total: 1595000, invoiceDate: '2026-12-21', dueDate: null, submittedAt: '2026-12-21T08:00:00Z', assignedTo: null, enteredBy: null, revision: 1, pastDue: false, files: 2, ...over,
});
const first = (can: Record<string, boolean>, rows = [row()]) => {
  const data = { ok: true, data: { rows, nextCursor: null, can: { create: false, export: true, process: true, ...can } } };
  return Object.assign(Promise.resolve(data), { status: 'fulfilled' as const, value: data });
};
const show = async (can: Record<string, boolean> = {}, rows = [row()]) => {
  const out = render(<Suspense fallback="loading"><InvoiceQueueClient firstPage={first(can, rows) as never} /></Suspense>);
  await out.findAllByText('Skyshape Limited');
  return out;
};
beforeEach(() => {
  attachments.mockResolvedValue({ ok: true, data: [{ id: 'f1', name: 'flow2.jpg', kind: 'The vendor’s invoice', mime: 'image/jpeg', size: 204800, addedBy: 'The vendor', addedAt: '2026-12-21T08:00:00Z' }] });
  register.mockResolvedValue({ ok: true, data: { rows: [row()], nextCursor: null, can: { create: false, export: true, process: true } } });
  totals.mockResolvedValue({ ok: true, data: { count: 1, byCurrency: [{ currency: 'KES', total: 1595000 }], notPickedUp: 1, waitingForApproval: 0, pastDue: 0 } });
  pickUp.mockResolvedValue({ ok: true, data: { action: 'pick_up', words: 'were picked up', results: [{ id: 'i1', number: '', ok: true }] } });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('the supplier invoice list', () => {
  it('is the shared list: a table with figures, quick views, filters and downloads, and the amounts with and without VAT', async () => {
    const out = await show();
    expect(out.getAllByRole('table', { name: 'Supplier invoices' }).length).toBeGreaterThan(0);
    expect(out.getAllByText('Amount inclusive of VAT').length).toBeGreaterThan(0);
    expect(out.getAllByText('1,595,000.00').length).toBeGreaterThan(0);
    expect(out.getAllByText(/1,375,000.00 excl\. · VAT 220,000.00/).length).toBeGreaterThan(0);
    expect(out.getAllByText('CU invoice number').length).toBeGreaterThan(0);
    expect(out.getAllByText('KRAMW0010000001/0001').length).toBeGreaterThan(0);
    expect(out.queryByText(/eTIMS/i)).toBeNull();
    expect(out.getByRole('button', { name: 'Not picked up' })).toBeTruthy();
    expect(out.getByRole('button', { name: 'Waiting for approval' })).toBeTruthy();
    expect(out.getByLabelText('Stage')).toBeTruthy();
    await waitFor(() => expect(totals).toHaveBeenCalled());
    expect(out.container.querySelector('select')).toBeNull();
  });

  it('offers "Record an invoice" and "My drafts" only to a person who may record invoices', async () => {
    const without = await show({ create: false });
    expect(without.queryByRole('link', { name: 'Record an invoice' })).toBeNull();
    expect(without.queryByRole('button', { name: 'My drafts' })).toBeNull();
    cleanup();
    const withIt = await show({ create: true });
    expect(withIt.getByRole('link', { name: 'Record an invoice' }).getAttribute('href')).toBe('/admin/vendors/invoices/new');
    expect(withIt.getByRole('button', { name: 'My drafts' })).toBeTruthy();
  });

  it('says who recorded an invoice for a vendor, and sends a draft to its own screen', async () => {
    const out = await show({ create: true }, [row({ enteredBy: 'Wanjiru Kamau' }), row({ id: 'd1', number: null, vendorInvoiceNo: 'DRAFT-1', state: 'draft' })]);
    expect(out.getAllByText(/Recorded by Wanjiru Kamau/).length).toBeGreaterThan(0);
    expect(out.getAllByRole('link').some((a) => a.getAttribute('href') === '/admin/vendors/invoices/drafts/d1')).toBe(true);
  });

  it('opens the files of an invoice from its row, to view or download, without opening the invoice', async () => {
    const out = await show();
    fireEvent.click(required(out.getAllByRole('button', { name: 'View the files of invoice SINV-2026-00001' })[0]));
    expect((await out.findAllByText('flow2.jpg')).length).toBeGreaterThan(0);
    expect(attachments).toHaveBeenCalledWith('i1');
    expect(required(out.getAllByRole('link', { name: 'Download flow2.jpg' })[0]).getAttribute('href')).toBe('/api/admin/vendors/invoice-files/f1?download=1');
    expect(out.getAllByText('The vendor').length).toBeGreaterThan(0);
  });

  it('shows no files button for an invoice with no files', async () => {
    const out = await show({}, [row({ files: 0 })]);
    expect(out.queryAllByRole('button', { name: /View the files of invoice/ })).toHaveLength(0);
  });

  it('picks up the ticked invoices that are still waiting, and says what happened', async () => {
    const out = await show();
    fireEvent.click(out.getAllByLabelText('Select invoice SINV-2026-00001')[0] as HTMLElement);
    fireEvent.click(await out.findByRole('button', { name: /^Pick up/ }));
    await waitFor(() => expect(pickUp).toHaveBeenCalledWith({ ids: ['i1'] }));
    expect((await out.findByText(/1 of 1 invoice were picked up/)).textContent).toBeTruthy();
  });

  it('gives no tick boxes to a person who may not pick up invoices', async () => {
    const out = await show({ process: false });
    expect(out.queryAllByLabelText('Select invoice SINV-2026-00001')).toHaveLength(0);
  });
});
