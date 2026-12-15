import { and, eq, isNull, sql } from 'drizzle-orm';
import type { PermissionKey } from '@/server/domains/access-control/permissions';
import { branches, currencies, customers, orders, paymentMethods, products } from '@/server/db/drizzle/schema';
import { acceptFilters, LookupFilterError, staticSource, tableSource, type LookupSource } from '@/server/domains/lookups/runner';
import { methodLabel } from '@/lib/payment-method-labels';
import { SALES_ORDER_PAYMENT_METHODS } from './domain/sales-order-input';
import { INVOICE_PAYMENT_STATES, INVOICE_KINDS_LISTED, ORDER_STATUSES, SELLING_SORTS, SIGNING_FILTERS } from '@/lib/selling-register';
import { INVOICE_KIND_WORDS, PAYMENT_WORDS, SIGNING_WORDS } from './domain/invoice-status';
import { allowedOptions, ENUM_SETTINGS, isSellingType, OPTION_WORDS, SELLING_TYPES, type EnumSetting } from './selling-documents';

const isEnum = (value: string): value is EnumSetting => (ENUM_SETTINGS as readonly string[]).includes(value);

/** The choices of one setting for one selling document type (`setting` and `type` filters), as the settings screen's pickers list them. */
const options = staticSource({
  key: 'selling-setting-options',
  permission: 'selling_settings:manage',
  items: ({ filters }) => {
    const { setting, type } = acceptFilters(filters, { setting: ENUM_SETTINGS, type: SELLING_TYPES });
    if (setting === undefined || !isEnum(setting) || type === undefined || !isSellingType(type)) throw new LookupFilterError('Unsupported filter.');
    return allowedOptions(type, setting).map((id) => ({ id, label: OPTION_WORDS[setting][id]?.label ?? id, description: OPTION_WORDS[setting][id]?.description ?? null, badge: null }));
  },
});

/** The company's active branches, for the settings screen that says where a manual discount is offered. */
const settingBranches = tableSource({
  key: 'selling-branches',
  permission: 'selling_settings:manage',
  table: branches,
  id: branches.id,
  label: branches.name,
  searchColumns: [branches.name, branches.code],
  select: { code: branches.code },
  scope: ({ companyId, filters }) => {
    acceptFilters(filters, {});
    return [eq(branches.companyId, companyId), eq(branches.isActive, true)];
  },
  toOption: (row) => ({ id: String(row.id), label: `${String(row.code)} — ${String(row.label)}`, description: null, badge: null }),
});

/**
 * The pickers a selling screen uses (customers, products, packages, how they will pay), one set for each kind of document, each behind
 * the permission of taking that document: `sales-order-*` for sales orders, `sales-invoice-*` for direct sales invoices and `credit-sale-*`
 * for credit sales (whose customers are only those with a credit account).
 */
const OFFER_OF_PREFIX = { 'sales-order': 'sales_order', 'sales-invoice': 'sales_invoice', 'credit-sale': 'credit_sale', 'cash-sale': 'pos_cash_sale' } as const;

function pickers(prefix: 'sales-order' | 'sales-invoice' | 'credit-sale' | 'cash-sale', permission: PermissionKey): LookupSource[] {
  /** Only what is offered in this kind of document (set on the product, Offered in). */
  const offered = sql`${OFFER_OF_PREFIX[prefix]} = ANY(${products.offeredIn})`;
  /** Products sold as lines of their own: for sale, switched on, not kept for packages, and not a package (those are chosen with their builder). */
  const productList = tableSource({
    key: `${prefix}-products`,
    permission,
    table: products,
    id: products.id,
    label: products.name,
    searchColumns: [products.name, products.sku, products.stockCode],
    select: { sku: products.sku, price: products.price, unit: sql<string>`(SELECT u.code FROM units_of_measure u WHERE u.id = ${products.baseUnitId})` },
    scope: ({ filters }) => {
      acceptFilters(filters, {});
      return [
        and(
          eq(products.isActive, true),
          eq(products.isSellable, true),
          isNull(products.deletedAt),
          eq(products.soldOnlyInPackages, false),
          offered,
          sql`${products.id} NOT IN (SELECT product_id FROM product_packages WHERE is_active)`,
        ) ?? eq(products.isActive, true),
      ];
    },
    toOption: (row) => ({ id: String(row.id), label: String(row.label), description: `${String(row.sku)} · ${String(row.price)}`, badge: null, meta: { price: String(row.price), unit: typeof row.unit === 'string' ? row.unit : '' } }),
  });
  const packageList = tableSource({
    key: `${prefix}-packages`,
    permission,
    table: products,
    id: products.id,
    label: products.name,
    searchColumns: [products.name, products.sku],
    select: { sku: products.sku },
    scope: ({ filters }) => {
      acceptFilters(filters, {});
      return [and(eq(products.isActive, true), eq(products.isSellable, true), isNull(products.deletedAt), offered, sql`${products.id} IN (SELECT product_id FROM product_packages WHERE is_active)`) ?? eq(products.isActive, true)];
    },
    toOption: (row) => ({ id: String(row.id), label: String(row.label), description: String(row.sku), badge: null }),
  });
  const customerList = tableSource({
    key: `${prefix}-customers`,
    permission,
    table: customers,
    id: customers.id,
    label: customers.name,
    searchColumns: [customers.name, customers.number, customers.email, customers.phone],
    select: { number: customers.number, email: customers.email, accountType: customers.accountType },
    scope: ({ companyId, filters }) => {
      acceptFilters(filters, {});
      return [eq(customers.companyId, companyId), eq(customers.isActive, true), ...(prefix === 'credit-sale' ? [eq(customers.accountType, 'credit')] : []), ...(prefix === 'cash-sale' ? [eq(customers.isWalkIn, false)] : [])];
    },
    toOption: (row) => ({ id: String(row.id), label: String(row.label), description: [row.number, row.email].filter((x): x is string => typeof x === 'string' && x !== '').join(' · '), badge: row.accountType === 'credit' ? 'Credit' : null }),
  });
  const paymentList = staticSource({
    key: `${prefix}-payment-methods`,
    permission,
    items: () => SALES_ORDER_PAYMENT_METHODS.map((id) => ({ id, label: methodLabel(id), description: null, badge: null })),
  });
  return [productList, packageList, customerList, paymentList];
}

