import { and, eq, isNull, ne, notInArray, sql, type SQL } from 'drizzle-orm';
import { baseUnitCodeColumn, unitMeta } from '@/server/domains/units/product-units';
import { categories, users, products, productUnits, stockAdjustmentReasons, stockBins, stockBinTypes, stockLocations, stockLots, unitsOfMeasure } from '@/server/db/drizzle/schema';
import { ADJUSTMENT_STATES, ADJUSTMENT_STATE_WORDS } from '@/lib/stock-adjustments';
import { TRACKING_KINDS, TRACKING_WORDS } from '@/lib/lots';
import { PUTAWAY_METHODS, PUTAWAY_METHOD_WORDS } from '@/lib/bins-putaway';
import { REMOVAL_METHODS, REMOVAL_METHOD_WORDS } from '@/lib/bins-removal';
import { TASK_KINDS, TASK_KIND_WORDS } from '@/lib/bins-tasks';
import type { PermissionKey } from '@/server/domains/access-control/permissions';
import {
  ASSIGNMENT_ROLES,
  ASSIGNMENT_ROLE_HINTS,
  ASSIGNMENT_ROLE_WORDS,
} from '@/lib/bins-assignments';
import {
  BIN_ROLES,
  BIN_ROLE_DEFAULTS,
  BIN_ROLE_WORDS,
  CODE_SEPARATORS,
  MIXING_RULES,
  STORAGE_CLASSES,
  STORAGE_CLASS_WORDS,
  type StorageClass,
} from '@/lib/bins';
import { LOCATION_KINDS, isSalesChannel } from '@/lib/stock';
import { drizzleDb } from '@/server/db/drizzle/client';
import { TRANSFER_SORTS } from '@/lib/transfer-register';
import { unitsOfItem as unitsOfProduct } from '@/server/domains/vendors/po-units';
import { MOVE_KINDS, MOVE_WORDS } from '@/lib/stock-moves';
import {
  COUNT_STATES,
  COUNT_STATE_WORDS,
  TRANSFER_STATES,
  TRANSFER_STATE_WORDS,
} from '@/lib/stock-documents';
import {
  LookupFilterError,
  acceptFilters,
  staticSource,
  tableSource,
  type LookupSource,
} from '@/server/domains/lookups/runner';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const text = (v: unknown): string => (typeof v === 'string' ? v : '');

/**
 * The places stock can be held, for choosing where a transfer leaves, arrives, or a count is made. Active places only, and never the
 * transit places the system makes for transfers on their way. Filters: `exclude` (one place left out, such as the sender when
 * choosing the receiver) and `channel` (only places that sell to that sales channel).
 */
const locations = tableSource({
  key: 'stock-locations',
  permission: 'stock:read',
  table: stockLocations,
  id: stockLocations.id,
  label: stockLocations.code,
  searchColumns: [stockLocations.code, stockLocations.name],
  select: {
    name: stockLocations.name,
    kind: stockLocations.kind,
    isDefault: stockLocations.isDefault,
  },
  scope: ({ filters }) => {
    const { exclude, channel, ...rest } = filters;
    if (Object.keys(rest).length > 0) throw new LookupFilterError('Unsupported filter.');
    const conditions: SQL[] = [
      eq(stockLocations.isActive, true),
      ne(stockLocations.kind, 'transit'),
      sql`${stockLocations.companyId} = stock_current_company()`,
    ];
    if (exclude !== undefined) {
      if (!UUID.test(exclude)) throw new LookupFilterError('That is not a valid choice.');
      conditions.push(ne(stockLocations.id, exclude));
    }
    if (channel !== undefined) {
      if (!isSalesChannel(channel)) throw new LookupFilterError('That is not a valid choice.');
      conditions.push(sql`${channel} = ANY (${stockLocations.sellsChannels})`);
    }
    return [and(...conditions) ?? eq(stockLocations.isActive, true)];
  },
  toOption: (row) => ({
    id: text(row.id),
    label: `${text(row.label)} · ${text(row.name)}`,
    description: null,
    badge: row.isDefault === true ? 'Default' : null,
    meta: { code: text(row.label), name: text(row.name), kind: text(row.kind) },
  }),
});

/**
 * Products to put on a transfer or a count. With the filter `at` (a location), only products that have stock there: a transfer can
 * only send what the sender holds. Never shows how much, only that there is some.
 */
