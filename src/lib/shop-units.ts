import type { ShopUnit } from '@/types/index';

/** Identifies a cart line: the product alone is its base unit; a product in a unit of its own (a carton) is a line apart. */
export const lineKey = (productId: string, unitId?: string | null, lotId?: string | null): string => {
  const base = unitId === undefined || unitId === null || unitId === '' ? productId : `${productId}|${unitId}`;
  // A line that asks for a best-before date is a line apart from the same item taken as it comes.
  return lotId === undefined || lotId === null || lotId === '' ? base : `${base}|batch:${lotId}`;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A unit id as the browser may send it: a uuid, else nothing. */
export const readUnitId = (raw: unknown): string | undefined => (typeof raw === 'string' && UUID.test(raw) ? raw : undefined);

/** A batch id as the browser may send it: a uuid, else nothing. */
export const readLotId = (raw: unknown): string | undefined => (typeof raw === 'string' && UUID.test(raw) ? raw : undefined);

/** A best-before date as the browser may send it: `YYYY-MM-DD`, else nothing. It is only ever shown; the server reads the date from the batch. */
export const readDay = (raw: unknown): string | undefined => (typeof raw === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : undefined);

/** "Carton of 12": the unit's own name and how many it holds. */
export const unitLabel = (unit: Pick<ShopUnit, 'name' | 'qtyPerBase'>): string => `${unit.name} of ${String(unit.qtyPerBase)}`;

/** How many of the base unit a cart line holds. */
export const piecesIn = (line: { quantity: number; unit?: Pick<ShopUnit, 'qtyPerBase'> | undefined }): number => line.quantity * (line.unit?.qtyPerBase ?? 1);

/** The same line in two parts for two columns: "3" and "BOX of 12", or "12" and the unit it was bought in. */
export function orderLineParts(item: { quantity: number; enteredQuantity?: number | null | undefined; unitCode?: string | null | undefined; qtyPerUnit?: string | null | undefined }): { quantity: string; unit: string } {
  const size = item.qtyPerUnit == null ? null : Number(item.qtyPerUnit);
  if (item.enteredQuantity == null || size === null || !Number.isFinite(size) || size <= 0) return { quantity: String(item.quantity), unit: item.unitCode ?? '' };
  return { quantity: String(item.enteredQuantity), unit: `${item.unitCode ?? 'unit'} of ${String(size)}` };
}

/** How many an order line holds, for a person to read: "12" for pieces, "3 × BOX of 12" for a line that was bought in a unit. */
export function orderLineQuantity(item: { quantity: number; enteredQuantity?: number | null | undefined; unitCode?: string | null | undefined; qtyPerUnit?: string | null | undefined }): string {
  const size = item.qtyPerUnit == null ? null : Number(item.qtyPerUnit);
  if (item.enteredQuantity == null || size === null || !Number.isFinite(size) || size <= 0) return String(item.quantity);
  return `${String(item.enteredQuantity)} × ${item.unitCode ?? 'unit'} of ${String(size)}`;
}
