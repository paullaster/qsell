/** The posting group of an item, as the card shows it. Design: docs/architecture/item-card.md, slice IC-5. */

export interface ItemPostingView {
  /** The group the item was given, or null when it posts under the company's default group. */
  group: { id: string; code: string; name: string } | null;
  /** The group every item without one of its own posts under. */
  defaultCode: string;
  /** Why the group cannot be changed now, in words, or null when it can. */
  lockedBecause: string | null;
}

/** The purposes a group needs an account for before items may be given to it. */
export const REQUIRED_PURPOSES = ['sales', 'sales_returns', 'cogs', 'inventory', 'inventory_adjustment', 'inventory_clearing'] as const;

export const PURPOSE_WORDS: Record<(typeof REQUIRED_PURPOSES)[number], string> = {
  sales: 'sales',
  sales_returns: 'sales returns',
  cogs: 'cost of sales',
  inventory: 'stock',
  inventory_adjustment: 'stock adjustments',
  inventory_clearing: 'stock received, not invoiced',
};

/**
 * Whether an item's group may change now. Once stock is in the books, an item's stock sits in its group's stock account, so the
 * group is fixed while any of it is on hand or any change to its stock is still waiting to be posted; otherwise the old account would
 * keep a balance the item no longer draws down.
 */
export function lockReason(input: { stockInBooks: boolean; onHand: number; waitingChanges: number }): string | null {
  if (!input.stockInBooks) return null;
  if (input.onHand !== 0) {
    return 'This item has stock on hand, and its stock is in the books under its present group. Change the group when none is left, or move the stock out first.';
  }
  if (input.waitingChanges > 0) {
    return 'Some changes to this item’s stock have not reached the books yet. Try again when they have.';
  }
  return null;
}
