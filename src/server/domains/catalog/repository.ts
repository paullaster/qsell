import { and, asc, count, desc, eq, getTableColumns, gte, ilike, inArray, isNull, lte, ne, or, sql, type SQL } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { scannedBarcodeInShop } from '@/server/domains/lookups/barcode-search';
import { afterCursor, matching, pageOf, PAGE_SIZE, searchText, type PageInput } from '@/server/domains/settings/paging';
import { required } from '@/lib/values';
import { decodeCursor, escapeLike } from '@/server/domains/lookups/request';
import type { StorefrontQuery } from '@/lib/storefront-search';
import {
  categories,
  currencies,
  inventoryMovements,
  itemTypes,
  paymentGatewayConfigs,
  paymentTransactions,
  products,
  packagingFits,
  reconciliationLogs,
  taxCategories,
  unitsOfMeasure,
  integrationAuditLog,
  type IntegrationAuditLogRow,
  type CategoryRow,
  type CurrencyRow,
  type InventoryMovementRow,
  type ItemTypeRow,
  type PaymentGatewayConfigRow,
  type PaymentTransactionRow,
  type ProductRow,
  type ReconciliationLogRow,
  type TaxCategoryRow,
} from '@/server/db/drizzle/schema';

/** Extra columns pulled in by the product joins, beyond `products` itself. */
const productRelations = {
  itemTypeName: itemTypes.name,
  itemTypeCode: itemTypes.code,
  taxCategoryName: taxCategories.name,
  categoryLabel: categories.name,
  baseUnitCode: unitsOfMeasure.code,
  baseUnitName: unitsOfMeasure.name,
  baseUnitDecimals: unitsOfMeasure.decimals,
};

/**
 * A product row joined with its item type, tax category and category label.
 *
 * The joined columns are nullable because they come from `leftJoin`. In
 * practice `itemTypeId` is NOT NULL with a RESTRICT foreign key so the item
 * type always resolves; the mapper still defends against a null rather than
 * trusting the constraint.
 */
type ProductJoined = ProductRow & {
  itemTypeName: string | null;
  itemTypeCode: number | null;
  taxCategoryName: string | null;
  categoryLabel: string | null;
  baseUnitCode: string | null;
  baseUnitName: string | null;
  baseUnitDecimals: number | null;
};

export class CatalogRepository {
  constructor(private readonly db: DrizzleDb) {}

  // ── Categories ────────────────────────────────────────────────────────────

  async listCategories(): Promise<(CategoryRow & { productCount: number })[]> {
    const rows = await this.db
      .select({
        row: categories,
        // Both sides must be explicitly qualified: inside the subquery an
        // unqualified "id" would resolve against `products`, not the outer
        // `categories` row, and every category would report zero.
        productCount: sql<number>`(
          select count(*)::int from ${products} as p
          where p.category_id = ${categories}.id
        )`,
      })
      .from(categories)
      .orderBy(asc(categories.displayOrder), asc(categories.name));

    return rows.map((entry) => ({ ...entry.row, productCount: Number(entry.productCount) }));
  }

  /** Every category's parent, for walking up the tree. Categories are few, so this is one cheap read. */
  async categoryParents(): Promise<Map<string, string | null>> {
    const rows = await this.db
      .select({ id: categories.id, parentId: categories.parentId })
      .from(categories);
    return new Map(rows.map((r) => [r.id, r.parentId]));
  }

  async countChildCategories(id: string): Promise<number> {
    const [row] = await this.db
      .select({ value: count() })
      .from(categories)
      .where(eq(categories.parentId, id));
    return Number(row?.value ?? 0);
  }

  async getCategoryById(id: string): Promise<CategoryRow | null> {
    const rows = await this.db.select().from(categories).where(eq(categories.id, id)).limit(1);
    return rows[0] ?? null;
  }

  async getCategoryBySlug(slug: string): Promise<CategoryRow | null> {
    const rows = await this.db.select().from(categories).where(eq(categories.slug, slug)).limit(1);
    return rows[0] ?? null;
  }

  async getCategoryByName(name: string): Promise<CategoryRow | null> {
    const rows = await this.db
      .select()
      .from(categories)
      .where(sql`lower(${categories.name}) = lower(${name})`)
      .limit(1);
    return rows[0] ?? null;
  }

  async insertCategory(values: typeof categories.$inferInsert): Promise<CategoryRow> {
    const [row] = await this.db.insert(categories).values(values).returning();
    return row!;
  }

