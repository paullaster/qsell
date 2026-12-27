// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { OrderReturnPanel } from './OrderReturnPanel';

const form = vi.fn();
const start = vi.fn();
vi.mock('@/server/domains/returns/return-request-actions', () => ({
  returnFormForOrderAction: (...a: unknown[]) => form(...a) as unknown,
  startReturnAction: (...a: unknown[]) => start(...a) as unknown,
}));
vi.mock('@/components/ui/autocomplete/ChoicePicker', () => ({
  ChoicePicker: (props: {
    label: string;
    choice: { label: string } | null;
    onChoice: (c: { id: string; label: string }) => void;
  }) => (
    <button
      type="button"
      aria-label={props.label}
      onClick={() => props.onChoice({ id: 'changed_mind', label: 'I changed my mind' })}
    >
      {props.choice?.label ?? 'Choose'}
    </button>
  ),
}));

const lines = [
  { productId: 'p1', description: 'Unga 2kg', remaining: 6, unitPrice: 100, unit: 'PCS' },
];
const eligible = { ok: true, data: { eligible: true, why: null, lines, requests: [] } };

beforeEach(() => {
  form.mockReset();
  start.mockReset();
});
afterEach(cleanup);

describe('Return goods on an order', () => {
  it('offers only what can come back, with its unit in a column of its own', async () => {
    form.mockResolvedValue(eligible);
    render(<OrderReturnPanel orderId="o1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Return goods' }));
    expect(screen.getByText('Unga 2kg')).toBeTruthy();
    expect(screen.getByRole('columnheader', { name: 'Unit' })).toBeTruthy();
    expect(screen.getByText('PCS')).toBeTruthy();
    expect(screen.getByLabelText('Unga 2kg: how many come back').getAttribute('max')).toBe('6');
  });

  it('cannot be sent without a quantity and a reason, and refuses more than can come back', async () => {
    form.mockResolvedValue(eligible);
    render(<OrderReturnPanel orderId="o1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Return goods' }));
    const send = screen.getByRole<HTMLButtonElement>('button', { name: 'Accept the return' });
    expect(send.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Unga 2kg: how many come back'), {
      target: { value: '9' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Reason' }));
    expect(screen.getByRole('alert').textContent).toMatch(/at most 6/);
    expect(send.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Unga 2kg: how many come back'), {
      target: { value: '2' },
    });
    expect(send.disabled).toBe(false);
  });

  it('sends what was chosen and says the credit note was issued', async () => {
    form.mockResolvedValue(eligible);
    start.mockResolvedValue({
      ok: true,
      data: { id: 'r1', status: 'issued', creditNoteNo: 'CN-1', message: null },
    });
    render(<OrderReturnPanel orderId="o1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Return goods' }));
    fireEvent.change(screen.getByLabelText('Unga 2kg: how many come back'), {
      target: { value: '2' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Reason' }));
    fireEvent.click(screen.getByRole('button', { name: 'Accept the return' }));
    await waitFor(() => expect(screen.getByRole('status').textContent).toMatch(/CN-1/));
    expect(start).toHaveBeenCalledWith({
      orderId: 'o1',
      lines: [{ productId: 'p1', quantity: 2 }],
      reason: 'changed_mind',
      note: '',
    });
  });

  it('says it is waiting when a workflow holds the credit note', async () => {
    form.mockResolvedValue(eligible);
    start.mockResolvedValue({
      ok: true,
      data: {
        id: 'r1',
        status: 'pending_approval',
        creditNoteNo: null,
        message: 'Sent for approval.',
      },
    });
    render(<OrderReturnPanel orderId="o1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Return goods' }));
    fireEvent.change(screen.getByLabelText('Unga 2kg: how many come back'), {
      target: { value: '1' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Reason' }));
    fireEvent.click(screen.getByRole('button', { name: 'Accept the return' }));
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Sent for approval.'));
  });

  it('says the credit follows the count when the goods are asked for first', async () => {
    form.mockResolvedValue(eligible);
    start.mockResolvedValue({
      ok: true,
      data: {
        id: 'r1',
        status: 'awaiting_goods',
        creditNoteNo: null,
        message:
          'Accepted. The credit note is issued once the goods are counted back in (return RET-1).',
      },
    });
    render(<OrderReturnPanel orderId="o1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Return goods' }));
    fireEvent.change(screen.getByLabelText('Unga 2kg: how many come back'), {
      target: { value: '1' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Reason' }));
    fireEvent.click(screen.getByRole('button', { name: 'Accept the return' }));
    await waitFor(() =>
      expect(screen.getByRole('status').textContent).toMatch(/once the goods are counted back in/),
    );
  });

  it('shows a refusal from the server as an alert', async () => {
    form.mockResolvedValue(eligible);
    start.mockResolvedValue({ ok: false, error: 'You can send back at most 6 of an item.' });
    render(<OrderReturnPanel orderId="o1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Return goods' }));
    fireEvent.change(screen.getByLabelText('Unga 2kg: how many come back'), {
      target: { value: '1' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Reason' }));
    fireEvent.click(screen.getByRole('button', { name: 'Accept the return' }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/at most 6/));
  });

  it('says why nothing can be returned, and offers no button, when nothing has left the store', async () => {
    form.mockResolvedValue({
      ok: true,
      data: {
        eligible: false,
        why: 'Nothing on this order has left the store yet. Cancel the order instead.',
        lines: [],
        requests: [],
      },
    });
    render(<OrderReturnPanel orderId="o1" />);
    expect(await screen.findByText(/Cancel the order instead/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Return goods' })).toBeNull();
  });

  it('lists earlier returns with where each stands', async () => {
    form.mockResolvedValue({
      ok: true,
      data: {
        eligible: false,
        why: 'A return on this order is waiting for approval.',
        lines,
        requests: [
          {
            id: 'r1',
            status: 'awaiting_approval',
            creditNoteNo: null,
            lines: [{ productId: 'p1', description: 'Unga 2kg', quantity: 2, unit: 'PCS' }],
          },
        ],
      },
    });
    render(<OrderReturnPanel orderId="o1" />);
    expect(await screen.findByText('Accepted, waiting for approval')).toBeTruthy();
    expect(screen.getByText(/2 PCS Unga 2kg/)).toBeTruthy();
  });

  it('is not shown to someone who may not credit orders', async () => {
    form.mockResolvedValue({ ok: false, error: 'No' });
    const { container } = render(<OrderReturnPanel orderId="o1" />);
    await waitFor(() => expect(form).toHaveBeenCalled());
    expect(container.textContent).toBe('');
  });
});
