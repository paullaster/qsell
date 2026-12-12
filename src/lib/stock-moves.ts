import type { InventoryChangeType } from '@/types/index';

/** What each kind of movement is called on the Stock moves screen. */
export const MOVE_WORDS: Record<InventoryChangeType, string> = {
  purchase_order_receipt: 'Purchase receipt',
  purchase_receipt_reversal: 'Receipt reversed',
  purchase_return: 'Purchase return',
  damage_writeoff: 'Damage write-off',
  loss_shrinkage: 'Loss',
  physical_audit: 'Stock count',
  order_reservation: 'Held for an order',
  order_fulfillment: 'Sale',
  restock: 'Restock',
  manual_adjustment: 'Adjustment',
  reconciliation_correction: 'Correction',
  order_cancellation_release: 'Hold released',
  product_deleted: 'Product removed',
};

export const MOVE_KINDS = Object.keys(MOVE_WORDS) as InventoryChangeType[];

export const isMoveKind = (value: unknown): value is InventoryChangeType =>
  typeof value === 'string' && (MOVE_KINDS as string[]).includes(value);

/** A movement type in words; one this screen has no name for reads as its own words, not as a code. */
export function moveWords(kind: string): string {
  if (isMoveKind(kind)) return MOVE_WORDS[kind];
  const plain = kind.replace(/_/g, ' ').trim();
  return plain === '' ? '' : plain.charAt(0).toUpperCase() + plain.slice(1);
}

/** Quantities are kept to three decimals; this drops the noise a float leaves. */
export const roundQty = (n: number): number => Math.round(n * 1000) / 1000;
