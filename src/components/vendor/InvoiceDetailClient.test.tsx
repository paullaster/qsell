// @vitest-environment jsdom
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { Suspense } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { required } from '@/lib/values';
import { InvoiceDetailClient } from './InvoiceDetailClient';

const lines = vi.fn();
const summary = vi.fn();
const saveLines = vi.fn();
const saveDetails = vi.fn();
const submit = vi.fn();
vi.mock('@/components/ui/useMediaQuery', () => ({ useMediaQuery: () => true }));
vi.mock('@/components/ui/useDebouncedValue', () => ({ useDebouncedValue: (v: string) => v }));
vi.mock('@/components/business-time', () => ({ useWhen: () => (iso: string) => iso }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
vi.mock('@/server/domains/vendors/invoice-portal-actions', () => ({
  invoiceLinesAction: (...a: unknown[]) => lines(...a) as unknown,
  invoiceSummaryAction: (...a: unknown[]) => summary(...a) as unknown,
  saveInvoiceLinesAction: (...a: unknown[]) => saveLines(...a) as unknown,
  saveInvoiceDetailsAction: (...a: unknown[]) => saveDetails(...a) as unknown,
  submitInvoiceAction: (...a: unknown[]) => submit(...a) as unknown,
  importInvoiceRowsAction: vi.fn(),
  addInvoiceOpenLinesAction: vi.fn(),
  changeInvoiceLinesAction: vi.fn(),
  removeInvoiceLinesAction: vi.fn(),
  closeInvoiceAction: vi.fn(),
  recallInvoiceAction: vi.fn(),
}));
vi.mock('@/server/domains/vendors/invoice-entry-actions', () => ({
  entryLinesAction: vi.fn(), entrySummaryAction: vi.fn(), saveEntryLinesAction: vi.fn(), importEntryRowsAction: vi.fn(), addEntryOpenLinesAction: vi.fn(),
  changeEntryLinesAction: vi.fn(), removeEntryLinesAction: vi.fn(), saveEntryDetailsAction: vi.fn(), recordEntryAction: vi.fn(), discardEntryAction: vi.fn(),
}));
beforeEach(() => {
  lines.mockResolvedValue({ ok: true, data: { rows: [row()], matching: 1, count: 1, total: '1160000.00' } });
  summary.mockResolvedValue({ ok: true, data: { lines: 1, over: 0, notOnIt: 2, subtotal: '1000000.00', tax: '160000.00', total: '1160000.00', advance: false } });
  saveLines.mockResolvedValue({ ok: true, data: { problems: [], total: '1160000.00' } });
  saveDetails.mockResolvedValue({ ok: true, data: undefined });
  submit.mockResolvedValue({ ok: true, data: { number: 'SINV-2026-00001' } });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const row = (over: Record<string, unknown> = {}) => ({
  id: 'l1', no: 1, description: 'Solar panel 450W', sku: 'SP-450', unit: 'CRATE', orderPrice: '100.00', taxRate: '16', goodsRoom: '10000', advanceRoom: '10000', quantity: '10000', unitPrice: '100.00',
  net: '1000000.00', tax: '160000.00', total: '1160000.00', findings: [], ...over,
});
const view = (over: Record<string, unknown> = {}) => ({
  id: 'i1', number: null, vendorInvoiceNo: 'VINV-001', state: 'draft', stateLabel: 'Draft', stateWords: 'You are still preparing this invoice.', revision: 1, orderId: 'o1', orderNumber: 'PO-2026-00021', currency: 'KES',
  invoiceDate: '2026-12-21', dueDate: '', notes: '', declaration: false, etimsInvoiceNo: '', etimsVerificationUrl: '', subtotal: '1000000.00', taxTotal: '160000.00', total: '1160000.00', invoiceFile: null,
  advanceAllowed: false, noteRuleReason: '', recordedByStaff: false, editable: true, canWrite: true, canRecall: false, canClose: true, returnReason: null, rejectReason: null, deliveryNotes: [], timeline: [], lineCount: 1, ...over,
});
const show = async (o: Record<string, unknown> = {}) => {
  const done = Object.assign(Promise.resolve({ ok: true, data: view(o) }), { status: 'fulfilled' as const, value: { ok: true, data: view(o) } });
  const out = render(<Suspense fallback="loading"><InvoiceDetailClient viewPromise={done as never} /></Suspense>);
  await out.findAllByText('Solar panel 450W');
  return out;
};

describe('the vendor invoice screen', () => {
  it('reads the lines a page at a time with the unit in a column of its own, and shows figures with separators', async () => {
    const out = await show();
    expect(out.getAllByText('Unit').length).toBeGreaterThan(0);
    expect(out.getAllByText('CRATE').length).toBeGreaterThan(0);
    expect((await out.findAllByText('1,160,000.00')).length).toBeGreaterThan(0);
    expect(out.getAllByText('10,000').length).toBeGreaterThan(0);
    expect(lines).toHaveBeenCalledWith('i1', expect.objectContaining({ query: '', offset: 0 }));
    expect(out.getByRole('button', { name: 'Add the 2 lines not on this invoice yet' })).toBeTruthy();
    expect(out.container.querySelector('select')).toBeNull();
  });

  it('draws only the page it was given of a 10,000-line invoice, and asks for fifty at a time', async () => {
    const fifty = Array.from({ length: 50 }, (_, i) => row({ id: `l${String(i)}`, no: i + 1, description: `Item ${String(i + 1)}` }));
    lines.mockResolvedValue({ ok: true, data: { rows: fifty, matching: 10_000, count: 10_000, total: '1160000.00' } });
    const out = render(<Suspense fallback="loading"><InvoiceDetailClient viewPromise={Object.assign(Promise.resolve({ ok: true, data: view({ lineCount: 10_000 }) }), { status: 'fulfilled' as const, value: { ok: true, data: view({ lineCount: 10_000 }) } }) as never} /></Suspense>);
    await out.findAllByText('Item 50');
    // The table and the cards are both in the page, so each line is there at most twice: never ten thousand.
    expect(out.getAllByLabelText(/^Quantity: Item /).length).toBeLessThanOrEqual(100);
    expect(out.getAllByText('10,000 lines').length).toBeGreaterThan(0);
    expect(lines).toHaveBeenCalledTimes(1);
    expect(lines).toHaveBeenCalledWith('i1', expect.objectContaining({ limit: 50 }));
  });

  it('saves the lines that are waiting before it sends the invoice, in that order', async () => {
    const out = await show({ declaration: true, invoiceFile: { id: 'f1', name: 'invoice.pdf' }, deliveryNotes: [{ id: 'n1', noteNo: 'DN1', noteDate: '2026-12-20', fileId: 'f2', fileName: 'dn.pdf' }] });
    fireEvent.change(required(out.getAllByLabelText('Quantity: Solar panel 450W')[0]), { target: { value: '9000' } });
    fireEvent.click(out.getByRole('button', { name: 'Send invoice' }));
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1), { timeout: 4000 });
    expect(saveLines).toHaveBeenCalledWith('i1', [{ poLineId: 'l1', quantity: '9000', unitPrice: '100.00' }]);
    const order = [saveLines, saveDetails, submit].map((m) => required(m.mock.invocationCallOrder[0]));
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it('does not send when a line could not be saved, and says so', async () => {
    saveLines.mockResolvedValue({ ok: true, data: { problems: [{ key: 'l1', message: 'Enter a quantity above zero, with up to 3 decimals.' }], total: '0' } });
    const out = await show({ declaration: true });
    fireEvent.change(required(out.getAllByLabelText('Quantity: Solar panel 450W')[0]), { target: { value: '0' } });
    fireEvent.click(out.getByRole('button', { name: 'Send invoice' }));
    expect((await out.findAllByText('Enter a quantity above zero, with up to 3 decimals.')).length).toBeGreaterThan(0);
    expect(submit).not.toHaveBeenCalled();
    expect(saveDetails).not.toHaveBeenCalled();
  });

  it('shows the amounts exclusive of VAT, the VAT and the amounts inclusive of VAT', async () => {
    const out = await show();
    expect((await out.findAllByText('Amount exclusive of VAT')).length).toBeGreaterThan(0);
    expect(out.getAllByText('VAT amount').length).toBeGreaterThan(0);
    expect(out.getAllByText(/^Amount inclusive of VAT/).length).toBeGreaterThan(0);
    expect(out.getAllByText('1,000,000.00').length).toBeGreaterThan(0);
    expect(out.getAllByText('160,000.00').length).toBeGreaterThan(0);
  });

  it('shows the CU invoice number after the amount inclusive of VAT, once the vendor has given it', async () => {
    const out = await show({ etimsInvoiceNo: 'KRAMW0010000001/0001' });
    const labels = (await out.findAllByText(/^(Amount inclusive of VAT|CU invoice number)/)).map((n) => n.textContent ?? '');
    expect(labels.indexOf('CU invoice number')).toBeGreaterThan(labels.findIndex((l) => l.startsWith('Amount inclusive of VAT')));
    expect(out.getAllByText('KRAMW0010000001/0001').length).toBeGreaterThan(0);
    expect(out.queryByText(/eTIMS/)).toBeNull();
  });

  it('is only read once it has been sent: no boxes to type in, no send button', async () => {
    const out = await show({ state: 'submitted', stateLabel: 'Submitted', editable: false });
    expect(out.queryByLabelText('Quantity: Solar panel 450W')).toBeNull();
    expect(out.queryByRole('button', { name: 'Send invoice' })).toBeNull();
    expect(out.getAllByText('Solar panel 450W').length).toBeGreaterThan(0);
  });

  it('says so when our team recorded the invoice for the vendor, and offers no way to take it back', async () => {
    const out = await show({ state: 'submitted', stateLabel: 'Submitted', editable: false, recordedByStaff: true, canRecall: false });
    expect(out.getByText(/Our team recorded this invoice for you/)).toBeTruthy();
    expect(out.queryByRole('button', { name: /Take back invoice/ })).toBeNull();
  });

  it('chooses a file with a button that says what it does', async () => {
    const out = await show();
    expect(out.getByText('Choose the file')).toBeTruthy();
    expect(out.getByText('Add a delivery note')).toBeTruthy();
  });
});
