import { confirmationRefusal, type ConfirmationFacts } from '@/lib/invoice-gate';

/** What the person looking at an order needs to know about its tax invoice: it is made, it can be made now, it is made in parts, or why it cannot be made. */
export type OrderInvoiceState =
  | { state: 'issued'; invoiceNumber: string }
  | { state: 'in_parts'; parts: number; reason: string }
  | { state: 'ready' }
  | { state: 'blocked'; reason: string };

export interface OrderInvoiceFacts extends ConfirmationFacts {
  /** The number of the tax invoice already made for the whole order, if any. */
  wholeInvoiceNumber: string | null;
  /** How many part invoices the order has. */
  partInvoices: number;
  /** An order with no goods on it has nothing to invoice. */
  lineCount: number;
}

/**
 * Whether the order's tax invoice can be made now, and if not, why, in the words the person reads. The same decision refuses the
 * raising on the server, so what the screen says and what happens never differ. Pure.
 */
export function orderInvoiceStateOf(facts: OrderInvoiceFacts): OrderInvoiceState {
  if (facts.wholeInvoiceNumber !== null) return { state: 'issued', invoiceNumber: facts.wholeInvoiceNumber };
  if (facts.partInvoices > 0) {
    return { state: 'in_parts', parts: facts.partInvoices, reason: 'This order is invoiced in parts. What is left is invoiced as another part, not as a second invoice for the whole order.' };
  }
  const refusal = confirmationRefusal(facts, false);
  if (refusal !== null) return { state: 'blocked', reason: refusal };
  if (facts.lineCount === 0) return { state: 'blocked', reason: 'This order has no items, so there is nothing to invoice.' };
  return { state: 'ready' };
}
