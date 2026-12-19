import { baseUnitCodes } from '@/server/domains/units/product-units';
import { sql } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { categoryChain } from '@/server/domains/catalog/category-tree';
import { roundQty } from '@/lib/decimal';
import { effectiveStandardPrice, hasOwnStandardPrice } from '@/lib/standard-price';
import type { ItemPrices, ListPrice } from '@/lib/item-prices';
import type { ItemCodes, KraRegistration, KraRegistrationStatus } from '@/lib/item-codes';
import { effectiveHsCode } from '@/lib/hs-code';
import type { ScopeDimension, Scopes } from '@/server/domains/pricing/domain/types';
import { describeScopes } from '@/server/domains/pricing/domain/rules';
import {
  availableAt,
  discountReach,
  OPEN_PURCHASE_STATUSES,
  openQuantity,
  type BatchRow,
  type BinStockRow,
  type CostFacts,
  type CoverageFacts,
  type CoverDiscount,
  type CoverPriceList,
  type ItemHeader,
  type LocationStockRow,
  type MovementPage,
  type DocumentKind,
  type DocumentPage,
  documentCursor,
  parseDocumentCursor,
  type OnOrderRow,
  type TransitSummary,
  type TransitTransferPage,
} from '@/lib/item-card';
import { decodeCursor, encodeCursor } from '@/server/domains/lookups/request';
import type { DiscountTarget } from '@/server/domains/pricing/domain/discounts';
import type { MixConfig } from '@/server/domains/pricing/domain/mix';

/** What the database hands back for a plain column. */
type Cell = string | number | boolean | Date | null;
type Row = Record<string, Cell>;
type RuleRow = Row & { target: DiscountTarget | null; mix: MixConfig | null };

const num = (value: Cell | undefined): number => (value === null || value === undefined ? 0 : Number(value));
const text = (value: Cell | undefined): string | null => (value === null || value === undefined ? null : String(value));
const day = (value: Cell | undefined): string | null => {
  if (value === null || value === undefined) return null;
  return value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10);
};
const instant = (value: Cell | undefined): string => (value instanceof Date ? value.toISOString() : String(value));

/** The most price lists the item card shows for one item; it says so when there are more. */
const MAX_PRICE_LISTS = 50;

const OPEN = sql.join(
  OPEN_PURCHASE_STATUSES.map((s) => sql`${s}`),
  sql`, `,
);

/**
 * The facts on the item card, each read on its own. Every read is scoped to the company, names its columns, and is one query (or
 * two) however many places, batches or orders the item has: nothing here loops over rows to ask again. Stock figures come from the
 * balances and the bin ledger, never from the old counters on the product. Design: docs/architecture/item-card.md §5.
 */
export class ItemFacts {
  constructor(private readonly db: DrizzleDb) {}

  /** The item and the figures people look at first, or null when there is no such item. */
  async header(companyId: string, productId: string): Promise<ItemHeader | null> {
    const found = [
      ...(await this.db.execute<Row>(sql`
        SELECT p.id, p.name, p.sku, p.stock_code, p.image_url, p.category_name, p.brand, p.inventory_kind, p.tracking,
               p.is_active, p.is_sellable, p.show_on_web_shop, u.code AS unit_code
        FROM products p
        LEFT JOIN units_of_measure u ON u.id = p.base_unit_id
        WHERE p.id = ${productId} AND p.deleted_at IS NULL
        LIMIT 1`)),
    ][0];
    if (found === undefined) return null;
    const [stock, ordered, transit] = await Promise.all([this.locations(companyId, productId), this.onOrder(companyId, productId), this.transit(companyId, productId)]);
    const active = stock.filter((l) => l.isActive);
    const selling = active.filter((l) => l.isSellable);
    return {
      id: String(found.id),
      name: String(found.name),
      sku: String(found.sku),
      stockCode: String(found.stock_code),
      imageUrl: text(found.image_url) ?? '',
      categoryName: text(found.category_name) ?? '',
      brand: text(found.brand),
      inventoryKind: String(found.inventory_kind),
      tracking: String(found.tracking) as ItemHeader['tracking'],
      isActive: found.is_active === true,
      isSellable: found.is_sellable === true,
      showOnWebShop: found.show_on_web_shop === true,
      unitCode: text(found.unit_code),
      onHand: roundQty(active.reduce((n, l) => n + l.onHand, 0)),
      reserved: roundQty(active.reduce((n, l) => n + l.reserved, 0)),
      unavailable: roundQty(active.reduce((n, l) => n + l.unavailable, 0)),
      available: roundQty(selling.reduce((n, l) => n + l.available, 0)),
      onOrder: roundQty(ordered.reduce((n, o) => n + o.open, 0)),
      onItsWay: transit.onItsWay,
    };
  }

