/** The posting group of an item, as the card shows it. Design: docs/architecture/item-card.md, slice IC-5. */

export interface ItemPostingView {
  /** The group the item was given, or null when it posts under the company's default group. */
  group: { id: string; code: string; name: string } | null;
  /** The group every item without one of its own posts under. */
  defaultCode: string;
  /** Why the group cannot be changed now, in words, or null when it can. */
  lockedBecause: string | null;
  /** What the item's stock is worth at cost, in cents, once stock is in the books: what changing the group moves between stock accounts. Zero before then. */
  stockValueCents: number;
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
 * Whether an item's group may change now. The item's stock sits in its group's stock account, so changing the group moves that stock's
 * value from the old account to the new one, in the same step. That can only be worked out while the books agree with the shelves, so
 * the change waits while any change to the item's stock has not reached the books yet.
 */
export function lockReason(input: { stockInBooks: boolean; waitingChanges: number }): string | null {
  if (!input.stockInBooks) return null;
  if (input.waitingChanges > 0) {
    return 'Some changes to this item\u2019s stock have not reached the books yet. Try again when they have.';
  }
  return null;
}