  async updateCategory(id: string, patch: Partial<CategoryRow>): Promise<CategoryRow | null> {
    const [row] = await this.db
      .update(categories)
      .set({ ...patch, updatedAt: new Date() })
      .where(eq(categories.id, id))
      .returning();
    return row ?? null;
  }

  async deleteCategory(id: string): Promise<boolean> {
    const rows = await this.db.delete(categories).where(eq(categories.id, id)).returning();
    return rows.length > 0;
  }

  /** Categories that still hold products — blocks deletion until they are moved. */
  async countProductsInCategory(id: string): Promise<number> {
    const [row] = await this.db
      .select({ value: count() })
      .from(products)
      .where(and(eq(products.categoryId, id), isNull(products.deletedAt)));
    return Number(row?.value ?? 0);
  }

  /** Detach products from a category, keeping their stored display name. */
  async nullifyCategoryForProducts(id: string): Promise<number> {
    const rows = await this.db
      .update(products)
      .set({ categoryId: null, updatedAt: new Date() })
      .where(eq(products.categoryId, id))
      .returning({ id: products.id });
    return rows.length;
  }

  async renameCategoryLabel(oldName: string, newName: string): Promise<number> {
    const rows = await this.db
      .update(products)
      .set({ categoryName: newName, updatedAt: new Date() })
      .where(sql`lower(${products.categoryName}) = lower(${oldName})`)
      .returning({ id: products.id });
    return rows.length;
  }

  // ── Item types ────────────────────────────────────────────────────────────

  async listItemTypes(): Promise<(ItemTypeRow & { productCount: number })[]> {
    const rows = await this.db
      .select({
        row: itemTypes,
        productCount: sql<number>`(
          select count(*)::int from ${products} as p
          where p.item_type_id = ${itemTypes}.id
        )`,
      })
      .from(itemTypes)
      .orderBy(asc(itemTypes.code));

    return rows.map((entry) => ({ ...entry.row, productCount: Number(entry.productCount) }));
  }

  async getItemTypeById(id: string): Promise<ItemTypeRow | null> {
    const rows = await this.db.select().from(itemTypes).where(eq(itemTypes.id, id)).limit(1);
    return rows[0] ?? null;
  }

  async getDefaultItemType(): Promise<ItemTypeRow | null> {
    const rows = await this.db
      .select()
      .from(itemTypes)
      .where(eq(itemTypes.isDefault, true))
      .limit(1);
    return rows[0] ?? null;
  }

  async insertItemType(values: typeof itemTypes.$inferInsert): Promise<ItemTypeRow> {
    const [row] = await this.db.insert(itemTypes).values(values).returning();
    return row!;
  }

  async updateItemType(id: string, patch: Partial<ItemTypeRow>): Promise<ItemTypeRow | null> {
    const [row] = await this.db
      .update(itemTypes)
      .set({ ...patch, updatedAt: new Date() })
      .where(eq(itemTypes.id, id))
      .returning();
    return row ?? null;
  }

  async clearDefaultItemType(exceptId: string): Promise<void> {
    await this.db
      .update(itemTypes)
      .set({ isDefault: false, updatedAt: new Date() })
      .where(and(eq(itemTypes.isDefault, true), sql`${itemTypes.id} <> ${exceptId}`));
  }

  async deleteItemType(id: string): Promise<boolean> {
    const rows = await this.db.delete(itemTypes).where(eq(itemTypes.id, id)).returning();
    return rows.length > 0;
  }

  /** What changing a classification's "sold to customers" answer would do to the products that use it (deleted products are left out). */
  async itemTypeImpact(id: string): Promise<{ total: number; sellingNow: number; wouldSell: number; wouldNeedPrice: number; packaging: number }> {
    const [row] = await this.db
      .select({
        total: count(),
        sellingNow: sql<number>`count(*) FILTER (WHERE ${products.isSellable})::int`,
        wouldSell: sql<number>`count(*) FILTER (WHERE NOT ${products.isSellable} AND coalesce(${products.price}, 0) > 0)::int`,
        wouldNeedPrice: sql<number>`count(*) FILTER (WHERE NOT ${products.isSellable} AND coalesce(${products.price}, 0) <= 0)::int`,
        packaging: sql<number>`count(*) FILTER (WHERE ${products.isCheckoutPackaging} AND ${products.isActive})::int`,
      })
      .from(products)
      .where(and(eq(products.itemTypeId, id), isNull(products.deletedAt)));
    return { total: row?.total ?? 0, sellingNow: row?.sellingNow ?? 0, wouldSell: row?.wouldSell ?? 0, wouldNeedPrice: row?.wouldNeedPrice ?? 0, packaging: row?.packaging ?? 0 };
  }

