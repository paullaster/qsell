// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { Suspense } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PaymentVoucherClient } from './PaymentVoucherClient';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock('@/server/domains/vendors/payment-actions', () => ({ paymentAction: vi.fn(), paymentCandidatesAction: vi.fn(), saveVoucherAction: vi.fn(), submitVoucherAction: vi.fn(), cancelVoucherAction: vi.fn(), savePayeeVoucherAction: vi.fn(), removeVoucherDocumentAction: vi.fn() }));
vi.mock('@/components/ui/autocomplete/ChoicePicker', () => ({ ChoicePicker: ({ label }: { label: string }) => <div>{label}</div> }));
afterEach(cleanup);

const done = <T,>(value: T): Promise<T> => Object.assign(Promise.resolve(value), { status: 'fulfilled' as const, value });
const prefill = { advanceId: 'a1', vendorId: 'ven1', vendorName: 'Skyshape Limited', number: 'ADV-2026-00001', amount: '500000.00', currency: 'KES', reason: 'A deposit to hold the stock', orderNumber: 'PO-2026-00021' };
const show = async (advancePrefill: typeof prefill | null) => {
  const view = { found: null, prefill: null, advancePrefill, candidates: { items: [], advances: [] }, documents: [], threshold: '100000', inWorkflow: false, me: 'u1', today: '2026-12-20', can: { create: true, approve: true, release: true, reverse: true, apply: true, onAccount: true, overrideDuplicate: false } };
  const v = render(<Suspense fallback="loading"><PaymentVoucherClient viewPromise={done({ ok: true, data: view }) as never} /></Suspense>);
  await v.findByRole('heading', { name: 'New payment' });
  return v;
};

describe('a new payment started from an advance', () => {
  it('says which advance it pays, to whom and for how much, and asks only how it will be paid', async () => {
    const v = await show(prefill);
    expect(v.getByText('Paying advance ADV-2026-00001')).toBeTruthy();
    expect(v.getByText('KES 500,000.00')).toBeTruthy();
    expect(v.getAllByText(/Skyshape Limited/).length).toBeGreaterThan(0);
    expect(v.getByText(/on order PO-2026-00021/)).toBeTruthy();
    expect(v.getByRole('link', { name: 'Open the advance' }).getAttribute('href')).toBe('/admin/finance/advances/a1');
    expect(v.getByText('How it will be paid')).toBeTruthy();
    // What is settled by the advance cannot be changed here.
    expect(v.queryByText('Vendor')).toBeNull();
    expect(v.queryByText('Who is paid')).toBeNull();
    expect(v.queryByRole('button', { name: 'Payment of invoices' })).toBeNull();
    expect(v.queryByRole('button', { name: 'Payment on account' })).toBeNull();
  });

  it('still says what it pays when the advance was written before advances had numbers', async () => {
    const v = await show({ ...prefill, number: null as never });
    expect(v.getByText('Paying the advance')).toBeTruthy();
  });

  it('shows the advance a saved draft pays, and its amount, not an empty list', async () => {
    const found = { voucher: { id: 'v1', status: 'draft', kind: 'advance', payeeType: 'vendor', vendorId: 'ven1', currency: 'KES', amount: '500000.00', advanceId: 'a1', methodId: 'm1', narration: '', createdBy: 'u1', updatedAt: '2026-12-20T10:00:00Z', sendBackReason: null }, vendorName: 'Skyshape Limited', methodName: 'Bank transfer', methodKind: 'bank_transfer', advance: { id: 'a1', number: 'ADV-2026-00001', orderNumber: 'PO-2026-00021', amount: '500000.00', reason: 'A deposit', }, lines: [], payeeLines: [], events: [], payee: { type: 'vendor', ref: null, name: null } };
    const view = { found, prefill: null, advancePrefill: null, candidates: { items: [], advances: [] }, documents: [], threshold: '100000', inWorkflow: false, me: 'u1', today: '2026-12-20', can: { create: true, approve: true, release: true, reverse: true, apply: true, onAccount: true, overrideDuplicate: false } };
    const v = render(<Suspense fallback="loading"><PaymentVoucherClient viewPromise={done({ ok: true, data: view }) as never} /></Suspense>);
    expect(await v.findByText('Paying advance ADV-2026-00001')).toBeTruthy();
    expect(v.getByText('KES 500,000.00')).toBeTruthy();
    expect(v.getByText('Total to pay:').textContent).toContain('500000.00');
    expect(v.queryByText(/has no approved advance payment/)).toBeNull();
  });

  it('is the full form when it is not started from an advance', async () => {
    const v = await show(null);
    expect(v.getByText('Who is paid')).toBeTruthy();
    expect(v.getByText('Vendor')).toBeTruthy();
    expect(v.getByRole('button', { name: 'Payment of invoices' })).toBeTruthy();
  });
});
