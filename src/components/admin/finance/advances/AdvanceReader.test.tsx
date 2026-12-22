// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react';
import { Suspense } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AdvanceReader } from './AdvanceReader';

vi.mock('@/components/ui/useMediaQuery', () => ({ useMediaQuery: () => true }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
vi.mock('@/server/domains/finance/advances/advance-actions', () => ({
  approveAdvanceDocAction: vi.fn(), cancelAdvanceDocAction: vi.fn(), payAdvanceAction: vi.fn(), recoverAdvanceAction: vi.fn(), refundAdvanceAction: vi.fn(), amortiseAdvancesAction: vi.fn(), sendBackAdvanceDocAction: vi.fn(), submitAdvanceDocAction: vi.fn(), writeOffAdvanceAction: vi.fn(),
}));
afterEach(cleanup);

/** A promise React can read at once: `use` takes a fulfilled one without suspending. */
const done = <T,>(value: T): Promise<T> => Object.assign(Promise.resolve(value), { status: 'fulfilled' as const, value });

const can = { create: true, approve: true, pay: true, recover: true, writeOff: true, settings: true, export: true, refund: true };
const base = { id: 'a1', number: 'ADV-2026-00001', kind: 'expense', status: 'paid', amount: '10000.00', recovered: '4000.00', currency: 'KES', reason: 'Travel to the Mombasa depot', createdBy: 'writer', instalments: null, deadline: '2026-12-30', dueDate: null, decisionNote: null, purpose: 'goods', serviceMonths: null, serviceStartsOn: null, createdAt: '2026-12-10T07:00:00Z', approvedAt: '2026-12-11T07:00:00Z', paidAt: '2026-12-12T07:00:00Z' };
const data = (over: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => ({ supplier: null, schedule: [], writtenBy: 'Wanjiru', approvedBy: null, orderId: null, vendorId: null, orderTotal: null, advance: { ...base, ...over }, payee: 'Wanjiku Mwangi', order: null, voucherNumber: 'VPV-2026-00004', onVoucher: null, recoveries: [], can, me: 'boss', retireDays: 14, ...extra });
const show = async (d: ReturnType<typeof data>, open: string | null = null) => {
  const view = render(<Suspense fallback="loading"><AdvanceReader viewPromise={done({ ok: true, data: d } as never)} openPromise={done(open)} today="2026-12-20" /></Suspense>);
  await view.findByRole('heading', { name: 'ADV-2026-00001' });
  return view;
};

describe('the advance page', () => {
  it('leads with the amount, who is paid and where it stands', async () => {
    const v = await show(data());
    expect(v.getByText('KES 10,000.00')).toBeTruthy();
    expect(v.getByText(/Expense advance to Wanjiku Mwangi/)).toBeTruthy();
    expect(v.getByText('In recovery')).toBeTruthy();
    expect(v.getByRole('progressbar', { name: 'Cleared so far' }).getAttribute('aria-valuenow')).toBe('40');
  });

  it('records a recovery in place, and keeps the button off until the form is complete', async () => {
    const v = await show(data());
    fireEvent.click(v.getByText('Record recovery'));
    expect((v.getByText('Record it') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(v.getByLabelText('Amount'), { target: { value: '1000' } });
    fireEvent.change(v.getByLabelText('What it was'), { target: { value: 'Bus fare' } });
    expect((v.getByText('Record it') as HTMLButtonElement).disabled).toBe(true);
  });

  it('opens the panel a list sent the person to', async () => {
    const v = await show(data(), 'write_off');
    expect(v.getByRole('form', { name: 'Write off what is left' })).toBeTruthy();
    expect((v.getByText('Write it off') as HTMLButtonElement).disabled).toBe(true);
  });

  it('offers payment of an approved staff advance, and a link to the voucher once it is on one', async () => {
    const v = await show(data({ status: 'approved', recovered: '0.00', paidAt: null }));
    expect(v.getByText('Pay')).toBeTruthy();
    cleanup();
    const on = await show(data({ status: 'approved', recovered: '0.00', paidAt: null }, { onVoucher: { id: 'v1', number: 'VPV-2026-00009', status: 'draft' } }));
    expect(on.queryByText('Pay')).toBeNull();
    expect(on.getByText('Open payment voucher VPV-2026-00009').getAttribute('href')).toBe('/admin/vendors/payments/v1');
  });

  it('a supplier advance is paid with the supplier voucher and has no recovery of its own', async () => {
    const v = await show(data({ kind: 'supplier', status: 'approved', recovered: '0.00', paidAt: null }, { order: 'PO-1' }));
    expect(v.getByText('Pay with a voucher').getAttribute('href')).toBe('/admin/vendors/payments/new?advance=a1');
    expect(v.queryByText('Record recovery')).toBeNull();
  });

  it('lists what cleared the advance, newest first, and the history can be turned round', async () => {
    const v = await show(data({}, { recoveries: [{ id: 'r2', kind: 'cash', amount: '1000.00', on: '2026-12-18', description: 'Change returned', account: 'Bank', reference: 'DEP-1', at: '2026-12-18T09:00:00Z' }, { id: 'r1', kind: 'receipt', amount: '3000.00', on: '2026-12-15', description: 'Fuel', account: 'Fuel', reference: 'R-9', at: '2026-12-15T09:00:00Z' }] }));
    expect(v.getAllByText('Change returned').length).toBeGreaterThan(0);
    const history = v.getByRole('region', { name: 'History' });
    const firstItem = () => history.querySelectorAll('li')[0]?.textContent ?? '';
    expect(firstItem()).toContain('Change returned');
    fireEvent.click(v.getByText('Newest first'));
    expect(firstItem()).toContain('Written');
  });

  it('tells the writer whose turn it is, names who wrote it, and links the order and supplier', async () => {
    const v = await show(data({ kind: 'supplier', status: 'pending_approval', recovered: '0.00', approvedAt: null, paidAt: null, createdBy: 'boss', dueDate: '2026-12-19' }, { order: 'PO-7', orderId: 'po1', vendorId: 'ven1', orderTotal: '1000000.00', payee: 'Skyshape Limited' }));
    expect(v.getByText('You wrote this advance, so another person approves it. To approve your own, turn that on under Settings, Advance Payment, or set up an approval workflow whose step lets people approve their own requests.')).toBeTruthy();
    expect(v.getByRole('link', { name: 'order PO-7' }).getAttribute('href')).toBe('/admin/vendors/orders/po1');
    expect(v.getByRole('link', { name: 'Skyshape Limited' }).getAttribute('href')).toBe('/admin/vendors/ven1');
    expect(v.getByText('Overdue')).toBeTruthy();
    expect(v.getAllByText('Wanjiru').length).toBeGreaterThan(0);
    expect(v.getByText('Written by Wanjiru')).toBeTruthy();
  });

  it('a paid supplier advance shows what used it and what was asked back, and offers a refund or a write-off', async () => {
    const supplier = { open: '300.00', used: [{ on: '2026-12-18', amount: '200.00', invoice: 'PI-7' }], refunds: [{ id: 'r1', number: null, status: 'pending', amount: '100.00' }] };
    const v = await show(data({ kind: 'supplier', status: 'paid', recovered: '200.00', amount: '500.00' }, { supplier, order: 'PO-7', orderId: 'po1' }));
    expect(v.getByText('Used so far')).toBeTruthy();
    expect(v.getByText('Set against invoice PI-7 on Fri 18 Dec')).toBeTruthy();
    expect(v.getByText(/Refund\s+asked for/)).toBeTruthy();
    fireEvent.click(v.getByText('Ask for a refund'));
    expect((v.getByText('Ask for the refund') as HTMLButtonElement).disabled).toBe(true);
    expect(v.getByText('Write off what is left')).toBeTruthy();
  });

  it('shows a service advance month by month, and offers to charge what is due', async () => {
    const schedule = [{ id: 'm1', dueOn: '2026-11-20', amount: '100.00', status: 'posted' }, { id: 'm2', dueOn: '2026-12-20', amount: '100.00', status: 'pending' }, { id: 'm3', dueOn: '2027-01-20', amount: '100.00', status: 'pending' }];
    const v = await show(data({ kind: 'supplier', purpose: 'service', serviceMonths: 3, serviceStartsOn: '2026-11-20', status: 'paid', recovered: '100.00', amount: '300.00' }, { schedule, order: 'PO-7', orderId: 'po1' }));
    expect(v.getByText('Charged so far')).toBeTruthy();
    expect(v.getAllByRole('table', { name: 'Month by month' }).length + v.queryAllByRole('list', { name: 'Month by month' }).length).toBeGreaterThan(0);
    expect(v.getAllByText('Charged').length).toBeGreaterThan(0);
    expect(v.getAllByText('Waiting').length).toBe(2);
    expect(v.getByText('Charge what is due')).toBeTruthy();
    expect(v.getByText(/A service, over 3 months from/)).toBeTruthy();
  });

  it('shows the writer no approval of their own advance', async () => {
    const v = await show(data({ status: 'pending_approval', recovered: '0.00', approvedAt: null, paidAt: null, createdBy: 'boss' }));
    expect(v.queryByText('Approve')).toBeNull();
  });
});
