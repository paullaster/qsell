// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Order } from '@/types/index';

// The panels read their own data from the server; here they are plain markers, because what is checked is how the modal lays them out.
const { standing } = vi.hoisted(() => ({ standing: vi.fn() }));
vi.mock('@/server/domains/orders/actions', () => ({ orderStandingAction: (...a: unknown[]) => standing(...a) as unknown }));
vi.mock('./OrderReturnPanel', () => ({ OrderReturnPanel: () => null }));
vi.mock('@/server/domains/invoices/actions', () => ({ deliveryInvoiceAvailableAction: () => Promise.resolve({ ok: true, data: { available: false } }) }));
vi.mock('@/components/admin/approvals/OrderApprovalBanner', () => ({ OrderApprovalBanner: () => null }));
vi.mock('@/components/admin/OrderCreditNotesPanel', () => ({ OrderCreditNotesPanel: () => <div data-testid="credit-notes" /> }));
vi.mock('./OrderInvoicePanel', () => ({ OrderInvoicePanel: () => <div data-testid="invoice-panel" /> }));
vi.mock('./OrderReferencePanel', () => ({ OrderReferencePanel: () => null }));
vi.mock('./OrderDocumentsPanel', () => ({ OrderDocumentsPanel: () => <div data-testid="documents" /> }));
vi.mock('./OrderTimelinePanel', () => ({ OrderTimelinePanel: () => <div data-testid="timeline" /> }));
vi.mock('./OrderStockPanel', () => ({ OrderStockPanel: () => <div data-testid="stock" /> }));
vi.mock('./OrderCollectionPanel', () => ({ OrderCollectionPanel: () => <div data-testid="collection" /> }));
vi.mock('./OrderDeliveriesPanel', () => ({ OrderDeliveriesPanel: () => <div data-testid="deliveries" /> }));
vi.mock('@/components/admin/pricing/OrderTenderPanel', () => ({ OrderTenderPanel: () => <div data-testid="tender" /> }));
vi.mock('@/components/ui/autocomplete/ChoicePicker', () => ({ ChoicePicker: () => null }));
vi.mock('next/link', () => ({ default: ({ children }: { children: React.ReactNode }) => <span>{children}</span> }));

import { OrderDetailsModal } from './OrderDetailsModal';

const order = {
  id: 'ord_a19461a1-e909-4520-9d18-236f7ff6262e',
  orderNumber: 'ORD-2026-1',
  customerName: 'Wanjiru',
  customerEmail: 'w@example.test',
  customerPhone: '0711000666',
  shippingAddress: { street: '1 Moi Avenue', city: 'Nairobi', countyOrState: 'Nairobi', country: 'Kenya' },
  items: [],
  subtotal: 0,
  tax: 0,
  shippingFee: 0,
  totalAmount: 0,
  currency: 'KES',
  status: 'pending',
  paymentStatus: 'pending',
  paymentMethod: 'mpesa',
  createdAt: '2026-11-05T08:00:00.000Z',
} as unknown as Order;

describe('the order details window', () => {
  beforeEach(() => {
    standing.mockReset();
    standing.mockResolvedValue({ ok: true, data: { returnState: null, cancellationWaiting: null } });
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('gives every panel its own key, so React never sees two children with the same one', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    render(<OrderDetailsModal order={order} busy={false} invoiceBusy={false} error={null} notice={null} onClose={vi.fn()} onPreview={vi.fn()} onInvoice={vi.fn()} onSave={vi.fn()} onCancel={vi.fn()} onChanged={vi.fn()} />);
    for (const id of ['tender', 'stock', 'collection', 'deliveries', 'timeline', 'credit-notes']) expect(screen.getByTestId(id)).toBeTruthy();
    const keyWarnings = errors.mock.calls.filter((call) => String(call[0]).includes('same key'));
    expect(keyWarnings).toEqual([]);
  });

  it('puts who, when, how much and where it stands first, and names each part of the order', () => {
    render(<OrderDetailsModal order={order} busy={false} invoiceBusy={false} error={null} notice={null} onClose={vi.fn()} onPreview={vi.fn()} onInvoice={vi.fn()} onSave={vi.fn()} onCancel={vi.fn()} onChanged={vi.fn()} />);
    const summary = screen.getByTestId('order-summary');
    expect(summary.textContent).toContain('Wanjiru');
    expect(summary.textContent).toContain('Total');
    expect(screen.getByRole('dialog', { name: 'Web shop order ORD-2026-1' })).toBeTruthy();
    for (const part of ['Customer', 'Items', 'Fulfilment', 'Payments', 'Invoices', 'History']) expect(screen.getByRole('button', { name: part })).toBeTruthy();
  });

  it('shows the number on the customer\'s card under their name, and nothing when the order has none', () => {
    const props = { busy: false, invoiceBusy: false, error: null, notice: null, onClose: vi.fn(), onPreview: vi.fn(), onInvoice: vi.fn(), onSave: vi.fn(), onCancel: vi.fn(), onChanged: vi.fn() };
    const view = render(<OrderDetailsModal order={{ ...order, customerNumber: 'C000000905' }} {...props} />);
    expect(screen.getByTestId('order-summary').textContent).toContain('C000000905');
    view.unmount();
    render(<OrderDetailsModal order={{ ...order, customerNumber: null }} {...props} />);
    expect(screen.getByTestId('order-summary').textContent).not.toMatch(/C0000/);
  });

  it('marks an order whose goods came back, in words', async () => {
    standing.mockResolvedValue({ ok: true, data: { returnState: 'partly_returned', cancellationWaiting: null } });
    render(<OrderDetailsModal order={order} busy={false} invoiceBusy={false} error={null} notice={null} onClose={vi.fn()} onPreview={vi.fn()} onInvoice={vi.fn()} onSave={vi.fn()} onCancel={vi.fn()} onChanged={vi.fn()} />);
    expect(await screen.findByText('Partly returned')).toBeTruthy();
  });

  it('shows no mark when nothing came back', async () => {
    render(<OrderDetailsModal order={order} busy={false} invoiceBusy={false} error={null} notice={null} onClose={vi.fn()} onPreview={vi.fn()} onInvoice={vi.fn()} onSave={vi.fn()} onCancel={vi.fn()} onChanged={vi.fn()} />);
    await waitFor(() => expect(standing).toHaveBeenCalled());
    expect(screen.queryByText('Partly returned')).toBeNull();
    expect(screen.queryByText('Returned')).toBeNull();
  });

  it('says a cancellation waits for approval and switches the cancel button off', async () => {
    standing.mockResolvedValue({ ok: true, data: { returnState: null, cancellationWaiting: 'Cancel order ORD-2026-1 and credit KES 400.00 to the customer.' } });
    render(<OrderDetailsModal order={order} busy={false} invoiceBusy={false} error={null} notice={null} onClose={vi.fn()} onPreview={vi.fn()} onInvoice={vi.fn()} onSave={vi.fn()} onCancel={vi.fn()} onChanged={vi.fn()} />);
    expect(await screen.findByText(/Cancellation waiting for approval\. Cancel order ORD-2026-1 and credit KES 400\.00/)).toBeTruthy();
    const cancel = screen.getByRole<HTMLButtonElement>('button', { name: 'Cancel order ORD-2026-1 and return its stock' });
    expect(cancel.disabled).toBe(true);
  });
});
