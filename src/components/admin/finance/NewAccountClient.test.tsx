// @vitest-environment jsdom
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NewAccountClient } from './NewAccountClient';

const back = vi.fn();
const replace = vi.fn();
const refresh = vi.fn();
const create = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ back, replace, refresh, push: vi.fn() }) }));
vi.mock('@/server/domains/finance/actions', () => ({ createAccountAction: (...a: unknown[]) => create(...a) as unknown }));
vi.mock('@/components/ui/autocomplete/ChoicePicker', () => ({ ChoicePicker: ({ label, source }: { label: string; source: string }) => <input aria-label={label} data-source={source} readOnly /> }));
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe('a new account', () => {
  it('picks the currency from the company currencies, never types it', () => {
    const view = render(<NewAccountClient variant="page" />);
    expect(view.getByLabelText('Currency').getAttribute('data-source')).toBe('gl-account-currencies');
    expect(view.queryByLabelText(/"any", or one code/)).toBeNull();
  });

  it('saves, then goes back to the list over which it was opened', async () => {
    create.mockResolvedValue({ ok: true, data: { id: 'a1' } });
    const view = render(<NewAccountClient variant="modal" />);
    fireEvent.change(view.getByLabelText('Account number'), { target: { value: '5999' } });
    fireEvent.change(view.getByLabelText('Name'), { target: { value: 'Bank charges' } });
    fireEvent.click(view.getByRole('button', { name: 'Save account' }));
    await waitFor(() => expect(create).toHaveBeenCalledWith(expect.objectContaining({ no: '5999', name: 'Bank charges', currencyPolicy: 'ANY' })));
    await waitFor(() => expect(back).toHaveBeenCalled());
    expect(refresh).toHaveBeenCalled();
  });

  it('keeps the form open and says why when the server refuses', async () => {
    create.mockResolvedValue({ ok: false, error: 'That number is already used.' });
    const view = render(<NewAccountClient variant="page" />);
    fireEvent.change(view.getByLabelText('Account number'), { target: { value: '1000' } });
    fireEvent.change(view.getByLabelText('Name'), { target: { value: 'Twice' } });
    fireEvent.click(view.getByRole('button', { name: 'Save account' }));
    expect((await view.findByRole('alert')).textContent).toContain('already used');
    expect(replace).not.toHaveBeenCalled();
  });
});
