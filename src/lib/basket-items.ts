import { isRecord } from '@/lib/values';
import { readLotId, readUnitId } from '@/lib/shop-units';

/** What the browser says it wants to buy: ids and counts only. A package line also carries the choices made (`quantity` is its servings). */
export interface BasketItem {
  productId: string;
  /** In the base unit; or, when `unitId` is set, the count of that unit (3 cartons). The server works out the base quantity itself. */
  quantity: number;
  /** One of the item's own units offered on the web shop (a carton). */
  unitId?: string;
  /** The batch the shopper chose by best-before date. The order checks it is this item's, good, unexpired and in stock. */
  lotId?: string;
  package?: { picks: { slotId: string; optionId: string; count: number }[]; /** What the customer wrote on the serving. */ note?: string; /** The group order the line came from; the server ties the order to it only if the buyer organised it. */ groupId?: string };
}

const MAX_PICKS = 1000;

/** Reads one basket line from the browser, or null when it cannot be read. Nothing about price or stock is taken. */
export function readBasketItem(raw: unknown, maxQuantity = 1_000_000): BasketItem | null {
  if (!isRecord(raw) || typeof raw.productId !== 'string' || raw.productId === '' || raw.productId.length > 100) return null;
  if (typeof raw.quantity !== 'number' || !Number.isFinite(raw.quantity) || raw.quantity <= 0 || raw.quantity > maxQuantity) return null;
  if (raw.package === undefined || raw.package === null) {
    const lotId = readLotId(raw.lotId);
    // A batch that is not a batch id is a line nobody can have meant.
    if (raw.lotId !== undefined && raw.lotId !== null && lotId === undefined) return null;
    const batch = lotId === undefined ? {} : { lotId };
    if (raw.unitId === undefined || raw.unitId === null) return { productId: raw.productId, quantity: raw.quantity, ...batch };
    // A line in a unit is a whole number of that unit, and the unit must be a unit id: anything else is not a line anyone meant.
    const unitId = readUnitId(raw.unitId);
    return unitId === undefined || !Number.isInteger(raw.quantity) ? null : { productId: raw.productId, unitId, quantity: raw.quantity, ...batch };
  }
  if (raw.unitId !== undefined && raw.unitId !== null) return null;
  if (!isRecord(raw.package) || !Array.isArray(raw.package.picks) || !Number.isInteger(raw.quantity)) return null;
  const picks: NonNullable<BasketItem['package']>['picks'] = [];
  for (const pick of raw.package.picks.slice(0, MAX_PICKS)) {
    if (!isRecord(pick) || typeof pick.slotId !== 'string' || typeof pick.optionId !== 'string' || typeof pick.count !== 'number' || !Number.isFinite(pick.count)) return null;
    if (pick.slotId.length === 0 || pick.slotId.length > 100 || pick.optionId.length === 0 || pick.optionId.length > 100) return null;
    picks.push({ slotId: pick.slotId, optionId: pick.optionId, count: pick.count });
  }
  const note = typeof raw.package.note === 'string' && raw.package.note.trim() !== '' ? raw.package.note.slice(0, 201) : undefined;
  const groupId = typeof raw.package.groupId === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(raw.package.groupId) ? raw.package.groupId : undefined;
  return { productId: raw.productId, quantity: raw.quantity, package: { picks, ...(note === undefined ? {} : { note }), ...(groupId === undefined ? {} : { groupId }) } };
}

/** Reads a list of basket lines: at most `max`, and null when any line cannot be read. */
export function readBasketItems(raw: unknown, max = 100, maxQuantity = 1_000_000): BasketItem[] | null {
  if (!Array.isArray(raw)) return null;
  const items = raw.slice(0, max).map((entry) => readBasketItem(entry, maxQuantity));
  return items.every((item) => item !== null) && items.length === Math.min(raw.length, max) ? (items) : null;
}