  async countProductsInItemType(id: string): Promise<number> {
    const [row] = await this.db
      .select({ value: count() })
      .from(products)
      .where(eq(products.itemTypeId, id));
    return Number(row?.value ?? 0);
  }

  // ── Tax categories ────────────────────────────────────────────────────────

  async listTaxCategories(): Promise<(TaxCategoryRow & { productCount: number })[]> {
    const rows = await this.db
      .select({
        row: taxCategories,
        productCount: sql<number>`(
          select count(*)::int from ${products} as p
          where p.tax_category_id = ${taxCategories}.id
        )`,
      })
      .from(taxCategories)
      .orderBy(asc(taxCategories.name));

    return rows.map((entry) => ({ ...entry.row, productCount: Number(entry.productCount) }));
  }

  /** One page of tax rules in name order, narrowed by text, tax type and whether prices include the tax. */
  async pageTaxCategories(input: PageInput & { type?: string; inclusive?: boolean }) {
    const found = await this.db
      .select({
        row: taxCategories,
        productCount: sql<number>`(select count(*)::int from ${products} as p where p.tax_category_id = ${taxCategories}.id)`,
      })
      .from(taxCategories)
      .where(
        and(
          matching(searchText(input), [taxCategories.name, taxCategories.code, taxCategories.countryName]),
          input.type === undefined ? undefined : eq(taxCategories.type, input.type),
          input.inclusive === undefined ? undefined : eq(taxCategories.isInclusive, input.inclusive),
          afterCursor(input.cursor, taxCategories.name, taxCategories.id),
        ),
      )
      .orderBy(asc(taxCategories.name), asc(taxCategories.id))
      .limit(PAGE_SIZE + 1);
    const page = pageOf(found, PAGE_SIZE, (r) => ({ k: r.row.name, id: r.row.id }));
    return { rows: page.rows.map((r) => ({ ...r.row, productCount: Number(r.productCount) })), nextCursor: page.nextCursor };
  }

  /** The counts and the default rule behind the summary cards, worked out by the database. */
  async taxSummary() {
    const [row] = await this.db
      .select({
        total: sql<number>`count(*)::int`,
        active: sql<number>`count(*) filter (where ${taxCategories.isActive})::int`,
        countries: sql<number>`count(distinct nullif(trim(${taxCategories.countryCode}), ''))::int`,
      })
      .from(taxCategories);
    const [def] = await this.db.select().from(taxCategories).where(eq(taxCategories.isDefault, true)).limit(1);
    return { total: row?.total ?? 0, active: row?.active ?? 0, countries: row?.countries ?? 0, defaultRule: def ?? null };
  }

  async getTaxCategoryById(id: string): Promise<TaxCategoryRow | null> {
    const rows = await this.db.select().from(taxCategories).where(eq(taxCategories.id, id)).limit(1);
    return rows[0] ?? null;
  }

  async insertTaxCategory(values: typeof taxCategories.$inferInsert): Promise<TaxCategoryRow> {
    const [row] = await this.db.insert(taxCategories).values(values).returning();
    return row!;
  }

  async updateTaxCategory(id: string, patch: Partial<TaxCategoryRow>): Promise<TaxCategoryRow | null> {
    const [row] = await this.db
      .update(taxCategories)
      .set({ ...patch, updatedAt: new Date() })
      .where(eq(taxCategories.id, id))
      .returning();
    return row ?? null;
  }

  async clearDefaultTaxCategory(exceptId: string): Promise<void> {
    await this.db
      .update(taxCategories)
      .set({ isDefault: false, updatedAt: new Date() })
      .where(and(eq(taxCategories.isDefault, true), sql`${taxCategories.id} <> ${exceptId}`));
  }

  async deleteTaxCategory(id: string): Promise<boolean> {
    const rows = await this.db.delete(taxCategories).where(eq(taxCategories.id, id)).returning();
    return rows.length > 0;
  }

  async deleteAllTaxCategories(): Promise<void> {
    await this.db.delete(taxCategories);
  }

  // ── Currencies ────────────────────────────────────────────────────────────

  async listCurrencies(): Promise<CurrencyRow[]> {
    return this.db.select().from(currencies).orderBy(asc(currencies.code));
  }

  async getCurrencyByCode(code: string): Promise<CurrencyRow | null> {
    const rows = await this.db
      .select()
      .from(currencies)
      .where(eq(currencies.code, code.toUpperCase().trim()))
      .limit(1);
    return rows[0] ?? null;
  }

