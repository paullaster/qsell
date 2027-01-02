import { and, eq, isNull } from 'drizzle-orm';
import { TAX_AUTHORITIES } from '@/lib/tax-authorities';
import { ISO_CURRENCIES } from '@/lib/iso-currencies';
import { isBaseCurrencySql } from '@/server/domains/currencies/base';
import { COUNTER_WAIT_FILTERS, FULFILMENT_STATUSES, STATUS_FILTERS } from '@/lib/order-admin';
import { drizzleDb } from '@/server/db/drizzle/client';
import {
  currencies,
  customers,
  salesQuoteTemplates,
  salesSectionTemplates,
  products,
  itemTypes,
} from '@/server/db/drizzle/schema';
import { methodLabel, QUOTE_PAYMENT_METHODS } from '@/lib/payment-method-labels';
import { INVENTORY_KIND_OPTIONS } from '@/lib/inventory-kind';
import { QUOTE_STATUS_FILTERS, statusFilterLabel } from '@/lib/quote-statuses';
import { TEMPLATE_STATUS_FILTERS, templateStatusLabel } from '@/lib/template-statuses';
import {
  acceptFilters,
  LookupFilterError,
  staticSource,
  tableSource,
  type LookupSource,
} from './runner';
import { PAYMENT_LOOKUP_SOURCES } from '@/server/domains/payments/lookup-sources';
import { FINANCE_LOOKUP_SOURCES } from '@/server/domains/finance/lookup-sources';
import { NUMBERING_LOOKUP_SOURCES } from '@/server/kernel/numbering/lookup-sources';
import { TAX_LOOKUP_SOURCES } from '@/server/domains/taxes/lookup-sources';
import { COMPANY_LOOKUP_SOURCES } from '@/server/domains/company/lookup-sources';
import { PROJECT_LOOKUP_SOURCES } from '@/server/domains/projects/lookup-sources';
import { CUSTOMER_LOOKUP_SOURCES } from '@/server/domains/customers/lookup-sources';
import { KRA_LOOKUP_SOURCES } from '@/server/domains/kra/lookup-sources';
import { APPROVAL_LOOKUP_SOURCES } from '@/server/kernel/approvals/lookup-sources';
import { REASON_LOOKUP_SOURCES } from '@/server/kernel/reason-codes/lookup-sources';
import { registerSources } from '@/server/domains/settings/register-sources';
import { BRANCH_SPEC } from '@/lib/branch-register';
import { DIMENSION_SPEC, VALUE_SPEC } from '@/lib/dimension-register';
import { DIMENSION_LOOKUP_SOURCES } from '@/server/domains/dimensions/lookup-sources';
import { UNIT_LOOKUP_SOURCES } from '@/server/domains/units/lookup-sources';
import { STOCK_LOOKUP_SOURCES } from '@/server/domains/stock/lookup-sources';
import { DELIVERY_LOOKUP_SOURCES } from '@/server/domains/delivery/lookup-sources';
import { REPORT_LOOKUP_SOURCES } from '@/server/domains/reports/lookup-sources';
import { SMS_LOOKUP_SOURCES } from '@/server/domains/sms/lookup-sources';
import { CRM_LOOKUP_SOURCES } from '@/server/domains/crm/lookup-sources';
import { PRICING_LOOKUP_SOURCES } from '@/server/domains/pricing/lookup-sources';
import { SHIFT_LOOKUP_SOURCES } from '@/server/domains/selling/shifts/lookup-sources';
import { VAN_SALES_LOOKUP_SOURCES } from '@/server/domains/van-sales/lookup-sources';
import { SELLING_LOOKUP_SOURCES } from '@/server/domains/selling/lookup-sources';
import { EMAIL_ROUTING_LOOKUP_SOURCES } from '@/server/domains/email-routing/lookup-sources';
import { VENDOR_LOOKUP_SOURCES } from '@/server/domains/vendors/lookup-sources';
import { PLACE_LOOKUP_SOURCES } from '@/server/domains/places/lookup-sources';

/** The non-empty strings joined with a dot, or null when there are none. */
function joinText(parts: unknown[]): string | null {
  const text = parts.filter((v): v is string => typeof v === 'string' && v !== '').join(' · ');
  return text === '' ? null : text;
}

const STATUS_FILTER = { status: ['active', 'archived'] } as const;

