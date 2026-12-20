// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { Suspense } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PettyVoucherClient } from './PettyVoucherClient';

vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }) }));
vi.mock('@/server/domains/petty-cash/actions', () => ({
  pettyVoucherAction: vi.fn(), savePettyVoucherAction: vi.fn(), sendPettyVoucherAction: vi.fn(), approvePettyVoucherAction: vi.fn(), sendBackPettyVoucherAction: vi.fn(), payPettyVoucherAction: vi.fn(), reversePettyVoucherAction: vi.fn(), cancelPettyVoucherAction: vi.fn(), addPettyReceiptAction: vi.fn(),
}));
vi.mock('@/components/ui/autocomplete/ChoicePicker', () => ({ ChoicePicker: ({ label }: { label: string }) => <div>{label}</div> }));
afterEach(cleanup);

const done = <T,>(value: T): Promise<T> => Object.assign(Promise.resolve(value), { status: 'fulfilled' as const, value });

describe('a new cash-out that did not start from a float', () => {
  const show = () => render(<Suspense fallback="loading"><PettyVoucherClient viewPromise={done({ ok: true, data: { found: null, float: null, can: { create: true }, me: 'u1' } }) as never} /></Suspense>);

  it('draws the whole form, with the float first and the rest waiting', async () => {
    const v = show();
    expect(await v.findByRole('form', { name: 'Petty cash voucher' })).toBeTruthy();
    expect(v.getByText('Float the cash is paid out of')).toBeTruthy();
    for (const label of ['Who is paid', 'Amount', 'What it is for', 'Number on the receipt', 'Booked to the expense']) expect((v.getByLabelText(label) as HTMLInputElement).disabled).toBe(true);
    expect((v.getByText('Save as a draft') as HTMLButtonElement).disabled).toBe(true);
    expect((v.getByText('Send for approval') as HTMLButtonElement).disabled).toBe(true);
  });
});
