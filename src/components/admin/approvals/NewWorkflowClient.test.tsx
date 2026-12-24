// @vitest-environment jsdom
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NewWorkflowClient } from './NewWorkflowClient';

const nav = vi.hoisted(() => ({ back: vi.fn(), push: vi.fn(), replace: vi.fn() }));
const create = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ useRouter: () => nav }));
vi.mock('@/server/kernel/approvals/actions', () => ({ createWorkflowAction: create }));
vi.mock('@/components/ui/autocomplete/ChoicePicker', () => ({
  ChoicePicker: ({ label, onChoice }: { label: string; onChoice: (c: { id: string; label: string } | null) => void }) => (
    <button type="button" onClick={() => onChoice(label.startsWith('When') ? { id: 'sales_order.submitted', label: 'Sales order submitted' } : null)}>{label}</button>
  ),
}));
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe('starting a new approval workflow', () => {
  it('is a page of its own, with a form, and goes back to the list when cancelled', () => {
    const v = render(<NewWorkflowClient variant="page" />);
    expect(v.getByRole('heading', { name: 'New approval workflow' })).toBeTruthy();
    expect(v.getByRole('form', { name: 'New workflow' })).toBeTruthy();
    fireEvent.click(v.getByRole('button', { name: 'Cancel' }));
    expect(nav.push).toHaveBeenCalledWith('/admin/settings/approvals/workflows');
  });

  it('opens as a dialog from the list and closes by going back', () => {
    const v = render(<NewWorkflowClient variant="modal" />);
    expect(v.getByRole('dialog')).toBeTruthy();
    fireEvent.click(v.getByRole('button', { name: 'Cancel' }));
    expect(nav.back).toHaveBeenCalled();
  });

  it('refuses a form with no situation, then shows what the situation can look at and goes on to design', async () => {
    create.mockResolvedValue({ ok: true, data: { id: 'w1' } });
    const v = render(<NewWorkflowClient variant="page" />);
    fireEvent.change(v.getByLabelText('Name'), { target: { value: 'Big orders' } });
    fireEvent.change(v.getByLabelText('Code'), { target: { value: 'big-orders' } });
    fireEvent.submit(v.getByRole('form', { name: 'New workflow' }));
    expect(await v.findByRole('alert')).toBeTruthy();
    expect(create).not.toHaveBeenCalled();
    fireEvent.click(v.getByRole('button', { name: /When is approval asked for/ }));
    expect(v.getByText('Conditions can use')).toBeTruthy();
    fireEvent.submit(v.getByRole('form', { name: 'New workflow' }));
    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith('/admin/settings/approvals/workflows/w1'));
    expect(create.mock.calls[0]?.[0]).toMatchObject({ code: 'BIG-ORDERS', trigger: 'sales_order.submitted' });
  });
});