  /** Stock at each place that holds or ever held the item. The shards of one balance are added up in the query. */
  async locations(companyId: string, productId: string): Promise<LocationStockRow[]> {
    const rows = await this.db.execute<Row>(sql`
      SELECT l.id, l.code, l.name, l.kind, l.is_active, l.is_sellable, l.bin_mode,
             coalesce(sum(b.on_hand), 0) AS on_hand, coalesce(sum(b.reserved), 0) AS reserved, coalesce(sum(b.unavailable), 0) AS unavailable
      FROM stock_balances b
      JOIN stock_locations l ON l.id = b.location_id AND l.company_id = b.company_id
      WHERE b.company_id = ${companyId}::uuid AND b.product_id = ${productId} AND l.kind <> 'transit'
      GROUP BY l.id, l.code, l.name, l.kind, l.is_active, l.is_sellable, l.bin_mode
      ORDER BY l.is_default DESC, l.name`);
    const unit = (await baseUnitCodes(this.db, [productId])).get(productId) ?? '';
    return [...rows].map((r) => {
      const onHand = num(r.on_hand);
      const reserved = num(r.reserved);
      const unavailable = num(r.unavailable);
      return {
        locationId: String(r.id),
        code: String(r.code),
        name: String(r.name),
        kind: String(r.kind),
        isActive: r.is_active === true,
        isSellable: r.is_sellable === true,
        binMode: String(r.bin_mode),
        onHand,
        reserved,
        unavailable,
        available: availableAt(onHand, reserved, unavailable),
        unit,
      };
    });
  }

  /**
   * What is on its way for the item, and how many transfers carry it. Read from the transfers' own lines, so it is one query whether the
   * item has been on three transfers or ten thousand, and it counts the same stock the transit place holds.
   */
  async transit(companyId: string, productId: string): Promise<TransitSummary> {
    const [row] = await this.db.execute<Row>(sql`
      SELECT count(*) FILTER (WHERE d.state IN ('shipped', 'partly_received') AND l.shipped_quantity > l.received_quantity + l.written_off_quantity + l.returned_quantity)::int AS open,
             count(*) FILTER (WHERE d.state NOT IN ('shipped', 'partly_received'))::int AS finished,
             coalesce(sum(l.shipped_quantity - l.received_quantity - l.written_off_quantity - l.returned_quantity) FILTER (WHERE d.state IN ('shipped', 'partly_received')), 0) AS on_its_way
        FROM stock_document_lines l
        JOIN stock_documents d ON d.id = l.document_id
       WHERE l.product_id = ${productId} AND d.company_id = ${companyId}::uuid AND d.kind = 'transfer' AND d.shipped_at IS NOT NULL`);
    const unit = (await baseUnitCodes(this.db, [productId])).get(productId) ?? '';
    return { onItsWay: roundQty(num(row?.on_its_way)), open: num(row?.open), finished: num(row?.finished), unit };
  }

  /** The transfers that carried the item, newest sent first, a page at a time: the ones still on their way, or all of them. */
  async transfers(companyId: string, productId: string, scope: 'open' | 'all', cursor: string | null, pageSize = 25): Promise<TransitTransferPage> {
    const after = cursor === null ? null : decodeCursor(cursor);
    const rows = await this.db.execute<Row>(sql`
      SELECT d.id, d.number, d.state, fl.code AS from_code, tl.code AS to_code,
             to_char(d.shipped_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS key,
             l.shipped_quantity AS sent, l.received_quantity AS received, l.written_off_quantity AS lost, l.returned_quantity AS sent_back
        FROM stock_document_lines l
        JOIN stock_documents d ON d.id = l.document_id
        LEFT JOIN stock_locations fl ON fl.id = d.from_location_id
        LEFT JOIN stock_locations tl ON tl.id = d.to_location_id
       WHERE l.product_id = ${productId} AND d.company_id = ${companyId}::uuid AND d.kind = 'transfer' AND d.shipped_at IS NOT NULL
         ${scope === 'open' ? sql`AND d.state IN ('shipped', 'partly_received') AND l.shipped_quantity > l.received_quantity + l.written_off_quantity + l.returned_quantity` : sql``}
         ${after === null ? sql`` : sql`AND (d.shipped_at, d.id) < (${after.k}::timestamptz, ${after.id}::uuid)`}
       ORDER BY d.shipped_at DESC, d.id DESC
       LIMIT ${pageSize + 1}`);
    const unit = (await baseUnitCodes(this.db, [productId])).get(productId) ?? '';
    const page = [...rows].slice(0, pageSize);
    const last = page.at(-1);
    return {
      rows: page.map((r) => {
        const sent = num(r.sent);
        const received = num(r.received);
        const lost = num(r.lost);
        const sentBack = num(r.sent_back);
        return {
          transferId: String(r.id),
          number: String(r.number),
          state: String(r.state),
          fromCode: text(r.from_code) ?? '',
          toCode: text(r.to_code) ?? '',
          sentAt: String(r.key),
          sent,
          received,
          lost,
          sentBack,
          onItsWay: roundQty(sent - received - lost - sentBack),
          unit,
        };
      }),
      nextCursor: rows.length > pageSize && last !== undefined ? encodeCursor({ k: String(last.key), id: String(last.id) }) : null,
    };
  }

