// @vitest-environment jsdom
import { Suspense } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { OrderRegisterRow } from '@/server/domains/selling/selling-register';
import type { SalesInvoiceRow } from '@/server/domains/selling/sales-invoice-service';

const orderAction = vi.fn<(kind: string, raw: unknown) => Promise<unknown>>();
const invoiceAction = vi.fn<(raw: unknown) => Promise<unknown>>();
const totalsAction = vi.fn<(kind: string, raw: unknown) => Promise<unknown>>();
const sendBulk = vi.fn<(raw: unknown) => Promise<unknown>>();
vi.mock('@/server/domains/selling/register-actions', () => ({
  orderRegisterAction: (kind: string, raw: unknown) => orderAction(kind, raw),
  orderRegisterTotalsAction: (kind: string, raw: unknown) => totalsAction(kind, raw),
  invoiceRegisterAction: (raw: unknown) => invoiceAction(raw),
  invoiceRegisterTotalsAction: (raw: unknown) => totalsAction('sales_invoice', raw),
}));
vi.mock('@/server/domains/selling/sales-invoice-actions', () => ({ sendSalesInvoicesBulkAction: (raw: unknown) => sendBulk(raw) }));
let address = '';
vi.mock('next/navigation', () => ({ usePathname: () => '/admin/sales-orders', useRouter: () => ({ replace: vi.fn(), push: vi.fn() }), useSearchParams: () => new URLSearchParams(address) }));
vi.mock('next/link', () => ({ default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a> }));
vi.mock('@/components/business-time', () => ({ useDate: () => (iso: string) => iso.slice(0, 10) }));
vi.mock('@/components/admin/sales-invoices/SalesInvoiceDetail', () => ({ SalesInvoiceDetail: () => null }));

import { SellingRegisterClient } from './SellingRegisterClient';

const TODAY = '2026-12-15';
const row = (n: number, over: Partial<OrderRegisterRow> = {}): OrderRegisterRow => ({ id: `o${String(n)}`, orderNumber: `ORD-${String(n)}`, customerName: `Customer ${String(n)}`, customerId: null, customerNumber: `C${String(n)}`, branch: 'Main', createdAt: `2026-12-15T0${String(n)}:00:00.000Z`, status: 'pending', paymentStatus: 'unpaid', approvalStatus: 'none', total: n * 100, currency: 'KES', invoiceNumber: null, ...over });
const can = (over: Partial<{ create: boolean; everyone: boolean; send: boolean }> = {}) => ({ create: true, everyone: false, send: false, ...over });
const page = (rows: OrderRegisterRow[], c = can()) => ({ ok: true, data: { rows, nextCursor: null, can: c } });

const show = async (opts: { placed?: string; can?: ReturnType<typeof can>; rows?: OrderRegisterRow[] } = {}) => {
  address = opts.placed ?? '';
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  const first = Promise.resolve(page(opts.rows ?? [row(3), row(2), row(1)], opts.can ?? can())) as never;
  await act(() => {
    render(
      <Suspense fallback={null}>
        <SellingRegisterClient kind="sales_order" today={TODAY} first={first} />
      </Suspense>,
    );
    return Promise.resolve();
  });
};
const lastRequest = (): Record<string, unknown> => (orderAction.mock.calls.at(-1)?.[1] ?? {}) as Record<string, unknown>;

