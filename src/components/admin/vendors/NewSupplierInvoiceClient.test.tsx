// @vitest-environment jsdom
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NewSupplierInvoiceClient } from './NewSupplierInvoiceClient';

const start = vi.fn();
const replace = vi.fn();
const back = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace, back, push: vi.fn() }) }));
vi.mock('@/components/admin/RouteModal', () => ({ RouteModal: ({ title, children }: { title: string; children: React.ReactNode }) => <div role="dialog" aria-label={title}>{children}</div> }));
vi.mock('@/components/ui/autocomplete/ChoicePicker', () => ({
  ChoicePicker: ({ label, onChoice }: { label: string; onChoice: (c: { id: string; label: string }) => void }) => <button type="button" onClick={() => onChoice({ id: 'po1', label: 'PO-2026-00021' })}>{label}</button>,
}));
vi.mock('@/server/domains/vendors/invoice-entry-actions', () => ({ startEntryAction: (...a: unknown[]) => start(...a) as unknown }));
beforeEach(() => start.mockResolvedValue({ ok: true, data: { id: 'inv1' } }));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('recording an invoice: the start', () => {
  it('asks for the order and the vendor’s number, and opens the draft', async () => {
    const out = render(<NewSupplierInvoiceClient variant="page" />);
    expect((out.getByRole('button', { name: 'Start the invoice' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(out.getByRole('button', { name: 'Order the invoice is for' }));
    fireEvent.change(out.getByLabelText('The vendor’s invoice number'), { target: { value: 'INV-99410' } });
    fireEvent.click(out.getByRole('button', { name: 'Start the invoice' }));
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/admin/vendors/invoices/drafts/inv1'));
    expect(start).toHaveBeenCalledWith('po1', 'INV-99410');
  });

  it('asks for the order first, and shows a refusal in the page', async () => {
    const out = render(<NewSupplierInvoiceClient variant="modal" />);
    expect(out.getByRole('dialog', { name: 'Record an invoice' })).toBeTruthy();
    fireEvent.change(out.getByLabelText('The vendor’s invoice number'), { target: { value: 'X' } });
    fireEvent.click(out.getByRole('button', { name: 'Start the invoice' }));
    expect((await out.findByRole('alert')).textContent).toContain('Choose the order');
    expect(start).not.toHaveBeenCalled();
    fireEvent.click(out.getByRole('button', { name: 'Order the invoice is for' }));
    start.mockResolvedValue({ ok: false, error: 'You already have an invoice with this number.' });
    fireEvent.click(out.getByRole('button', { name: 'Start the invoice' }));
    expect((await out.findByRole('alert')).textContent).toContain('already have an invoice');
  });
});