  /** What sits in each bin (and batch) for one item, for the places that use bins. Capped: a long list is a report, not a card. */
  async bins(companyId: string, productId: string, limit = 200): Promise<BinStockRow[]> {
    const rows = await this.db.execute<Row>(sql`
      SELECT sb.bin_id, bn.full_code, sb.location_id, loc.code AS loc_code, loc.name AS loc_name, br.name AS branch_name,
             l.code AS lot_code, sb.on_hand, sb.allocated, sb.unavailable, sb.expires_on
      FROM stock_bin_balances sb
      JOIN stock_bins bn ON bn.id = sb.bin_id
      JOIN stock_locations loc ON loc.id = sb.location_id
      LEFT JOIN branches br ON br.id = loc.branch_id
      LEFT JOIN stock_lots l ON l.id = sb.lot_id
      WHERE sb.company_id = ${companyId}::uuid AND sb.product_id = ${productId} AND sb.on_hand > 0
      ORDER BY br.name NULLS LAST, loc.name, sb.expires_on NULLS LAST, bn.full_code
      LIMIT ${Math.min(Math.max(1, limit), 500)}`);
    const unit = (await baseUnitCodes(this.db, [productId])).get(productId) ?? '';
    return [...rows].map((r) => ({
      unit,
      binId: String(r.bin_id),
      binCode: String(r.full_code),
      locationId: String(r.location_id),
      locationCode: String(r.loc_code),
      locationName: String(r.loc_name),
      branchName: text(r.branch_name),
      lotCode: text(r.lot_code),
      onHand: num(r.on_hand),
      allocated: num(r.allocated),
      unavailable: r.unavailable === true,
      expiresOn: day(r.expires_on),
    }));
  }

  /** The item's batches with what is left of each, soonest expiry first. A batch with nothing left is left out. */
  async batches(companyId: string, productId: string): Promise<BatchRow[]> {
    const rows = await this.db.execute<Row>(sql`
      SELECT l.id, l.code, l.supplier_lot, l.expires_on, l.state, coalesce(sum(sb.on_hand), 0) AS on_hand
      FROM stock_lots l
      LEFT JOIN stock_bin_balances sb ON sb.lot_id = l.id
      WHERE l.company_id = ${companyId}::uuid AND l.product_id = ${productId}
      GROUP BY l.id, l.code, l.supplier_lot, l.expires_on, l.state
      HAVING coalesce(sum(sb.on_hand), 0) > 0
      ORDER BY l.expires_on NULLS LAST, l.code`);
    return [...rows].map((r) => ({
      id: String(r.id),
      code: String(r.code),
      supplierLot: text(r.supplier_lot),
      expiresOn: day(r.expires_on),
      state: String(r.state),
      onHand: num(r.on_hand),
    }));
  }

  /** Open purchase order lines for the item: what was ordered, what came, what is still to come. Soonest expected first. */
  async onOrder(companyId: string, productId: string): Promise<OnOrderRow[]> {
    const rows = await this.db.execute<Row>(sql`
      SELECT po.id, po.number, po.status, po.expected_date, coalesce(v.trading_name, v.legal_name) AS vendor_name,
             sum(pl.quantity * pl.unit_size) AS ordered, sum(coalesce(pl.received_quantity, 0) * pl.unit_size) AS received, sum(coalesce(pl.cancelled_quantity, 0) * pl.unit_size) AS cancelled
      FROM purchase_order_lines pl
      JOIN purchase_orders po ON po.id = pl.po_id
      JOIN vendors v ON v.id = po.vendor_id
      WHERE po.company_id = ${companyId}::uuid AND pl.product_id = ${productId} AND po.status IN (${OPEN})
      GROUP BY po.id, po.number, po.status, po.expected_date, v.trading_name, v.legal_name
      ORDER BY po.expected_date NULLS LAST, po.number`);
    return [...rows]
      .map((r) => {
        const ordered = num(r.ordered);
        const received = num(r.received);
        const cancelled = num(r.cancelled);
        return {
          poId: String(r.id),
          number: text(r.number),
          vendorName: String(r.vendor_name),
          status: String(r.status),
          expectedDate: day(r.expected_date),
          ordered,
          received,
          cancelled,
          open: openQuantity(ordered, received, cancelled),
        };
      })
      .filter((o) => o.open > 0);
  }

