// @vitest-environment jsdom
import { cleanup, render, within } from '@testing-library/react';
import { Suspense } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OrderDetailClient } from './OrderDetailClient';

vi.mock('@/components/ui/useMediaQuery', () => ({ useMediaQuery: () => true }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
vi.mock('@/server/domains/vendors/po-portal-actions', () => ({ cancelShipmentAction: vi.fn(), confirmOrderAction: vi.fn(), declareShipmentAction: vi.fn() }));
afterEach(cleanup);

const done = <T,>(value: T): Promise<T> => Object.assign(Promise.resolve(value), { status: 'fulfilled' as const, value });

const order = (over: Record<string, unknown> = {}) => ({
  id: 'p1', number: 'PO-2026-00021', version: 1, status: 'confirmed', currency: 'KES', orderDate: '2026-12-15', expectedDate: null, paymentTerms: null, deliveryTerms: null, notes: null,
  subtotal: '100.00', taxTotal: '16.00', total: '116.00', cancelReason: null, requiresAdvancePayment: true,
  advance: { number: 'ADV-2026-00001', amount: '500000.00', status: 'approved', dueDate: '2026-12-19' },
  confirmedAt: null, canConfirm: false, canShip: true,
  shipments: [{ id: 's1', deliveryNoteNo: 'DN0001', expectedOn: '2026-12-22', shipsOn: null, vehicle: 'KDA 123A' }, { id: 's2', deliveryNoteNo: 'DN0002', expectedOn: null, shipsOn: null, vehicle: null }],
  shippable: [], lines: [], versions: [], deliveries: [], ...over,
});
const show = async (o: ReturnType<typeof order>) => {
  const view = render(<Suspense fallback="loading"><OrderDetailClient viewPromise={done({ ok: true, data: o } as never)} /></Suspense>);
  await view.findByRole('heading', { name: 'Advance payment' });
  return view;
};

describe('the vendor portal order', () => {
  it('lists the notices and the advance as lists with their own columns', async () => {
    const view = await show(order());
    const notices = view.getByRole('table', { name: 'Notices sent' });
    expect(within(notices).getAllByRole('row')).toHaveLength(3);
    expect(within(notices).getByText('KDA 123A')).toBeTruthy();
    expect(within(notices).getByRole('button', { name: 'Cancel the notice for DN0002' })).toBeTruthy();
    const advance = view.getByRole('table', { name: 'Advance payment' });
    expect(within(advance).getByText('500000.00')).toBeTruthy();
    expect(within(advance).getByText('Approved, to be paid')).toBeTruthy();
  });

  it('leaves out an order fact nobody gave, never a stand-in', async () => {
    const view = await show(order());
    expect(view.queryByText('To be agreed')).toBeNull();
    expect(view.queryByText('—')).toBeNull();
    expect(view.getByText('Order date')).toBeTruthy();
    expect(view.queryByText('Payment terms')).toBeNull();
  });

  it('says plainly when the advance is not approved yet', async () => {
    const view = await show(order({ advance: null }));
    expect(view.getByText('This order needs an advance payment. It has not been approved yet.')).toBeTruthy();
  });
});
