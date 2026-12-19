import {
  itemBarcodesAction,
  itemBatchesAction,
  itemBinsAction,
  itemCostAction,
  itemCoverageAction,
  itemHeaderAction,
  itemLocationsAction,
  itemOnOrderAction,
  itemTransitAction,
  itemPostingAction,
  itemPricesAction,
  itemCodesAction,
  itemUnitPricesAction,
  itemReplenishmentAction,
  itemUnitsAction,
} from '@/server/domains/item-card/actions';
import type { BatchRow, BinStockRow, CostFacts, CoverageFacts, ItemHeader, LocationStockRow, OnOrderRow, TransitSummary } from '@/lib/item-card';
import type { BarcodeRow, ItemUnit } from '@/lib/barcodes';
import type { ReplenishmentView } from '@/lib/replenishment';
import type { ItemPostingView } from '@/lib/item-posting';
import type { ItemPrices } from '@/lib/item-prices';
import type { ItemCodes } from '@/lib/item-codes';
import type { UnitPricesView } from '@/lib/unit-prices';
import type { Answer } from './boxes';

/** Everything the card reads, as answers still on their way. The page starts them; each box waits only for its own. */
export interface ItemCardAnswers {
  header: Answer<ItemHeader>;
  locations: Answer<LocationStockRow[]>;
  onOrder: Answer<OnOrderRow[]>;
  transit: Answer<TransitSummary>;
  batches: Answer<BatchRow[]>;
  coverage: Answer<CoverageFacts>;
  bins: Answer<BinStockRow[]> | null;
  cost: Answer<CostFacts> | null;
  barcodes: Answer<BarcodeRow[]>;
  units: Answer<ItemUnit[]>;
  replenishment: Answer<ReplenishmentView>;
  posting: Answer<ItemPostingView>;
  unitPrices: Answer<UnitPricesView>;
  prices: Answer<ItemPrices>;
  codes: Answer<ItemCodes>;
}

export interface ItemCardAccess {
  cost: boolean;
  bins: boolean;
  edit: boolean;
  discounts: boolean;
  /** May add, change and remove barcodes. */
  barcodes: boolean;
  /** May set the reorder numbers and the vendors of the item. */
  replenishment: boolean;
  /** May give the item a finance posting group. */
  posting: boolean;
  /** May set the price of a unit of the item. */
  unitPrices: boolean;
}

/** Starts every read the person may make, at once. The server page and the client (when the item is saved) both call it. */
export function startItemCardReads(productId: string, access: ItemCardAccess): ItemCardAnswers {
  return {
    header: itemHeaderAction(productId),
    locations: itemLocationsAction(productId),
    onOrder: itemOnOrderAction(productId),
    transit: itemTransitAction(productId),
    batches: itemBatchesAction(productId),
    coverage: itemCoverageAction(productId),
    bins: access.bins ? itemBinsAction(productId) : null,
    cost: access.cost ? itemCostAction(productId) : null,
    barcodes: itemBarcodesAction(productId),
    units: itemUnitsAction(productId),
    replenishment: itemReplenishmentAction(productId),
    posting: itemPostingAction(productId),
    unitPrices: itemUnitPricesAction(productId),
    prices: itemPricesAction(productId),
    codes: itemCodesAction(productId),
  };
}