  /** The average cost the books use, the last receipt and who it came from. The caller has already checked the cost permission. */
  async cost(companyId: string, productId: string): Promise<CostFacts | null> {
    const found = [
      ...(await this.db.execute<Row>(sql`SELECT cost_price FROM products WHERE id = ${productId} AND deleted_at IS NULL LIMIT 1`)),
    ][0];
    if (found === undefined) return null;
    const average = num(found.cost_price);
    const last = [
      ...(await this.db.execute<Row>(sql`
        SELECT m.unit_cost, m.occurred_at, m.document_type, m.document_id
        FROM stock_movements m
        WHERE m.company_id = ${companyId}::uuid AND m.product_id = ${productId} AND m.movement_type = 'receipt' AND m.quantity > 0
        ORDER BY m.id DESC LIMIT 1`)),
    ][0];
    const vendor = [
      ...(await this.db.execute<Row>(sql`
        SELECT coalesce(v.trading_name, v.legal_name) AS name
        FROM purchase_order_lines pl
        JOIN purchase_orders po ON po.id = pl.po_id
        JOIN vendors v ON v.id = po.vendor_id
        WHERE po.company_id = ${companyId}::uuid AND pl.product_id = ${productId} AND coalesce(pl.received_quantity, 0) > 0
        ORDER BY po.order_date DESC, po.created_at DESC LIMIT 1`)),
    ][0];
    const held = [
      ...(await this.db.execute<Row>(sql`
        SELECT coalesce(sum(b.on_hand), 0) AS on_hand
        FROM stock_balances b JOIN stock_locations l ON l.id = b.location_id
        WHERE b.company_id = ${companyId}::uuid AND b.product_id = ${productId} AND l.is_active`)),
    ][0];
    return {
      average,
      lastReceiptCost: last === undefined ? null : num(last.unit_cost),
      lastReceiptAt: last === undefined ? null : instant(last.occurred_at),
      lastVendorName: vendor === undefined ? null : String(vendor.name),
      stockValue: Math.round(num(held?.on_hand) * average * 100) / 100,
    };
  }

