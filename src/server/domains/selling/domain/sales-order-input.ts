import type { StoredPick } from '@/server/domains/pricing/domain/package-shop';
import { isCalendarDay } from '@/server/domains/pricing/domain/package-quote-input';

/** What staff send to place a sales order: ids, counts and choices only. Prices, credit and flags are never taken from here. */
export interface SalesOrderLineInput {
  productId: string;
  /** Units of the product (or of `unitId`), or servings of a package. */
  quantity: number;
  /** One of the item's own units (a carton): `quantity` then counts that unit, and the price typed below is the price of one of it. */
  unitId?: string;
  /** The batch asked for, for an item followed by batch. The writer checks it is this item's, good, unexpired and in stock. */
  lotId?: string;
  /** A price typed at the till for one unit (tax included, as shown). Only the counter's own reader sets it (never the general order reader), only a counter sale honours it, and only from someone who may change prices. */
  unitPrice?: number;
  /** A discount typed at the till: a percentage of the price, or an amount off each unit (tax included, as shown). Read only by the counter's reader and honoured only for a counter sale, from someone who may discount where the company allows it. */
  discount?: { kind: 'percent' | 'amount'; value: number };
  /** A package line: what was chosen, by the slot's name and the part (as a quote keeps it), and the note on each serving. */
  package?: { picks: StoredPick[]; note: string };
}

/** How the customer is expected to pay (a label for the order: money is received by receipt). "On account" belongs to Credit Sales; the customer's credit comes from their account. */
export const SALES_ORDER_PAYMENT_METHODS = ['mpesa_daraja', 'pesapal_v3', 'jenga_hq', 'kcb_buni'] as const;
export type SalesOrderPaymentMethod = (typeof SALES_ORDER_PAYMENT_METHODS)[number];

export interface SalesOrderInput {
  customerId: string;
  lines: SalesOrderLineInput[];
  paymentMethod: SalesOrderPaymentMethod | 'counter';
  /** The day it is needed (`YYYY-MM-DD`), or empty. */
  neededOn: string;
  holdUntilPaid: boolean;
}

export const SALES_ORDER_LIMITS = { lines: 100, quantity: 1_000_000, picks: 200 } as const;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value: unknown, max: number): string => (typeof value === 'string' ? value.trim().slice(0, max) : '');

/** A discount typed on a line: `{ kind, value }`, a percentage above 0 and under 100 or an amount above 0, to the cent; null when none was sent. */
export function readLineDiscount(raw: unknown): { kind: 'percent' | 'amount'; value: number } | null | 'bad' {
  if (raw === undefined || raw === null) return null;
  if (!isRecord(raw) || (raw.kind !== 'percent' && raw.kind !== 'amount')) return 'bad';
  const value = raw.value;
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return 'bad';
  const cents = Math.round(value * 100) / 100;
  if (cents <= 0) return 'bad';
  if (raw.kind === 'percent' ? cents >= 100 : cents > 100_000_000) return 'bad';
  return { kind: raw.kind, value: cents };
}

function readPicks(raw: unknown): StoredPick[] | null {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > SALES_ORDER_LIMITS.picks) return null;
  const picks: StoredPick[] = [];
  for (const entry of raw) {
    if (!isRecord(entry)) return null;
    const count = entry.count;
    const slotName = text(entry.slotName, 80);
    const productId = text(entry.productId, 100);
    if (slotName === '' || productId === '' || typeof count !== 'number' || !Number.isInteger(count) || count < 1 || count > 1000) return null;
    picks.push({ slotName, productId, name: text(entry.name, 120), count });
  }
  return picks;
}

export type ParsedSalesOrder = { ok: true; input: SalesOrderInput } | { ok: false; error: string };

/** Reads what the screen sent (untrusted). Everything is bounded; whether the choices are real is decided on the server. */
export function parseSalesOrderInput(raw: unknown): ParsedSalesOrder {
  if (!isRecord(raw)) return { ok: false, error: 'The order could not be read.' };
  const customerId = text(raw.customerId, 40);
  if (!UUID.test(customerId)) return { ok: false, error: 'Choose the customer.' };
  if (!Array.isArray(raw.lines) || raw.lines.length === 0) return { ok: false, error: 'Add something to sell.' };
  if (raw.lines.length > SALES_ORDER_LIMITS.lines) return { ok: false, error: `An order can have at most ${String(SALES_ORDER_LIMITS.lines)} lines.` };
  const lines: SalesOrderLineInput[] = [];
  for (const [n, entry] of raw.lines.entries()) {
    if (!isRecord(entry)) return { ok: false, error: `Line ${String(n + 1)} could not be read.` };
    const productId = text(entry.productId, 100);
    const quantity = entry.quantity;
    if (productId === '') return { ok: false, error: `Line ${String(n + 1)}: choose a product.` };
    if (typeof quantity !== 'number' || !Number.isFinite(quantity) || quantity <= 0 || quantity > SALES_ORDER_LIMITS.quantity) return { ok: false, error: `Line ${String(n + 1)}: the quantity must be more than nothing.` };
    if (entry.package === undefined || entry.package === null) {
      // A typed price or discount is only read here; whether this person may give one is decided by the action, and the writer holds it to the floors and limits.
      const typed = entry.unitPrice;
      if (typed !== undefined && typed !== null && (typeof typed !== 'number' || !Number.isFinite(typed) || typed <= 0 || typed > 100_000_000)) return { ok: false, error: `Line ${String(n + 1)}: the price must be more than nothing.` };
      const discount = readLineDiscount(entry.discount);
      if (discount === 'bad') return { ok: false, error: `Line ${String(n + 1)}: the discount must be a percentage under 100, or an amount more than nothing.` };
      const unitId = text(entry.unitId, 40);
      if (unitId !== '' && !UUID.test(unitId)) return { ok: false, error: `Line ${String(n + 1)}: that unit could not be read.` };
      const lotId = text(entry.lotId, 40);
      if (lotId !== '' && !UUID.test(lotId)) return { ok: false, error: `Line ${String(n + 1)}: that batch could not be read.` };
      lines.push({ productId, quantity, ...(unitId === '' ? {} : { unitId }), ...(lotId === '' ? {} : { lotId }), ...(typeof typed === 'number' ? { unitPrice: Math.round(typed * 100) / 100 } : {}), ...(discount === null ? {} : { discount }) });
      continue;
    }
    if (!isRecord(entry.package)) return { ok: false, error: `Line ${String(n + 1)}: the package choices could not be read.` };
    const picks = readPicks(entry.package.picks);
    if (picks === null) return { ok: false, error: `Line ${String(n + 1)}: the package choices could not be read.` };
    if (!Number.isInteger(quantity)) return { ok: false, error: `Line ${String(n + 1)}: a package is sold in whole servings.` };
    lines.push({ productId, quantity, package: { picks, note: text(entry.package.note, 200) } });
  }
  const paymentMethod = raw.paymentMethod === undefined || raw.paymentMethod === '' ? 'mpesa_daraja' : SALES_ORDER_PAYMENT_METHODS.find((m) => m === raw.paymentMethod);
  if (paymentMethod === undefined) return { ok: false, error: 'Choose how the customer will pay.' };
  const neededOn = text(raw.neededOn, 10);
  if (neededOn !== '' && !isCalendarDay(neededOn)) return { ok: false, error: 'That is not a date.' };
  return { ok: true, input: { customerId, lines, paymentMethod, neededOn, holdUntilPaid: raw.holdUntilPaid === true } };
}
