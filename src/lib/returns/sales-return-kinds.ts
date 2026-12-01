/** The three screens of sales returns, and which credit notes each one lists (by the kind of sale they correct). */
export const SALES_RETURN_KINDS = {
  cash: { title: 'Cash sale returns', modules: ['pos_cash_sale'], href: '/admin/sales-returns/cash' },
  van: { title: 'Van returns', modules: ['pos_cash_sale'], href: '/admin/sales-returns/van' },
  web: { title: 'Web shop returns', modules: ['ecommerce'], href: '/admin/sales-returns/web' },
  invoice: { title: 'Invoice returns', modules: ['sales_invoice', 'sales_order', 'credit_sale'], href: '/admin/sales-returns/invoices' },
} as const;

export type SalesReturnKind = keyof typeof SALES_RETURN_KINDS;

export const isSalesReturnKind = (value: unknown): value is SalesReturnKind => typeof value === 'string' && Object.prototype.hasOwnProperty.call(SALES_RETURN_KINDS, value);

/** What kind of sale a credit note's module belongs to, in words. */
export const SALE_WORDS: Record<string, string> = {
  pos_cash_sale: 'Cash sale',
  ecommerce: 'Web shop',
  sales_invoice: 'Direct sale',
  sales_order: 'Sales order',
  credit_sale: 'Credit sale',
};

export const REASON_WORDS: Record<string, string> = {
  returned_goods: 'Goods returned',
  damaged_goods: 'Goods damaged',
  pricing_error: 'Pricing error',
  order_cancelled: 'Order cancelled',
  goodwill: 'Goodwill',
  other: 'Other',
};

export const CONDITION_WORDS: Record<string, string> = { good: 'Good', damaged: 'Damaged', expired: 'Expired', wrong_item: 'Wrong item' };
export const DISPOSITION_WORDS: Record<string, string> = { return_to_stock: 'Back in stock', quarantine: 'Set aside', scrap: 'Scrapped', return_to_supplier: 'Back to supplier' };

/** Where the goods of a return stand. */
export const GOODS_WORDS: Record<string, string> = {
  none: 'No goods expected',
  awaiting_goods: 'Waiting for the goods',
  partially_confirmed: 'Part received',
  confirmed: 'Goods received',
  rejected: 'Closed, goods not received',
};

export const REFUND_WORDS: Record<string, string> = {
  credited: 'Credited',
  refund_pending: 'Refund waiting for approval',
  refund_approved: 'Refund approved, to be paid',
  completed: 'Refunded',
};

/** A return is finished when its goods are settled (or none were expected) and any refund is paid. */
export function returnIsFinished(goods: string, refund: string | null): boolean {
  const goodsDone = goods === 'none' || goods === 'confirmed' || goods === 'rejected';
  const refundDone = refund === null || refund === 'completed' || refund === 'credited';
  return goodsDone && refundDone;
}
