// @vitest-environment jsdom
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { Suspense } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ControlsClient } from './ControlsClient';

const save = vi.hoisted(() => vi.fn());
vi.mock('@/server/domains/controls/actions', () => ({ saveControlsAction: save }));
afterEach(() => { cleanup(); vi.clearAllMocks(); });

const done = <T,>(value: T): Promise<T> => Object.assign(Promise.resolve(value), { status: 'fulfilled' as const, value });
const rows = [
  { key: 'contract_writer_approves', label: 'The person who wrote a vendor contract may also approve it', hint: 'Left off, another person approves every contract.', relaxed: false },
  { key: 'requisition_writer_approves', label: 'The person who wrote a purchase requisition may also approve it', hint: 'Left off, another person approves every requisition.', relaxed: true },
];

describe('the controls of a concern', () => {
  it('shows what the company chose and saves only when something changed', async () => {
    save.mockResolvedValue({ ok: true, data: null });
    const v = render(<Suspense fallback="loading"><ControlsClient promise={done({ ok: true, data: rows } as never)} /></Suspense>);
    const box = (await v.findByLabelText(/vendor contract/)) as HTMLInputElement;
    expect(box.checked).toBe(false);
    expect((v.getByLabelText(/purchase requisition/) as HTMLInputElement).checked).toBe(true);
    expect((v.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(box);
    fireEvent.click(v.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(save).toHaveBeenCalledWith([{ key: 'contract_writer_approves', relaxed: true }, { key: 'requisition_writer_approves', relaxed: true }]));
    expect(await v.findByRole('status')).toBeTruthy();
  });

  it('says plainly when it cannot be saved', async () => {
    save.mockResolvedValue({ ok: false, error: 'You may not change this.' });
    const v = render(<Suspense fallback="loading"><ControlsClient promise={done({ ok: true, data: rows } as never)} /></Suspense>);
    fireEvent.click(await v.findByLabelText(/vendor contract/));
    fireEvent.click(v.getByRole('button', { name: 'Save' }));
    expect((await v.findByRole('alert')).textContent).toContain('You may not change this.');
  });
});
