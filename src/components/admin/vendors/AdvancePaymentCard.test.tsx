// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AdvancePaymentCard } from './AdvancePaymentCard';

vi.mock('@/components/ui/useMediaQuery', () => ({ useMediaQuery: () => true }));
afterEach(cleanup);

const advance = (over: Record<string, unknown> = {}) => ({ id: 'a1', number: 'ADV-2026-00001', status: 'pending_approval', amount: '500000.00', currency: 'KES', used: '0.00', ...over });
const view = (advances: unknown[], can: Record<string, boolean> = {}) => ({ id: 'po1', advances, can: { advanceCreate: true, ...can } }) as never;

describe('the advances of an order', () => {
  it('lists each advance with its number and amount, linking to it', () => {
    const { getByText, getByRole } = render(<AdvancePaymentCard view={view([advance()])} />);
    expect(getByRole('link', { name: 'ADV-2026-00001' }).getAttribute('href')).toBe('/admin/finance/advances/a1');
    expect(getByText('KES 500,000.00')).toBeTruthy();
    expect(getByText('Waiting for approval')).toBeTruthy();
  });

  it('starts a new advance from the order, over this screen', () => {
    const { getByText } = render(<AdvancePaymentCard view={view([])} />);
    expect(getByText('New advance').getAttribute('href')).toBe('/admin/finance/advances/new?source=purchase_order:po1');
  });

  it('offers no new advance while one is live, or to a person who may not write one', () => {
    expect(render(<AdvancePaymentCard view={view([advance()])} />).queryByText('New advance')).toBeNull();
    cleanup();
    expect(render(<AdvancePaymentCard view={view([], { advanceCreate: false })} />).container.textContent).toBe('');
  });

  it('offers a new advance again once the earlier one ended', () => {
    const { getByText } = render(<AdvancePaymentCard view={view([advance({ status: 'cancelled' })])} />);
    expect(getByText('New advance')).toBeTruthy();
  });

  it('shows what has been used once the advance is paid', () => {
    const { getByText } = render(<AdvancePaymentCard view={view([advance({ status: 'paid', used: '100000.00' })])} />);
    expect(getByText('100,000.00')).toBeTruthy();
    expect(getByText('Part used')).toBeTruthy();
  });
});
