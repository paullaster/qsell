/** The units an item can be rung up in at the till, besides its base unit (a carton, a pack). Pure. */

export interface TileUnit {
  id: string;
  code: string;
  name: string;
  /** How many of the item's base unit one of this unit holds. */
  size: number;
  /** The price of one of this unit when it has one of its own. */
  price: number | null;
}

/** What one of the unit is listed at: its own price, else the base price for each piece it holds. Null when neither is known. */
export function unitListPrice(basePrice: number | null, unit: Pick<TileUnit, 'size' | 'price'>): number | null {
  if (unit.price !== null) return unit.price;
  return basePrice === null ? null : Math.round(basePrice * unit.size * 100) / 100;
}

/** "Carton of 12". */
export function unitWords(unit: Pick<TileUnit, 'name' | 'size'>): string {
  return `${unit.name} of ${String(unit.size)}`;
}