  /**
   * The item's own prices and the price lists that give it a price at particular branches or routes. Cost is included only when the
   * caller says the person may see it. A route is written as a code in a price list, so it is matched to a route by code, ignoring case.
   */
  async prices(companyId: string, productId: string, withCost: boolean): Promise<ItemPrices | null> {
    const product = [
      ...(await this.db.execute<Row>(sql`
        SELECT p.price, p.standard_price, p.compare_at_price, p.tax_rate, p.is_tax_inclusive, p.cost_price, u.code AS unit_code
        FROM products p LEFT JOIN units_of_measure u ON u.id = p.base_unit_id
        WHERE p.id = ${productId} AND p.deleted_at IS NULL LIMIT 1`)),
    ][0];
    if (product === undefined) return null;
    const standardNow = effectiveStandardPrice({ price: product.price === null ? null : num(product.price), standardPrice: product.standard_price === null ? null : num(product.standard_price) });
    type Line = Row & { scopes: Scopes; tiers: { fromQty: number | string; price: number | string }[] | null };
    // Every list that prices the item, whoever it is for, at the item's own unit and at each carton or pack: the ones in force first.
    // One more than is shown is read, to know whether there are more.
    const lines = [
      ...(await this.db.execute<Line>(sql`
        SELECT * FROM (
          SELECT l.id, l.code, l.name, l.kind, l.status, l.currency, l.tax_inclusive, l.scopes, l.valid_from, l.valid_to, l.priority,
                 line.price, line.tiers, line.floor_price, NULL::text AS unit_code, NULL::text AS unit_name, NULL::numeric AS per_base, NULL::numeric AS unit_standard
            FROM price_list_lines line
            JOIN price_lists l ON l.id = line.price_list_id
           WHERE l.company_id = ${companyId}::uuid AND line.product_id = ${productId} AND line.valid_to IS NULL AND l.status IN ('draft', 'active')
          UNION ALL
          SELECT l.id, l.code, l.name, l.kind, l.status, l.currency, l.tax_inclusive, l.scopes, l.valid_from, l.valid_to, l.priority,
                 ul.price, ul.tiers, ul.floor_price, u.code, u.name, pu.qty_per_base, pu.price
            FROM price_list_unit_lines ul
            JOIN price_lists l ON l.id = ul.price_list_id
            JOIN units_of_measure u ON u.id = ul.unit_id
            LEFT JOIN product_units pu ON pu.product_id = ul.product_id AND pu.unit_id = ul.unit_id
           WHERE l.company_id = ${companyId}::uuid AND ul.product_id = ${productId} AND ul.valid_to IS NULL AND l.status IN ('draft', 'active')
        ) x
        ORDER BY (x.status = 'active') DESC, x.priority DESC, x.code, x.unit_code NULLS FIRST
        LIMIT ${MAX_PRICE_LISTS + 1}`)),
    ];
    const moreLists = lines.length > MAX_PRICE_LISTS;
    const shown = lines.slice(0, MAX_PRICE_LISTS);
    const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const wanted = (d: ScopeDimension): string[] => [...new Set(shown.flatMap((l) => (l.scopes[d]?.values ?? [])))];
    const uuids = (d: ScopeDimension): string[] => wanted(d).filter((v) => UUID.test(v));
    const list = (values: string[], cast: string) => sql.join(values.map((v) => sql`${v}${sql.raw(cast)}`), sql`, `);
    const named = async (table: 'branches' | 'customer_groups' | 'customers', d: ScopeDimension): Promise<Record<string, string>> => {
      const ids = uuids(d);
      if (ids.length === 0) return {};
      const rows = await this.db.execute<Row>(sql`SELECT id, name FROM ${sql.identifier(table)} WHERE company_id = ${companyId}::uuid AND id IN (${list(ids, '::uuid')})`);
      return Object.fromEntries([...rows].map((r) => [String(r.id), String(r.name)]));
    };
    const routeCodes = wanted('route').map((c) => c.toLowerCase());
    const [branchNames, groupNames, customerNames, routeRows] = await Promise.all([
      named('branches', 'branch'),
      named('customer_groups', 'customer_group'),
      named('customers', 'customer'),
      routeCodes.length === 0
        ? Promise.resolve([] as Row[])
        : this.db.execute<Row>(sql`SELECT code, name FROM sales_routes WHERE company_id = ${companyId}::uuid AND lower(code) IN (${list(routeCodes, '')})`).then((r) => [...r]),
    ]);
    const routeByCode = new Map(routeRows.map((r) => [String(r.code).toLowerCase(), String(r.name)]));
    const names: Partial<Record<string, Record<string, string>>> = {
      branch: branchNames,
      customer_group: groupNames,
      customer: customerNames,
      route: Object.fromEntries(wanted('route').map((v) => [v, routeByCode.get(v.toLowerCase()) ?? v])),
    };
    const ownUnit = product.unit_code === null ? '' : String(product.unit_code);
    const lists: ListPrice[] = shown.map((l) => {
      const own = l.unit_code === null;
      const perBase = own ? null : num(l.per_base);
      const setPrice = l.unit_standard === null || l.unit_standard === undefined ? null : num(l.unit_standard);
      return {
        listId: String(l.id),
        listCode: String(l.code),
        listName: String(l.name),
        kind: l.kind === 'contract' ? 'contract' : 'list',
        status: l.status === 'active' ? 'active' : 'draft',
        currency: String(l.currency),
        taxInclusive: l.tax_inclusive === true,
        unitCode: own ? ownUnit : String(l.unit_code),
        unitName: own ? '' : String(l.unit_name),
        perBase: perBase === 0 ? null : perBase,
        price: num(l.price),
        standardForUnit: own ? standardNow : (setPrice ?? (standardNow === null || perBase === null ? null : Math.round(standardNow * perBase * 100) / 100)),
        floorPrice: l.floor_price === null || l.floor_price === undefined ? null : num(l.floor_price),
        breaks: (l.tiers ?? []).map((t) => ({ fromQty: Number(t.fromQty), price: Number(t.price) })),
        appliesTo: describeScopes(l.scopes, names),
        validFrom: instant(l.valid_from),
        validTo: l.valid_to === null ? null : instant(l.valid_to),
      };
    });
    const price = product.price === null ? null : num(product.price);
    const own = product.standard_price === null ? null : num(product.standard_price);
    return {
      selling: price,
      standard: effectiveStandardPrice({ price, standardPrice: own }),
      ownStandard: hasOwnStandardPrice({ standardPrice: own }),
      compareAt: product.compare_at_price === null ? null : num(product.compare_at_price),
      taxRate: Math.max(0, num(product.tax_rate)),
      taxInclusive: product.is_tax_inclusive !== false,
      unitCode: text(product.unit_code),
      cost: withCost ? num(product.cost_price) : null,
      lists,
      moreLists,
    };
  }

