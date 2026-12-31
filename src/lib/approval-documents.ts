/** Where a document that went for approval is opened, for the kinds that have a screen of their own; nothing for the rest. */
export function approvalDocumentHref(kind: string, id: string): string | null {
  switch (kind) {
    case 'purchase_requisition':
      return `/admin/vendors/requisitions/${id}`;
    case 'vendor_contract':
      return `/admin/vendors/contracts/${id}`;
    case 'vendor_po':
      return `/admin/vendors/orders/${id}`;
    case 'sales_order':
      return `/admin/orders/view/${id}`;
    default:
      return null;
  }
}
