/**
 * The views and orders of the vendor portal's lists. Anything that arrives from the browser (a view, an order) is read here and anything
 * unexpected falls back to the default, so a made-up value can never reach a query.
 */
export const RFQ_VIEWS = [
  { id: 'answer', label: 'To answer' },
  { id: 'submitted', label: 'Submitted' },
  { id: 'awarded', label: 'Awarded to you' },
  { id: 'closed', label: 'Closed' },
  { id: 'all', label: 'All' },
] as const;
export type RfqView = (typeof RFQ_VIEWS)[number]['id'];

export const RFQ_SORTS = [
  { id: 'newest', label: 'Newest first' },
  { id: 'closing', label: 'Closing soonest' },
] as const;
export type RfqSort = (typeof RFQ_SORTS)[number]['id'];

export const readRfqView = (v: unknown): RfqView => RFQ_VIEWS.find((x) => x.id === v)?.id ?? 'answer';
export const readRfqSort = (v: unknown): RfqSort => RFQ_SORTS.find((x) => x.id === v)?.id ?? 'newest';

export const ORDER_VIEWS = [
  { id: 'confirm', label: 'To confirm' },
  { id: 'open', label: 'Open' },
  { id: 'all', label: 'All' },
] as const;
export type OrderView = (typeof ORDER_VIEWS)[number]['id'];
export const readOrderView = (v: unknown): OrderView => ORDER_VIEWS.find((x) => x.id === v)?.id ?? 'confirm';

/** The statuses of an order that is still being worked: confirmed and not yet fully received and invoiced. */
export const OPEN_ORDER_STATUSES = ['confirmed', 'amendment_pending', 'partially_received', 'received', 'partially_invoiced'] as const;

/** How an order's status reads to the vendor, who is the one it was sent to. The rest read the same for both sides. */
export const VENDOR_ORDER_STATUS: Record<string, string> = {
  sent: 'To confirm',
  confirmed: 'Confirmed by you',
};