const inventoryKinds = staticSource({
  key: 'inventory-kinds',
  permission: 'products:read',
  items: ({ filters }) => {
    acceptFilters(filters, {});
    return INVENTORY_KIND_OPTIONS.map((option) => ({
      id: option.id,
      label: option.label,
      description: option.description,
    }));
  },
});

/**
 * The lists an Autocomplete may search. Add a list here, with its permission and the columns it is
 * searched by, and every Autocomplete can use it by key. Nothing else can be reached.
 */
const quoteTemplates = tableSource({
  key: 'quote-templates',
  permission: 'quotes:read',
  table: salesQuoteTemplates,
  id: salesQuoteTemplates.id,
  label: salesQuoteTemplates.name,
  searchColumns: [
    salesQuoteTemplates.name,
    salesQuoteTemplates.category,
    salesQuoteTemplates.description,
  ],
  select: {
    category: salesQuoteTemplates.category,
    description: salesQuoteTemplates.description,
    isDefault: salesQuoteTemplates.isDefault,
  },
  scope: ({ companyId, filters }) => {
    const { status = 'active' } = acceptFilters(filters, STATUS_FILTER);
    return [eq(salesQuoteTemplates.companyId, companyId), eq(salesQuoteTemplates.status, status)];
  },
  toOption: (row) => ({
    id: String(row.id),
    label: String(row.label),
    description: joinText([row.category, row.description]),
    badge: row.isDefault === true ? 'Default' : null,
  }),
});

const sectionTemplates = tableSource({
  key: 'section-templates',
  permission: 'quotes:read',
  table: salesSectionTemplates,
  id: salesSectionTemplates.id,
  label: salesSectionTemplates.name,
  searchColumns: [
    salesSectionTemplates.name,
    salesSectionTemplates.category,
    salesSectionTemplates.description,
    salesSectionTemplates.sectionTitle,
  ],
  select: {
    category: salesSectionTemplates.category,
    description: salesSectionTemplates.description,
    sectionTitle: salesSectionTemplates.sectionTitle,
  },
  scope: ({ companyId, filters }) => {
    const { status = 'active' } = acceptFilters(filters, STATUS_FILTER);
    return [
      eq(salesSectionTemplates.companyId, companyId),
      eq(salesSectionTemplates.status, status),
    ];
  },
  toOption: (row) => ({
    id: String(row.id),
    label: String(row.label),
    description: `Section “${String(row.sectionTitle)}”`,
    badge: null,
  }),
});

const tradeCustomers = tableSource({
  key: 'trade-customers',
  permission: 'customers:read',
  table: customers,
  id: customers.id,
  label: customers.name,
  searchColumns: [customers.name, customers.number, customers.email, customers.phone],
  select: { number: customers.number, email: customers.email, accountType: customers.accountType },
  scope: ({ companyId, filters }) => {
    acceptFilters(filters, {});
    return [eq(customers.companyId, companyId), eq(customers.isActive, true)];
  },
  toOption: (row) => ({
    id: String(row.id),
    label: String(row.label),
    description: joinText([row.number, row.email]),
    badge: row.accountType === 'credit' ? 'Credit' : null,
  }),
});

const packagingProducts = tableSource({
  key: 'packaging-products',
  permission: 'products:update',
  table: products,
  id: products.id,
  label: products.name,
  searchColumns: [products.name, products.sku, products.stockCode],
  select: { sku: products.sku, stockCode: products.stockCode },
  scope: ({ filters }) => {
    acceptFilters(filters, {});
    return [and(eq(products.isActive, true), eq(products.isCheckoutPackaging, true), eq(products.isSellable, true), isNull(products.deletedAt)) ?? eq(products.isActive, true)];
  },
  toOption: (row) => ({ id: String(row.id), label: String(row.label), description: joinText([row.sku, row.stockCode]), badge: 'Packaging' }),
});

const fitProducts = tableSource({
  key: 'catalog-fit-products',
  permission: 'products:read',
  table: products,
  id: products.id,
  label: products.name,
  searchColumns: [products.name, products.sku, products.stockCode],
  select: { sku: products.sku },
  scope: ({ filters }) => {
    acceptFilters(filters, {});
    return [and(eq(products.isActive, true), eq(products.isSellable, true), eq(products.inventoryKind, 'inventory'), eq(products.isCheckoutPackaging, false), isNull(products.deletedAt)) ?? eq(products.isActive, true)];
  },
  toOption: (row) => ({ id: String(row.id), label: String(row.label), description: String(row.sku), badge: null }),
});