describe('the sales order list, a worklist for selling', () => {
  beforeEach(() => {
    address = '';
    orderAction.mockResolvedValue(page([row(1), row(2), row(3)]));
    totalsAction.mockResolvedValue({ ok: true, data: { count: 3, byCurrency: [{ currency: 'KES', total: 600 }] } });
  });
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    vi.unstubAllGlobals();
  });

  it('shows the rows it was given, a link to the screen that makes a new one, and one line saying what today came to', async () => {
    await show();
    expect(screen.getAllByTestId('sales-order')).toHaveLength(3);
    expect(screen.getAllByTestId('sales-order')[0]?.textContent).toContain('ORD-3');
    expect(screen.getByRole('link', { name: 'New sales order' }).getAttribute('href')).toBe('/admin/sales-orders/new');
    await waitFor(() => expect(screen.getByTestId('list-summary').textContent).toBe('3 sales orders today · KES 600.00'));
  });

  it('shows the customer number under the name, and the branch in a column of its own', async () => {
    await show({ rows: [row(1, { customerNumber: 'C000000905', branch: 'Westlands' }), row(2, { customerNumber: null, branch: null })] });
    expect(screen.getByRole('columnheader', { name: 'Branch' })).toBeTruthy();
    const [first, second] = screen.getAllByTestId('sales-order');
    expect(first?.textContent).toContain('Customer 1');
    expect(first?.textContent).toContain('C000000905');
    expect(first?.textContent).toContain('Westlands');
    expect(second?.textContent).not.toContain('Main');
    expect(second?.textContent).not.toContain('null');
  });

  it('is not a report: no figures, no downloads and no panel of filters', async () => {
    await show();
    expect(screen.queryByLabelText('Figures for this list')).toBeNull();
    expect(screen.queryByRole('group', { name: 'Download this list' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'More filters' })).toBeNull();
  });

  it('asks for today only, as it opens, and for the person\'s own', async () => {
    await show();
    fireEvent.click(screen.getByRole('button', { name: 'Unpaid' }));
    await waitFor(() => expect(lastRequest()).toMatchObject({ from: TODAY, to: TODAY, who: 'mine', payment: 'unpaid' }));
  });

  it('offers no new-document link to a person who may only read', async () => {
    await show({ can: can({ create: false }) });
    expect(screen.queryByRole('link', { name: 'New sales order' })).toBeNull();
  });

  it('offers the choice of everyone\'s only to a person who may see them, and asks for them when it is taken', async () => {
    await show();
    expect(screen.queryByRole('radio', { name: 'Everyone' })).toBeNull();
    cleanup();
    await show({ can: can({ everyone: true }) });
    fireEvent.click(screen.getByRole('radio', { name: 'Everyone' }));
    await waitFor(() => expect(lastRequest()).toMatchObject({ who: 'all', from: TODAY }));
  });

  it('moves a day at a time with its arrows, never past today, and comes back with Today', async () => {
    await show();
    expect(screen.getByRole('button', { name: 'Next day' }).hasAttribute('disabled')).toBe(true);
    expect(screen.queryByRole('button', { name: 'Today' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Previous day' }));
    await waitFor(() => expect(lastRequest()).toMatchObject({ from: '2026-12-14', to: '2026-12-14' }));
    await waitFor(() => expect(screen.getByTestId('list-summary').textContent).toContain('on 14 Dec 2026'));
    expect(screen.getByRole('button', { name: 'Next day' }).hasAttribute('disabled')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Today' }));
    await waitFor(() => expect(lastRequest()).toMatchObject({ from: TODAY, to: TODAY }));
    expect(screen.queryByRole('button', { name: 'Today' })).toBeNull();
  });

  it('looks through every day when something is typed in the search, and says so', async () => {
    await show();
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search' }), { target: { value: 'ORD-77' } });
    await waitFor(() => expect(lastRequest()).toMatchObject({ query: 'ORD-77', from: '', to: '' }));
    expect(screen.getByText('Searching every day.')).toBeTruthy();
    await waitFor(() => expect(screen.getByTestId('list-summary').textContent).toContain('found, on any day'));
  });

  it('turns the list over with one button, and again', async () => {
    await show();
    fireEvent.click(screen.getByRole('button', { name: 'Newest first' }));
    await waitFor(() => expect(lastRequest()).toMatchObject({ sort: 'oldest' }));
    fireEvent.click(screen.getByRole('button', { name: 'Oldest first' }));
    await waitFor(() => expect(lastRequest()).toMatchObject({ sort: 'newest' }));
  });

  it('narrows by a view on top of the day, and All takes it off', async () => {
    await show();
    fireEvent.click(screen.getByRole('button', { name: 'Waiting for approval' }));
    await waitFor(() => expect(lastRequest()).toMatchObject({ approval: 'pending', from: TODAY }));
    expect(screen.getByRole('button', { name: 'Waiting for approval' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'All' }));
    await waitFor(() => expect(lastRequest()).toMatchObject({ approval: '', from: TODAY }));
  });

  it('says once what was placed, where the person came from the screen that made it', async () => {
    await show({ placed: 'placed=ORD-9&waiting=1' });
    // With no feedback system around, the message is drawn as a plain line, so its words are what is checked.
    expect(screen.getByText('Sales order ORD-9 was placed. It is waiting for approval.')).toBeTruthy();
  });

  it('says there is nothing today of the person\'s own in a sentence', async () => {
    orderAction.mockResolvedValue(page([]));
    vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
    await act(() => {
      render(
        <Suspense fallback={null}>
          <SellingRegisterClient kind="sales_order" today={TODAY} first={Promise.resolve(page([])) as never} />
        </Suspense>,
      );
      return Promise.resolve();
    });
    expect(screen.getByText('No sales orders today of yours yet.')).toBeTruthy();
  });
});

const invoice = (n: number, over: Partial<SalesInvoiceRow> = {}): SalesInvoiceRow => ({ invoiceNumber: `INV-${String(n)}`, kind: 'tax_invoice', orderId: `o${String(n)}`, orderNumber: `ORD-${String(n)}`, customerName: `Customer ${String(n)}`, currency: 'KES', total: n * 100, credited: 0, createdAt: `2026-12-15T0${String(n)}:00:00.000Z`, emailed: false, signing: 'signed', payment: 'unpaid', salesModule: 'sales_order', billingId: null, customerNumber: `C${String(n)}`, branch: 'Main', ...over });
const invoices = (rows: SalesInvoiceRow[], send = true) => ({ ok: true, data: { rows, nextCursor: null, can: can({ send }) } });

const showInvoices = async (send = true) => {
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  const first = Promise.resolve(invoices([invoice(3), invoice(2), invoice(1, { kind: 'tax_invoice_part', billingId: 'b1' })], send)) as never;
  await act(() => {
    render(
      <Suspense fallback={null}>
        <SellingRegisterClient kind="sales_invoice" today={TODAY} first={first} />
      </Suspense>,
    );
    return Promise.resolve();
  });
};

describe('the sales invoice list: steps on several at once', () => {
  beforeEach(() => {
    address = '';
    totalsAction.mockResolvedValue({ ok: true, data: { count: 3, byCurrency: [{ currency: 'KES', total: 600 }] } });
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

  it('drops a tick on an invoice that is no longer listed once the view changes', async () => {
    await showInvoices();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select invoice INV-3' }));
    invoiceAction.mockResolvedValue(invoices([invoice(2)]));
    fireEvent.click(screen.getByRole('button', { name: 'Unpaid' }));
    await waitFor(() => expect(screen.queryByTestId('bulk-bar')).toBeNull());
  });

  it('asks for today only, as it opens, with signing failed one tap away', async () => {
    await showInvoices();
    fireEvent.click(screen.getByRole('button', { name: 'Signing failed' }));
    await waitFor(() => expect((invoiceAction.mock.calls.at(-1)?.[0] ?? {}) as Record<string, unknown>).toMatchObject({ from: TODAY, to: TODAY, who: 'mine', signing: 'failed' }));
  });
});
