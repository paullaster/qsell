// @vitest-environment jsdom
import { Suspense } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { OrderRegisterRow } from '@/server/domains/selling/selling-register';

const orderAction = vi.fn<(kind: string, raw: unknown) => Promise<unknown>>();
const totalsAction = vi.fn<(kind: string, raw: unknown) => Promise<unknown>>();
const invoiceAction = vi.fn<(raw: unknown) => Promise<unknown>>();
const sendBulk = vi.fn<(raw: unknown) => Promise<unknown>>();
vi.mock('@/server/domains/selling/register-actions', () => ({
  orderRegisterAction: (kind: string, raw: unknown) => orderAction(kind, raw),
  orderRegisterTotalsAction: (kind: string, raw: unknown) => totalsAction(kind, raw),
  invoiceRegisterAction: (raw: unknown) => invoiceAction(raw),
  invoiceRegisterTotalsAction: (raw: unknown) => totalsAction('sales_invoice', raw),
}));
vi.mock('@/server/domains/selling/sales-invoice-actions', () => ({ sendSalesInvoicesBulkAction: (raw: unknown) => sendBulk(raw) }));
vi.mock('next/navigation', () => ({ usePathname: () => '/admin/sales-orders', useRouter: () => ({ replace: vi.fn(), push: vi.fn() }), useSearchParams: () => new URLSearchParams() }));
vi.mock('next/link', () => ({ default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a> }));
vi.mock('@/components/business-time', () => ({ useDate: () => (iso: string) => iso.slice(0, 10) }));
vi.mock('@/components/admin/sales-invoices/SalesInvoiceDetail', () => ({ SalesInvoiceDetail: () => null }));
vi.mock('@/components/ui/autocomplete/ChoicePicker', () => ({
  ChoicePicker: (props: { label: string; choice: { label: string } | null; onChoice: (c: { id: string; label: string }) => void }) => (
    <button type="button" aria-label={props.label} onClick={() => props.onChoice({ id: props.label === 'Sort' ? 'largest' : 'x', label: 'picked' })}>
      {props.choice?.label}
    </button>
  ),
}));

import { SellingRegisterClient } from './SellingRegisterClient';

const row = (n: number, over: Partial<OrderRegisterRow> = {}): OrderRegisterRow => ({ id: `o${String(n)}`, orderNumber: `ORD-${String(n)}`, customerName: `Customer ${String(n)}`, customerId: null, branch: 'Main', createdAt: `2026-12-0${String(n)}T08:00:00.000Z`, status: 'pending', paymentStatus: 'unpaid', approvalStatus: 'none', total: n * 100, currency: 'KES', invoiceNumber: null, ...over });
const page = (rows: OrderRegisterRow[], canCreate = true) => ({ ok: true, data: { rows, nextCursor: null, can: { create: canCreate, export: true, send: false } } });

const show = async (placed: { number: string; invoiceNumber: string | null; waitingForApproval: boolean } | null = null, can = true) => {
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  const first = Promise.resolve(page([row(3), row(2), row(1)], can)) as never;
  await act(() => {
    render(
      <Suspense fallback={null}>
        <SellingRegisterClient kind="sales_order" first={first} placed={placed} />
      </Suspense>,
    );
    return Promise.resolve();
  });
};