  /**
   * The customs code that applies to the item (its own, or the nearest category's) and the codes KRA eTIMS gave it. A registration KRA
   * has deleted is not listed, because the item is free to be registered again.
   */
  async codes(companyId: string, productId: string): Promise<ItemCodes | null> {
    const product = [
      ...(await this.db.execute<Row>(sql`SELECT hs_code, category_id FROM products WHERE id = ${productId} AND deleted_at IS NULL LIMIT 1`)),
    ][0];
    if (product === undefined) return null;
    const [categories, registrations] = await Promise.all([
      this.db.execute<Row>(sql`SELECT id, parent_id, name, hs_code FROM categories`),
      this.db.execute<Row>(sql`
        SELECT e.config_source, e.kra_item_code, e.status, e.error_message, b.name AS branch_name
        FROM etims_items e LEFT JOIN branches b ON b.id = e.branch_id
        WHERE e.company_id = ${companyId}::uuid AND e.product_id = ${productId} AND e.status <> 'deleted'
        ORDER BY (e.branch_id IS NULL) DESC, b.name`),
    ]);
    const byId = new Map([...categories].map((c) => [String(c.id), c]));
    const parents = new Map([...categories].map((c) => [String(c.id), text(c.parent_id)]));
    const chain = categoryChain(text(product.category_id), parents).flatMap((id) => {
      const c = byId.get(id);
      return c === undefined ? [] : [{ name: String(c.name), hsCode: text(c.hs_code) }];
    });
    return {
      hs: effectiveHsCode(text(product.hs_code), chain),
      registrations: [...registrations].map(
        (r): KraRegistration => ({
          scope: r.config_source === 'branch' ? 'branch' : 'company',
          branchName: text(r.branch_name),
          code: text(r.kra_item_code),
          status: String(r.status) as KraRegistrationStatus,
          problem: text(r.error_message),
        }),
      ),
    };
  }

  /** The discounts and price lists that reach the item, live ones first. */
  async coverage(companyId: string, productId: string): Promise<CoverageFacts | null> {
    const product = [
      ...(await this.db.execute<Row>(sql`SELECT id, brand, category_id FROM products WHERE id = ${productId} AND deleted_at IS NULL LIMIT 1`)),
    ][0];
    if (product === undefined) return null;
    const [categories, groups, rules, lists] = await Promise.all([
      this.db.execute<Row>(sql`SELECT id, parent_id FROM categories`),
      this.db.execute<Row>(sql`SELECT group_id FROM product_group_members WHERE product_id = ${productId}`),
      this.db.execute<RuleRow>(sql`
        SELECT id, code, name, kind, status, valid_from, valid_to, target, mix
        FROM discount_rules
        WHERE company_id = ${companyId}::uuid AND status IN ('draft', 'active', 'paused')
        ORDER BY (status = 'active') DESC, priority DESC, code`),
      this.db.execute<Row>(sql`
        SELECT l.id, l.code, l.name, l.kind, l.status, l.currency, l.valid_from, l.valid_to, line.price
        FROM price_list_lines line
        JOIN price_lists l ON l.id = line.price_list_id
        WHERE l.company_id = ${companyId}::uuid AND line.product_id = ${productId} AND l.status IN ('draft', 'active')
        ORDER BY (l.status = 'active') DESC, l.priority DESC, l.code`),
    ]);
    const parents = new Map<string, string | null>([...categories].map((c) => [String(c.id), text(c.parent_id)]));
    const item = {
      id: productId,
      brand: text(product.brand),
      categoryChain: categoryChain(text(product.category_id), parents),
      groupIds: [...groups].map((g) => String(g.group_id)),
    };
    const discounts: CoverDiscount[] = [];
    for (const r of rules) {
      const via = discountReach(r.target ?? {}, r.mix ?? null, item);
      if (via === null) continue;
      discounts.push({
        id: String(r.id),
        code: String(r.code),
        name: String(r.name),
        kind: String(r.kind),
        status: String(r.status),
        validFrom: instant(r.valid_from),
        validTo: r.valid_to === null ? null : instant(r.valid_to),
        via,
      });
    }
    const priceLists: CoverPriceList[] = [...lists].map((r) => ({
      id: String(r.id),
      code: String(r.code),
      name: String(r.name),
      kind: String(r.kind),
      status: String(r.status),
      currency: String(r.currency),
      price: num(r.price),
      validFrom: instant(r.valid_from),
      validTo: r.valid_to === null ? null : instant(r.valid_to),
    }));
    return { discounts, priceLists };
  }

