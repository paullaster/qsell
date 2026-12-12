/** Why a person who is not staff may not be given the tax invoice of this order yet, in words; null when they may. */
export function taxInvoiceRefusal(order: { status: string; paymentStatus: string; paymentMethod: string }): string | null {
  if (order.status === 'cancelled' || order.status === 'failed') return 'This order was not completed, so it has no tax invoice.';
  if (order.paymentMethod === 'on_account' || order.paymentMethod === 'pay_on_delivery') return null;
  if (['paid', 'reconciled', 'partially_paid', 'partially_refunded', 'refunded'].includes(order.paymentStatus)) return null;
  return 'The tax invoice is available once the order is paid.';
}

const AWAITING_APPROVAL = ['pending', 'rejected', 'draft'];

export interface ConfirmationFacts {
  status: string;
  approvalStatus?: string | null;
  paymentStatus: string;
  paymentMethod: string;
  salesModule?: string | null;
}

/**
 * Why this order has no tax invoice yet, in words; null once the sale is confirmed. This binds everyone and every channel, staff
 * and system alike: a tax invoice is a fiscal document and is never made for a sale that has not happened.
 *
 * A sale a person entered (sales order, credit sale, sales invoice, counter sale) is confirmed once it is placed and, where the
 * company asks, approved. A web shop order is confirmed when it is paid, or when it is on account or to be paid on delivery.
 * A cancelled or failed order never gets a new tax invoice, but one already issued stays readable (`issued`).
 */
export function confirmationRefusal(order: ConfirmationFacts, issued = false): string | null {
  if (AWAITING_APPROVAL.includes(order.approvalStatus ?? 'none')) return 'A tax invoice cannot be issued while this order is waiting for approval.';
  if (!issued && (order.status === 'cancelled' || order.status === 'failed')) return 'A tax invoice cannot be issued for an order that was cancelled or did not go through.';
  const shop = (order.salesModule ?? 'ecommerce') === 'ecommerce';
  if (shop && !issued && taxInvoiceRefusal(order) !== null) return 'A tax invoice cannot be issued before the order is confirmed. A shop order is confirmed when it is paid, or when it is on account or to be paid on delivery.';
  return null;
}