  async upsertCurrency(values: typeof currencies.$inferInsert): Promise<CurrencyRow> {
    const [row] = await this.db
      .insert(currencies)
      .values(values)
      .onConflictDoUpdate({ target: currencies.code, set: { ...values, updatedAt: new Date() } })
      .returning();
    return row!;
  }

  async updateCurrency(code: string, patch: Partial<CurrencyRow>): Promise<CurrencyRow | null> {
    const [row] = await this.db
      .update(currencies)
      .set({ ...patch, updatedAt: new Date() })
      .where(eq(currencies.code, code))
      .returning();
    return row ?? null;
  }

  async deleteCurrency(code: string): Promise<boolean> {
    const rows = await this.db
      .delete(currencies)
      .where(eq(currencies.code, code.toUpperCase().trim()))
      .returning();
    return rows.length > 0;
  }

  async setBaseCurrency(code: string): Promise<void> {
    const upper = code.toUpperCase().trim();
    await this.db
      .update(currencies)
      .set({ isBaseCurrency: false, updatedAt: new Date() })
      .where(sql`${currencies.code} <> ${upper}`);
    await this.db
      .update(currencies)
      .set({ isBaseCurrency: true, updatedAt: new Date() })
      .where(eq(currencies.code, upper));
  }

  // ── Products ──────────────────────────────────────────────────────────────

  private productQuery() {
    return this.db
      .select({ ...getTableColumns(products), ...productRelations })
      .from(products)
      .leftJoin(itemTypes, eq(products.itemTypeId, itemTypes.id))
      .leftJoin(taxCategories, eq(products.taxCategoryId, taxCategories.id))
      .leftJoin(categories, eq(products.categoryId, categories.id))
      .leftJoin(unitsOfMeasure, eq(products.baseUnitId, unitsOfMeasure.id));
  }

  async listProducts(): Promise<ProductJoined[]> {
    return this.productQuery().where(isNull(products.deletedAt)).orderBy(asc(products.name));
  }

  async listInventoryProducts(): Promise<ProductJoined[]> {
    return this.productQuery()
      .where(and(eq(products.inventoryKind, 'inventory'), isNull(products.deletedAt)))
      .orderBy(asc(products.name));
  }

  async listActiveSellableProducts(): Promise<ProductJoined[]> {
    return this.productQuery()
      .where(
        and(eq(products.isActive, true), eq(products.isSellable, true), eq(products.isCheckoutPackaging, false), eq(products.soldOnlyInPackages, false), isNull(products.deletedAt)),
      )
      .orderBy(asc(products.name));
  }

  async packagingFitsForProduct(id: string): Promise<{ otherProductId: string; capacity: string }[]> {
    const rows = await this.db
      .select({ productId: packagingFits.productId, packagingProductId: packagingFits.packagingProductId, capacity: packagingFits.capacity })
      .from(packagingFits)
      .where(or(eq(packagingFits.productId, id), eq(packagingFits.packagingProductId, id)))
      .orderBy(asc(packagingFits.productId), asc(packagingFits.packagingProductId));
    return rows.map((row) => ({
      otherProductId: row.productId === id ? row.packagingProductId : row.productId,
      capacity: row.capacity,
    }));
  }

  /** Packaging offers and the eligible-cart-product capacity rules, in one indexed join. */
  async checkoutPackagingForProducts(ids: string[]): Promise<{ row: ProductJoined; productId: string; capacity: string }[]> {
    if (ids.length === 0) return [];
    return await this.db
      .select({
        row: { ...getTableColumns(products), ...productRelations },
        productId: packagingFits.productId,
        capacity: packagingFits.capacity,
      })
      .from(packagingFits)
      .innerJoin(products, eq(packagingFits.packagingProductId, products.id))
      .leftJoin(itemTypes, eq(products.itemTypeId, itemTypes.id))
      .leftJoin(taxCategories, eq(products.taxCategoryId, taxCategories.id))
      .leftJoin(categories, eq(products.categoryId, categories.id))
      .leftJoin(unitsOfMeasure, eq(products.baseUnitId, unitsOfMeasure.id))
      .where(and(
        inArray(packagingFits.productId, ids),
        eq(products.isCheckoutPackaging, true),
        eq(products.isActive, true),
        eq(products.isSellable, true),
        eq(products.showOnWebShop, true),
        isNull(products.deletedAt),
      ))
      .orderBy(asc(products.name), asc(packagingFits.productId));
  }

  async listLivePackagingByIds(ids: string[]): Promise<ProductJoined[]> {
    if (ids.length === 0) return [];
    return await this.productQuery().where(and(
      inArray(products.id, ids),
      eq(products.isCheckoutPackaging, true),
      eq(products.isActive, true),
      eq(products.isSellable, true),
      eq(products.showOnWebShop, true),
      isNull(products.deletedAt),
    ));
  }

