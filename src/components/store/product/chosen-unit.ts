import { useSyncExternalStore } from 'react';
import type { ShopUnit } from '@/types/index';

/**
 * The unit a shopper has chosen to buy an item in, shared between the buy panel (where it is chosen) and the price above it (which
 * must show what that unit costs). A small store, so the price can draw at once from the server while the buy panel streams in.
 */
const chosen = new Map<string, ShopUnit | undefined>();
const listeners = new Set<() => void>();

export function chooseShopUnit(productId: string, unit: ShopUnit | undefined): void {
  if (chosen.get(productId)?.id === unit?.id) return;
  chosen.set(productId, unit);
  for (const l of listeners) l();
}

export function useChosenShopUnit(productId: string): ShopUnit | undefined {
  return useSyncExternalStore(
    (onChange) => {
      listeners.add(onChange);
      return () => listeners.delete(onChange);
    },
    () => chosen.get(productId),
    () => undefined,
  );
}
