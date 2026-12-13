'use server';

import { lineKey, readUnitId } from '@/lib/shop-units';
import type { PublicProduct } from '@/types/index';
import { parseStorefrontQuery, type StorefrontCategory, type StorefrontPage, type SearchParamsInput } from '@/lib/storefront-search';
import { MAX_CART_LOOKUP, StorefrontCatalog } from './storefront-service';
import { headers } from 'next/headers';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { drizzleDb } from '@/server/db/drizzle/client';
import { products, stockLots } from '@/server/db/drizzle/schema';
import { getContainer } from '@/server/di/container';
import { clientAddress, waitMessage } from '@/lib/rate-limit';

/** Reads a plain object of text values from the browser; anything else is treated as an empty request. */
function searchParamsOf(raw: unknown): SearchParamsInput {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return {};
  const out: SearchParamsInput = {};
  for (const [key, value] of Object.entries(raw).slice(0, 20)) {
    if (typeof value === 'string') out[key] = value;
  }
  return out;
}

/** Public: one page of the shop for a filter, so the browser can load "more" without leaving the page. */
export async function searchStorefrontAction(raw: unknown): Promise<StorefrontPage<PublicProduct>> {
  return await StorefrontCatalog.search(parseStorefrontQuery(searchParamsOf(raw)));
}

/** Public: the categories that have something to buy. */
export async function storefrontCategoriesAction(): Promise<StorefrontCategory[]> {
  return await StorefrontCatalog.categories();
}

/** One entry of a cart check: an id, or an id with the quantity wanted. Anything else is skipped. */
function readCartEntry(entry: unknown): { id: string | null; quantity: number | null; unitId: string | undefined } {
  const record = typeof entry === 'object' && entry !== null ? (entry as Record<string, unknown>) : null;
  const id = typeof entry === 'string' ? entry : record?.id;
  if (typeof id !== 'string' || id.length === 0 || id.length > 100) return { id: null, quantity: null, unitId: undefined };
  const quantity = Number(record?.quantity);
  return { id, quantity: Number.isFinite(quantity) && quantity > 0 && quantity < 1_000_000 ? quantity : null, unitId: readUnitId(record?.unitId) };
}

/**
 * Public: the current price and stock of these products (a cart, recently viewed). Products no longer for sale are left out.
 * Each entry is an id, or an id with the quantity wanted (a cart), so the price shown is the price at that quantity.
 */
export async function productsByIdsAction(raw: unknown): Promise<PublicProduct[]> {
  if (!Array.isArray(raw)) return [];
  const ids: string[] = [];
  const quantities = new Map<string, number>();
  for (const entry of raw.slice(0, MAX_CART_LOOKUP)) {
    const { id, quantity, unitId } = readCartEntry(entry);
    if (id === null) continue;
    ids.push(id);
    // A line in a unit (a carton) is priced at its own count, apart from the same product's pieces.
    if (quantity !== null) quantities.set(lineKey(id, unitId), quantity);
  }
  return await StorefrontCatalog.productsByIds(ids, quantities);
}

/** Checkout-only: eligible packaging products with current server-side price and stock. */
export async function packagingForProductsAction(raw: unknown) {
  if (!Array.isArray(raw)) return [];
  const ids = [...new Set(raw.filter((id): id is string => typeof id === 'string' && id !== '' && id.length <= 100))].slice(0, MAX_CART_LOOKUP);
  return await StorefrontCatalog.packagingForProducts(ids);
}

/** Public: refreshes only packaging ids already in a cart, never general catalogue lookup. */
export async function packagingProductsByIdsAction(raw: unknown): Promise<PublicProduct[]> {
  if (!Array.isArray(raw)) return [];
  const ids: string[] = [];
  const quantities = new Map<string, number>();
  for (const entry of raw.slice(0, MAX_CART_LOOKUP)) {
    const { id, quantity, unitId } = readCartEntry(entry);
    if (id === null || unitId !== undefined) continue;
    ids.push(id);
    if (quantity !== null) quantities.set(id, quantity);
  }
  return await StorefrontCatalog.packagingProductsByIds(ids, quantities);
}

export interface ShopBatchChoice {
  id: string;
  /** The best-before date, `YYYY-MM-DD`. */
  expiresOn: string;
  /** How many can be bought with that date. */
  available: number;
}

/**
 * Public: the best-before dates a shopper can choose for an item that is followed by batch and expiry. Only batches that are good,
 * not past their date and in stock are offered, soonest first, and only the date and the amount are told: batch numbers stay inside.
 */
export async function shopBatchChoicesAction(productId: unknown): Promise<{ ok: true; data: ShopBatchChoice[] } | { ok: false; error: string }> {
  if (typeof productId !== 'string' || productId === '' || productId.length > 100) return { ok: true, data: [] };
  const h = await headers();
  const verdict = await getContainer().rateLimits.hit('shop_delivery_quote_ip', clientAddress(h.get('x-real-ip'), h.get('x-forwarded-for')));
  if (!verdict.allowed) return { ok: false, error: waitMessage(verdict.retryAfterSeconds) };
  const rows = await drizzleDb
    .select({
      id: stockLots.id,
      expiresOn: stockLots.expiresOn,
      room: sql<number>`coalesce((SELECT sum(b.on_hand - b.allocated) FROM stock_bin_balances b WHERE b.lot_id = stock_lots.id AND NOT b.unavailable), 0)::float8`,
    })
    .from(stockLots)
    .innerJoin(products, eq(products.id, stockLots.productId))
    .where(
      and(
        eq(stockLots.productId, productId),
        eq(stockLots.state, 'ok'),
        eq(products.tracking, 'lot_expiry'),
        eq(products.showOnWebShop, true),
        eq(products.isActive, true),
        isNull(products.deletedAt),
        sql`${stockLots.expiresOn} IS NOT NULL AND ${stockLots.expiresOn} >= current_date`,
        sql`EXISTS (SELECT 1 FROM stock_bin_balances b WHERE b.lot_id = stock_lots.id AND NOT b.unavailable AND b.on_hand > b.allocated)`,
      ),
    )
    .orderBy(asc(stockLots.expiresOn))
    .limit(8);
  return { ok: true, data: rows.flatMap((r) => (r.expiresOn === null || r.room <= 0 ? [] : [{ id: r.id, expiresOn: r.expiresOn, available: Math.floor(r.room * 1000) / 1000 }])) };
}
