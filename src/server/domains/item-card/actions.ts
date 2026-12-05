'use server';

import { runSetting, SettingsError, type SettingsResult } from '@/server/domains/settings/action-runner';
import type { PermissionKey } from '@/server/domains/access-control/permissions';
import type {
  BatchRow,
  BinStockRow,
  CostFacts,
  CoverageFacts,
  ItemHeader,
  LocationStockRow,
  MovementPage,
  OnOrderRow,
} from '@/lib/item-card';
import { ItemFacts } from './facts';

/**
 * The item card's boxes, one action each so the page shows them as they arrive and so each has its own permission. A person who may
 * not see cost never receives it: the cost box is a different action with a different permission, not a field hidden on the screen.
 */

const NOT_FOUND = 'That item could not be found.';

/** Product ids are text, not uuids: only their shape is checked here, the company is checked by every query. */
function itemId(value: unknown): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 100 || /[^\w.-]/.test(value)) throw new SettingsError(NOT_FOUND, 'NOT_FOUND');
  return value;
}

async function facts(): Promise<ItemFacts> {
  const { drizzleDb } = await import('@/server/db/drizzle/client');
  return new ItemFacts(drizzleDb);
}

async function read<T>(permission: PermissionKey, fn: (f: ItemFacts, companyId: string) => Promise<T | null>): Promise<SettingsResult<T>> {
  return await runSetting(permission, async (ctx) => {
    const found = await fn(await facts(), ctx.companyId);
    if (found === null) throw new SettingsError(NOT_FOUND, 'NOT_FOUND');
    return found;
  });
}

export async function itemHeaderAction(id: unknown): Promise<SettingsResult<ItemHeader>> {
  return await read('products:read', async (f, c) => await f.header(c, itemId(id)));
}

export async function itemLocationsAction(id: unknown): Promise<SettingsResult<LocationStockRow[]>> {
  return await read('inventory:read', async (f, c) => await f.locations(c, itemId(id)));
}

export async function itemBinsAction(id: unknown): Promise<SettingsResult<BinStockRow[]>> {
  return await read('stock:bins_view', async (f, c) => await f.bins(c, itemId(id)));
}

export async function itemBatchesAction(id: unknown): Promise<SettingsResult<BatchRow[]>> {
  return await read('inventory:read', async (f, c) => await f.batches(c, itemId(id)));
}

export async function itemOnOrderAction(id: unknown): Promise<SettingsResult<OnOrderRow[]>> {
  return await read('inventory:read', async (f, c) => await f.onOrder(c, itemId(id)));
}

export async function itemCostAction(id: unknown): Promise<SettingsResult<CostFacts>> {
  return await read('product_costs:read', async (f, c) => await f.cost(c, itemId(id)));
}

export async function itemCoverageAction(id: unknown): Promise<SettingsResult<CoverageFacts>> {
  return await read('products:read', async (f, c) => await f.coverage(c, itemId(id)));
}

export async function itemMovementsAction(id: unknown, cursor?: unknown): Promise<SettingsResult<MovementPage>> {
  const after = typeof cursor === 'number' && Number.isSafeInteger(cursor) && cursor > 0 ? cursor : null;
  return await read('inventory:read', async (f, c) => await f.movements(c, itemId(id), after));
}

/** Whether this person may see cost, so the page can leave the box out instead of showing a refusal. */
export async function itemCardAccessAction(): Promise<{ cost: boolean; bins: boolean; edit: boolean; discounts: boolean }> {
  const { canPermission } = await import('@/server/domains/access-control/guard');
  const [cost, bins, edit, discounts] = await Promise.all([
    canPermission('product_costs:read'),
    canPermission('stock:bins_view'),
    canPermission('products:update'),
    canPermission('pricing:manage'),
  ]);
  return { cost, bins, edit, discounts };
}
