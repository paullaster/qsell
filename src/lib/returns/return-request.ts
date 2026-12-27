/** Why a customer asks to send goods back, in their own words, and what each becomes on the credit note. */
export const CUSTOMER_RETURN_REASONS = [
  { id: 'changed_mind', label: 'I changed my mind', credit: 'returned_goods' },
  { id: 'damaged', label: 'It arrived damaged', credit: 'damaged_goods' },
  { id: 'wrong_item', label: 'It is not what I ordered', credit: 'returned_goods' },
  { id: 'not_as_described', label: 'It is not as described', credit: 'returned_goods' },
  { id: 'faulty', label: 'It does not work', credit: 'damaged_goods' },
  { id: 'other', label: 'Another reason', credit: 'other' },
] as const;

export type CustomerReturnReason = (typeof CUSTOMER_RETURN_REASONS)[number]['id'];

export const isCustomerReturnReason = (value: unknown): value is CustomerReturnReason => CUSTOMER_RETURN_REASONS.some((r) => r.id === value);

export const REQUEST_STATUS_WORDS: Record<string, string> = {
  requested: 'Waiting for the shop',
  awaiting_goods: 'Accepted, waiting for the goods',
  awaiting_approval: 'Accepted, waiting for approval',
  approved: 'Accepted',
  declined: 'Declined',
  cancelled: 'Withdrawn',
};

export interface RequestedLine {
  productId: string;
  quantity: number;
}

/** What is wrong with a request against what can still be returned, in words for the customer, or null. Pure. */
export function requestProblem(lines: readonly RequestedLine[], remaining: ReadonlyMap<string, number>, reason: unknown, note: string): string | null {
  if (!isCustomerReturnReason(reason)) return 'Say why you are sending it back.';
  if (reason === 'other' && note.trim() === '') return 'Tell us a little about why.';
  if (note.length > 500) return 'Keep the note to 500 characters.';
  if (lines.length === 0) return 'Choose what you want to send back.';
  const seen = new Set<string>();
  for (const l of lines) {
    if (seen.has(l.productId)) return 'Each item can be on the request once.';
    seen.add(l.productId);
    const left = remaining.get(l.productId);
    if (left === undefined) return 'One of the items is not on this order, or has already been returned.';
    if (!Number.isFinite(l.quantity) || l.quantity <= 0) return 'Enter how many you are sending back.';
    if (l.quantity > left) return `You can send back at most ${String(left)} of an item.`;
  }
  return null;
}
