// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { VoucherDocuments, type VoucherDocument } from './VoucherDocuments';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock('@/server/domains/vendors/payment-actions', () => ({ removeVoucherDocumentAction: vi.fn() }));
afterEach(cleanup);

const doc = (over: Partial<VoucherDocument> = {}): VoucherDocument => ({ id: 'd1', fileName: 'invoice.jpg', note: 'Invoice copy', by: 'Wanjiru', mine: true, at: '2026-12-15T07:00:00Z', url: 'https://files.example/invoice.jpg', ...over });

describe('supporting documents', () => {
  it('says so when there are none, and offers the form to someone who may add', () => {
    const { getByText, getByLabelText } = render(<VoucherDocuments voucherId="v1" documents={[]} canAdd canRemove />);
    expect(getByText(/Nothing is kept with this voucher yet/)).toBeTruthy();
    expect((getByText('Add document') as HTMLButtonElement).disabled).toBe(true);
    expect(getByLabelText('Photo or scan')).toBeTruthy();
  });

  it('lists each document with who added it, linking to the file', () => {
    const { getByText } = render(<VoucherDocuments voucherId="v1" documents={[doc()]} canAdd={false} canRemove={false} />);
    expect(getByText('invoice.jpg').getAttribute('href')).toBe('https://files.example/invoice.jpg');
    expect(getByText('Invoice copy')).toBeTruthy();
  });

  it('shows no form and no remove button to someone who may not', () => {
    const { queryByText, queryByLabelText } = render(<VoucherDocuments voucherId="v1" documents={[doc()]} canAdd={false} canRemove={false} />);
    expect(queryByLabelText('Photo or scan')).toBeNull();
    expect(queryByText('Take off')).toBeNull();
  });

  it('lets only the person who added a document take it off, after asking once', () => {
    const { getByText, queryByText, rerender } = render(<VoucherDocuments voucherId="v1" documents={[doc()]} canAdd canRemove />);
    fireEvent.click(getByText('Take off'));
    expect(getByText('Yes, take it off')).toBeTruthy();
    rerender(<VoucherDocuments voucherId="v1" documents={[doc({ mine: false })]} canAdd canRemove />);
    expect(queryByText('Take off')).toBeNull();
  });
});
