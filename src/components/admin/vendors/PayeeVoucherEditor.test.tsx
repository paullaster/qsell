// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PayeeVoucherEditor } from './PayeeVoucherEditor';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock('@/server/domains/vendors/payment-actions', () => ({ savePayeeVoucherAction: vi.fn(), submitVoucherAction: vi.fn() }));
vi.mock('@/components/ui/autocomplete/ChoicePicker', () => ({
  ChoicePicker: ({ label, onChoice }: { label: string; onChoice: (c: { id: string; label: string }) => void }) => <button type="button" onClick={() => onChoice({ id: `${label}-id`, label: `${label} choice` })}>{label}</button>,
}));
afterEach(cleanup);

const view = { found: null, thresholdCents: 10_000_000 } as never;

describe('payment to a payee', () => {
  it('cannot be sent until who, how and every line are filled in', () => {
    const { getByText, getByLabelText } = render(<PayeeVoucherEditor view={view} type="employee" />);
    const send = getByText('Send for approval') as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    fireEvent.change(getByLabelText(/Paid to/), { target: { value: 'Wanjiru Kamau' } });
    fireEvent.click(getByText('How it will be paid'));
    fireEvent.change(getByLabelText(/Line 1: what it is for/), { target: { value: 'Mileage claim' } });
    fireEvent.click(getByText('Charged to'));
    expect(send.disabled).toBe(true);
    fireEvent.change(getByLabelText('Amount'), { target: { value: '1500' } });
    expect(send.disabled).toBe(false);
  });

  it('adds and removes lines, and keeps one', () => {
    const { getByText, getAllByLabelText, getByLabelText } = render(<PayeeVoucherEditor view={view} type="authority" />);
    expect((getByLabelText('Remove line 1') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(getByText('Add a line'));
    expect(getAllByLabelText(/Line \d: what it is for/)).toHaveLength(2);
    fireEvent.click(getByLabelText('Remove line 2'));
    expect(getAllByLabelText(/Line \d: what it is for/)).toHaveLength(1);
  });

  it('adds up the lines and warns when a third person is needed', () => {
    const { getByLabelText, getByText } = render(<PayeeVoucherEditor view={{ found: null, thresholdCents: 100_000 } as never} type="other" />);
    fireEvent.change(getByLabelText('Amount'), { target: { value: '1500.50' } });
    expect(getByText('1,500.50')).toBeTruthy();
    expect(getByText(/third person/)).toBeTruthy();
  });
});
