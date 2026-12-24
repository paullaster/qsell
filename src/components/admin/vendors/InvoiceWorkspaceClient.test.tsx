// @vitest-environment jsdom
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { Suspense } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { required } from '@/lib/values';
import { InvoiceWorkspaceClient } from './InvoiceWorkspaceClient';

const lines = vi.fn();
const summary = vi.fn();
const save = vi.fn();
const autoLink = vi.fn();
const match = vi.fn();
const deliveries = vi.fn();
const attachments = vi.fn();
const toApprovers = vi.fn();
const saveDeliveries = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
vi.mock('@/components/ui/useMediaQuery', () => ({ useMediaQuery: () => true }));
vi.mock('@/components/ui/useDebouncedValue', () => ({ useDebouncedValue: (v: string) => v }));
vi.mock('@/components/business-time', () => ({ useWhen: () => (iso: string) => iso, useDate: () => (iso: string) => iso }));
vi.mock('@/components/ui/autocomplete/ChoicePicker', () => ({ ChoicePicker: ({ label }: { label: string }) => <input aria-label={label} readOnly /> }));
vi.mock('@/server/domains/vendors/payment-actions', () => ({ applyAdvanceAction: vi.fn(), applyCreditAction: vi.fn() }));
vi.mock('@/server/domains/vendors/invoice-actions', () => ({
  processingLinesAction: (...a: unknown[]) => lines(...a) as unknown,
  processingSummaryAction: (...a: unknown[]) => summary(...a) as unknown,
  saveProcessingLinesAction: (...a: unknown[]) => save(...a) as unknown,
  autoLinkLinesAction: (...a: unknown[]) => autoLink(...a) as unknown,
  matchInvoiceAction: (...a: unknown[]) => match(...a) as unknown,
  lineDeliveriesAction: (...a: unknown[]) => deliveries(...a) as unknown,
  invoiceAttachmentsAction: (...a: unknown[]) => attachments(...a) as unknown,
  sendInvoiceToApproversAction: (...a: unknown[]) => toApprovers(...a) as unknown,
  saveLineDeliveriesAction: (...a: unknown[]) => saveDeliveries(...a) as unknown,
  importProcessingRowsAction: vi.fn(), clearLinksAction: vi.fn(), matchDeliveryNotesAction: vi.fn(), approveInvoiceAction: vi.fn(), overrideInvoiceMatchAction: vi.fn(),
  pickUpInvoiceAction: vi.fn(), postInvoiceAction: vi.fn(), rejectInvoiceAction: vi.fn(), returnInvoiceAction: vi.fn(), sendInvoiceForApprovalAction: vi.fn(),
}));

