// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
vi.mock('@/components/admin/sales-invoices/PartInvoicePanel', () => ({ PartInvoicePanel: () => <div data-testid="part-panel" /> }));
import type { OrderInvoiceState } from '@/server/domains/selling/domain/order-invoice-state';

const state = vi.fn<() => Promise<unknown>>();
const raise = vi.fn<(id: string) => Promise<unknown>>();
vi.mock('@/server/domains/selling/sales-invoice-actions', () => ({
  orderInvoiceStateAction: () => state(),
  raiseSalesInvoiceAction: (id: string) => raise(id),
}));

import { OrderInvoicePanel } from './OrderInvoicePanel';

const answer = (s: OrderInvoiceState, canRaise = true, billing: object | null = null) => state.mockResolvedValue({ ok: true, data: { state: s, orderNumber: 'ORD-1', canRaise, billing } });
const show = (fallback: string | null = null, onChanged = vi.fn()) => {
  render(<OrderInvoicePanel orderId="ord_1" currency="KES" fallbackReason={fallback} onChanged={onChanged} />);
  return onChanged;
};

describe('the invoice of an order, on the order', () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('gives the reason an order cannot be invoiced yet, to the person who may see invoices', async () => {
    answer({ state: 'blocked', reason: 'A tax invoice cannot be issued while this order is waiting for approval.' });
    show();
    expect((await screen.findByTestId('invoice-not-yet')).textContent).toContain('waiting for approval');
    expect(screen.queryByRole('button', { name: 'Raise the invoice' })).toBeNull();
  });

  it('offers the button to a person who may raise it, asks once, and says what it did', async () => {
    answer({ state: 'ready' });
    raise.mockResolvedValue({ ok: true, data: { invoiceNumber: 'INV-7', orderNumber: 'ORD-1' } });
    const changed = show();
    fireEvent.click(await screen.findByRole('button', { name: 'Raise the invoice' }));
    // Nothing is raised by the first press.
    expect(raise).not.toHaveBeenCalled();
    answer({ state: 'issued', invoiceNumber: 'INV-7' });
    fireEvent.click(screen.getByRole('button', { name: 'Raise invoice' }));
    await waitFor(() => expect(raise).toHaveBeenCalledWith('ord_1'));
    expect((await screen.findByRole('status')).textContent).toContain('Invoice INV-7 raised for order ORD-1.');
    expect(changed).toHaveBeenCalled();
    expect(screen.getByText('INV-7')).toBeTruthy();
  });

  it('keeps the first press from raising anything and lets the person back out', async () => {
    answer({ state: 'ready' });
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Raise the invoice' }));
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    expect(raise).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Raise the invoice' })).toBeTruthy();
  });

  it('says the server\'s reason when raising is refused, in an alert', async () => {
    answer({ state: 'ready' });
    raise.mockResolvedValue({ ok: false, error: 'A tax invoice cannot be issued for an order that was cancelled or did not go through.' });
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Raise the invoice' }));
    fireEvent.click(screen.getByRole('button', { name: 'Raise invoice' }));
    expect((await screen.findByRole('alert')).textContent).toContain('cancelled');
  });

  it('tells a person who may not raise invoices that the order can be invoiced, without the button', async () => {
    answer({ state: 'ready' }, false);
    show();
    expect(await screen.findByText(/can be invoiced/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Raise the invoice' })).toBeNull();
  });

  it('says an order invoiced in parts is not invoiced again as a whole', async () => {
    answer({ state: 'in_parts', parts: 2, reason: 'This order is invoiced in parts. What is left is invoiced as another part.' });
    show();
    expect((await screen.findByTestId('invoice-in-parts')).textContent).toContain('invoiced in parts');
    expect(screen.queryByRole('button', { name: 'Raise the invoice' })).toBeNull();
  });

  it('shows the reason the order screen already had to a person who may not see invoices', async () => {
    state.mockResolvedValue({ ok: false, error: 'You may not see the invoices of orders.' });
    show('The tax invoice is available once the order is paid.');
    expect((await screen.findByTestId('invoice-not-yet')).textContent).toContain('once the order is paid');
  });

  it('offers invoicing in parts only where the server sent the table: switched on, and the order can still be invoiced or is invoiced in parts', async () => {
    const table = { enabled: true };
    answer({ state: 'ready' }, true, table);
    show();
    expect(await screen.findByTestId('part-panel')).toBeTruthy();
    cleanup();
    answer({ state: 'in_parts', parts: 1, reason: 'This order is invoiced in parts.' }, true, table);
    show();
    expect(await screen.findByTestId('part-panel')).toBeTruthy();
    cleanup();
    // Switched off: no table is sent, and nothing about parts is said.
    answer({ state: 'ready' });
    show();
    await screen.findByRole('button', { name: 'Raise the invoice' });
    expect(screen.queryByTestId('part-panel')).toBeNull();
    cleanup();
    answer({ state: 'blocked', reason: 'A tax invoice cannot be issued while this order is waiting for approval.' }, true, table);
    show();
    await screen.findByTestId('invoice-not-yet');
    expect(screen.queryByTestId('part-panel')).toBeNull();
    cleanup();
    answer({ state: 'issued', invoiceNumber: 'INV-1' }, true, table);
    show();
    await screen.findByText('INV-1');
    expect(screen.queryByTestId('part-panel')).toBeNull();
  });
});