  /** The item's own ledger, newest first, a page at a time by movement number: no repeats and no gaps however fast it grows. */
  async movements(companyId: string, productId: string, cursor: number | null, size = 25): Promise<MovementPage> {
    const take = Math.min(Math.max(1, size), 100);
    const rows = [
      ...(await this.db.execute<Row>(sql`
        SELECT m.id, m.occurred_at, m.movement_type, m.quantity, m.unit_cost, l.code AS location_code, m.document_type, m.document_id,
               m.actor_type, m.actor_id, m.reason_code, m.note
        FROM stock_movements m
        JOIN stock_locations l ON l.id = m.location_id
        WHERE m.company_id = ${companyId}::uuid AND m.product_id = ${productId}
          ${cursor === null ? sql`` : sql`AND m.id < ${cursor}`}
        ORDER BY m.id DESC
        LIMIT ${take + 1}`)),
    ];
    const page = rows.slice(0, take);
    const unit = (await baseUnitCodes(this.db, [productId])).get(productId) ?? '';
    return {
      rows: page.map((r) => ({
        unit,
        id: Number(r.id),
        occurredAt: instant(r.occurred_at),
        type: String(r.movement_type),
        quantity: num(r.quantity),
        unitCost: r.unit_cost === null ? null : num(r.unit_cost),
        locationCode: String(r.location_code),
        documentType: text(r.document_type),
        documentId: text(r.document_id),
        actor: r.actor_id === null ? String(r.actor_type) : `${String(r.actor_type)}:${String(r.actor_id)}`,
        reason: text(r.reason_code),
        note: text(r.note) ?? '',
      })),
      nextCursor: rows.length > take ? Number(page[page.length - 1]?.id) : null,
    };
  }

