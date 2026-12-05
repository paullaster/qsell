'use server';

import { getContainer } from '@/server/di/container';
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
import { ItemBarcodeService } from './barcodes';
import type { BarcodeHit, BarcodeRow, ItemUnit } from '@/lib/barcodes';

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
export async function itemCardAccessAction(): Promise<{ cost: boolean; bins: boolean; edit: boolean; discounts: boolean; barcodes: boolean }> {
  const { canPermission } = await import('@/server/domains/access-control/guard');
  const [cost, bins, edit, discounts, manageBarcodes] = await Promise.all([
    canPermission('product_costs:read'),
    canPermission('stock:bins_view'),
    canPermission('products:update'),
    canPermission('pricing:manage'),
    canPermission('item_barcodes:manage'),
  ]);
  return { cost, bins, edit, discounts, barcodes: manageBarcodes };
}


async function barcodes(): Promise<ItemBarcodeService> {
  const { drizzleDb } = await import('@/server/db/drizzle/client');
  return new ItemBarcodeService(drizzleDb, getContainer().decisionLog);
}

const BARCODE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function barcodeId(value: unknown): string {
  if (typeof value !== 'string' || !BARCODE_ID.test(value)) throw new SettingsError('That barcode could not be found.', 'NOT_FOUND');
  return value;
}

export async function itemBarcodesAction(id: unknown): Promise<SettingsResult<BarcodeRow[]>> {
  return await runSetting('products:read', async (ctx) => await (await barcodes()).list(ctx.companyId, itemId(id)));
}

export async function itemUnitsAction(id: unknown): Promise<SettingsResult<ItemUnit[]>> {
  return await runSetting('products:read', async () => await (await barcodes()).units(itemId(id)));
}

export async function addItemBarcodeAction(
  id: unknown,
  input: { code: unknown; unitId?: unknown; note?: unknown; makePrimary?: unknown },
): Promise<SettingsResult<BarcodeRow[]>> {
  return await runSetting('item_barcodes:manage', async (ctx) => await (await barcodes()).add(ctx.companyId, itemId(id), input, ctx.userId));
}

export async function removeItemBarcodeAction(id: unknown): Promise<SettingsResult<BarcodeRow[]>> {
  return await runSetting('item_barcodes:manage', async (ctx) => await (await barcodes()).remove(ctx.companyId, barcodeId(id), ctx.userId));
}

export async function makeItemBarcodeMainAction(id: unknown): Promise<SettingsResult<BarcodeRow[]>> {
  return await runSetting('item_barcodes:manage', async (ctx) => await (await barcodes()).setPrimary(ctx.companyId, barcodeId(id), ctx.userId));
}

/** What a scanned or typed code stands for, or nothing. For the till, receiving and counting: the answer is an item and a unit, never a refusal for a code nobody has. */
export async function findItemByCodeAction(code: unknown): Promise<SettingsResult<BarcodeHit | null>> {
  return await runSetting('products:read', async (ctx) => (typeof code === 'string' ? await (await barcodes()).find(ctx.companyId, code) : null));
}
