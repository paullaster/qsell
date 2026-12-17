/** What a product stands at in one location, in its own base unit. Pure; the server fills it in. */
export interface StockPosition {
  /** Physically there. */
  onHand: number;
  /** Held for orders that have not left yet. */
  reserved: number;
  /** Ordered from suppliers and not yet received. */
  onOrder: number;
  /** On hand less reserved and less what sits in bins that cannot be sold; never below zero. */
  available: number;
}

export const NO_POSITION: StockPosition = { onHand: 0, reserved: 0, onOrder: 0, available: 0 };

const round = (n: number): number => Math.round(n * 1000) / 1000 + 0;

export function availableOf(onHand: number, reserved: number, unavailable: number): number {
  return Math.max(0, round(onHand - reserved - unavailable));
}

/** How the sender and the receiver stand once `quantity` has moved. The sender's available may go below zero: that is the warning. */
export function afterTransfer(from: StockPosition, to: StockPosition, quantity: number): { fromAvailable: number; toOnHand: number; toAvailable: number } {
  const q = Number.isFinite(quantity) && quantity > 0 ? quantity : 0;
  return { fromAvailable: round(from.available - q), toOnHand: round(to.onHand + q), toAvailable: round(to.available + q) };
}

/** The plain-words problem with asking for `quantity` from a sender, or null when it can go. */
export function shortfallWords(from: StockPosition, quantity: number, place: string, unit: string): string | null {
  if (!Number.isFinite(quantity) || quantity <= 0) return null;
  if (quantity <= from.available) return null;
  const u = unit === '' ? '' : ` ${unit}`;
  if (from.available <= 0) return `${place} has nothing free to send${from.reserved > 0 ? `; ${String(from.reserved)}${u} is held for orders` : ''}.`;
  return `${place} can send ${String(from.available)}${u} now${from.reserved > 0 ? `; ${String(from.reserved)}${u} is held for orders` : ''}.`;
}