/** Orders a tax invoice can still be raised for: none yet, not waiting for or refused by approval, not cancelled or failed. */
const invoiceableOrders = tableSource({
  key: 'invoiceable-orders',
  permission: 'sales_invoices:create',
  table: orders,
  id: orders.id,
  label: orders.orderNumber,
  searchColumns: [orders.orderNumber, orders.customerName],
  select: { customer: orders.customerName, total: orders.totalAmount, currency: orders.currency },
  scope: ({ filters }) => {
    acceptFilters(filters, {});
    return [
      sql`NOT EXISTS (SELECT 1 FROM invoice_documents d WHERE d.order_id = ${orders.id} AND d.document_type = 'tax_invoice')`,
      // An order invoiced in parts drops out once a part has finished it.
      sql`NOT EXISTS (SELECT 1 FROM order_billings b WHERE b.order_id = ${orders.id} AND b.finishes_order)`,
      sql`${orders.approvalStatus} NOT IN ('pending', 'rejected', 'draft')`,
      sql`${orders.status} NOT IN ('cancelled', 'failed')`,
    ];
  },
  toOption: (row) => ({ id: String(row.id), label: String(row.label), description: `${String(row.customer)} · ${String(row.currency)} ${String(row.total)}`, badge: null, meta: { currency: String(row.currency) } }),
});

const COUNTER_KIND_WORDS: Record<string, string> = { cash: 'Cash', card: 'Card', mobile_money: 'M-Pesa or mobile money' };

/**
 * The ways of paying a counter sale: cash, M-Pesa and card methods that are switched on, pay into a real cash or bank account and can take customer
 * money. Which of them this till may use (its branch) is decided again when the sale is completed.
 */
const counterMethods = tableSource({
  key: 'counter-methods',
  permission: 'cash_sales:create',
  table: paymentMethods,
  id: paymentMethods.id,
  label: paymentMethods.name,
  searchColumns: [paymentMethods.name, paymentMethods.code],
  select: { kind: paymentMethods.kind, requiresReference: paymentMethods.requiresReference },
  scope: ({ companyId, filters }) => {
    acceptFilters(filters, {});
    return [eq(paymentMethods.companyId, companyId), eq(paymentMethods.enabled, true), sql`${paymentMethods.kind} IN ('cash', 'mobile_money', 'card')`, sql`${paymentMethods.balancingBankAccountId} IS NOT NULL`, sql`${paymentMethods.usableFor} @> '["customer_receipt"]'::jsonb`, sql`${paymentMethods.channels} @> '["cash_sale"]'::jsonb`];
  },
  toOption: (row) => ({ id: String(row.id), label: String(row.label), description: COUNTER_KIND_WORDS[String(row.kind)] ?? null, badge: null, meta: { kind: String(row.kind), requiresReference: row.requiresReference === true ? 'yes' : 'no' } }),
});