const stockProducts = tableSource({
  key: 'stock-products',
  permission: 'stock:read',
  table: products,
  id: products.id,
  label: products.name,
  searchColumns: [products.name, products.sku, products.stockCode],
  select: { sku: products.sku, unit: baseUnitCodeColumn },
  scope: ({ filters }) => {
    const { at, ...rest } = filters;
    if (Object.keys(rest).length > 0) throw new LookupFilterError('Unsupported filter.');
    const conditions: SQL[] = [isNull(products.deletedAt), eq(products.inventoryKind, 'inventory')];
    if (at !== undefined) {
      if (!UUID.test(at)) throw new LookupFilterError('That is not a valid choice.');
      conditions.push(
        sql`EXISTS (SELECT 1 FROM stock_balances b WHERE b.product_id = ${products.id} AND b.location_id = ${at}::uuid AND b.on_hand > 0)`,
      );
    }
    return [and(...conditions) ?? isNull(products.deletedAt)];
  },
  toOption: (row) => ({
    id: text(row.id),
    label: text(row.label),
    description: text(row.sku) === '' ? null : text(row.sku),
    badge: null,
    meta: unitMeta(row),
  }),
});

const KIND_WORDS: Record<string, { label: string; hint: string }> = {
  warehouse: { label: 'Warehouse', hint: 'Stores stock and can supply orders' },
  store: { label: 'Shop or store', hint: 'Sells to customers and holds the stock on its shelves' },
  van: { label: 'Van or vehicle', hint: 'Stock a rider carries on a run' },
  quarantine: { label: 'Quarantine', hint: 'Held for inspection; never sold from' },
  damaged: { label: 'Damaged or scrap', hint: 'Not for sale' },
  consignment_in: {
    label: 'Consignment (held for a supplier)',
    hint: 'Stock that is not yet bought',
  },
};

/** The kinds of place a person can make. A transit place is made by the system for a transfer on its way. */
/** The units a product can be moved in: its own first, then its cases and packs. Only the product is asked for; what each holds is read here. */
const itemUnits = staticSource({
  key: 'stock-item-units',
  permission: 'stock:read',
  items: async ({ filters }) => {
    const { product, ...rest } = filters;
    if (Object.keys(rest).length > 0 || product === undefined || product === '' || product.length > 100) throw new LookupFilterError('Choose the product first.');
    const list = await unitsOfProduct(drizzleDb, product);
    if (list === null) throw new LookupFilterError('That product does not exist.');
    const own = list[0];
    return list.map((u) => ({
      id: u.code,
      label: u.code,
      description: u.perBase === 1 ? `${u.name} · the product's own unit` : `${u.name} · 1 ${u.code} = ${String(u.perBase)} ${own?.code ?? ''}`.trim(),
      badge: null,
      meta: { perBase: String(u.perBase) },
    }));
  },
});

/** Every unit that is on, for changing the unit of many lines at once; a line takes it only if its product is kept in that unit. */
const transferUnits = tableSource({
  key: 'stock-transfer-units',
  permission: 'stock:read',
  table: unitsOfMeasure,
  id: unitsOfMeasure.code,
  label: unitsOfMeasure.code,
  searchColumns: [unitsOfMeasure.code, unitsOfMeasure.name],
  select: { name: unitsOfMeasure.name },
  scope: ({ filters }) => {
    acceptFilters(filters, {});
    return [eq(unitsOfMeasure.isActive, true)];
  },
  toOption: (row) => ({ id: text(row.id), label: text(row.label), description: text(row.name), badge: null }),
});

const kinds = staticSource({
  key: 'stock-location-kinds',
  permission: 'stock:read',
  items: ({ filters }) => {
    acceptFilters(filters, {});
    return LOCATION_KINDS.filter((k) => k !== 'transit').map((k) => ({
      id: k,
      label: KIND_WORDS[k]?.label ?? k,
      description: KIND_WORDS[k]?.hint ?? null,
    }));
  },
});

const transferStates = staticSource({
  key: 'stock-transfer-states',
  permission: 'stock:read',
  items: ({ filters }) => {
    acceptFilters(filters, {});
    return TRANSFER_STATES.map((s) => ({
      id: s,
      label: TRANSFER_STATE_WORDS[s].label,
      description: null,
    }));
  },
});

const transferSorts = staticSource({
  key: 'stock-transfer-sorts',
  permission: 'stock:read',
  items: ({ filters }) => {
    acceptFilters(filters, {});
    return Object.entries(TRANSFER_SORTS).map(([id, label]) => ({ id, label, description: null }));
  },
});