const businessItemTypes = tableSource({
  key: 'business-item-types',
  permission: 'products:read',
  table: itemTypes,
  id: itemTypes.id,
  label: itemTypes.name,
  searchColumns: [itemTypes.name],
  select: { code: itemTypes.code, isSellable: itemTypes.isSellable, isDefault: itemTypes.isDefault },
  scope: ({ filters }) => {
    acceptFilters(filters, {});
    return [eq(itemTypes.isActive, true)];
  },
  toOption: (row) => ({
    id: String(row.id),
    label: `${String(row.code)} · ${String(row.label)}`,
    description: row.isSellable === true ? 'Sold to customers' : 'Not sold to customers',
    badge: row.isDefault === true ? 'Default' : null,
  }),
});

const enabledCurrenciesFor = (key: string, permission: 'quotes:read' | 'pricing:read' | 'rfq:create' | 'purchase_orders:create' | 'vendors:create' | 'currencies:manage' | 'contracts:create') => tableSource({
  key,
  permission,
  table: currencies,
  id: currencies.code,
  label: currencies.code,
  searchColumns: [currencies.code, currencies.name],
  select: ({ companyId }) => ({ name: currencies.name, symbol: currencies.symbol, isBase: isBaseCurrencySql(companyId) }),
  scope: ({ filters }) => {
    acceptFilters(filters, {});
    return [eq(currencies.isEnabled, true)];
  },
  toOption: (row) => ({
    id: String(row.id),
    label: String(row.label),
    description: joinText([row.name]),
    badge: row.isBase === true ? 'Base' : null,
  }),
});

const enabledCurrencies = enabledCurrenciesFor('currencies', 'quotes:read');
const pricingCurrencies = enabledCurrenciesFor('pricing-currencies', 'pricing:read');
const rfqCurrencies = enabledCurrenciesFor('rfq-currencies', 'rfq:create');
const contractCurrencies = enabledCurrenciesFor('contract-currencies', 'contracts:create');
const poCurrencies = enabledCurrenciesFor('po-currencies', 'purchase_orders:create');
const vendorCurrencies = enabledCurrenciesFor('vendor-currencies', 'vendors:create');
const companyCurrencies = enabledCurrenciesFor('company-currencies', 'currencies:manage');

/** The standard list of currencies, to add one to the company's list or to choose the company's own (rule 29). */
const standardCurrenciesFor = (key: string, permission: 'currencies:manage' | 'gl_templates:apply') => staticSource({
  key,
  permission,
  items: () => ISO_CURRENCIES.map((c) => ({ id: c.code, label: c.code, description: `${c.name}, ${c.symbol}`, badge: null })),
});
/** The tax authorities a company can name as the one it reports to (rule 28: the choice is the company's). */
const taxAuthorities = staticSource({
  key: 'tax-authorities',
  permission: 'company:manage',
  items: () => TAX_AUTHORITIES.map((a) => ({ id: a.code, label: a.name, description: a.invoicing, badge: null })),
});
const standardCurrencies = standardCurrenciesFor('standard-currencies', 'currencies:manage');
const setupCurrencies = standardCurrenciesFor('setup-currencies', 'gl_templates:apply');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** How a quote can be paid. "On account" is offered only when the quote's customer has credit. */
const paymentMethods = staticSource({
  key: 'payment-methods',
  permission: 'quotes:read',
  async items({ companyId, filters }) {
    const { customer = '', ...rest } = filters;
    if (Object.keys(rest).length > 0) throw new LookupFilterError('Unsupported filter.');
    const methods = [...QUOTE_PAYMENT_METHODS];
    if (customer !== '') {
      if (!UUID.test(customer)) throw new LookupFilterError('Unsupported filter.');
      const rows = await drizzleDb
        .select({ accountType: customers.accountType })
        .from(customers)
        .where(and(eq(customers.id, customer), eq(customers.companyId, companyId)));
      if (rows.at(0)?.accountType === 'credit') methods.push('on_account');
    }
    return methods.map((method) => ({ id: method, label: methodLabel(method), description: null }));
  },
});

/** The states to filter the quotes list by. */
const quoteStatuses = staticSource({
  key: 'quote-statuses',
  permission: 'quotes:read',
  items: ({ filters }) => {
    acceptFilters(filters, {});
    return QUOTE_STATUS_FILTERS.map((status) => ({
      id: status,
      label: statusFilterLabel(status),
      description: null,
    }));
  },
});

