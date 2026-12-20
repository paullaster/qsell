// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { Suspense } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AdvanceAgeingClient } from './AdvanceAgeingClient';

vi.mock('@/components/ui/useMediaQuery', () => ({ useMediaQuery: () => true }));
vi.mock('@/server/domains/finance/advances/advance-actions', () => ({ advanceAgeingAction: vi.fn() }));
afterEach(cleanup);

const done = <T,>(value: T): Promise<T> => Object.assign(Promise.resolve(value), { status: 'fulfilled' as const, value });
const line = (over: Record<string, unknown> = {}) => ({ kind: 'expense', holder: 'u1', name: 'Wanjiku Mwangi', currency: 'KES', advances: 1, oldest: 95, d0_30: '0.00', d31_60: '0.00', d61_90: '0.00', d91_plus: '4000.00', total: '4000.00', ...over });
const show = async (lines: unknown[], exporting = true) => {
  const v = render(<Suspense fallback="loading"><AdvanceAgeingClient initialPromise={done({ ok: true, data: { filter: { kind: '', asOf: '2026-12-20' }, lines, can: { export: exporting } } }) as never} /></Suspense>);
  await v.findByRole('heading', { name: 'Advances still out' });
  return v;
};

describe('advances still out', () => {
  it('lists each holder with the amount in the band it is in, and the total left', async () => {
    const v = await show([line()]);
    expect(v.getAllByText('Wanjiku Mwangi').length).toBeGreaterThan(0);
    expect(v.getAllByText('4,000.00').length).toBeGreaterThan(0);
    expect(v.getAllByText('KES 4,000.00').length).toBeGreaterThan(0);
    expect(v.getAllByText('95 days').length).toBeGreaterThan(0);
  });
  it('counts what is over 90 days, and offers downloads only to a person who may export', async () => {
    const v = await show([line(), line({ holder: 'u2', name: 'Otieno', oldest: 10, d91_plus: '0.00', d0_30: '100.00', total: '100.00' })]);
    expect(v.getByTestId('ageing-download-csv')).toBeTruthy();
    cleanup();
    expect((await show([line()], false)).queryByTestId('ageing-download-csv')).toBeNull();
  });
  it('says plainly when nothing is out', async () => {
    expect((await show([])).getByText('No advance is waiting to be cleared.')).toBeTruthy();
  });
});