const countModes = staticSource({
  key: 'stock-count-modes',
  permission: 'stock:read',
  items: ({ filters }) => {
    acceptFilters(filters, {});
    return [
      {
        id: 'cycle',
        label: 'Cycle count: some products',
        description: 'Count the products you choose',
      },
      {
        id: 'full',
        label: 'Full count: everything the place holds',
        description: 'Lists every product with stock there',
      },
      {
        id: 'bin',
        label: 'Count by bin: each shelf and batch',
        description: 'Lists every bin, or one aisle, and what each should hold',
      },
    ];
  },
});

const countStates = staticSource({
  key: 'stock-count-states',
  permission: 'stock:read',
  items: ({ filters }) => {
    acceptFilters(filters, {});
    return COUNT_STATES.map((s) => ({
      id: s,
      label: COUNT_STATE_WORDS[s].label,
      description: null,
    }));
  },
});

/** What to do with stock that did not arrive. */
const settlements = staticSource({
  key: 'stock-transfer-settlements',
  permission: 'stock:read',
  items: ({ filters }) => {
    acceptFilters(filters, {});
    return [
      {
        id: 'write_off',
        label: 'It is lost: write it off',
        description: 'The company owns less, and the books record the loss',
      },
      {
        id: 'return_to_source',
        label: 'Send it back to the sender',
        description: 'It returns to where it left from',
      },
    ];
  },
});

/** The bin types of the company, for choosing what a bin is for. */
const binTypes = tableSource({
  key: 'stock-bin-types',
  permission: 'stock:bins_view',
  table: stockBinTypes,
  id: stockBinTypes.id,
  label: stockBinTypes.name,
  searchColumns: [stockBinTypes.name, stockBinTypes.code],
  select: { code: stockBinTypes.code, sellable: stockBinTypes.countsAsAvailable },
  scope: ({ filters }) => {
    acceptFilters(filters, {});
    return [
      and(
        eq(stockBinTypes.isActive, true),
        sql`${stockBinTypes.companyId} = stock_current_company()`,
      ) ?? eq(stockBinTypes.isActive, true),
    ];
  },
  toOption: (row) => ({
    id: text(row.id),
    label: text(row.label),
    description: row.sellable === true ? 'Stock here can be sold' : 'Stock here is not for sale',
    badge: null,
  }),
});

const binRoles = staticSource({
  key: 'stock-bin-roles',
  permission: 'stock:bins_view',
  items: ({ filters }) => {
    acceptFilters(filters, {});
    return BIN_ROLES.map((r) => ({
      id: r,
      label: BIN_ROLE_WORDS[r],
      description: BIN_ROLE_DEFAULTS[r].countsAsAvailable
        ? 'Stock here can be sold'
        : 'Stock here is not for sale',
    }));
  },
});

const storageClasses = staticSource({
  key: 'stock-storage-classes',
  permission: 'stock:bins_view',
  items: ({ filters }) => {
    acceptFilters(filters, {});
    return STORAGE_CLASSES.map((c) => ({
      id: c,
      label: STORAGE_CLASS_WORDS[c],
      description: null,
    }));
  },
});

const MIXING_WORDS: Record<string, { label: string; hint: string }> = {
  any: { label: 'Anything', hint: 'Different products and batches may share the bin' },
  one_product: { label: 'One product', hint: 'Only one product, any batch' },
  one_lot: { label: 'One batch', hint: 'Only one product and one batch' },
};
const mixingRules = staticSource({
  key: 'stock-bin-mixing',
  permission: 'stock:bins_view',
  items: ({ filters }) => {
    acceptFilters(filters, {});
    return MIXING_RULES.map((m) => ({
      id: m,
      label: MIXING_WORDS[m]?.label ?? m,
      description: MIXING_WORDS[m]?.hint ?? null,
    }));
  },
});

const binSetupChoices = staticSource({
  key: 'stock-bin-unavailable-handling',
  permission: 'stock:bins_view',
  items: ({ filters }) => {
    acceptFilters(filters, {});
    return [
      {
        id: 'column',
        label: 'Marked inside the same location',
        description: 'A quarantine shelf in the warehouse; moving stock there is one move',
      },
      {
        id: 'locations',
        label: 'Kept in a location of its own',
        description: 'Quarantine and damaged stock sit in their own locations',
      },
    ];
  },
});

const binPickingChoices = staticSource({
  key: 'stock-bin-picking',
  permission: 'stock:bins_view',
  items: ({ filters }) => {
    acceptFilters(filters, {});
    return [
      {
        id: 'system',
        label: 'The system chooses',
        description: 'A sale takes stock from the bin the rules choose, oldest first',
      },
      {
        id: 'manual',
        label: 'A person chooses afterwards',
        description:
          'The sale takes from the unassigned bin; a person corrects it on the move screen',
      },
    ];
  },
});