  // ── Storefront reads: live (active, sellable, not deleted) products only ──

  /** Products a shopper may see. Every storefront read starts from this. */
  private liveProducts(): SQL {
    return required(and(eq(products.isActive, true), eq(products.isSellable, true), eq(products.showOnWebShop, true), eq(products.isCheckoutPackaging, false), eq(products.soldOnlyInPackages, false), isNull(products.deletedAt)), 'the live-product conditions');
  }

  /**
   * How much of a product the shop can sell, as SQL. While the per-location ledger is the truth it is the stock of the places that sell
   * to the web shop; otherwise the product's two counters. (Written with the table's own name: inside a subquery a bare column of
   * the outer table would bind to a table of the subquery.)
   */
  private shopAvailable(): SQL {
    return sql`CASE WHEN ${products.inventoryKind} <> 'inventory' THEN 1
      WHEN COALESCE((SELECT ledger_mode FROM stock_settings WHERE company_id = stock_current_company()), false)
      THEN COALESCE((SELECT sum(b.on_hand - b.reserved - b.unavailable) FROM stock_balances b JOIN stock_locations l ON l.id = b.location_id
                     WHERE b.product_id = products.id AND l.is_active AND l.is_sellable AND 'ecommerce' = ANY (l.sells_channels)), 0)
      ELSE products.stock_quantity - products.reserved_quantity END`;
  }

  /** What the shop's filters ask for, apart from where the page begins. */
  private shopFilters(query: StorefrontQuery, categoryIds: string[] | null): SQL {
    const conditions: (SQL | undefined)[] = [this.liveProducts()];
    // Every word has to be found somewhere, so "red shoes" finds a red pair in the shoes category.
    for (const word of query.q.split(/\s+/).filter((w) => w !== '').slice(0, 6)) {
      const pattern = `%${escapeLike(word)}%`;
      // A word that is only punctuation has no lexeme; it can still match a name or SKU as written.
      const lexeme = word.replace(/[^\p{L}\p{N}]+/gu, '');
      conditions.push(
        or(
          ilike(products.name, pattern),
          ilike(products.sku, pattern),
          ilike(products.brand, pattern),
          ilike(products.categoryName, pattern),
          // A barcode, as a person types it or a phone scans it: the item it stands for, exactly.
          scannedBarcodeInShop(products.id, word),
          // Description and tags: the word, or a word that starts with it ("ric" finds "rice").
          lexeme === '' ? undefined : sql`products.search_vector @@ to_tsquery('simple', ${`${lexeme}:*`})`,
        ),
      );
    }
    if (categoryIds !== null) conditions.push(categoryIds.length === 0 ? sql`false` : inArray(products.categoryId, categoryIds));
    if (query.minPrice !== null) conditions.push(gte(products.price, String(query.minPrice)));
    if (query.maxPrice !== null) conditions.push(lte(products.price, String(query.maxPrice)));
    if (query.inStock) conditions.push(sql`${this.shopAvailable()} > 0`);
    return required(and(...conditions), 'the shop filters');
  }

