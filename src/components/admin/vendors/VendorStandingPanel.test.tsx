// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const push = vi.fn();
const refresh = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push, refresh }) }));
const del = vi.fn();
const archive = vi.fn();
vi.mock('@/server/domains/vendors/admin-actions', () => ({
  deleteVendorAction: (...a: unknown[]) => del(...a) as unknown,
  archiveVendorAction: (...a: unknown[]) => archive(...a) as unknown,
  blockVendorAction: vi.fn(),
  reinstateVendorAction: vi.fn(),
  restoreVendorAction: vi.fn(),
  suspendVendorAction: vi.fn(),
}));
vi.mock('@/components/ui/autocomplete/ChoicePicker', () => ({
  ChoicePicker: ({ label, onChoice }: { label: string; onChoice: (c: { id: string; label: string; meta: Record<string, string> }) => void }) => (
    <button type="button" onClick={() => onChoice({ id: 'VENDOR_OTHER', label, meta: { requiresComment: '0' } })}>{`Pick ${label}`}</button>
  ),
}));

import { VendorStandingPanel } from './VendorStandingPanel';

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const all = { suspend: true, block: true, archive: true, delete: true };
const none = { suspend: false, block: false, archive: false, delete: false };
const show = (status: string, can = all, block = 'none') =>
  render(<VendorStandingPanel vendorId="v1" status={status} block={block} standing={null} can={can} />);
const names = () => screen.getAllByRole('button').map((b) => b.textContent);

describe('the vendor standing panel', () => {
  it('offers block, archive and delete for a vendor that has only registered, and not suspend', () => {
    show('registered');
    expect(names()).toEqual(['Block…', 'Archive…', 'Delete…']);
  });

  it('offers suspend, block and archive for an active vendor, and no delete', () => {
    show('active');
    expect(names()).toEqual(['Suspend…', 'Block…', 'Archive…']);
  });

  it('leaves archive out while the application is being decided', () => {
    show('under_review');
    expect(names()).toEqual(['Block…', 'Delete…']);
  });

  it('offers restore and no delete for an archived vendor', () => {
    show('archived');
    expect(names().join(' ')).toContain('Restore');
    expect(names().join(' ')).not.toContain('Delete');
  });

  it('says which permission is missing instead of hiding the panel', () => {
    show('registered', none);
    expect(screen.getByLabelText('Standing')).toBeTruthy();
    expect(screen.getByText(/you need the matching permission/i)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /delete/i })).toBeNull();
  });

  it('asks before deleting, deletes, and returns to the list', async () => {
    del.mockResolvedValue({ ok: true });
    show('registered');
    fireEvent.click(screen.getByRole('button', { name: 'Delete this vendor' }));
    expect(del).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm: Delete this vendor' }));
    await waitFor(() => expect(push).toHaveBeenCalledWith('/admin/vendors'));
    expect(del).toHaveBeenCalledWith('v1');
  });

  it('shows the refusal in the page and stays when the vendor has records', async () => {
    del.mockResolvedValue({ ok: false, error: 'This vendor has records, so it stays on file. Archive it instead.' });
    show('registered');
    fireEvent.click(screen.getByRole('button', { name: 'Delete this vendor' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm: Delete this vendor' }));
    expect((await screen.findByRole('alert')).textContent).toContain('stays on file');
    expect(push).not.toHaveBeenCalled();
  });

  it('archives a registered vendor with a reason', async () => {
    archive.mockResolvedValue({ ok: true });
    show('registered');
    fireEvent.click(screen.getByRole('button', { name: 'Archive…' }));
    fireEvent.click(screen.getByRole('button', { name: 'Pick Reason' }));
    fireEvent.click(screen.getByRole('button', { name: 'Archive this vendor' }));
    await waitFor(() => expect(archive).toHaveBeenCalledWith('v1', { code: 'VENDOR_OTHER', text: '' }));
  });
});