const binSeparators = staticSource({
  key: 'stock-bin-separators',
  permission: 'stock:bins_view',
  items: ({ filters }) => {
    acceptFilters(filters, {});
    return CODE_SEPARATORS.map((s) => ({
      id: s,
      label: s,
      description: `For example A${s}03${s}2`,
    }));
  },
});

/**
 * The bins of one location that stock can be put in, for choosing where a product belongs. The filter `location` is required;
 * `for` = `pick_face` keeps only bins of a type that orders are picked from.
 */
const binSource = (key: string, permission: PermissionKey, wholeLayout = false) =>
  tableSource({
    key,
    permission,
    table: stockBins,
    id: stockBins.id,
    label: stockBins.fullCode,
    searchColumns: [stockBins.fullCode, stockBins.labelCode],
    select: { storageClass: stockBins.storageClass },
    scope: ({ filters }) => {
      const { location, for: purpose, ...rest } = filters;
      if (Object.keys(rest).length > 0 || location === undefined || !UUID.test(location))
        throw new LookupFilterError('Unsupported filter.');
      const conditions: SQL[] = [
        wholeLayout ? sql`true` : eq(stockBins.isLeaf, true),
        eq(stockBins.isActive, true),
        wholeLayout ? sql`true` : eq(stockBins.isSystem, false),
        sql`${stockBins.companyId} = stock_current_company()`,
        sql`${stockBins.locationId} = ${location}::uuid`,
      ];
      if (purpose !== undefined) {
        if (purpose !== 'pick_face' && purpose !== 'putaway')
          throw new LookupFilterError('That is not a valid choice.');
        conditions.push(
          sql`EXISTS (SELECT 1 FROM stock_bin_types t WHERE t.id = ${stockBins.binTypeId} AND ${sql.raw(purpose === 'putaway' ? 't.allows_putaway' : 't.allows_pick')})`,
        );
      }
      return [and(...conditions) ?? eq(stockBins.isLeaf, true)];
    },
    toOption: (row) => ({
      id: text(row.id),
      label: text(row.label),
      description: STORAGE_CLASS_WORDS[text(row.storageClass) as StorageClass],
      badge: null,
    }),
  });

const bins = binSource('stock-bins', 'stock:bins_view');
/** The same list for people who count: they may not have the layout permission. `countPlaces` also offers containers, to limit a count to an aisle. */
const countBins = binSource('stock-count-bins', 'stock:count');
const countPlaces = binSource('stock-count-places', 'stock:count', true);
/** The same list for people who adjust stock. */
const adjustBins = binSource('stock-adjust-bins', 'stock:adjust');

const adjustmentStates = staticSource({
  key: 'stock-adjustment-states',
  permission: 'stock:read',
  items: ({ filters }) => {
    acceptFilters(filters, {});
    return ADJUSTMENT_STATES.map((s) => ({ id: s, label: ADJUSTMENT_STATE_WORDS[s].label, description: null }));
  },
});

/** The reasons a company gives for adjusting stock. The filter `direction` (gain or loss) keeps the reasons that fit that way round; stopped reasons are left out. */
const adjustmentReasons = tableSource({
  key: 'stock-adjust-reasons',
  permission: 'stock:read',
  table: stockAdjustmentReasons,
  id: stockAdjustmentReasons.code,
  label: stockAdjustmentReasons.name,
  searchColumns: [stockAdjustmentReasons.name, stockAdjustmentReasons.code],
  select: { direction: stockAdjustmentReasons.direction, requiresNote: stockAdjustmentReasons.requiresNote },
  scope: ({ filters }) => {
    const { direction, ...rest } = filters;
    if (Object.keys(rest).length > 0) throw new LookupFilterError('Unsupported filter.');
    const conditions: SQL[] = [eq(stockAdjustmentReasons.isActive, true), sql`${stockAdjustmentReasons.companyId} = stock_current_company()`];
    if (direction !== undefined) {
      if (direction !== 'gain' && direction !== 'loss') throw new LookupFilterError('That is not a valid choice.');
      conditions.push(sql`${stockAdjustmentReasons.direction} IN ('either', ${direction})`);
    }
    return [and(...conditions) ?? eq(stockAdjustmentReasons.isActive, true)];
  },
  toOption: (row) => ({ id: text(row.id), label: text(row.label), description: null, badge: null, meta: { direction: text(row.direction), requiresNote: row.requiresNote === true ? 'yes' : 'no' } }),
});

