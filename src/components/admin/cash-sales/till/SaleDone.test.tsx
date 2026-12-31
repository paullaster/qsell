// @vitest-environment jsdom
import { StrictMode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { BrandBlock } from '@/lib/print-branding';
import type { SaleSummary } from '@/server/domains/selling/cash-sales/cash-sale-service';
import { cashReceiptPrintAction } from '@/server/domains/selling/cash-sales/cash-sale-actions';
import { CompanyCurrencyProvider } from '@/components/company-currency';
import { ReceiptPrinter, SaleDone } from './SaleDone';

vi.mock('@/server/domains/selling/cash-sales/cash-sale-actions', () => ({ cashReceiptPrintAction: vi.fn() }));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.mocked(cashReceiptPrintAction).mockReset();
});

const sale: SaleSummary = {
  orderId: 'o1',
  orderNumber: 'CS-1',
  receiptNumber: 'RC-1',
  total: 500,
  changeDue: 0,
  customerName: 'Walk-in',
  at: '2026-11-25T08:00:00Z',
  lines: [{ name: 'Cable', quantity: 1, unitPrice: 500, total: 500, discount: 0, sold: { quantity: 1, unit: 'M', unitPrice: 500 } }],
  discount: 0,
  tenders: [],
};

const brand = (over: Partial<BrandBlock> = {}): BrandBlock => ({
  name: 'SM Engineering',
  legalName: null,
  tagline: null,
  address: null,
  contacts: [],
  kraPin: null,
  logoUrl: null,
  ...over,
});

const printed = () => screen.getByTestId('receipt-print');

describe('the printed till receipt', () => {
  it('is headed by the shop name alone until the company chooses more', () => {
    render(<SaleDone sale={sale} brand={brand()} receiptDiscount="hidden" onClose={vi.fn()} />);
    expect(printed().querySelector('h1')).toHaveTextContent('SM Engineering');
    expect(printed().querySelector('img')).toBeNull();
    expect(printed().querySelectorAll('p.small')).toHaveLength(0);
  });

  it('prints the chosen contact details under the name, and the logo above it', () => {
    render(
      <SaleDone
        sale={sale}
        brand={brand({
          address: 'Mombasa Road, Nairobi',
          contacts: ['Tel 0712 345 678', 'info@sm.example'],
          logoUrl: '/api/company/logo/logo-1.png',
        })}
        receiptDiscount="hidden"
        onClose={vi.fn()}
      />,
    );
    const lines = Array.from(printed().querySelectorAll('p.small')).map((p) => p.textContent);
    expect(lines).toEqual(['Mombasa Road, Nairobi', 'Tel 0712 345 678', 'info@sm.example']);
    const logo = printed().querySelector('img');
    expect(logo).toHaveAttribute('src', '/api/company/logo/logo-1.png');
    expect(logo?.compareDocumentPosition(printed().querySelector('h1') as Node)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
  });

  it('shows each item, and under it the quantity, the unit it was sold in, the price per unit and the line total, with no cross between them', () => {
    const boxed: SaleSummary = { ...sale, lines: [{ name: 'Cable', quantity: 24, unitPrice: 20.83, total: 500, discount: 0, sold: { quantity: 2, unit: 'BOX', unitPrice: 250 } }, { name: 'Tape', quantity: 1, unitPrice: 100, total: 100, discount: 0, sold: { quantity: 1, unit: '', unitPrice: 100 } }] };
    render(<CompanyCurrencyProvider currency="KES"><SaleDone sale={boxed} brand={brand()} receiptDiscount="hidden" onClose={vi.fn()} /></CompanyCurrencyProvider>);
    const rows = Array.from(printed().querySelectorAll('.row')).map((r) => r.textContent);
    expect(rows[0]).toMatch(/^2 BOX KES\s?250(\.00)?KES\s?500(\.00)?$/);
    expect(rows[1]).toMatch(/^1 KES\s?100(\.00)?KES\s?100(\.00)?$/);
    expect(printed().textContent).not.toMatch(/ x /);
    expect(printed().textContent).not.toContain('×');
  });

  it('leaves the customer line off for the walk-in customer and shows a named customer', () => {
    const { rerender } = render(<SaleDone sale={{ ...sale, customerName: 'Walk-in customer' }} brand={brand()} receiptDiscount="hidden" onClose={vi.fn()} />);
    expect(printed().textContent).not.toContain('Customer:');
    rerender(<SaleDone sale={{ ...sale, customerName: 'Alice' }} brand={brand()} receiptDiscount="hidden" onClose={vi.fn()} />);
    expect(printed().textContent).toContain('Customer: Alice');
  });

  it('prints each copy marked, on the paper width of the settings, once the server has recorded the printout', async () => {
    const print = vi.spyOn(window, 'print').mockImplementation(() => undefined);
    vi.mocked(cashReceiptPrintAction).mockResolvedValue({ ok: true, data: { marks: ['ORIGINAL', 'COPY 2'], widthMm: 58, heightMm: null } });
    render(<SaleDone sale={sale} brand={brand()} receiptDiscount="hidden" onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Print receipt' }));
    await waitFor(() => expect(print).toHaveBeenCalledTimes(1));
    const copies = screen.getAllByTestId('receipt-print');
    expect(copies.map((c) => c.querySelector('.mark')?.textContent)).toEqual(['ORIGINAL', 'COPY 2']);
    expect(document.body.innerHTML).toContain('@page { size: 58mm');
  });

  it('says why when the server refuses a reprint, and prints nothing', async () => {
    const print = vi.spyOn(window, 'print').mockImplementation(() => undefined);
    vi.mocked(cashReceiptPrintAction).mockResolvedValue({ ok: false, error: 'This document has been printed already. You need permission to print it again.' });
    render(<SaleDone sale={sale} brand={brand()} receiptDiscount="hidden" onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Print receipt' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('You need permission to print it again.');
    expect(print).not.toHaveBeenCalled();
  });

  it('prints by itself, once, when the company chose to print after a sale', async () => {
    const print = vi.spyOn(window, 'print').mockImplementation(() => undefined);
    vi.mocked(cashReceiptPrintAction).mockResolvedValue({ ok: true, data: { marks: ['ORIGINAL'], widthMm: 80, heightMm: null } });
    render(<SaleDone sale={sale} brand={brand()} receiptDiscount="hidden" printAfterSale onClose={vi.fn()} />);
    await waitFor(() => expect(print).toHaveBeenCalledTimes(1));
    expect(cashReceiptPrintAction).toHaveBeenCalledTimes(1);
  });

  it('prints once from the sales list even when React mounts the screen twice, as it does in development', async () => {
    const print = vi.spyOn(window, 'print').mockImplementation(() => undefined);
    vi.mocked(cashReceiptPrintAction).mockResolvedValue({ ok: true, data: { marks: ['ORIGINAL'], widthMm: 80, heightMm: null } });
    render(
      <StrictMode>
        <ReceiptPrinter sale={sale} brand={brand()} receiptDiscount="hidden" onDone={vi.fn()} />
      </StrictMode>,
    );
    await waitFor(() => expect(print).toHaveBeenCalledTimes(1));
    expect(cashReceiptPrintAction).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('receipt-print').querySelector('.mark')?.textContent).toBe('ORIGINAL');
  });
});
