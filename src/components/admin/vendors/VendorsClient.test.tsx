// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { Suspense } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), usePathname: () => '/admin/vendors' }));
vi.mock('next/link', () => ({ default: ({ children, href, className }: { children: React.ReactNode; href: string; className?: string }) => <a href={href} className={className}>{children}</a> }));
vi.mock('@/components/ui/autocomplete/created-events', () => ({ onCreated: () => () => undefined }));
vi.mock('@/components/ui/autocomplete/ChoicePicker', () => ({
  ChoicePicker: ({ label, onChoice }: { label: string; onChoice: (c: { id: string; label: string; meta: Record<string, string> }) => void }) => (
    <button type="button" onClick={() => onChoice({ id: label === 'Block' ? 'all' : 'VENDOR_OTHER', label, meta: { requiresComment: '0' } })}>{`Pick ${label}`}</button>
  ),
}));
const bulk = vi.fn();
const totals = vi.fn();
vi.mock('@/server/domains/vendors/admin-actions', () => ({ vendorStandingBulkAction: (...a: unknown[]) => bulk(...a) as unknown }));
vi.mock('@/server/domains/vendors/actions', () => ({
  listVendorsAction: vi.fn(),
  vendorTotalsAction: (...a: unknown[]) => totals(...a) as unknown,
}));

import { VendorsClient } from './VendorsClient';

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const row = (id: string, legalName: string, status: string, over: Record<string, unknown> = {}) => ({ id, legalName, tradingName: null, number: null, email: `${id}@example.test`, phone: null, status, block: 'none', createdByStaff: false, createdAt: '2026-12-01T00:00:00.000Z', ...over });
const rows = [row('a', 'Alpha Foods', 'active', { number: 'V-000001' }), row('b', 'Bravo Traders', 'registered'), row('c', 'Cobalt Ltd', 'registered')];
const can = { create: true, suspend: true, block: true, archive: true, delete: true, export: true };

async function show(permitted = can) {
  totals.mockResolvedValue({ ok: true, data: { total: 3, waiting: 2, active: 1, suspended: 0, blocked: 0, archived: 0 } });
  const first = Promise.resolve({ ok: true as const, data: { rows, next: null, can: permitted } });
  await act(async () => {
    render(<Suspense fallback={null}><VendorsClient initialPromise={first as never} /></Suspense>);
    await first;
  });
}
const tick = (name: string) => fireEvent.click(screen.getByRole('checkbox', { name: `Select ${name}` }));
const bar = () => within(screen.getByTestId('bulk-bar'));

describe('the vendor list', () => {
  it('shows each vendor once, with its standing and no stand-in for a missing number', async () => {
    await show();
    expect(screen.getAllByTestId('vendor-row')).toHaveLength(3);
    expect(screen.queryByText('—')).toBeNull();
    expect(screen.getAllByText('Registered').length).toBeGreaterThan(0);
  });

  it('counts, for the ticked vendors, only those a step can reach', async () => {
    await show();
    tick('Alpha Foods');
    tick('Bravo Traders');
    expect(bar().getByRole('button', { name: /^Suspend… \(1\)/ })).toBeTruthy();
    expect(bar().getByRole('button', { name: /^Block… \(2\)/ })).toBeTruthy();
    expect(bar().getByRole('button', { name: /^Archive… \(2\)/ })).toBeTruthy();
    expect(bar().getByRole('button', { name: /^Delete… \(1\)/ })).toBeTruthy();
  });

  it('deletes the ticked vendors that qualify and names the ones refused', async () => {
    bulk.mockResolvedValue({ ok: true, data: { action: 'delete', words: 'deleted', results: [{ id: 'b', name: 'Bravo Traders', ok: true }, { id: 'c', name: 'Cobalt Ltd', ok: false, error: 'This vendor has records, so it stays on file. Archive it instead.' }] } });
    await show();
    tick('Bravo Traders');
    tick('Cobalt Ltd');
    fireEvent.click(bar().getByRole('button', { name: /^Delete…/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete 2 vendors' }));
    await waitFor(() => expect(bulk).toHaveBeenCalledWith({ action: 'delete', ids: ['b', 'c'], block: undefined, reason: { code: '', text: '' } }));
    expect((await screen.findByRole('status')).textContent).toContain('1 of 2 vendors deleted.');
    expect(screen.getByText(/Cobalt Ltd: This vendor has records/)).toBeTruthy();
  });

  it('blocks with a kind and a reason', async () => {
    bulk.mockResolvedValue({ ok: true, data: { action: 'block', words: 'blocked', results: [{ id: 'a', name: 'Alpha Foods', ok: true }] } });
    await show();
    tick('Alpha Foods');
    fireEvent.click(bar().getByRole('button', { name: /^Block…/ }));
    const submit = screen.getByRole('button', { name: 'Block 1 vendor' });
    expect((submit as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Pick Block' }));
    fireEvent.click(screen.getByRole('button', { name: 'Pick Reason' }));
    fireEvent.click(submit);
    await waitFor(() => expect(bulk).toHaveBeenCalledWith({ action: 'block', ids: ['a'], block: 'all', reason: { code: 'VENDOR_OTHER', text: '' } }));
  });

  it('shows no ticks and no steps to a person with no standing permission', async () => {
    await show({ ...can, suspend: false, block: false, archive: false, delete: false });
    expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
  });

  it('offers the download only to a person who may export', async () => {
    await show({ ...can, export: false });
    expect(screen.queryByTestId('vendors-download-csv')).toBeNull();
  });
});