/** The units one item can be counted in: its base unit and the others it is kept in. The filter `product` is required. */
const unitsOfItem = (key: string, permission: PermissionKey) =>
  tableSource({
    key,
    permission,
    table: unitsOfMeasure,
    id: unitsOfMeasure.id,
    label: unitsOfMeasure.name,
    searchColumns: [unitsOfMeasure.name, unitsOfMeasure.code],
    select: { code: unitsOfMeasure.code },
    scope: ({ filters }) => {
      const { product, ...rest } = filters;
      if (Object.keys(rest).length > 0 || product === undefined || product.length > 80) throw new LookupFilterError('Unsupported filter.');
      return [
        sql`(${unitsOfMeasure.id} = (SELECT base_unit_id FROM products WHERE id = ${product}) OR ${unitsOfMeasure.id} IN (SELECT ${productUnits.unitId} FROM ${productUnits} WHERE ${productUnits.productId} = ${product}))`,
      ];
    },
    toOption: (row) => ({ id: text(row.id), label: text(row.label), description: text(row.code), badge: null }),
  });
const adjustmentUnits = unitsOfItem('stock-adjust-units', 'stock:read');
/** The same list for people who receive goods. */
const receivingUnits = unitsOfItem('receiving-units', 'rgn:create');
/** The same list of bins for people who receive goods. */
const receivingBins = binSource('receiving-bins', 'rgn:create');

/** Where received goods may go: active places, never the transit places. Each says whether it uses bins, so the form can ask for a bin. */
const receivingLocations = tableSource({
  key: 'receiving-locations',
  permission: 'rgn:create',
  table: stockLocations,
  id: stockLocations.id,
  label: stockLocations.code,
  searchColumns: [stockLocations.code, stockLocations.name],
  select: { name: stockLocations.name, binMode: stockLocations.binMode, isDefault: stockLocations.isDefault },
  scope: ({ filters }) => {
    if (Object.keys(filters).length > 0) throw new LookupFilterError('Unsupported filter.');
    return [eq(stockLocations.isActive, true), ne(stockLocations.kind, 'transit'), sql`${stockLocations.companyId} = stock_current_company()`];
  },
  toOption: (row) => ({
    id: text(row.id),
    label: `${text(row.label)} · ${text(row.name)}`,
    description: null,
    badge: row.isDefault === true ? 'Default' : null,
    meta: { binMode: text(row.binMode) },
  }),
});

const assignmentRoles = staticSource({
  key: 'stock-assignment-roles',
  permission: 'stock:bins_view',
  items: ({ filters }) => {
    acceptFilters(filters, {});
    return ASSIGNMENT_ROLES.map((r) => ({
      id: r,
      label: ASSIGNMENT_ROLE_WORDS[r],
      description: ASSIGNMENT_ROLE_HINTS[r],
    }));
  },
});

const putawayMethods = staticSource({
  key: 'stock-putaway-methods',
  permission: 'stock:bins_view',
  items: ({ filters }) => {
    acceptFilters(filters, {});
    return PUTAWAY_METHODS.map((m) => ({ id: m, label: PUTAWAY_METHOD_WORDS[m].label, description: PUTAWAY_METHOD_WORDS[m].hint }));
  },
});

const removalMethods = staticSource({
  key: 'stock-removal-methods',
  permission: 'stock:bins_view',
  items: ({ filters }) => {
    acceptFilters(filters, {});
    return REMOVAL_METHODS.map((m) => ({ id: m, label: REMOVAL_METHOD_WORDS[m].label, description: REMOVAL_METHOD_WORDS[m].hint }));
  },
});

const taskKinds = staticSource({
  key: 'stock-task-kinds',
  permission: 'stock:bins_view',
  items: ({ filters }) => {
    acceptFilters(filters, {});
    return TASK_KINDS.map((k) => ({ id: k, label: TASK_KIND_WORDS[k], description: null }));
  },
});

const speedClasses = staticSource({
  key: 'stock-speed-classes',
  permission: 'stock:bins_view',
  items: ({ filters }) => {
    acceptFilters(filters, {});
    return [
      { id: 'A', label: 'A: sells fastest', description: 'About the top 80% of picks' },
      { id: 'B', label: 'B: sells steadily', description: 'The next 15%' },
      { id: 'C', label: 'C: sells slowly', description: 'The rest' },
    ];
  },
});