/** The ways a customer can be paid back at the till: cash (handed over from the shift) or M-Pesa to a number, behind the permission to take returns. */
const counterRefundMethods = tableSource({
  key: 'counter-refund-methods',
  permission: 'cash_sales:return',
  table: paymentMethods,
  id: paymentMethods.id,
  label: paymentMethods.name,
  searchColumns: [paymentMethods.name, paymentMethods.code],
  select: { kind: paymentMethods.kind },
  scope: ({ companyId, filters }) => {
    acceptFilters(filters, {});
    return [eq(paymentMethods.companyId, companyId), eq(paymentMethods.enabled, true), sql`${paymentMethods.kind} IN ('cash', 'mobile_money')`, sql`${paymentMethods.usableFor} @> '["customer_refund"]'::jsonb`, sql`${paymentMethods.refundDestination} <> 'none'`];
  },
  toOption: (row) => ({ id: String(row.id), label: String(row.label), description: COUNTER_KIND_WORDS[String(row.kind)] ?? null, badge: null, meta: { kind: String(row.kind) } }),
});

/**
 * The pickers of a register's filter panel, one set for each register, each behind the permission to read it: the customers and branches
 * to narrow by, the states, and the sorts. They read their own lists, so a person who may only read is not given the pickers of taking one.
 */
function registerPickers(prefix: 'sales-order' | 'credit-sale' | 'sales-invoice', permission: PermissionKey): LookupSource[] {
  const words = (id: string, label: string) => ({ id, label, description: null, badge: null });
  return [
    tableSource({
      key: `${prefix}-register-customers`,
      permission,
      table: customers,
      id: customers.id,
      label: customers.name,
      searchColumns: [customers.name, customers.number, customers.email, customers.phone],
      select: { number: customers.number },
      scope: ({ companyId, filters }) => {
        acceptFilters(filters, {});
        return [eq(customers.companyId, companyId)];
      },
      toOption: (row) => ({ id: String(row.id), label: String(row.label), description: typeof row.number === 'string' && row.number !== '' ? row.number : null, badge: null }),
    }),
    tableSource({
      key: `${prefix}-register-branches`,
      permission,
      table: branches,
      id: branches.id,
      label: branches.name,
      searchColumns: [branches.name, branches.code],
      select: { code: branches.code },
      scope: ({ companyId, filters }) => {
        acceptFilters(filters, {});
        return [eq(branches.companyId, companyId)];
      },
      toOption: (row) => ({ id: String(row.id), label: String(row.label), description: typeof row.code === 'string' ? row.code : null, badge: null }),
    }),
    tableSource({
      key: `${prefix}-register-currencies`,
      permission,
      table: currencies,
      id: currencies.code,
      label: currencies.code,
      searchColumns: [currencies.code, currencies.name],
      select: { name: currencies.name },
      scope: ({ filters }) => {
        acceptFilters(filters, {});
        return [eq(currencies.isEnabled, true)];
      },
      toOption: (row) => ({ id: String(row.id), label: String(row.label), description: typeof row.name === 'string' ? row.name : null, badge: null }),
    }),
    staticSource({ key: `${prefix}-register-statuses`, permission, items: () => ORDER_STATUSES.map((s) => words(s, s.charAt(0).toUpperCase() + s.slice(1))) }),
    staticSource({ key: `${prefix}-register-payments`, permission, items: () => INVOICE_PAYMENT_STATES.map((s) => words(s, PAYMENT_WORDS[s].label)) }),
    staticSource({ key: `${prefix}-register-approvals`, permission, items: () => [words('pending', 'Waiting for approval'), words('none', 'Not waiting')] }),
    staticSource({ key: `${prefix}-register-invoiced`, permission, items: () => [words('with', 'Invoiced'), words('without', 'Not invoiced yet')] }),
    staticSource({ key: `${prefix}-register-kinds`, permission, items: () => INVOICE_KINDS_LISTED.map((k) => words(k, INVOICE_KIND_WORDS[k] ?? k)) }),
    staticSource({ key: `${prefix}-register-signings`, permission, items: () => SIGNING_FILTERS.map((k) => words(k, SIGNING_WORDS[k].label)) }),
    staticSource({ key: `${prefix}-register-sorts`, permission, items: () => Object.entries(SELLING_SORTS).map(([id, label]) => words(id, label)) }),
  ];
}

export const SELLING_LOOKUP_SOURCES: LookupSource[] = [options, settingBranches, counterMethods, counterRefundMethods, ...pickers('sales-order', 'sales_orders:create'), ...registerPickers('sales-order', 'sales_orders:read'), ...registerPickers('credit-sale', 'credit_sales:read'), ...registerPickers('sales-invoice', 'sales_invoices:read'), ...pickers('sales-invoice', 'sales_invoices:create'), ...pickers('cash-sale', 'cash_sales:create'), ...pickers('credit-sale', 'credit_sales:create'), invoiceableOrders];
