// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { myReturnFormAction, requestReturnAction, withdrawReturnRequestAction } from '@/server/domains/customers/actions';
import { ReturnRequestPanel } from './ReturnRequestPanel';

vi.mock('@/server/domains/customers/actions', () => ({ myReturnFormAction: vi.fn(), requestReturnAction: vi.fn(), withdrawReturnRequestAction: vi.fn() }));

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

const lines = [{ productId: 'p1', description: 'Solar lamp', remaining: 3, unitPrice: 500, unit: 'PCS' }];
const form = (over: Record<string, unknown> = {}) => ({ ok: true as const, data: { eligible: true, why: null, lines, requests: [], ...over } });

describe('asking to send goods back, on the shopper\'s own order', () => {
  it('shows nothing when the order has nothing to return and no requests', async () => {
    vi.mocked(myReturnFormAction).mockResolvedValue({ ok: true, data: { eligible: false, why: 'x', lines: [], requests: [] } });
    const { container } = render(<ReturnRequestPanel orderId="o1" />);
    await waitFor(() => expect(myReturnFormAction).toHaveBeenCalled());
    expect(container.textContent).toBe('');
  });

  it('sends what was chosen and the reason, and says the request went', async () => {
    vi.mocked(myReturnFormAction).mockResolvedValue(form());
    vi.mocked(requestReturnAction).mockResolvedValue({ ok: true, data: { id: 'r1' } });
    render(<ReturnRequestPanel orderId="o1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Send something back' }));
    const send = screen.getByRole('button', { name: 'Send the request' });
    expect(send).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Quantity of Solar lamp'), { target: { value: '2' } });
    fireEvent.click(screen.getByLabelText('It arrived damaged'));
    expect(send).toBeEnabled();
    fireEvent.click(send);
    await waitFor(() => expect(requestReturnAction).toHaveBeenCalledWith({ orderId: 'o1', lines: [{ productId: 'p1', quantity: 2 }], reason: 'damaged', note: '' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Your request has been sent');
  });

  it('says what the server refused', async () => {
    vi.mocked(myReturnFormAction).mockResolvedValue(form());
    vi.mocked(requestReturnAction).mockResolvedValue({ ok: false, error: 'You can send back at most 3 of an item.' });
    render(<ReturnRequestPanel orderId="o1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Send something back' }));
    fireEvent.change(screen.getByLabelText('Quantity of Solar lamp'), { target: { value: '9' } });
    fireEvent.click(screen.getByLabelText('I changed my mind'));
    fireEvent.click(screen.getByRole('button', { name: 'Send the request' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('at most 3');
  });

  it('shows a waiting request that can be withdrawn, and the shop\'s words on a declined one', async () => {
    vi.mocked(myReturnFormAction).mockResolvedValue(form({
      eligible: false,
      why: 'Your request is with the shop. You can withdraw it below.',
      requests: [
        { id: 'r1', status: 'requested', lines: [{ productId: 'p1', description: 'Solar lamp', quantity: 2 }], decisionNote: null },
        { id: 'r0', status: 'declined', lines: [{ productId: 'p1', description: 'Solar lamp', quantity: 1 }], decisionNote: 'Past the return window' },
      ],
    }));
    vi.mocked(withdrawReturnRequestAction).mockResolvedValue({ ok: true, data: null });
    render(<ReturnRequestPanel orderId="o1" />);
    expect(await screen.findByText('The shop says: Past the return window')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Withdraw the request' }));
    await waitFor(() => expect(withdrawReturnRequestAction).toHaveBeenCalledWith('o1', 'r1'));
  });
});
