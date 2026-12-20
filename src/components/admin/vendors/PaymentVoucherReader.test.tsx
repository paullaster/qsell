// @vitest-environment jsdom
import { cleanup, fireEvent, render, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PaymentVoucherReader } from './PaymentVoucherReader';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
vi.mock('@/server/domains/vendors/payment-actions', () => ({
  removeVoucherDocumentAction: vi.fn(),
  approveVoucherAction: vi.fn(), cancelVoucherAction: vi.fn(), payVoucherAction: vi.fn(), payVoucherThroughMpesaAction: vi.fn(), reverseVoucherAction: vi.fn(), sendBackVoucherAction: vi.fn(),
}));
afterEach(cleanup);

const found = (over: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => ({
  voucher: { id: 'v1', number: 'PV-7', status: 'pending_approval', kind: 'invoices', payeeType: 'vendor', vendorId: 'ven1', currency: 'KES', amount: '1000.00', cashAmount: '950.00', discountAmount: '0.00', withholdingAmount: '50.00', toleranceAmount: '0.00', createdBy: 'u1', needsThree: false, destination: null, chequeNo: null, paymentReference: null, paidOn: null, narration: null, sendBackReason: null, reverseReason: null, cancelReason: null, rate: '1', fxDifference: '0', createdAt: '2026-12-15T07:00:00Z', approvedAt: null, paidAt: null, ...over },
  vendorName: 'Skyshape Limited', methodName: 'Bank transfer', methodKind: 'bank', createdName: 'Wanjiru', approvedName: null, paidName: null, advance: null, payeeLines: [],
  lines: [{ purchaseInvoiceId: 'i1', number: 'PI-1', vendorInvoiceNo: 'INV-88', invoiceTotal: '1000.00', amount: '1000.00' }],
  events: [{ id: 2, event: 'submitted', reason: null, at: '2026-12-15T08:00:00Z', who: 'Wanjiru' }, { id: 1, event: 'created', reason: null, at: '2026-12-15T07:00:00Z', who: 'Wanjiru' }],
  ...extra,
});
const view = (f: ReturnType<typeof found>, over: Record<string, unknown> = {}) => ({ found: f, documents: [], inWorkflow: false, me: 'u2', today: '2026-12-19', can: { create: true, approve: true, release: true, reverse: true }, ...over }) as never;
const show = (f: ReturnType<typeof found>, over: Record<string, unknown> = {}) => render(<PaymentVoucherReader view={view(f, over)} found={f as never} />);

describe('payment voucher page', () => {
  it('leads with the amount, the vendor and where it stands', () => {
    const { getByText, getByRole } = show(found());
    expect(getByText('KES 1,000.00')).toBeTruthy();
    expect(getByText('Skyshape Limited')).toBeTruthy();
    expect(within(getByRole('list', { name: 'Where the payment stands' })).getByText('Prepared')).toBeTruthy();
  });

  it('offers approval to another person, with a reason to send it back', () => {
    const { getByText, queryByText } = show(found());
    expect(getByText('Needs your approval')).toBeTruthy();
    expect(getByText('Approve')).toBeTruthy();
    fireEvent.click(getByText('Send back'));
    expect((getByText('Send it back') as HTMLButtonElement).disabled).toBe(true);
    expect(queryByText('Record the payment')).toBeNull();
  });

  it('prints the voucher, and gives the vendor its advice only once paid', () => {
    const open = show(found());
    expect(open.getByText('Print voucher').getAttribute('href')).toBe('/api/admin/payment-vouchers/v1/print?inline=1');
    expect(open.queryByText('Remittance advice')).toBeNull();
    cleanup();
    const paid = show(found({ status: 'paid', approvedAt: '2026-12-16T08:00:00Z', paidAt: '2026-12-17T09:00:00Z', paidOn: '2026-12-17' }));
    expect(paid.getByText('Remittance advice').getAttribute('href')).toBe('/api/admin/payment-vouchers/v1/print?mode=remittance&inline=1');
  });

  it('a payment to someone who is not a supplier lists its lines and links to no vendor', () => {
    const f = found({ vendorId: null, kind: 'source', payeeType: 'employee' }, { vendorName: 'Wanjiru Kamau', lines: [], payeeLines: [{ id: 'l1', sourceType: 'manual', description: 'Mileage claim', amount: '1500.00', glAccountId: 'a', account: '6100 Travel' }] });
    const { getByText, queryByText, container } = show(f);
    expect(getByText('Employee')).toBeTruthy();
    expect(getByText('Mileage claim')).toBeTruthy();
    expect(getByText(/charged to 6100 Travel/)).toBeTruthy();
    expect(container.querySelector('a[href^="/admin/vendors/ven"]')).toBeNull();
    expect(queryByText(/payment on account/)).toBeNull();
  });

  it('does not let the writer approve their own', () => {
    const { getByText, queryByText } = show(found(), { me: 'u1' });
    expect(getByText(/You prepared this payment/)).toBeTruthy();
    expect(queryByText('Approve')).toBeNull();
  });

  it('an approved voucher asks for the reference and the date', () => {
    const { getByLabelText, getByText } = show(found({ status: 'approved', approvedAt: '2026-12-16T08:00:00Z' }, {}));
    expect(getByText('Ready to pay')).toBeTruthy();
    const record = getByText('Record the payment', { selector: 'button' }) as HTMLButtonElement;
    expect(record.disabled).toBe(true);
    fireEvent.change(getByLabelText('Payment reference'), { target: { value: 'RTGS-1' } });
    expect(record.disabled).toBe(false);
  });

  it('a mobile money voucher is paid from the screen', () => {
    const { getByText } = show(found({ status: 'approved', approvedAt: '2026-12-16T08:00:00Z' }, { methodKind: 'mobile_money' }));
    expect(getByText('Pay KES 950.00 through M-Pesa')).toBeTruthy();
  });

  it('a person without the right sees the state and no buttons', () => {
    const { queryByText, getByText } = show(found(), { can: { create: false, approve: false, release: false, reverse: false } });
    expect(getByText(/Someone allowed to approve/)).toBeTruthy();
    expect(queryByText('Approve')).toBeNull();
    expect(queryByText('Cancel this voucher')).toBeNull();
  });

  it('a paid voucher can be reversed only by someone allowed, and with a reason', () => {
    const f = found({ status: 'paid', approvedAt: '2026-12-16T08:00:00Z', paidAt: '2026-12-17T09:00:00Z', paidOn: '2026-12-17', paymentReference: 'RTGS-1' });
    const { getByText, queryByText, rerender } = render(<PaymentVoucherReader view={view(f)} found={f as never} />);
    expect(getByText(/reference RTGS-1/)).toBeTruthy();
    fireEvent.click(getByText('Reverse this payment'));
    expect((getByText('Reverse the payment') as HTMLButtonElement).disabled).toBe(true);
    rerender(<PaymentVoucherReader view={view(f, { can: { create: true, approve: true, release: true, reverse: false } })} found={f as never} />);
    expect(queryByText('Reverse this payment')).toBeNull();
  });

  it('the history can be read either way round', () => {
    const { getAllByRole, getByText } = show(found());
    const history = () => getAllByRole('list').filter((l) => l.tagName === 'OL').at(-1);
    const names = () => within(history() ?? document.body).getAllByRole('listitem').map((li) => li.textContent);
    expect(names()[0]).toContain('Sent for approval');
    fireEvent.click(getByText('Newest first'));
    expect(names()[0]).toContain('Prepared');
  });
});
