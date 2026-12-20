// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react';
import { Suspense } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AdvanceReader } from './AdvanceReader';

vi.mock('@/components/ui/useMediaQuery', () => ({ useMediaQuery: () => true }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
vi.mock('@/server/domains/finance/advances/advance-actions', () => ({
  approveAdvanceDocAction: vi.fn(), cancelAdvanceDocAction: vi.fn(), payAdvanceAction: vi.fn(), recoverAdvanceAction: vi.fn(), sendBackAdvanceDocAction: vi.fn(), submitAdvanceDocAction: vi.fn(), writeOffAdvanceAction: vi.fn(),
}));
afterEach(cleanup);

/** A promise React can read at once: `use` takes a fulfilled one without suspending. */
const done = <T,>(value: T): Promise<T> => Object.assign(Promise.resolve(value), { status: 'fulfilled' as const, value });

const can = { create: true, approve: true, pay: true, recover: true, writeOff: true, settings: true, export: true };
const base = { id: 'a1', number: 'ADV-2026-00001', kind: 'expense', status: 'paid', amount: '10000.00', recovered: '4000.00', currency: 'KES', reason: 'Travel to the Mombasa depot', createdBy: 'writer', instalments: null, deadline: '2026-12-30', dueDate: null, decisionNote: null, createdAt: '2026-12-10T07:00:00Z', approvedAt: '2026-12-11T07:00:00Z', paidAt: '2026-12-12T07:00:00Z' };
const data = (over: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => ({ advance: { ...base, ...over }, payee: 'Wanjiku Mwangi', order: null, voucherNumber: 'VPV-2026-00004', onVoucher: null, recoveries: [], can, me: 'boss', retireDays: 14, ...extra });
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

  it('shows the writer no approval of their own advance', async () => {
    const v = await show(data({ status: 'pending_approval', recovered: '0.00', approvedAt: null, paidAt: null, createdBy: 'boss' }));
    expect(v.queryByText('Approve')).toBeNull();
  });
});