  /**
   * The documents that carry the item, newest first, a page at a time: sales orders, quotes, purchase orders, transfers, counts, credit notes, deliveries and returns to vendors.
   * Each kind is read on its own, from the newest down to the page's size, and the few rows that come back are merged, so no kind
   * reads more than one page however long the item's history is. The cursor is the time and the document of the last row, so
   * documents made at the same instant are neither repeated nor lost.
   */
  async documents(companyId: string, productId: string, cursor: string | null, size = 25): Promise<DocumentPage> {
    const take = Math.min(Math.max(1, size), 100);
    const after = parseDocumentCursor(cursor);
    const stamp = (column: ReturnType<typeof sql.raw>) => sql`to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
    // Rows are ordered by time, then by "kind:id" in byte order, in every branch and in the merge, so the cursor means the same everywhere.
    const before = (kind: string, at: ReturnType<typeof sql.raw>, id: ReturnType<typeof sql.raw>) =>
      after === null
        ? sql``
        : sql`AND (${at} < ${after.at}::timestamptz OR (${at} = ${after.at}::timestamptz AND (${`${kind}:`} || ${id}::text) COLLATE "C" < ${after.key} COLLATE "C"))`;
    const rows = [
      ...(await this.db.execute<Row>(sql`
        SELECT * FROM (
        (SELECT 'sales_order' AS kind, o.id::text AS id, ${stamp(sql.raw('o.created_at'))} AS at, o.order_number AS number, o.customer_name AS party,
                o.status AS status, sum(i.quantity) AS quantity
         FROM order_items i JOIN orders o ON o.id = i.order_id
         WHERE i.product_id = ${productId} ${before('sales_order', sql.raw('o.created_at'), sql.raw('o.id'))}
         GROUP BY o.id, o.order_number, o.customer_name, o.status, o.created_at
         ORDER BY o.created_at DESC, o.id::text COLLATE "C" DESC LIMIT ${take + 1})
        UNION ALL
        (SELECT 'quote', q.id::text, ${stamp(sql.raw('q.created_at'))}, q.quote_number, q.customer_name, q.status, sum(l.quantity)
         FROM sales_quote_lines l JOIN sales_quotes q ON q.id = l.quote_id
         WHERE q.company_id = ${companyId}::uuid AND l.product_id = ${productId} ${before('quote', sql.raw('q.created_at'), sql.raw('q.id'))}
         GROUP BY q.id, q.quote_number, q.customer_name, q.status, q.created_at
         ORDER BY q.created_at DESC, q.id::text COLLATE "C" DESC LIMIT ${take + 1})
        UNION ALL
        (SELECT 'purchase_order', po.id::text, ${stamp(sql.raw('po.created_at'))}, coalesce(po.number, 'Draft'), coalesce(v.trading_name, v.legal_name), po.status, sum(pl.quantity)
         FROM purchase_order_lines pl JOIN purchase_orders po ON po.id = pl.po_id JOIN vendors v ON v.id = po.vendor_id
         WHERE po.company_id = ${companyId}::uuid AND pl.product_id = ${productId} ${before('purchase_order', sql.raw('po.created_at'), sql.raw('po.id'))}
         GROUP BY po.id, po.number, v.trading_name, v.legal_name, po.status, po.created_at
         ORDER BY po.created_at DESC, po.id::text COLLATE "C" DESC LIMIT ${take + 1})
        UNION ALL
        (SELECT d.kind, d.id::text, ${stamp(sql.raw('d.created_at'))}, d.number, '', d.state, coalesce(sum(CASE WHEN d.kind = 'count' THEN l.counted_quantity ELSE l.quantity END), 0)
         FROM stock_document_lines l JOIN stock_documents d ON d.id = l.document_id
         WHERE d.company_id = ${companyId}::uuid AND l.product_id = ${productId}
           ${after === null ? sql`` : sql`AND (d.created_at < ${after.at}::timestamptz OR (d.created_at = ${after.at}::timestamptz AND (d.kind || ':' || d.id::text) COLLATE "C" < ${after.key} COLLATE "C"))`}
         GROUP BY d.id, d.kind, d.number, d.state, d.created_at
         ORDER BY d.created_at DESC, (d.kind || ':' || d.id::text) COLLATE "C" DESC LIMIT ${take + 1})
        UNION ALL
        (SELECT 'credit_note', cn.id::text, ${stamp(sql.raw('cn.created_at'))}, cn.credit_note_no, cn.source_ref, '', sum(l.quantity)
         FROM credit_note_lines l JOIN credit_notes cn ON cn.id = l.credit_note_id
         WHERE cn.company_id = ${companyId}::uuid AND l.product_id = ${productId} ${before('credit_note', sql.raw('cn.created_at'), sql.raw('cn.id'))}
         GROUP BY cn.id, cn.credit_note_no, cn.source_ref, cn.created_at
         ORDER BY cn.created_at DESC, cn.id::text COLLATE "C" DESC LIMIT ${take + 1})
        UNION ALL
        (SELECT 'delivery', dv.id::text, ${stamp(sql.raw('dv.created_at'))}, dv.number, '', dv.status, sum(l.quantity)
         FROM delivery_lines l JOIN deliveries dv ON dv.id = l.delivery_id
         WHERE dv.company_id = ${companyId}::uuid AND l.product_id = ${productId} ${before('delivery', sql.raw('dv.created_at'), sql.raw('dv.id'))}
         GROUP BY dv.id, dv.number, dv.status, dv.created_at
         ORDER BY dv.created_at DESC, dv.id::text COLLATE "C" DESC LIMIT ${take + 1})
        UNION ALL
        (SELECT 'vendor_return', vr.id::text, ${stamp(sql.raw('vr.created_at'))}, coalesce(vr.number, 'Draft'), coalesce(v.trading_name, v.legal_name), vr.status, sum(l.quantity)
         FROM vendor_stock_return_lines l JOIN vendor_stock_returns vr ON vr.id = l.return_id JOIN vendors v ON v.id = vr.vendor_id
         WHERE vr.company_id = ${companyId}::uuid AND l.product_id = ${productId} ${before('vendor_return', sql.raw('vr.created_at'), sql.raw('vr.id'))}
         GROUP BY vr.id, vr.number, v.trading_name, v.legal_name, vr.status, vr.created_at
         ORDER BY vr.created_at DESC, vr.id::text COLLATE "C" DESC LIMIT ${take + 1})
        ) merged
        ORDER BY at COLLATE "C" DESC, (kind || ':' || id) COLLATE "C" DESC
        LIMIT ${take + 1}`)),
    ];
    const unit = (await baseUnitCodes(this.db, [productId])).get(productId) ?? '';
    const page = rows.slice(0, take).map((r) => ({
      unit,
      kind: String(r.kind) as DocumentKind,
      id: String(r.id),
      occurredAt: String(r.at),
      number: String(r.number),
      party: String(r.party ?? ''),
      status: String(r.status),
      quantity: num(r.quantity),
    }));
    const last = page[page.length - 1];
    return { rows: page, nextCursor: rows.length > take && last !== undefined ? documentCursor(last) : null };
  }
}
