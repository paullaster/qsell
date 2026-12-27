import { roundQty } from '@/lib/decimal';

/** Whether goods on an order have come back: worked out from what was sold and what has been credited as a return. */
export type ReturnState = 'partly_returned' | 'returned';

export const RETURN_STATE_WORDS: Record<ReturnState, string> = {
  partly_returned: 'Partly returned',
  returned: 'Returned',
};

/** Nothing credited is nothing returned; everything credited is a full return; anything between is partly returned. */
export function returnStateOf(sold: number, returned: number): ReturnState | null {
  if (sold <= 0 || returned <= 0) return null;
  return roundQty(returned) >= roundQty(sold) ? 'returned' : 'partly_returned';
}

const kes = (amount: number, currency: string): string =>
  `${currency} ${amount.toLocaleString('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * What staff should know once a credit note is issued on an order the customer had already paid: the part of the credit that is money
 * owed back. Put in the wallet by the company's policy it is said so; left waiting it says where to settle it. Null when nothing is owed back.
 */
export function owedBackNote(figures: {
  open: number;
  wallet: number;
  currency: string;
}): string | null {
  const parts: string[] = [];
  if (figures.wallet > 0)
    parts.push(
      `${kes(figures.wallet, figures.currency)} of this credit was put in the customer's wallet.`,
    );
  if (figures.open > 0)
    parts.push(
      `${kes(figures.open, figures.currency)} of this credit is money the customer already paid. Settle it under Credit note excess.`,
    );
  return parts.length === 0 ? null : parts.join(' ');
}
