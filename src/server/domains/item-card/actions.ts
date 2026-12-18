'use server';

import { getContainer } from '@/server/di/container';
import { runSetting, SettingsError, type SettingsResult } from '@/server/domains/settings/action-runner';
import type { PermissionKey } from '@/server/domains/access-control/permissions';
import type {
  BatchRow,
  BinStockRow,
  CostFacts,
  CoverageFacts,
  DocumentPage,
  ItemHeader,
  LocationStockRow,
  MovementPage,
  OnOrderRow,
  TransitSummary,
  TransitTransferPage,
} from '@/lib/item-card';
import type { ItemPrices } from '@/lib/item-prices';
import { ItemFacts } from './facts';
import { ItemBarcodeService } from './barcodes';
import type { BarcodeHit, BarcodeRow, ItemUnit } from '@/lib/barcodes';
import { ItemReplenishmentService } from './replenishment';
import { ItemPostingGroupService } from './posting-group';
import { ReorderOrderService } from './reorder-orders';
import { ItemUnitPriceService } from './unit-prices';
import type { UnitPricesView } from '@/lib/unit-prices';
import { run } from '@/server/domains/finance/action-runner';
import type { ItemPostingView } from '@/lib/item-posting';
import type { ItemCodes } from '@/lib/item-codes';
import type { DraftsResult, ItemVendorRow, ReorderLine, ReplenishmentView } from '@/lib/replenishment';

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

/** What is on its way for the item, over every transfer. */
export async function itemTransitAction(id: unknown): Promise<SettingsResult<TransitSummary>> {
  return await read('inventory:read', async (f, c) => await f.transit(c, itemId(id)));
}

