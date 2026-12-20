// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { Suspense } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AdvanceListClient } from './AdvanceListClient';

vi.mock('@/components/ui/useMediaQuery', () => ({ useMediaQuery: () => true }));
vi.mock('@/server/domains/finance/advances/advance-actions', () => ({
  advanceListAction: vi.fn(), advanceTotalsAction: vi.fn(() => Promise.resolve({ ok: true, data: { count: 2, byCurrency: [{ currency: 'KES', amount: '15000.00', left: '4000.00' }] } })),
  approveAdvanceDocAction: vi.fn(), cancelAdvanceDocAction: vi.fn(), sendBackAdvanceDocAction: vi.fn(), submitAdvanceDocAction: vi.fn(),
}));
afterEach(cleanup);

/** A promise React can read at once: `use` takes a fulfilled one without suspending. */
const done = <T,>(value: T): Promise<T> => Object.assign(Promise.resolve(value), { status: 'fulfilled' as const, value });

const row = (over: Record<string, unknown> = {}) => ({ id: 'a1', number: 'ADV-2026-00001', kind: 'expense', status: 'pending_approval', payee: 'Wanjiku Mwangi', source: null, amount: '10000.00', recovered: '0.00', currency: 'KES', dueDate: null, deadline: null, createdBy: 'writer', createdAt: '2026-12-15T07:00:00Z', ...over });
const answer = (rows: unknown[], can: Record<string, boolean> = {}) => done({ ok: true, data: { rows, next: null, counts: { approve: 1, pay: 0, recovery: 1, cleared: 0, all: rows.length }, can: { create: true, approve: true, pay: true, recover: true, writeOff: true, settings: true, export: true, refund: true, ...can }, me: 'boss' } }) as never;
const show = async (rows: unknown[], can: Record<string, boolean> = {}) => {
  const view = render(<Suspense fallback="loading"><AdvanceListClient initialPromise={answer(rows, can)} today="2026-12-20" /></Suspense>);
  await view.findByRole('heading', { name: 'Advance payments' });
  return view;
};

describe('the advance register', () => {
  it('lists each advance with who is paid, how much, where it stands and the step this person may take', async () => {
    const v = await show([row()]);
    expect(v.getAllByText('Wanjiku Mwangi').length).toBeGreaterThan(0);
    expect(v.getAllByText('KES 10,000.00').length).toBeGreaterThan(0);
    expect(v.getAllByText('Waiting for approval').length).toBeGreaterThan(0);
    expect(v.getAllByText('Approve').length).toBeGreaterThan(0);
    expect(v.getByRole('link', { name: 'ADV-2026-00001' }).getAttribute('href')).toBe('/admin/finance/advances/a1');
  });

  it('shows no step to a person who may not take one, and no New advance without the permission', async () => {
    const v = await show([row()], { approve: false, create: false });
    expect(v.queryByText('Approve')).toBeNull();
    expect(v.queryByText('New advance')).toBeNull();
  });

  it('never offers a person their own advance to approve', async () => {
    const v = await show([row({ createdBy: 'boss' })]);
    expect(v.queryByText('Approve')).toBeNull();
  });

  it('marks an expense advance not accounted for in time, and shows what is left', async () => {
    const v = await show([row({ status: 'paid', recovered: '2500.00', deadline: '2026-12-10' })]);
    expect(v.getAllByText('Overdue').length).toBeGreaterThan(0);
    expect(v.getAllByText('7,500.00').length).toBeGreaterThan(0);
  });

  it('offers the downloads only to a person who may export, and counts each view', async () => {
    const v = await show([row()]);
    expect(v.getByTestId('advance-download-csv')).toBeTruthy();
    expect(v.getByText('To approve (1)')).toBeTruthy();
    cleanup();
    expect((await show([row()], { export: false })).queryByTestId('advance-download-csv')).toBeNull();
  });

  it('says plainly when there is nothing', async () => {
    const v = await show([]);
    expect(v.getByText('No advance payment has been written yet.')).toBeTruthy();
  });
});