/** The states to filter the template lists by. */
const templateStatuses = staticSource({
  key: 'template-statuses',
  permission: 'quotes:read',
  items: ({ filters }) => {
    acceptFilters(filters, {});
    return TEMPLATE_STATUS_FILTERS.map((status) => ({
      id: status,
      label: templateStatusLabel(status),
      description: null,
    }));
  },
});

/** The states to narrow the admin orders list by. */
const orderStatuses = staticSource({
  key: 'order-statuses',
  permission: 'orders:read',
  items: ({ filters }) => {
    acceptFilters(filters, {});
    return STATUS_FILTERS.map((s) => ({ id: s.id, label: s.label, description: null }));
  },
});

/** How long an order may have waited at the counter, to narrow the admin orders list by. */
const orderCounterWaits = staticSource({
  key: 'order-counter-waits',
  permission: 'orders:read',
  items: ({ filters }) => {
    acceptFilters(filters, {});
    return COUNTER_WAIT_FILTERS.map((f) => ({ id: f.id, label: f.label, description: null }));
  },
});

/** The states a person can move an order to by hand. */
const orderFulfilmentStatuses = staticSource({
  key: 'order-fulfilment-statuses',
  permission: 'orders:update',
  items: ({ filters }) => {
    acceptFilters(filters, {});
    return FULFILMENT_STATUSES.map((s) => ({ id: s.id, label: s.label, description: null }));
  },
});

/** Every source by its key; two sources with one key would silently replace each other, so that stops the server at start-up instead. */
function registry(list: LookupSource[]): ReadonlyMap<string, LookupSource> {
  const map = new Map<string, LookupSource>();
  for (const source of list) {
    if (map.has(source.key)) throw new Error(`Two lookup sources share the key "${source.key}".`);
    map.set(source.key, source);
  }
  return map;
}

const SOURCES: ReadonlyMap<string, LookupSource> = registry(
  [
    quoteTemplates,
    sectionTemplates,
    tradeCustomers,
    packagingProducts,
    fitProducts,
    businessItemTypes,
    enabledCurrencies,
    pricingCurrencies,
    rfqCurrencies,
    contractCurrencies,
    poCurrencies,
    vendorCurrencies,
    companyCurrencies,
    standardCurrencies,
    taxAuthorities,
    setupCurrencies,
    paymentMethods,
    quoteStatuses,
    templateStatuses,
    orderStatuses,
    orderCounterWaits,
    orderFulfilmentStatuses,
    inventoryKinds,
    ...PAYMENT_LOOKUP_SOURCES,
    ...FINANCE_LOOKUP_SOURCES,
    ...VENDOR_LOOKUP_SOURCES,
    ...PLACE_LOOKUP_SOURCES,
    ...DIMENSION_LOOKUP_SOURCES,
    ...registerSources('branch', 'branches:read', BRANCH_SPEC),
    ...registerSources('dimension-register', 'settings:read', DIMENSION_SPEC),
    ...registerSources('dimension-value', 'settings:read', VALUE_SPEC),
    ...UNIT_LOOKUP_SOURCES,
    ...STOCK_LOOKUP_SOURCES,
    ...DELIVERY_LOOKUP_SOURCES,
    ...REPORT_LOOKUP_SOURCES,
    ...SMS_LOOKUP_SOURCES,
    ...CRM_LOOKUP_SOURCES,
    ...PRICING_LOOKUP_SOURCES,
    ...EMAIL_ROUTING_LOOKUP_SOURCES,
    ...SELLING_LOOKUP_SOURCES,
    ...SHIFT_LOOKUP_SOURCES,
    ...VAN_SALES_LOOKUP_SOURCES,
    ...REASON_LOOKUP_SOURCES,
    ...NUMBERING_LOOKUP_SOURCES,
    ...APPROVAL_LOOKUP_SOURCES,
    ...KRA_LOOKUP_SOURCES,
    ...TAX_LOOKUP_SOURCES,
    ...CUSTOMER_LOOKUP_SOURCES,
    ...COMPANY_LOOKUP_SOURCES,
    ...PROJECT_LOOKUP_SOURCES,
  ],
);

export const getLookupSource = (key: string): LookupSource | undefined => SOURCES.get(key);
