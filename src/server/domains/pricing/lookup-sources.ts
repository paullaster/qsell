import { and, eq, isNull, sql } from 'drizzle-orm';
import { isBaseCurrencySql } from '@/server/domains/currencies/base';
import { baseUnitCodeColumn, unitMeta } from '@/server/domains/units/product-units';
import { categories, currencies, customerGroups, products } from '@/server/db/drizzle/schema';
import { PACKAGE_AUDIENCE_CHOICES, PACKAGE_ORDER_MODE_CHOICES, PACKAGE_PRICING_CHOICES, PACKAGE_SLOT_SOURCE_CHOICES, PACKAGE_SHORT_STOCK_CHOICES, PACKAGE_SPLIT_CHOICES, type PackageChoice } from '@/lib/package-choices';
import { acceptFilters, staticSource, tableSource, type LookupSource } from '@/server/domains/lookups/runner';
import { PRICE_LINE_SORTS } from '@/lib/price-line-register';

const fixed = (key: string, choices: readonly PackageChoice[]): LookupSource =>
  staticSource({
    key,
    permission: 'pricing:read',
    items: ({ filters }) => {
      acceptFilters(filters, {});
      return choices.map((c) => ({ ...c, description: null }));
    },
  });

const sellable = [eq(products.isActive, true), eq(products.isSellable, true), eq(products.isCheckoutPackaging, false), isNull(products.deletedAt)] as const;

/** The currencies a price list can be in: the ones the company has switched on, the base currency marked so it can be told from the rest. */
const priceListCurrencies = tableSource({
  key: 'price-list-currencies',
  permission: 'pricing:read',
  table: currencies,
  id: currencies.code,
  label: currencies.code,
  searchColumns: [currencies.code, currencies.name],
  select: ({ companyId }) => ({ name: currencies.name, isBase: isBaseCurrencySql(companyId) }),
  scope: ({ filters }) => {
    acceptFilters(filters, {});
    return [eq(currencies.isEnabled, true)];
  },
  toOption: (row) => ({ id: String(row.id), label: String(row.label), description: String(row.name), badge: row.isBase === true ? 'Base currency' : null }),
});

/** The orders the prices of a list can be shown in. */
const priceLineSorts = staticSource({
  key: 'price-line-sorts',
  permission: 'pricing:read',
  items: ({ filters }) => {
    acceptFilters(filters, {});
    return Object.entries(PRICE_LINE_SORTS).map(([id, label]) => ({ id, label, description: null }));
  },
});

/** Products that can be made into a package: sold on their own, not themselves a part that only packages sell. */
const packageProducts = tableSource({
  key: 'package-products',
  permission: 'pricing:read',
  table: products,
  id: products.id,
  label: products.name,
  searchColumns: [products.name, products.sku, products.stockCode],
  select: { sku: products.sku },
  scope: ({ filters }) => {
    acceptFilters(filters, {});
    return [and(...sellable, eq(products.soldOnlyInPackages, false)) ?? eq(products.isActive, true)];
  },
  toOption: (row) => ({ id: String(row.id), label: String(row.label), description: String(row.sku), badge: null }),
});

/** Products a package can offer as an option: anything that can be sold, parts that only packages sell included. */
const packageOptionProducts = tableSource({
  key: 'package-option-products',
  permission: 'pricing:read',
  table: products,
  id: products.id,
  label: products.name,
  searchColumns: [products.name, products.sku, products.stockCode],
  select: { sku: products.sku, onlyInPackages: products.soldOnlyInPackages, unit: baseUnitCodeColumn },
  scope: ({ filters }) => {
    acceptFilters(filters, {});
    return [and(...sellable) ?? eq(products.isActive, true)];
  },
  toOption: (row) => ({ id: String(row.id), label: String(row.label), description: String(row.sku), badge: row.onlyInPackages === true ? 'Packages only' : null, meta: unitMeta(row) }),
});

/** The packages a quote can sell (staff with quote access, not only those who set packages up). */
const quotePackages = tableSource({
  key: 'quote-packages',
  permission: 'quotes:read',
  table: products,
  id: products.id,
  label: products.name,
  searchColumns: [products.name, products.sku],
  select: { sku: products.sku },
  scope: ({ filters }) => {
    acceptFilters(filters, {});
    return [and(eq(products.isActive, true), eq(products.isSellable, true), isNull(products.deletedAt), sql`${products.id} IN (SELECT product_id FROM product_packages WHERE is_active)`) ?? eq(products.isActive, true)];
  },
  toOption: (row) => ({ id: String(row.id), label: String(row.label), description: String(row.sku), badge: null }),
});

/** The categories a package slot can take its options from. */
const packageCategories = tableSource({
  key: 'package-categories',
  permission: 'pricing:read',
  table: categories,
  id: categories.id,
  label: categories.name,
  searchColumns: [categories.name],
  select: {},
  scope: ({ filters }) => {
    acceptFilters(filters, {});
    return [eq(categories.isActive, true)];
  },
  toOption: (row) => ({ id: String(row.id), label: String(row.label), description: null, badge: null }),
});

/** The customer groups a package can be limited to. */
const packageCustomerGroups = tableSource({
  key: 'package-customer-groups',
  permission: 'pricing:read',
  table: customerGroups,
  id: customerGroups.id,
  label: customerGroups.name,
  searchColumns: [customerGroups.name, customerGroups.code],
  select: { code: customerGroups.code },
  scope: ({ filters, companyId }) => {
    acceptFilters(filters, {});
    return [eq(customerGroups.companyId, companyId)];
  },
  toOption: (row) => ({ id: String(row.id), label: String(row.label), description: String(row.code), badge: null }),
});

export const PRICING_LOOKUP_SOURCES: LookupSource[] = [
  priceListCurrencies,
  priceLineSorts,
  fixed('package-pricing-modes', PACKAGE_PRICING_CHOICES),
  fixed('package-short-stock-modes', PACKAGE_SHORT_STOCK_CHOICES),
  fixed('package-split-methods', PACKAGE_SPLIT_CHOICES),
  fixed('package-audiences', PACKAGE_AUDIENCE_CHOICES),
  fixed('package-order-modes', PACKAGE_ORDER_MODE_CHOICES),
  fixed('package-slot-sources', PACKAGE_SLOT_SOURCE_CHOICES),
  packageCategories,
  packageCustomerGroups,
  quotePackages,
  packageProducts,
  packageOptionProducts,
];
