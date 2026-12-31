import { describe, expect, it } from 'vitest';
import { approvalDocumentHref } from './approval-documents';

describe('approvalDocumentHref', () => {
  it('opens the kinds that have a screen', () => {
    expect(approvalDocumentHref('purchase_requisition', 'a1')).toBe('/admin/vendors/requisitions/a1');
    expect(approvalDocumentHref('vendor_contract', 'a1')).toBe('/admin/vendors/contracts/a1');
    expect(approvalDocumentHref('vendor_po', 'a1')).toBe('/admin/vendors/orders/a1');
    expect(approvalDocumentHref('sales_order', 'a1')).toBe('/admin/orders/view/a1');
  });
  it('gives nothing for a kind with no screen', () => {
    expect(approvalDocumentHref('shift_close', 'a1')).toBeNull();
  });
});
