// @vitest-environment jsdom
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { Suspense } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PaymentAccountsClient } from './PaymentAccountsClient';

const save = vi.fn(() => Promise.resolve({ ok: true, data: null }));
vi.mock('@/server/domains/vendors/payment-terms-actions', () => ({ savePaymentAccountsAction: (...a: unknown[]) => (save as (...x: unknown[]) => unknown)(...a) }));
vi.mock('@/components/ui/autocomplete/ChoicePicker', () => ({ ChoicePicker: ({ label, choice }: { label: string; choice: { label: string } | null }) => <div aria-label={label}>{choice?.label}</div> }));
afterEach(cleanup);

const done = <T,>(value: T): Promise<T> => Object.assign(Promise.resolve(value), { status: 'fulfilled' as const, value });
const acc = { groupName: 'Trade vendors', payables: { id: 'a1', label: '2110 Trade creditors' }, prepayments: null, paymentDiscount: null, paymentTolerance: null, withholdingPayable: null, toleranceAmount: '0.00' };

describe('vendor payment accounts', () => {
  it('shows the accounts and saves the tolerance', async () => {
    const view = render(<Suspense fallback="loading"><PaymentAccountsClient initialPromise={done({ ok: true, data: acc } as never)} /></Suspense>);
    expect(await view.findByRole('heading', { name: 'Vendor payment accounts' })).toBeTruthy();
    expect(view.getByLabelText('What we owe vendors (payables)').textContent).toContain('2110 Trade creditors');
    fireEvent.change(view.getByLabelText('Largest leftover that may be closed as tolerance'), { target: { value: '50' } });
    fireEvent.click(view.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(save).toHaveBeenCalledWith(expect.objectContaining({ toleranceAmount: '50', payables: 'a1' })));
    expect(await view.findByText('Saved.')).toBeTruthy();
  });
});