  /**
   * One page of the shop, in the order asked for, with the number of products that match in all.
   * Paging is by key (the sort value, then the id), so a page costs the same however far down it is
   * and nothing is skipped or repeated when products change between pages.
   */
  async searchStorefront(
    query: StorefrontQuery,
    categoryIds: string[] | null,
    limit: number,
  ): Promise<{ rows: ProductJoined[]; nextCursor: string | null; total: number }> {
    const filters = this.shopFilters(query, categoryIds);
    const after = query.cursor === null ? null : decodeCursor(query.cursor);
    const price = sql`coalesce(${products.price}, 0)`;
    const created = sql`to_char(${products.createdAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
    const spec = {
      name: { key: sql<string>`${products.name}`, order: [asc(products.name), asc(products.id)], from: after && sql`(${products.name}, ${products.id}) > (${after.k}, ${after.id})` },
      price_asc: { key: sql<string>`${price}::text`, order: [asc(price), asc(products.id)], from: after && sql`(${price}, ${products.id}) > (${after.k}::numeric, ${after.id})` },
      price_desc: { key: sql<string>`${price}::text`, order: [desc(price), desc(products.id)], from: after && sql`(${price}, ${products.id}) < (${after.k}::numeric, ${after.id})` },
      newest: { key: sql<string>`${created}`, order: [desc(products.createdAt), desc(products.id)], from: after && sql`(${products.createdAt}, ${products.id}) < (${after.k}::timestamptz, ${after.id})` },
    }[query.sort];

    const [rows, totals] = await Promise.all([
      this.db
        .select({ ...getTableColumns(products), ...productRelations, sortKey: spec.key.as('sort_key') })
        .from(products)
        .leftJoin(itemTypes, eq(products.itemTypeId, itemTypes.id))
        .leftJoin(taxCategories, eq(products.taxCategoryId, taxCategories.id))
        .leftJoin(categories, eq(products.categoryId, categories.id))
        .leftJoin(unitsOfMeasure, eq(products.baseUnitId, unitsOfMeasure.id))
        .where(spec.from ? and(filters, spec.from) : filters)
        .orderBy(...spec.order)
        .limit(limit + 1),
      this.db.select({ value: count() }).from(products).where(filters),
    ]);
    const page = pageOf(rows, limit, (row) => ({ k: row.sortKey, id: row.id }));
    return { rows: page.rows, nextCursor: page.nextCursor, total: totals[0]?.value ?? 0 };
  }

  /** Active categories with how many live products sit directly in each. */
  async listShopCategories(): Promise<{ id: string; name: string; slug: string; parentId: string | null; displayOrder: number; imageUrl: string | null; direct: number }[]> {
    const counts = await this.db
      .select({ categoryId: products.categoryId, value: count() })
      .from(products)
      .where(this.liveProducts())
      .groupBy(products.categoryId);
    const direct = new Map(counts.map((row) => [row.categoryId, row.value]));
    const rows = await this.db
      .select({ id: categories.id, name: categories.name, slug: categories.slug, parentId: categories.parentId, displayOrder: categories.displayOrder, imageUrl: categories.imageUrl })
      .from(categories)
      .where(eq(categories.isActive, true))
      .orderBy(asc(categories.displayOrder), asc(categories.name));
    return rows.map((row) => ({ ...row, direct: direct.get(row.id) ?? 0 }));
  }

  /** The lowest and highest price among live products, for the price filter's hint. */
  async shopPriceRange(): Promise<{ min: number; max: number } | null> {
    const [row] = await this.db
      .select({ min: sql<string | null>`min(${products.price})`, max: sql<string | null>`max(${products.price})` })
      .from(products)
      .where(and(this.liveProducts(), sql`${products.price} is not null`));
    return row?.min == null || row.max == null ? null : { min: Number(row.min), max: Number(row.max) };
  }

  /** Live products among these ids (the cart checks its lines against this). */
  async listLiveProductsByIds(ids: string[]): Promise<ProductJoined[]> {
    if (ids.length === 0) return [];
    return await this.productQuery().where(and(this.liveProducts(), inArray(products.id, ids)));
  }

  /** Other live products in the same category, best stocked first. */
  async listRelatedLive(productId: string, categoryId: string, limit: number): Promise<ProductJoined[]> {
    return await this.productQuery()
      .where(and(this.liveProducts(), eq(products.categoryId, categoryId), ne(products.id, productId)))
      .orderBy(desc(sql`${this.shopAvailable()} > 0`), asc(products.name))
      .limit(limit);
  }

  /** Address (slug), main picture and last change of live products, for the sitemap. */
  async listLiveForSitemap(limit: number): Promise<{ id: string; slug: string; updatedAt: Date; imageUrl: string }[]> {
    return await this.db
      .select({ id: products.id, slug: products.slug, updatedAt: products.updatedAt, imageUrl: products.imageUrl })
      .from(products)
      .where(this.liveProducts())
      .orderBy(asc(products.id))
      .limit(limit);
  }

  async listLowStock(): Promise<ProductJoined[]> {
    return this.productQuery()
      .where(
        and(
          isNull(products.deletedAt),
          eq(products.inventoryKind, 'inventory'),
          sql`${products.stockQuantity} - ${products.reservedQuantity} <= ${products.lowStockThreshold}`,
        ),
      )
      .orderBy(asc(products.name));
  }

  async getProductById(id: string): Promise<ProductJoined | null> {
    const rows = await this.productQuery()
      .where(and(eq(products.id, id), isNull(products.deletedAt)))
      .limit(1);
    return rows[0] ?? null;
  }

  /** Once a product is referenced by operational or commercial documents, its stock contract cannot be reinterpreted. */
  async hasInventoryKindHistory(id: string): Promise<boolean> {
    const rows = await this.db.execute<{ used: boolean }>(sql`
      SELECT (
        EXISTS (SELECT 1 FROM inventory_movements WHERE product_id = ${id} AND (change_amount <> 0 OR change_type <> 'restock'))
        OR EXISTS (SELECT 1 FROM stock_movements WHERE product_id = ${id})
        OR EXISTS (SELECT 1 FROM stock_reservations WHERE product_id = ${id})
        OR EXISTS (SELECT 1 FROM order_items WHERE product_id = ${id})
        OR EXISTS (SELECT 1 FROM purchase_order_lines WHERE product_id = ${id})
        OR EXISTS (SELECT 1 FROM sales_quote_lines WHERE product_id = ${id})
        OR EXISTS (SELECT 1 FROM sales_quote_template_lines WHERE product_id = ${id})
        OR EXISTS (SELECT 1 FROM sales_section_template_lines WHERE product_id = ${id})
        OR EXISTS (SELECT 1 FROM stock_document_lines WHERE product_id = ${id})
        OR EXISTS (SELECT 1 FROM product_kit_components WHERE product_id = ${id})
      ) AS used`);
    return rows[0]?.used ?? true;
  }

  async getProductBySlug(slug: string): Promise<ProductJoined | null> {
    const rows = await this.productQuery()
      .where(and(eq(products.slug, slug), isNull(products.deletedAt)))
      .limit(1);
    return rows[0] ?? null;
  }

  async getProductsByIds(ids: string[]): Promise<ProductJoined[]> {
    if (ids.length === 0) return [];
    return this.productQuery().where(and(inArray(products.id, ids), isNull(products.deletedAt)));
  }

  async getProductBySku(sku: string): Promise<ProductJoined | null> {
    const rows = await this.productQuery()
      .where(and(eq(products.sku, sku), isNull(products.deletedAt)))
      .limit(1);
    return rows[0] ?? null;
  }

  async getProductByStockCode(stockCode: string): Promise<ProductJoined | null> {
    const rows = await this.productQuery()
      .where(and(eq(products.stockCode, stockCode), isNull(products.deletedAt)))
      .limit(1);
    return rows[0] ?? null;
  }

  async insertProduct(values: typeof products.$inferInsert): Promise<ProductRow> {
    const [row] = await this.db.insert(products).values(values).returning();
    return row!;
  }

  async updateProduct(id: string, patch: Partial<ProductRow>): Promise<ProductJoined | null> {
    await this.db
      .update(products)
      .set({ ...patch, updatedAt: new Date() })
      .where(eq(products.id, id));
    return this.getProductById(id);
  }


  // ── Inventory movements ───────────────────────────────────────────────────

  async listMovements(limit = 100): Promise<InventoryMovementRow[]> {
    return this.db
      .select()
      .from(inventoryMovements)
      .orderBy(sql`${inventoryMovements.createdAt} desc`)
      .limit(limit);
  }

  async insertMovement(values: typeof inventoryMovements.$inferInsert): Promise<InventoryMovementRow> {
    const [row] = await this.db.insert(inventoryMovements).values(values).returning();
    return row!;
  }

  /** Idempotency probe: has this order's reservation already been settled? */
  async hasSettlementMovement(
    referenceId: string,
    changeTypes: string[],
  ): Promise<boolean> {
    const rows = await this.db
      .select({ id: inventoryMovements.id })
      .from(inventoryMovements)
      .where(
        and(
          eq(inventoryMovements.referenceId, referenceId),
          inArray(inventoryMovements.changeType, changeTypes),
        ),
      )
      .limit(1);
    return rows.length > 0;
  }

  async countMovementsForReference(referenceId: string): Promise<number> {
    const [row] = await this.db
      .select({ value: count() })
      .from(inventoryMovements)
      .where(eq(inventoryMovements.referenceId, referenceId));
    return Number(row?.value ?? 0);
  }
}

/**
 * Gateway transaction records, reconciliation outcomes and gateway toggles.
 *
 * Grouped here rather than split across three repositories because they are all
 * part of the same legacy payment surface and are always read together by the
 * reconciliation screen.
 */
export class PaymentRecordsRepository {
  constructor(private readonly db: DrizzleDb) {}

  async listTransactions(): Promise<PaymentTransactionRow[]> {
    return this.db
      .select()
      .from(paymentTransactions)
      .orderBy(sql`${paymentTransactions.createdAt} desc`);
  }

  async getTransactionById(id: string): Promise<PaymentTransactionRow | null> {
    const rows = await this.db
      .select()
      .from(paymentTransactions)
      .where(eq(paymentTransactions.id, id))
      .limit(1);
    return rows[0] ?? null;
  }

  /** First match by provider reference, then by our own id — mirrors the old
   *  `Array.from(db.transactions.values()).find(...)` lookups. */
  async findTransaction(
    match: { id?: string; transactionReference?: string; externalReference?: string },
  ): Promise<PaymentTransactionRow | null> {
    if (match.id) {
      const byId = await this.getTransactionById(match.id);
      if (byId) return byId;
    }
    if (match.externalReference) {
      const byExternal = await this.db
        .select()
        .from(paymentTransactions)
        .where(eq(paymentTransactions.externalReference, match.externalReference))
        .orderBy(sql`${paymentTransactions.createdAt} desc`)
        .limit(1);
      if (byExternal[0]) return byExternal[0];
    }
    if (match.transactionReference) {
      const rows = await this.db
        .select()
        .from(paymentTransactions)
        .where(eq(paymentTransactions.transactionReference, match.transactionReference))
        .orderBy(sql`${paymentTransactions.createdAt} desc`)
        .limit(1);
      return rows[0] ?? null;
    }
    return null;
  }

  async upsertTransaction(
    values: typeof paymentTransactions.$inferInsert,
  ): Promise<PaymentTransactionRow> {
    const [row] = await this.db
      .insert(paymentTransactions)
      .values(values)
      .onConflictDoUpdate({
        target: paymentTransactions.id,
        set: { ...values, updatedAt: new Date() },
      })
      .returning();
    return row!;
  }

  async updateTransaction(
    id: string,
    patch: Partial<PaymentTransactionRow>,
  ): Promise<PaymentTransactionRow | null> {
    const [row] = await this.db
      .update(paymentTransactions)
      .set({ ...patch, updatedAt: new Date() })
      .where(eq(paymentTransactions.id, id))
      .returning();
    return row ?? null;
  }

  async listReconciliationLogs(): Promise<ReconciliationLogRow[]> {
    return this.db
      .select()
      .from(reconciliationLogs)
      .orderBy(sql`${reconciliationLogs.createdAt} desc`);
  }

  async insertReconciliationLog(
    values: typeof reconciliationLogs.$inferInsert,
  ): Promise<ReconciliationLogRow> {
    const [row] = await this.db.insert(reconciliationLogs).values(values).returning();
    return row!;
  }

  async getReconciliationLogById(id: string): Promise<ReconciliationLogRow | null> {
    const rows = await this.db
      .select()
      .from(reconciliationLogs)
      .where(eq(reconciliationLogs.id, id))
      .limit(1);
    return rows[0] ?? null;
  }

  async updateReconciliationLog(
    id: string,
    patch: Partial<ReconciliationLogRow>,
  ): Promise<ReconciliationLogRow | null> {
    const [row] = await this.db
      .update(reconciliationLogs)
      .set(patch)
      .where(eq(reconciliationLogs.id, id))
      .returning();
    return row ?? null;
  }

  async listGatewayConfigs(): Promise<PaymentGatewayConfigRow[]> {
    return this.db.select().from(paymentGatewayConfigs).orderBy(asc(paymentGatewayConfigs.name));
  }

  async getGatewayConfig(id: string): Promise<PaymentGatewayConfigRow | null> {
    const rows = await this.db
      .select()
      .from(paymentGatewayConfigs)
      .where(eq(paymentGatewayConfigs.id, id))
      .limit(1);
    return rows[0] ?? null;
  }

  /** Insert a new integration audit log entry. */
  async insertAuditLog(
    values: typeof integrationAuditLog.$inferInsert,
  ): Promise<IntegrationAuditLogRow> {
    const [row] = await this.db.insert(integrationAuditLog).values(values).returning();
    return row!;
  }

  /** Update an integration audit log entry (partial). */
  async updateAuditLog(
    id: string,
    patch: Partial<IntegrationAuditLogRow>,
  ): Promise<IntegrationAuditLogRow | null> {
    const [row] = await this.db
      .update(integrationAuditLog)
      .set(patch)
      .where(eq(integrationAuditLog.id, id))
      .returning();
    return row ?? null;
  }

  /** Fetch an audit log by ID. */
  async getAuditLogById(id: string): Promise<IntegrationAuditLogRow | null> {
    const rows = await this.db
      .select()
      .from(integrationAuditLog)
      .where(eq(integrationAuditLog.id, id))
      .limit(1);
    return rows[0] ?? null;
  }

  async upsertGatewayConfig(
    values: typeof paymentGatewayConfigs.$inferInsert,
  ): Promise<PaymentGatewayConfigRow> {
    const [row] = await this.db
      .insert(paymentGatewayConfigs)
      .values(values)
      .onConflictDoUpdate({
        target: paymentGatewayConfigs.id,
        set: { ...values, updatedAt: new Date() },
      })
      .returning();
    return row!;
  }
}

export type { ProductJoined };