const row = (over: Record<string, unknown> = {}) => ({
  id: 'l1', no: 1, poLineId: 'p1', description: 'Solar panel 450W', sku: 'SP-450', unit: 'PCS', quantity: '10', unitPrice: '100.00', orderPrice: '100.00', taxRate: '16', net: '1000.00', tax: '160.00', total: '1160.00',
  stock: true, linked: '0', free: '10', accountId: '', accountLabel: '', match: null, findings: [], receipts: [{ rgnId: 'g1', rgnNumber: 'RGN-2026-00061', noteNo: 'DN0002', delivered: '10000', rejected: '0', accepted: '10000', returned: '0', invoiced: '0', linked: '0' }], received: { delivered: '10000', rejected: '0', accepted: '10000', returned: '0', invoiced: '0' }, ...over,
});
const sum = (over: Record<string, unknown> = {}) => ({ lines: 10_000, linked: 9_588, unlinked: 412, short: 412, checked: 0, unchecked: 10_000, exceptions: 0, notes: 0, notesUnmatched: 0, advance: false, state: 'received', ...over });
const view = (state: string, over: Record<string, unknown> = {}, can: Record<string, boolean> = {}) => ({
  invoice: { id: 'i1', number: 'SINV-2026-00001', vendorInvoiceNo: 'VINV-001', state, revision: 1, subtotal: '1375000.00', taxTotal: '220000.00', total: '1595000.00', currency: 'KES', invoiceDate: '2026-12-21', dueDate: null, etimsInvoiceNo: 'KRAMW0010000001/0001', etimsVerificationUrl: null, notes: null, advanceBasis: false, matchOverrideReason: null, linkedBy: null, enteredBy: null, updatedAt: '2026-12-21T08:00:00Z', ...over },
  vendorName: 'Skyshape Limited', order: { id: 'o1', number: 'PO-2026-00021', requiresAdvance: false, currency: 'KES' }, invoiceFile: { id: 'f1', name: 'flow2.jpg' }, assignedName: null, linkedName: null, matchedName: null, approvedName: null,
  tolerances: { pricePercent: 0, priceAmountCents: 0, quantityPercent: 0 }, deliveryNotes: [{ id: 'n1', noteNo: 'DN0002', noteDate: '2026-12-21', fileId: 'f2', fileName: 'dn.pdf', matchedRgnId: null, matchedRgnNumber: null }], receipts: [], events: [], inWorkflow: false, bookedInvoice: null,
  workflowCovers: false, separation: [] as string[], can: { process: true, override: true, return: true, reject: true, approve: true, approveBlockedBySeparation: false, post: true, pay: true, applyAdvance: false, ...can },
});
const show = async (v: ReturnType<typeof view>) => {
  const done = Object.assign(Promise.resolve({ ok: true, data: v }), { status: 'fulfilled' as const, value: { ok: true, data: v } });
  const out = render(<Suspense fallback="loading"><InvoiceWorkspaceClient viewPromise={done as never} /></Suspense>);
  await out.findAllByText('Solar panel 450W');
  return out;
};
beforeEach(() => {
  lines.mockResolvedValue({ ok: true, data: { rows: [row()], matching: 1, count: 10_000, total: '1595000.00' } });
  summary.mockResolvedValue({ ok: true, data: sum() });
  save.mockResolvedValue({ ok: true, data: { problems: [], total: '1' } });
  autoLink.mockResolvedValue({ ok: true, data: { changed: 412, skipped: 0, complete: true } });
  match.mockResolvedValue({ ok: true, data: { ok: true, exceptions: 0 } });
  deliveries.mockResolvedValue({ ok: true, data: [{ rgnLineId: 'r1', rgnNumber: 'RGN-1', noteNo: 'DN1', receivedDate: '2026-12-20', free: '6', linked: '0' }, { rgnLineId: 'r2', rgnNumber: 'RGN-2', noteNo: 'DN2', receivedDate: '2026-12-21', free: '4', linked: '0' }] });
  saveDeliveries.mockResolvedValue({ ok: true, data: { complete: false } });
  toApprovers.mockResolvedValue({ ok: true, data: { held: true } });
  attachments.mockResolvedValue({ ok: true, data: [{ id: 'f1', name: 'flow2.jpg', kind: 'The vendor’s invoice', mime: 'image/jpeg', size: 204800, addedBy: 'The vendor', addedAt: '2026-12-21T08:00:00Z' }, { id: 'f2', name: 'dn.pdf', kind: 'Delivery note DN0002 dated 2026-12-21', mime: 'application/pdf', size: 1024, addedBy: 'Wanjiru Kamau', addedAt: '2026-12-21T09:00:00Z' }] });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('processing a supplier invoice', () => {
  it('shows where it stands, the VAT and CU number, and the one thing to do next with its reason', async () => {
    const out = await show(view('received'));
    expect(out.getByRole('list', { name: 'Where the invoice stands' })).toBeTruthy();
    expect(out.getByText('Goods linked').closest('li')?.getAttribute('aria-current')).toBe('step');
    expect(out.getByText('Amount exclusive of VAT')).toBeTruthy();
    expect(out.getByText('VAT amount')).toBeTruthy();
    expect(out.getByText('CU invoice number')).toBeTruthy();
    expect(out.queryByText(/eTIMS/)).toBeNull();
    expect((await out.findByText(/412 of 10,000 lines have no goods linked/)).textContent).toBeTruthy();
    expect(out.getByRole('button', { name: 'Link the goods that arrived' })).toBeTruthy();
  });

  it('is a table read a page at a time with the unit, free goods and the check on each line, never a card for every line', async () => {
    const out = await show(view('received'));
    expect(lines).toHaveBeenCalledTimes(1);
    expect(lines).toHaveBeenCalledWith('i1', expect.objectContaining({ limit: 50, offset: 0 }));
    for (const head of ['Unit', 'Invoiced', 'Free to link', 'Linked', 'Check']) expect(out.getAllByText(head).length).toBeGreaterThan(0);
    expect(out.getAllByText('Not checked yet').length).toBeGreaterThan(0);
    expect(out.getAllByText('10,000 lines').length).toBeGreaterThan(0);
    // The page had one line of 10,000; the table and the cards of a small screen are both in the page, so it is drawn at most twice.
    expect(out.getAllByLabelText('Linked: Solar panel 450W').length).toBeLessThanOrEqual(2);
  });

  it('says on each line which received goods note accepted it and the vendor’s delivery note, and the note opens from its number', async () => {
    const out = await show(view('received'));
    const link = required(out.getAllByRole('link', { name: 'Open received goods note RGN-2026-00061' })[0]);
    expect(link.getAttribute('href')).toBe('/admin/vendors/receipts/g1');
    expect(out.getAllByText(/delivery note DN0002 · delivered 10,000 · accepted 10,000/).length).toBeGreaterThan(0);
    expect(out.getAllByText('The invoice charges 10. In all, 10,000 arrived and 10,000 were accepted.').length).toBeGreaterThan(0);
  });

  it('puts the goods received note’s own figures beside the invoice: refused, returned and already invoiced, and marks a line that charges more than was accepted', async () => {
    lines.mockResolvedValue({ ok: true, data: { rows: [row({ quantity: '10', receipts: [{ rgnId: 'g1', rgnNumber: 'RGN-1', noteNo: 'DN1', delivered: '10', rejected: '2', accepted: '8', returned: '1', invoiced: '3', linked: '4' }], received: { delivered: '10', rejected: '2', accepted: '8', returned: '1', invoiced: '3' } })], matching: 1, count: 1, total: '0' } });
    const out = await show(view('received'));
    expect(out.getAllByText('The invoice charges 10. In all, 10 arrived, 2 were refused and 8 were accepted, 3 already invoiced.').length).toBeGreaterThan(0);
    expect(out.getAllByText(/delivery note DN1 · delivered 10 · refused 2 · accepted 8 · returned 1 · invoiced before 3 · 4 linked here/).length).toBeGreaterThan(0);
    expect(out.getAllByText(/The invoice charges 10\./)[0]?.className).toContain('text-red-700');
  });

  it('says so when nothing has been received for a line', async () => {
    lines.mockResolvedValue({ ok: true, data: { rows: [row({ receipts: [] })], matching: 1, count: 1, total: '0' } });
    const out = await show(view('received'));
    expect(out.getAllByText('Nothing has been received for this line yet.').length).toBeGreaterThan(0);
  });

  it('opens the invoice’s files in a dialog, each to view or to download', async () => {
    const out = await show(view('received', {}, {}));
    fireEvent.click(out.getByRole('button', { name: 'View attachments (2)' }));
    const files = await out.findAllByText('flow2.jpg');
    expect(files.length).toBeGreaterThan(0);
    expect(out.getAllByText('Wanjiru Kamau').length).toBeGreaterThan(0);
    expect(required(out.getAllByRole('link', { name: 'View flow2.jpg' })[0]).getAttribute('href')).toBe('/api/admin/vendors/invoice-files/f1');
    expect(required(out.getAllByRole('link', { name: 'Download dn.pdf' })[0]).getAttribute('href')).toBe('/api/admin/vendors/invoice-files/f2?download=1');
  });

  it('links the goods that arrived for every line in one step', async () => {
    const out = await show(view('received'));
    fireEvent.click(await out.findByRole('button', { name: 'Link the goods that arrived' }));
    await waitFor(() => expect(autoLink).toHaveBeenCalledWith('i1', { all: true }));
    expect((await out.findByText(/Linked 412 lines, oldest delivery first/)).textContent).toBeTruthy();
  });

  it('saves the linked quantity typed on a line, and a refusal names the line', async () => {
    save.mockResolvedValue({ ok: true, data: { problems: [{ key: 'l1', message: 'Only 6 of the goods received can still be invoiced; other invoices hold the rest.' }], total: '0' } });
    const out = await show(view('received'));
    fireEvent.change(required(out.getAllByLabelText('Linked: Solar panel 450W')[0]), { target: { value: '8' } });
    await waitFor(() => expect(save).toHaveBeenCalledWith('i1', [{ lineId: 'l1', quantity: '8', accountId: '' }]), { timeout: 3000 });
    expect((await out.findAllByText(/Only 6 of the goods received/)).length).toBeGreaterThan(0);
  });

  it('opens the deliveries of a line already filled in oldest first, with what is still to link', async () => {
    const out = await show(view('received'));
    fireEvent.click(required(out.getAllByRole('button', { name: 'Deliveries of line 1: Solar panel 450W' })[0]));
    const boxes = (await out.findAllByLabelText('Quantity')) as HTMLInputElement[];
    expect(boxes.map((b) => b.value)).toEqual(['6', '4']);
    expect((await out.findByText(/10 of 10 linked, all of it/)).textContent).toBeTruthy();
    expect((out.getByRole('button', { name: 'Link 10' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('splits a line across the deliveries by hand, says what is left, and refuses more than a delivery has free', async () => {
    const out = await show(view('received'));
    fireEvent.click(required(out.getAllByRole('button', { name: 'Deliveries of line 1: Solar panel 450W' })[0]));
    const boxes = await out.findAllByLabelText('Quantity');
    fireEvent.change(required(boxes[0]), { target: { value: '9' } });
    expect((await out.findAllByText(/Only 6 of this delivery is free/)).length).toBeGreaterThan(0);
    expect((out.getByRole('button', { name: 'Link 13' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(required(boxes[0]), { target: { value: '6' } });
    fireEvent.change(required(boxes[1]), { target: { value: '2' } });
    expect((await out.findByText(/8 of 10 linked, 2 still to link/)).textContent).toBeTruthy();
    fireEvent.click(out.getByRole('button', { name: 'Link 8' }));
    await waitFor(() => expect(saveDeliveries).toHaveBeenCalledWith('i1', 'l1', [{ rgnLineId: 'r1', quantity: '6' }, { rgnLineId: 'r2', quantity: '2' }]));
  });

  it('fills a delivery with as much as can be taken from it, and clears them all', async () => {
    const out = await show(view('received'));
    fireEvent.click(required(out.getAllByRole('button', { name: 'Deliveries of line 1: Solar panel 450W' })[0]));
    fireEvent.click(await out.findByRole('button', { name: 'Clear' }));
    const boxes = out.getAllByLabelText('Quantity') as HTMLInputElement[];
    expect(boxes.map((b) => b.value)).toEqual(['', '']);
    fireEvent.click(out.getByRole('button', { name: 'Take as much as can be taken from RGN-2' }));
    expect((out.getAllByLabelText('Quantity') as HTMLInputElement[]).map((b) => b.value)).toEqual(['', '4']);
  });

  it('checks only the lines that have no result, and checks every line again only when asked', async () => {
    summary.mockResolvedValue({ ok: true, data: sum({ state: 'rgn_linked', unchecked: 3, checked: 9_997 }) });
    const out = await show(view('rgn_linked'));
    expect((await out.findByText(/3 lines are waiting to be checked/)).textContent).toBeTruthy();
    fireEvent.click(out.getByRole('button', { name: 'Run the check' }));
    await waitFor(() => expect(match).toHaveBeenCalledWith('i1'));
    cleanup();
    summary.mockResolvedValue({ ok: true, data: sum({ state: 'matched', unchecked: 0, checked: 10_000 }) });
    const again = await show(view('matched'));
    fireEvent.click(await again.findByRole('button', { name: 'Check every line again' }));
    await waitFor(() => expect(match).toHaveBeenCalledWith('i1', true));
  });

  it('offers to send an invoice to the approvers when a workflow was set up after it was sent for approval, instead of saying the person may not approve', async () => {
    summary.mockResolvedValue({ ok: true, data: sum({ state: 'pending_approval' }) });
    const out = await show({ ...view('pending_approval', {}, { approve: false, approveBlockedBySeparation: true }), workflowCovers: true, separation: ['linked', 'checked'] });
    expect((await out.findByText(/An approval workflow is set up for supplier invoices/)).textContent).toContain('nothing is holding it');
    expect(out.queryByText(/so another person decides it/)).toBeNull();
    fireEvent.click(out.getByRole('button', { name: 'Send to the approvers' }));
    await waitFor(() => expect(toApprovers).toHaveBeenCalledWith('i1'));
    expect((await out.findByText(/They decide it in the Approvals inbox/)).textContent).toBeTruthy();
  });

  it('says it waits in the inbox when the workflow holds the invoice', async () => {
    summary.mockResolvedValue({ ok: true, data: sum({ state: 'pending_approval' }) });
    const out = await show({ ...view('pending_approval'), inWorkflow: true, workflowCovers: false });
    expect((await out.findByText(/decided in the Approvals inbox|approved there/)).textContent).toBeTruthy();
    expect(out.queryByRole('button', { name: 'Send to the approvers' })).toBeNull();
  });

  it('asks for a second person when the one looking linked, checked or recorded the invoice', async () => {
    summary.mockResolvedValue({ ok: true, data: sum({ state: 'pending_approval' }) });
    const out = await show({ ...view('pending_approval', {}, { approve: false, approveBlockedBySeparation: true }), separation: ['linked', 'checked', 'recorded for the vendor'] });
    const words = (await out.findByText(/so another person decides it/)).textContent ?? '';
    expect(words).toContain('You linked, checked and recorded for the vendor this invoice');
    expect(out.getByRole('link', { name: 'Settings, Purchases, Approval' }).getAttribute('href')).toBe('/admin/settings/purchases/approval');
    expect(out.getByRole('link', { name: 'Approval workflows' }).getAttribute('href')).toBe('/admin/settings/approvals/workflows');
    expect(out.queryByRole('button', { name: 'Approve' })).toBeNull();
  });
});