describe('the register of sales orders', () => {
  beforeEach(() => {
    orderAction.mockResolvedValue(page([row(1), row(2), row(3)]));
    totalsAction.mockResolvedValue({ ok: true, data: { count: 3, byCurrency: [{ currency: 'KES', total: 600, unpaid: 600 }], attention: 0, open: 3 } });
  });
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    vi.unstubAllGlobals();
  });

  it('shows the rows it was given, a link to the screen that makes a new one, and the figures', async () => {
    await show();
    expect(screen.getAllByTestId('sales-order')).toHaveLength(3);
    expect(screen.getAllByTestId('sales-order')[0]?.textContent).toContain('ORD-3');
    expect(screen.getByRole('link', { name: 'New sales order' }).getAttribute('href')).toBe('/admin/sales-orders/new');
    await waitFor(() => expect(screen.getByLabelText('Figures for this list').textContent).toContain('600.00'));
    expect(screen.getByRole('group', { name: 'Download this list' })).toBeTruthy();
  });

  it('offers no new-document link to a person who may only read', async () => {
    await show(null, false);
    expect(screen.queryByRole('link', { name: 'New sales order' })).toBeNull();
  });

  it('says once what was placed, where the person came from the screen that made it', async () => {
    await show({ number: 'ORD-9', invoiceNumber: null, waitingForApproval: true });
    expect(screen.getByTestId('order-placed').textContent).toBe('Sales order ORD-9 was placed. It is waiting for approval.');
  });

  it('asks the server for the oldest first when the date head is pressed, and the newest again on the next press', async () => {
    await show();
    fireEvent.click(screen.getByRole('button', { name: 'Sort by date' }));
    await waitFor(() => expect(orderAction).toHaveBeenCalledWith('sales_order', expect.objectContaining({ sort: 'oldest', cursor: null })));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Sort by date' }).getAttribute('data-sort-state')).toBe('ascending'));
    fireEvent.click(screen.getByRole('button', { name: 'Sort by date' }));
    await waitFor(() => expect(orderAction).toHaveBeenCalledWith('sales_order', expect.objectContaining({ sort: 'newest' })));
  });

  it('narrows by a one-tap view and says so in the download address and the figures', async () => {
    await show();
    fireEvent.click(screen.getByRole('button', { name: 'Unpaid' }));
    await waitFor(() => expect(orderAction).toHaveBeenCalledWith('sales_order', expect.objectContaining({ payment: 'unpaid' })));
    await waitFor(() => expect(totalsAction).toHaveBeenCalledWith('sales_order', expect.objectContaining({ payment: 'unpaid' })));
    expect(screen.getByRole('button', { name: 'Unpaid' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByTestId('selling-download-csv').getAttribute('href')).toBe('/api/admin/selling/export?kind=sales_order&payment=unpaid&format=csv');
    expect(screen.getByText('1 in use')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Clear all' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'All' }).getAttribute('aria-pressed')).toBe('true'));
  });

  it('takes a sort chosen from the picker, and keeps it when the view changes', async () => {
    await show();
    fireEvent.click(screen.getByRole('button', { name: 'Sort' }));
    await waitFor(() => expect(orderAction).toHaveBeenCalledWith('sales_order', expect.objectContaining({ sort: 'largest' })));
    fireEvent.click(screen.getByRole('button', { name: 'Unpaid' }));
    await waitFor(() => expect(orderAction).toHaveBeenCalledWith('sales_order', expect.objectContaining({ sort: 'largest', payment: 'unpaid' })));
  });

  it('says the figures could not be worked out without touching the list', async () => {
    totalsAction.mockResolvedValue({ ok: false, error: 'no' });
    await show();
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('figures above could not be worked out'));
    expect(screen.getAllByTestId('sales-order')).toHaveLength(3);
  });
});

import type { SalesInvoiceRow } from '@/server/domains/selling/sales-invoice-service';

const invoice = (n: number, over: Partial<SalesInvoiceRow> = {}): SalesInvoiceRow => ({ invoiceNumber: `INV-${String(n)}`, kind: 'tax_invoice', orderId: `o${String(n)}`, orderNumber: `ORD-${String(n)}`, customerName: `Customer ${String(n)}`, currency: 'KES', total: n * 100, credited: 0, createdAt: `2026-12-0${String(n)}T08:00:00.000Z`, emailed: false, signing: 'signed', payment: 'unpaid', salesModule: 'sales_order', billingId: null, ...over });
const invoices = (rows: SalesInvoiceRow[], send = true) => ({ ok: true, data: { rows, nextCursor: null, can: { create: true, export: true, send } } });

