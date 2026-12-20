// @vitest-environment jsdom
import { cleanup, fireEvent, render, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AdvancePaymentCard } from './AdvancePaymentCard';

vi.mock('@/server/domains/vendors/po-actions', () => ({
  approveAdvanceAction: vi.fn(), cancelAdvanceAction: vi.fn(), createAdvanceAction: vi.fn(), rejectAdvanceAction: vi.fn(), submitAdvanceAction: vi.fn(),
}));
afterEach(cleanup);

const advance = (over: Record<string, unknown> = {}) => ({
  id: 'a1', status: 'pending_approval', amount: '500000.00', currency: 'KES', dueDate: '2026-12-19', reason: 'A deposit to hold the stock', mine: false, inWorkflow: false, decisionNote: null,
  createdAt: '2026-12-15T07:00:00Z', approvedAt: null, paidAt: null, writtenBy: 'Wanjiru', approvedBy: null, payTo: null, voucher: null, used: '0.00', ...over,
});
const view = (advances: unknown[], can: Record<string, boolean> = {}) =>
  ({ id: 'po1', totals: { total: '1595000.00' }, form: { currency: 'KES', expectedDate: '2026-12-30' }, advances, can: { advanceCreate: true, advanceApprove: true, ...can } }) as never;
const props = { today: '2026-12-20', busy: false, act: vi.fn(() => Promise.resolve(true)) };

describe('advance payment card', () => {
  it('shows the amount, its share of the order and where it stands', () => {
    const { getByText, getByRole } = render(<AdvancePaymentCard {...props} view={view([advance()])} />);
    expect(getByText('KES 500,000.00')).toBeTruthy();
    expect(getByText(/31% of the order/)).toBeTruthy();
    expect(getByText('Overdue')).toBeTruthy();
    expect(within(getByRole('list', { name: 'Where the advance payment stands' })).getByText('Waiting for approval')).toBeTruthy();
  });

  it('lets another person approve, but not the writer', () => {
    const other = render(<AdvancePaymentCard {...props} view={view([advance()])} />);
    expect(other.getByText('Approve the advance')).toBeTruthy();
    cleanup();
    const own = render(<AdvancePaymentCard {...props} view={view([advance({ mine: true })])} />);
    expect(own.queryByText('Approve the advance')).toBeNull();
    expect(own.getByText(/another person approves it/)).toBeTruthy();
  });

  it('cancelling asks for a reason and never fills one in', () => {
    const act = vi.fn(() => Promise.resolve(true));
    const { getByText, getByLabelText } = render(<AdvancePaymentCard {...props} act={act} view={view([advance()])} />);
    fireEvent.click(getByText('Cancel it'));
    const confirm = getByText('Cancel the advance') as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.change(getByLabelText('Why is it cancelled?'), { target: { value: 'The vendor delivered early' } });
    expect(confirm.disabled).toBe(false);
  });

  it('an approved advance goes on to a payment voucher for it', () => {
    const { getByText } = render(<AdvancePaymentCard {...props} view={view([advance({ status: 'approved', approvedAt: '2026-12-16T08:00:00Z', approvedBy: 'Otieno' })])} />);
    expect(getByText('Pay with a voucher').getAttribute('href')).toBe('/admin/vendors/payments/new?advance=a1');
  });

  it('a paid advance shows how much is used and left', () => {
    const { getByText, getByRole } = render(<AdvancePaymentCard {...props} view={view([advance({ status: 'paid', used: '125000.00', voucher: { id: 'v1', number: 'PV-1', paidOn: '2026-12-18' } })])} />);
    expect(getByText(/KES 125,000.00 used/)).toBeTruthy();
    expect(getByText(/KES 375,000.00 left/)).toBeTruthy();
    expect(getByRole('progressbar').getAttribute('aria-valuenow')).toBe('25');
    expect(getByText('PV-1').getAttribute('href')).toBe('/admin/vendors/payments/v1');
  });

  it('with none yet, offers the ask with amounts to tap', () => {
    const { getByText, getByLabelText } = render(<AdvancePaymentCard {...props} view={view([])} />);
    fireEvent.click(getByText('50%'));
    expect((getByLabelText(/Amount/) as HTMLInputElement).value).toBe('797500.00');
  });

  it('says so, and offers nothing, to someone who cannot ask', () => {
    const { getByText, queryByText } = render(<AdvancePaymentCard {...props} view={view([], { advanceCreate: false })} />);
    expect(getByText(/has not been asked for/)).toBeTruthy();
    expect(queryByText('Write the advance payment')).toBeNull();
  });
});
