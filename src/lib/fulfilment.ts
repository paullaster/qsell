import { roundQty } from '@/lib/decimal';

/** What has left the building for one product on an order, and what can still be sent back or cancelled. */
export interface LineFulfilment {
  productId: string;
  sold: number;
  /** Taken out of stock for this order: issued, delivered or collected. */
  issued: number;
  /** Already credited, whether for a return or any other reason. */
  credited: number;
}

/** What may still be returned: what went out and has not been credited, never more than is left on the invoice. */
export function returnableQuantity(line: LineFulfilment): number {
  const left = roundQty(line.sold - line.credited);
  const out = roundQty(line.issued - line.credited);
  return out <= 0 ? 0 : Math.min(left, out);
}

/** What has not gone out yet, and so can be credited by cancelling instead. */
export function notIssuedQuantity(
  line: Pick<LineFulfilment, 'sold' | 'issued' | 'credited'>,
): number {
  return Math.max(0, roundQty(line.sold - Math.max(line.issued, line.credited)));
}

/** Why an invoiced order cannot simply be cancelled, or null when none of it has left. */
export function cancelProblem(lines: readonly Pick<LineFulfilment, 'issued'>[]): string | null {
  return lines.some((l) => l.issued > 0)
    ? 'Some of this order has already left the store, so it cannot be cancelled. Use Return goods for what came back, and the credit note follows from that.'
    : null;
}