/** The transfers that carried the item, newest first: the ones still on their way, or every one. Pass the cursor an answer gave to carry on. */
export async function itemTransfersAction(id: unknown, scope: unknown, cursor?: unknown): Promise<SettingsResult<TransitTransferPage>> {
  const after = typeof cursor === 'string' && cursor.length > 0 && cursor.length <= 200 ? cursor : null;
  return await read('inventory:read', async (f, c) => await f.transfers(c, itemId(id), scope === 'all' ? 'all' : 'open', after));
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

/** The item's customs (HS) code and the codes KRA eTIMS gave it. */
export async function itemCodesAction(id: unknown): Promise<SettingsResult<ItemCodes>> {
  return await read('products:read', async (f, c) => await f.codes(c, itemId(id)));
}

/** The item's prices and its branch and route prices. Cost comes with it only for a person who may see cost. */
export async function itemPricesAction(id: unknown): Promise<SettingsResult<ItemPrices>> {
  return await read('products:read', async (f, c) => {
    const { canPermission } = await import('@/server/domains/access-control/guard');
    return await f.prices(c, itemId(id), await canPermission('product_costs:read'));
  });
}

export async function itemCoverageAction(id: unknown): Promise<SettingsResult<CoverageFacts>> {
  return await read('products:read', async (f, c) => await f.coverage(c, itemId(id)));
}

export async function itemMovementsAction(id: unknown, cursor?: unknown): Promise<SettingsResult<MovementPage>> {
  const after = typeof cursor === 'number' && Number.isSafeInteger(cursor) && cursor > 0 ? cursor : null;
  return await read('inventory:read', async (f, c) => await f.movements(c, itemId(id), after));
}

/** The documents that carry the item, newest first. Pass the cursor an answer gave to carry on. */
export async function itemDocumentsAction(id: unknown, cursor?: unknown): Promise<SettingsResult<DocumentPage>> {
  const after = typeof cursor === 'string' && cursor.length > 0 && cursor.length <= 200 ? cursor : null;
  return await read('products:read', async (f, c) => await f.documents(c, itemId(id), after));
}

/** Whether this person may see cost, so the page can leave the box out instead of showing a refusal. */
export async function itemCardAccessAction(): Promise<{ cost: boolean; bins: boolean; edit: boolean; discounts: boolean; barcodes: boolean; replenishment: boolean; posting: boolean; unitPrices: boolean }> {
  const { canPermission } = await import('@/server/domains/access-control/guard');
  const [cost, bins, edit, discounts, manageBarcodes, manageReplenishment, editPosting, setPrices] = await Promise.all([
    canPermission('product_costs:read'),
    canPermission('stock:bins_view'),
    canPermission('products:update'),
    canPermission('pricing:manage'),
    canPermission('item_barcodes:manage'),
    canPermission('item_replenishment:manage'),
    canPermission('posting_setup:edit'),
    canPermission('products:set_standard_price'),
  ]);
  return { cost, bins, edit, discounts, barcodes: manageBarcodes, replenishment: manageReplenishment, posting: editPosting, unitPrices: setPrices };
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

/** Makes a code of the shop's own for the item, for a shop whose goods carry none. */
export async function generateItemBarcodeAction(id: unknown, input: { unitId?: unknown; note?: unknown; makePrimary?: unknown }): Promise<SettingsResult<BarcodeRow[]>> {
  return await runSetting('item_barcodes:manage', async (ctx) => await (await barcodes()).generate(ctx.companyId, itemId(id), input, ctx.userId));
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

async function replenishment(): Promise<ItemReplenishmentService> {
  const { drizzleDb } = await import('@/server/db/drizzle/client');
  return new ItemReplenishmentService(drizzleDb, getContainer().decisionLog);
}

function lineId(value: unknown): string {
  if (typeof value !== 'string' || !BARCODE_ID.test(value)) throw new SettingsError('That vendor line could not be found.', 'NOT_FOUND');
  return value;
}

export async function itemReplenishmentAction(id: unknown): Promise<SettingsResult<ReplenishmentView>> {
  return await runSetting('products:read', async (ctx) => await (await replenishment()).view(ctx.companyId, itemId(id)));
}

/** Sets the numbers of the item, or of one place when a place is given. A blank number is not set. */
export async function saveItemNumbersAction(
  id: unknown,
  locationId: unknown,
  input: { reorderPoint?: unknown; reorderMax?: unknown; safetyStock?: unknown; leadTimeDays?: unknown },
): Promise<SettingsResult<ReplenishmentView>> {
  return await runSetting('item_replenishment:manage', async (ctx) => {
    const none = locationId === null || locationId === undefined || locationId === '';
    const place = typeof locationId === 'string' && locationId !== '' ? locationId : null;
    if (!none && (place === null || !BARCODE_ID.test(place))) throw new SettingsError('That place could not be found.', 'NOT_FOUND');
    return await (await replenishment()).setNumbers(ctx.companyId, itemId(id), place, input, ctx.userId);
  });
}

export async function addItemVendorAction(id: unknown, input: Record<string, unknown>): Promise<SettingsResult<ItemVendorRow[]>> {
  return await runSetting('item_replenishment:manage', async (ctx) => await (await replenishment()).addVendor(ctx.companyId, itemId(id), input, ctx.userId));
}

export async function updateItemVendorAction(id: unknown, input: Record<string, unknown>): Promise<SettingsResult<ItemVendorRow[]>> {
  return await runSetting('item_replenishment:manage', async (ctx) => await (await replenishment()).updateVendor(ctx.companyId, lineId(id), input, ctx.userId));
}

export async function removeItemVendorAction(id: unknown): Promise<SettingsResult<ItemVendorRow[]>> {
  return await runSetting('item_replenishment:manage', async (ctx) => await (await replenishment()).removeVendor(ctx.companyId, lineId(id), ctx.userId));
}

export async function makeItemVendorPreferredAction(id: unknown): Promise<SettingsResult<ItemVendorRow[]>> {
  return await runSetting('item_replenishment:manage', async (ctx) => await (await replenishment()).makePreferred(ctx.companyId, lineId(id), ctx.userId));
}

/** The items to order now. Read in steps: pass the cursor an answer gave to carry on. */
export async function needsReorderingAction(cursor?: unknown): Promise<SettingsResult<{ lines: ReorderLine[]; nextCursor: string | null }>> {
  const after = typeof cursor === 'string' && cursor.length > 0 && cursor.length <= 100 ? cursor : null;
  return await runSetting('inventory:read', async (ctx) => await (await replenishment()).needsReordering(ctx.companyId, after));
}

async function postingGroups(): Promise<ItemPostingGroupService> {
  const { drizzleDb } = await import('@/server/db/drizzle/client');
  const c = getContainer();
  return new ItemPostingGroupService(drizzleDb, c.decisionLog, c.finance.postingSetup, c.finance.engine);
}

export async function itemPostingAction(id: unknown): Promise<SettingsResult<ItemPostingView>> {
  return await runSetting('products:read', async (ctx) => await (await postingGroups()).view(ctx.companyId, itemId(id)));
}

/** Gives the item a posting group, or none (null). Changes what reaches the ledger, so it needs the finance permission. */
export async function setItemPostingGroupAction(id: unknown, groupId: unknown): Promise<SettingsResult<ItemPostingView>> {
  return await runSetting('posting_setup:edit', async (ctx) => await (await postingGroups()).set(ctx.companyId, itemId(id), groupId, ctx.userId));
}

/**
 * Makes draft purchase orders, one for each preferred vendor, from items on the reorder list. Needs the permission to create purchase
 * orders. What and how much comes from the server's own reorder list, never from the browser.
 */
export async function makeReorderDraftsAction(productIds: unknown, categoryId: unknown) {
  return await run(
    'purchase_orders:create',
    { surface: 'inventory/reorder', action: 'make_drafts' },
    async (ctx): Promise<DraftsResult> => {
      const { drizzleDb } = await import('@/server/db/drizzle/client');
      const c = getContainer();
      const service = new ReorderOrderService(drizzleDb, await replenishment(), async (fctx, header, lines) =>
        await c.purchaseOrders.saveDraft(fctx, null, header, lines, false),
      );
      return await service.makeDrafts(ctx, { productIds, categoryId });
    },
    ['/admin/vendors/orders'],
  );
}

/** Whether this person may turn the reorder list into draft orders, so the list can leave the button out instead of showing a refusal. */
export async function reorderAccessAction(): Promise<{ makeOrders: boolean }> {
  const { canPermission } = await import('@/server/domains/access-control/guard');
  return { makeOrders: await canPermission('purchase_orders:create') };
}

async function unitPrices(): Promise<ItemUnitPriceService> {
  const { drizzleDb } = await import('@/server/db/drizzle/client');
  return new ItemUnitPriceService(drizzleDb, getContainer().decisionLog);
}

export async function itemUnitPricesAction(id: unknown): Promise<SettingsResult<UnitPricesView>> {
  return await runSetting('products:read', async (ctx) => await (await unitPrices()).view(ctx.companyId, itemId(id)));
}

/** Sets the price of one unit of the item (blank clears it). Needs the permission to set a standard price. */
export async function setItemUnitPriceAction(id: unknown, unitId: unknown, price: unknown): Promise<SettingsResult<UnitPricesView>> {
  return await runSetting('products:set_standard_price', async (ctx) => await (await unitPrices()).set(ctx.companyId, itemId(id), unitId, price, ctx.userId));
}

/** Offers a unit of the item on the web shop, or stops. Needs the permission to change the item. */
export async function setItemUnitShopOfferAction(id: unknown, unitId: unknown, on: unknown): Promise<SettingsResult<UnitPricesView>> {
  return await runSetting('products:update', async (ctx) => await (await unitPrices()).setShopOffer(ctx.companyId, itemId(id), unitId, on, ctx.userId));
}