const showInvoices = async (send = true) => {
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  const first = Promise.resolve(invoices([invoice(3), invoice(2), invoice(1, { kind: 'tax_invoice_part', billingId: 'b1' })], send)) as never;
  await act(() => {
    render(
      <Suspense fallback={null}>
        <SellingRegisterClient kind="sales_invoice" first={first} placed={null} />
      </Suspense>,
    );
    return Promise.resolve();
  });
};

describe('the register of sales invoices: steps on several at once', () => {
  beforeEach(() => {
    totalsAction.mockResolvedValue({ ok: true, data: { count: 3, byCurrency: [{ currency: 'KES', total: 600, unpaid: 600 }], attention: 0, open: 0 } });
    invoiceAction.mockResolvedValue(invoices([invoice(3), invoice(2), invoice(1, { kind: 'tax_invoice_part', billingId: 'b1' })]));
  });
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    vi.unstubAllGlobals();
  });

  it('has a tick on each row and no bar until one is ticked', async () => {
    await showInvoices();
    expect(screen.getByRole('checkbox', { name: 'Select invoice INV-3' })).toBeTruthy();
    expect(screen.queryByTestId('bulk-bar')).toBeNull();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select invoice INV-3' }));
    expect(screen.getByTestId('bulk-bar').textContent).toContain('1 invoice chosen');
    expect(screen.getByRole('button', { name: 'Send again by email (1)' })).toBeTruthy();
  });

  it('shows no tick to a person who may not send invoices', async () => {
    await showInvoices(false);
    expect(screen.queryByRole('checkbox', { name: 'Select invoice INV-3' })).toBeNull();
  });

  it('sends the ticked invoices again, says how many went, and keeps the failed ones ticked to try again', async () => {
    sendBulk.mockResolvedValue({ ok: true, data: { results: [{ orderId: 'o3', kind: 'tax_invoice', ok: true, invoiceNumber: 'INV-3', emailed: true, error: null }, { orderId: 'o2', kind: 'tax_invoice', ok: false, invoiceNumber: null, emailed: false, error: 'The customer has no email address.' }] } });
    await showInvoices();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select invoice INV-3' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select invoice INV-2' }));
    fireEvent.click(screen.getByRole('button', { name: 'Send again by email (2)' }));
    await waitFor(() => expect(sendBulk).toHaveBeenCalledWith({ items: [{ orderId: 'o3', kind: 'tax_invoice' }, { orderId: 'o2', kind: 'tax_invoice' }] }));
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('1 of 2 invoices were sent again.'));
    expect(screen.getByRole('status').textContent).toContain('INV-2: The customer has no email address.');
    expect(screen.getByTestId('bulk-bar').textContent).toContain('1 invoice chosen');
  });

  it('says everything went, with nothing left ticked, and lets the answer be closed', async () => {
    sendBulk.mockResolvedValue({ ok: true, data: { results: [{ orderId: 'o3', kind: 'tax_invoice', ok: true, invoiceNumber: 'INV-3', emailed: true, error: null }] } });
    await showInvoices();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select invoice INV-3' }));
    fireEvent.click(screen.getByRole('button', { name: 'Send again by email (1)' }));
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('1 of 1 invoice was sent again.'));
    expect(screen.getByTestId('bulk-bar').textContent).not.toContain('chosen');
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByTestId('bulk-bar')).toBeNull());
  });

  it('leaves a part invoice out of the send and says so', async () => {
    await showInvoices();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select invoice INV-1' }));
    expect(screen.getByRole('button', { name: 'Send again by email' }).hasAttribute('disabled')).toBe(true);
    expect(screen.getByText('A part invoice is sent from its order, so it is left out.')).toBeTruthy();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select invoice INV-3' }));
    expect(screen.getByRole('button', { name: 'Send again by email (1)' })).toBeTruthy();
  });

  it('drops a tick on an invoice that is no longer listed once the filter changes', async () => {
    await showInvoices();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select invoice INV-3' }));
    invoiceAction.mockResolvedValue(invoices([invoice(2)]));
    fireEvent.click(screen.getByRole('button', { name: 'Unpaid' }));
    await waitFor(() => expect(screen.queryByTestId('bulk-bar')).toBeNull());
  });
});
