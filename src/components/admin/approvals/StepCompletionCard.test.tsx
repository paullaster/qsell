// @vitest-environment jsdom
import { cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const list = vi.fn();
const set = vi.fn();
vi.mock('@/server/kernel/approvals/actions', () => ({
  stepCompletionAction: (...a: unknown[]) => list(...a) as unknown,
  setStepCompletionAction: (...a: unknown[]) => set(...a) as unknown,
}));

import { StepCompletionCard } from './StepCompletionCard';

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const rows = [
  { step: 'requisition.approve', label: 'Purchase requisition approved', module: 'Vendors and payables', on: true, isDefault: true },
  { step: 'landed_cost.post', label: 'Freight, duty or other charge posted', module: 'Vendors and payables', on: false, isDefault: false },
];

describe('the steps carried out when approved', () => {
  it('shows each step with its choice, and says when it is only the shipped setting', async () => {
    list.mockResolvedValue({ ok: true, data: rows });
    const view = render(<StepCompletionCard />);
    const group = await view.findByRole('group', { name: 'Purchase requisition approved: carried out when approved' });
    expect(within(group).getByRole('button', { name: 'On' }).getAttribute('aria-pressed')).toBe('true');
    expect(view.getByText(/the shipped setting/)).toBeTruthy();
    const other = view.getByRole('group', { name: 'Freight, duty or other charge posted: carried out when approved' });
    expect(within(other).getByRole('button', { name: 'Off' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('saves a change for one step and says what it now does', async () => {
    list.mockResolvedValue({ ok: true, data: rows });
    set.mockResolvedValue({ ok: true, data: [{ ...rows[0], on: false, isDefault: false }, rows[1]] });
    const view = render(<StepCompletionCard />);
    const group = await view.findByRole('group', { name: 'Purchase requisition approved: carried out when approved' });
    fireEvent.click(within(group).getByRole('button', { name: 'Off' }));
    await waitFor(() => expect(set).toHaveBeenCalledWith('requisition.approve', false));
    expect((await view.findByRole('status')).textContent).toContain('A person will carry it out');
    expect(within(group).getByRole('button', { name: 'Off' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('says in the page why a change was refused', async () => {
    list.mockResolvedValue({ ok: true, data: rows });
    set.mockResolvedValue({ ok: false, error: 'You do not have permission to do that.' });
    const view = render(<StepCompletionCard />);
    const group = await view.findByRole('group', { name: 'Purchase requisition approved: carried out when approved' });
    fireEvent.click(within(group).getByRole('button', { name: 'Off' }));
    expect((await view.findByRole('alert')).textContent).toContain('permission');
  });
});