/** The item categories a category's default bin can be set for. */
const stockCategories = tableSource({
  key: 'stock-categories',
  permission: 'stock:bins_view',
  table: categories,
  id: categories.id,
  label: categories.name,
  searchColumns: [categories.name],
  select: {},
  scope: ({ filters }) => {
    acceptFilters(filters, {});
    return [eq(categories.isActive, true)];
  },
  toOption: (row) => ({ id: text(row.id), label: text(row.label), description: null, badge: null }),
});

/** Staff who can be given a job list: active, and not a customer, vendor or rider. */
const stockStaff = tableSource({
  key: 'stock-staff',
  permission: 'stock:tasks_manage',
  table: users,
  id: users.id,
  label: users.name,
  searchColumns: [users.name, users.email],
  select: { email: users.email },
  scope: ({ filters }) => {
    acceptFilters(filters, {});
    return [and(eq(users.status, 'active'), eq(users.isActive, true), ne(users.role, 'customer'), notInArray(users.role, ['vendor', 'rider'])) ?? sql`false`];
  },
  toOption: (row) => ({ id: text(row.id), label: text(row.label), description: text(row.email), badge: null }),
});

const trackingKinds = staticSource({
  key: 'stock-tracking-kinds',
  permission: 'stock:bins_view',
  items: ({ filters }) => {
    acceptFilters(filters, {});
    return TRACKING_KINDS.map((k) => ({ id: k, label: TRACKING_WORDS[k], description: null }));
  },
});

/** The kinds of stock movement, for narrowing the Stock moves list. */
const moveKinds = staticSource({
  key: 'stock-move-kinds',
  permission: 'inventory:read',
  items: ({ filters }) => {
    if (Object.keys(filters).length > 0) throw new LookupFilterError('Unsupported filter.');
    return MOVE_KINDS.map((k) => ({ id: k, label: MOVE_WORDS[k], description: null }));
  },
});

/**
 * The batches of one product that can be sold now: good, not expired, with some in bins that are for sale. A sale line that asks for a
 * batch picks from this list; the server checks the choice again when the order is saved. The `product` filter names the product.
 */
const saleBatches = tableSource({
  key: 'stock-sale-batches',
  permission: 'products:read',
  table: stockLots,
  id: stockLots.id,
  label: stockLots.code,
  searchColumns: [stockLots.code],
  select: {
    expiresOn: stockLots.expiresOn,
    // Written with the table's own name: in a one-table select the column would be printed without it and read as the inner table's.
    room: sql`coalesce((SELECT sum(b.on_hand - b.allocated) FROM stock_bin_balances b WHERE b.lot_id = stock_lots.id AND NOT b.unavailable), 0)`,
  },
  scope: ({ filters }) => {
    const { product, ...rest } = filters;
    if (Object.keys(rest).length > 0 || product === undefined || product === '' || product.length > 100) throw new LookupFilterError('Choose the product first.');
    return [
      eq(stockLots.productId, product),
      eq(stockLots.state, 'ok'),
      sql`(${stockLots.expiresOn} IS NULL OR ${stockLots.expiresOn} >= current_date)`,
      sql`EXISTS (SELECT 1 FROM stock_bin_balances b WHERE b.lot_id = ${stockLots.id} AND NOT b.unavailable AND b.on_hand > b.allocated)`,
    ];
  },
  toOption: (row) => {
    const room = Number(row.room);
    const expires = typeof row.expiresOn === 'string' ? row.expiresOn : null;
    return { id: text(row.id), label: text(row.label), description: `${expires === null ? 'No expiry' : `Expires ${expires}`} · ${String(room)} to sell`, badge: null };
  },
});

export const STOCK_LOOKUP_SOURCES: LookupSource[] = [
  itemUnits,
  transferUnits,
  transferSorts,
  saleBatches,
  moveKinds,
  locations,
  kinds,
  stockProducts,
  transferStates,
  countStates,
  countModes,
  settlements,
  binTypes,
  binRoles,
  storageClasses,
  mixingRules,
  binSetupChoices,
  binPickingChoices,
  binSeparators,
  bins,
  assignmentRoles,
  trackingKinds,
  countBins,
  countPlaces,
  putawayMethods,
  removalMethods,
  taskKinds,
  speedClasses,
  stockCategories,
  stockStaff,
  adjustBins,
  adjustmentStates,
  adjustmentReasons,
  adjustmentUnits,
  receivingUnits,
  receivingBins,
  receivingLocations,
];
