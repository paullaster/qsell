import type { PermissionKey } from '@/server/domains/access-control/permissions';
import { and, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import { baseUnitCodeColumn, unitMeta } from '@/server/domains/units/product-units';
import { RETURN_REASONS } from '@/lib/purchase-return';
import { LANDED_KINDS, LANDED_METHODS } from '@/lib/landed-cost';
import { SOURCE_WORDS } from '@/lib/vendor-scorecard';
import { cities, countries, regions, towns, branches, currencies, bankAccounts, categories, glAccounts, paymentMethods, pettyCashFloats, purchaseInvoices, receivingReasons, users, procurementCategories, products, purchaseOrders, reasonCodes, taxCategories, unitsOfMeasure, vendors, withholdingCodes } from '@/server/db/drizzle/schema';
import { VENDOR_STATUS, VENDOR_TYPES } from '@/lib/vendor-forms';
import { QUESTION_KINDS, STATUS_WORDS } from '@/lib/prequalification';
import { RFQ_STATUS } from '@/lib/rfq';
import { PO_STATUS } from '@/lib/purchase-order';
import { PO_SORTS } from '@/lib/po-register';
import { INVOICE_SORTS } from '@/lib/supplier-invoice-register';
import { FLOAT_SORTS, FLOAT_STATES } from '@/lib/petty-float-register';
import { VOUCHER_KINDS, VOUCHER_SORTS } from '@/lib/petty-voucher-register';
import { PETTY_STATUS } from '@/lib/petty-cash';
import { REQ_SORTS } from '@/lib/requisition-register';
import { REQUISITION_STATUS } from '@/lib/purchase-requisition';
import { DISPOSITION_WORDS, RGN_STATUS, type RefusedDisposition } from '@/lib/rgn';
import { INVOICE_REASONS, INVOICE_STATE } from '@/lib/supplier-invoice';
import { VOUCHER_STATUS } from '@/lib/vendor-payment';
import { CREDIT_STATE } from '@/lib/vendor-credit-memo';
import { CONTACT_ROLES, DESTINATION_KINDS, ID_TYPES, TURNOVER_BANDS } from '@/lib/vendor-profile';
import { acceptFilters, LookupFilterError, staticSource, tableSource, type LookupSource } from '@/server/domains/lookups/runner';
import { drizzleDb } from '@/server/db/drizzle/client';
import { unitsOfItem } from './po-units';
import { ACTIVE_STAFF_ACCOUNT } from '@/server/domains/auth/staff-accounts';

const text = (v: unknown): string => (typeof v === 'string' ? v : '');
const joinText = (parts: unknown[]): string | null => {
  const out = parts.filter((p): p is string => typeof p === 'string' && p !== '').join(' · ');
  return out === '' ? null : out;
};

/** Lists the vendor screens pick from. Each is behind a permission and searched on the server, a page at a time. */
/** The id the form sends for "Other"; the form turns it into the typed value and the server never sees it. */
export const OTHER_PLACE = '__other__';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function countryOf(filters: Record<string, string>): string {
  const { country } = filters;
  if (country === undefined || !/^[A-Za-z]{2}$/.test(country)) throw new LookupFilterError('Choose the country first.');
  return country.toUpperCase();
}
function uuidOf(value: string): string {
  if (!UUID_RE.test(value)) throw new LookupFilterError('Unsupported filter.');
  return value;
}
/** Puts "Other" first in a list of places, so a vendor can always say its place is not there. */
function withOther(source: LookupSource): LookupSource {
  return {
    ...source,
    async search(input) {
      const page = await source.search(input);
      const wanted = input.after === null && (input.query === '' || 'other'.includes(input.query.toLowerCase()));
      return wanted ? { ...page, options: [{ id: OTHER_PLACE, label: 'Other', description: 'Not in the list', badge: null }, ...page.options] } : page;
    },
  };
}

/** The pickers a document with lines needs: stock items, units, and the units of one item. One set for each kind of document, each behind its own permission. */
function lineSources(prefix: 'rfq' | 'contract', permission: PermissionKey): LookupSource[] {
  return [
  tableSource({
    key: `${prefix}-products`,
    permission,
    table: products,
    id: products.id,
    label: products.name,
    searchColumns: [products.name, products.sku, products.stockCode],
    select: { sku: products.sku },
    scope: ({ filters }) => {
      acceptFilters(filters, {});
      return [isNull(products.deletedAt), eq(products.isActive, true)];
    },
    toOption: (row) => ({ id: text(row.id), label: text(row.label), description: joinText([row.sku]), badge: null }),
  }),
  tableSource({
    key: `${prefix}-units`,
    permission,
    table: unitsOfMeasure,
    id: unitsOfMeasure.code,
    label: unitsOfMeasure.code,
    searchColumns: [unitsOfMeasure.code, unitsOfMeasure.name, unitsOfMeasure.symbol],
    select: { name: unitsOfMeasure.name },
    scope: ({ filters }) => {
      acceptFilters(filters, {});
      return [eq(unitsOfMeasure.isActive, true)];
    },
    toOption: (row) => ({ id: text(row.id), label: text(row.label), description: joinText([row.name]), badge: null }),
  }),
  staticSource({
    key: `${prefix}-item-units`,
    permission,
    items: async ({ filters }) => {
      const { product, ...rest } = filters;
      if (Object.keys(rest).length > 0 || product === undefined || product === '' || product.length > 100) throw new LookupFilterError('Choose the item first.');
      const list = await unitsOfItem(drizzleDb, product);
      if (list === null) throw new LookupFilterError('That item does not exist.');
      const own = list[0];
      return list.map((u) => ({ id: u.code, label: u.code, description: u.perBase === 1 ? `${u.name} · the item's own unit` : `${u.name} · 1 ${u.code} = ${String(u.perBase)} ${own?.code ?? ''}`.trim(), badge: u.usual ? 'Usual' : null, meta: { perBase: String(u.perBase) } }));
    },
  })
  ];
}

export const VENDOR_LOOKUP_SOURCES: LookupSource[] = [
  tableSource({
    key: 'vendors',
    permission: 'vendors:read',
    table: vendors,
    id: vendors.id,
    label: vendors.legalName,
    searchColumns: [vendors.legalName, vendors.tradingName, vendors.number, vendors.email, vendors.taxId],
    select: { number: vendors.number, email: vendors.email, status: vendors.status, block: vendors.block },
    scope: ({ companyId, filters }) => {
      acceptFilters(filters, {});
      return [eq(vendors.companyId, companyId), ne(vendors.status, 'archived')];
    },
    toOption: (row) => ({
      id: text(row.id),
      label: text(row.label),
      description: joinText([row.number, row.email]),
      badge: row.block === 'none' ? null : 'Blocked',
      meta: { number: text(row.number), status: text(row.status), block: text(row.block) },
    }),
  }),
  /** The reasons a vendor application can be refused for (a company adds its own under the same use). */
  tableSource({
    key: 'vendor-rejection-reasons',
    permission: 'vendors:reject',
    table: reasonCodes,
    id: reasonCodes.code,
    label: reasonCodes.description,
    searchColumns: [reasonCodes.description, reasonCodes.code],
    select: { requiresComment: reasonCodes.requiresComment },
    scope: ({ companyId, filters }) => {
      acceptFilters(filters, {});
      return [eq(reasonCodes.companyId, companyId), eq(reasonCodes.isActive, true), sql`${reasonCodes.appliesTo} @> '["vendor_rejection"]'::jsonb`];
    },
    toOption: (row) => ({ id: text(row.id), label: text(row.label), description: null, badge: null, meta: { requiresComment: row.requiresComment === true ? '1' : '' } }),
  }),
  /** The reasons a vendor is suspended, blocked or archived for (a company adds its own under the same use). */
  tableSource({
    key: 'vendor-standing-reasons',
    permission: 'vendors:read',
    table: reasonCodes,
    id: reasonCodes.code,
    label: reasonCodes.description,
    searchColumns: [reasonCodes.description, reasonCodes.code],
    select: { requiresComment: reasonCodes.requiresComment },
    scope: ({ companyId, filters }) => {
      acceptFilters(filters, {});
      return [eq(reasonCodes.companyId, companyId), eq(reasonCodes.isActive, true), sql`${reasonCodes.appliesTo} @> '["vendor_standing"]'::jsonb`];
    },
    toOption: (row) => ({ id: text(row.id), label: text(row.label), description: null, badge: null, meta: { requiresComment: row.requiresComment === true ? '1' : '' } }),
  }),
  staticSource({
    key: 'ageing-bases',
    permission: 'payment_vouchers:read',
    items: ({ filters }) => {
      acceptFilters(filters, {});
      return [
        { id: 'due', label: 'By due date', description: 'How late it is past the date it was due to be paid' },
        { id: 'invoice', label: 'By invoice date', description: 'How old the invoice is, whatever its terms' },
      ];
    },
  }),
  staticSource({
    key: 'ageing-groups',
    permission: 'payment_vouchers:read',
    items: ({ filters }) => {
      acceptFilters(filters, {});
      return [
        { id: 'vendor', label: 'Each vendor' },
        { id: 'category', label: 'Each category', description: 'The category of the order the invoice was for' },
        { id: 'posting_group', label: 'Each vendor posting group', description: 'The group that decides which accounts a vendor posts to' },
      ];
    },
  }),
  staticSource({
    key: 'vendor-block-kinds',
    permission: 'vendors:read',
    items: ({ filters }) => {
      acceptFilters(filters, {});
      return [
        { id: 'payment', label: 'Payments only', description: 'Invoices are still received; no payment is made' },
        { id: 'all', label: 'Everything', description: 'No new document of any kind is accepted' },
      ];
    },
  }),
  /** The categories vendors are qualified for, as a picker for the parent of a category and for filters. */
  tableSource({
    key: 'procurement-categories',
    permission: 'vendors:read',
    table: procurementCategories,
    id: procurementCategories.id,
    label: procurementCategories.name,
    searchColumns: [procurementCategories.name, procurementCategories.code],
    select: { code: procurementCategories.code, status: procurementCategories.status },
    scope: ({ companyId, filters }) => {
      acceptFilters(filters, {});
      return [eq(procurementCategories.companyId, companyId), ne(procurementCategories.status, 'archived')];
    },
    toOption: (row) => ({ id: text(row.id), label: text(row.label), description: joinText([row.code, row.status]), badge: null, meta: { status: text(row.status) } }),
  }),
  /** The reasons a prequalification can be refused, suspended or revoked for. */
  tableSource({
    key: 'prequal-reasons',
    permission: 'vendors:read',
    table: reasonCodes,
    id: reasonCodes.code,
    label: reasonCodes.description,
    searchColumns: [reasonCodes.description, reasonCodes.code],
    select: { requiresComment: reasonCodes.requiresComment },
    scope: ({ companyId, filters }) => {
      acceptFilters(filters, {});
      return [eq(reasonCodes.companyId, companyId), eq(reasonCodes.isActive, true), sql`${reasonCodes.appliesTo} @> '["prequalification_decision"]'::jsonb`];
    },
    toOption: (row) => ({ id: text(row.id), label: text(row.label), description: null, badge: null, meta: { requiresComment: row.requiresComment === true ? '1' : '' } }),
  }),
  staticSource({
    key: 'prequal-statuses',
    permission: 'vendors:read',
    items: ({ filters }) => {
      acceptFilters(filters, {});
      return Object.entries(STATUS_WORDS).filter(([id]) => id !== 'draft').map(([id, v]) => ({ id, label: v.label, description: null }));
    },
  }),
  staticSource({
    key: 'prequal-question-kinds',
    permission: 'vendors:read',
    items: ({ filters }) => {
      acceptFilters(filters, {});
      return QUESTION_KINDS.map((k) => ({ id: k.id, label: k.label, description: null }));
    },
  }),
  /** The reasons a quote can be refused for. */
  tableSource({
    key: 'rfq-rejection-reasons',
    permission: 'rfq:evaluate',
    table: reasonCodes,
    id: reasonCodes.code,
    label: reasonCodes.description,
    searchColumns: [reasonCodes.description, reasonCodes.code],
    select: { requiresComment: reasonCodes.requiresComment },
    scope: ({ companyId, filters }) => {
      acceptFilters(filters, {});
      return [eq(reasonCodes.companyId, companyId), eq(reasonCodes.isActive, true), sql`${reasonCodes.appliesTo} @> '["rfq_rejection"]'::jsonb`];
    },
    toOption: (row) => ({ id: text(row.id), label: text(row.label), description: null, badge: null, meta: { requiresComment: row.requiresComment === true ? '1' : '' } }),
  }),
  /** Stock items that can be received with no order. */
  tableSource({
    key: 'receiving-products',
    permission: 'rgn:no_order',
    table: products,
    id: products.id,
    label: products.name,
    searchColumns: [products.name, products.sku, products.stockCode],
    select: { sku: products.sku, unit: baseUnitCodeColumn },
    scope: ({ filters }) => {
      acceptFilters(filters, {});
      return [isNull(products.deletedAt), eq(products.inventoryKind, 'inventory')];
    },
    toOption: (row) => ({ id: text(row.id), label: text(row.label), description: joinText([row.sku]), badge: null, meta: unitMeta(row) }),
  }),
  /** Stock items an order line can be for, so receiving it puts the goods into stock. */
  tableSource({
    key: 'po-products',
    permission: 'purchase_orders:create',
    table: products,
    id: products.id,
    label: products.name,
    searchColumns: [products.name, products.sku, products.stockCode],
    select: { sku: products.sku },
    scope: ({ filters }) => {
      acceptFilters(filters, {});
      return [isNull(products.deletedAt)];
    },
    toOption: (row) => ({ id: text(row.id), label: text(row.label), description: joinText([row.sku]), badge: null }),
  }),
  /** The taxes an order line can carry: the company's tax rules that are added to a price. The rate shown is for convenience; the server reads it from the rule. */
  tableSource({
    key: 'po-taxes',
    permission: 'purchase_orders:create',
    table: taxCategories,
    id: taxCategories.id,
    label: taxCategories.name,
    searchColumns: [taxCategories.name, taxCategories.code],
    select: { rate: taxCategories.rate },
    scope: ({ filters }) => {
      acceptFilters(filters, {});
      return [eq(taxCategories.isActive, true), eq(taxCategories.isInclusive, false)];
    },
    toOption: (row) => ({ id: text(row.id), label: `${text(row.label)} (${String(Number(text(row.rate)))}%)`, description: null, badge: null, meta: { rate: String(Number(text(row.rate))) } }),
  }),
  /** The units one stock item can be ordered in: its own unit and its cases and packs. The code is what is written on the line; the size is for the screen's convenience, the server reads it again. */
  staticSource({
    key: 'po-item-units',
    permission: 'purchase_orders:create',
    items: async ({ filters }) => {
      const { product, ...rest } = filters;
      if (Object.keys(rest).length > 0 || product === undefined || product === '' || product.length > 100) throw new LookupFilterError('Choose the item first.');
      const list = await unitsOfItem(drizzleDb, product);
      if (list === null) throw new LookupFilterError('That item does not exist.');
      const own = list[0];
      return list.map((u) => ({
        id: u.code,
        label: u.code,
        description: u.perBase === 1 ? `${u.name} · the item's own unit` : `${u.name} · 1 ${u.code} = ${String(u.perBase)} ${own?.code ?? ''}`.trim(),
        badge: u.usual ? 'Usual' : null,
        meta: { perBase: String(u.perBase) },
      }));
    },
  }),
  /** The units of measure an order line can be in; the code is what is written on the line. */
  tableSource({
    key: 'po-units',
    permission: 'purchase_orders:create',
    table: unitsOfMeasure,
    id: unitsOfMeasure.code,
    label: unitsOfMeasure.code,
    searchColumns: [unitsOfMeasure.code, unitsOfMeasure.name, unitsOfMeasure.symbol],
    select: { name: unitsOfMeasure.name },
    scope: ({ filters }) => {
      acceptFilters(filters, {});
      return [eq(unitsOfMeasure.isActive, true)];
    },
    toOption: (row) => ({ id: text(row.id), label: text(row.label), description: joinText([row.name]), badge: null }),
  }),
  tableSource({
    key: 'rgn-reject-reasons',
    permission: 'rgn:create',
    table: receivingReasons,
    id: receivingReasons.code,
    label: receivingReasons.name,
    searchColumns: [receivingReasons.name, receivingReasons.code],
    select: { disposition: receivingReasons.disposition },
    scope: ({ companyId, filters }) => {
      acceptFilters(filters, {});
      return [eq(receivingReasons.companyId, companyId), eq(receivingReasons.isActive, true)];
    },
    toOption: (row) => ({ id: text(row.id), label: text(row.label), description: DISPOSITION_WORDS[row.disposition === 'dispose' ? 'dispose' : 'return' satisfies RefusedDisposition].label, badge: null }),
  }),
  /** The item categories a receiving rule can be for. */
  tableSource({
    key: 'receiving-categories',
    permission: 'vendor_settings:manage',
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
  }),
  staticSource({
    key: 'rgn-statuses',
    permission: 'rgn:read',
    items: ({ filters }) => {
      acceptFilters(filters, {});
      return Object.entries(RGN_STATUS).map(([id, v]) => ({ id, label: v.label, description: null }));
    },
  }),
  staticSource({
    key: 'po-sorts',
    permission: 'purchase_orders:read',
    items: ({ filters }) => {
      acceptFilters(filters, {});
      return Object.entries(PO_SORTS).map(([id, label]) => ({ id, label, description: null }));
    },
  }),
  tableSource({
    key: 'po-register-vendors',
    permission: 'purchase_orders:read',
    table: vendors,
    id: vendors.id,
    label: vendors.legalName,
    searchColumns: [vendors.legalName, vendors.tradingName, vendors.number],
    select: { number: vendors.number },
    scope: ({ companyId, filters }) => {
      acceptFilters(filters, {});
      return [eq(vendors.companyId, companyId)];
    },
    toOption: (row) => ({ id: text(row.id), label: text(row.label), description: joinText([row.number]), badge: null }),
  }),
  tableSource({
    key: 'po-register-categories',
    permission: 'purchase_orders:read',
    table: procurementCategories,
    id: procurementCategories.id,
    label: procurementCategories.name,
    searchColumns: [procurementCategories.name, procurementCategories.code],
    select: { code: procurementCategories.code },
    scope: ({ companyId, filters }) => {
      acceptFilters(filters, {});
      return [eq(procurementCategories.companyId, companyId)];
    },
    toOption: (row) => ({ id: text(row.id), label: text(row.label), description: joinText([row.code]), badge: null }),
  }),
  tableSource({
    key: 'po-register-branches',
    permission: 'purchase_orders:read',
    table: branches,
    id: branches.id,
    label: branches.name,
    searchColumns: [branches.name, branches.code],
    select: { code: branches.code },
    scope: ({ companyId, filters }) => {
      acceptFilters(filters, {});
      return [eq(branches.companyId, companyId), eq(branches.isActive, true)];
    },
    toOption: (row) => ({ id: text(row.id), label: text(row.label), description: joinText([row.code]), badge: null }),
  }),
  tableSource({
    key: 'invoice-register-currencies',
    permission: 'supplier_invoices:read',
    table: currencies,
    id: currencies.code,
    label: currencies.code,
    searchColumns: [currencies.code, currencies.name],
    select: { name: currencies.name },
    scope: ({ filters }) => {
      acceptFilters(filters, {});
      return [eq(currencies.isEnabled, true)];
    },
    toOption: (row) => ({ id: text(row.id), label: text(row.label), description: joinText([row.name]), badge: null }),
  }),
  tableSource({
    key: 'po-register-currencies',
    permission: 'purchase_orders:read',
    table: currencies,
    id: currencies.code,
    label: currencies.code,
    searchColumns: [currencies.code, currencies.name],
    select: { name: currencies.name },
    scope: ({ filters }) => {
      acceptFilters(filters, {});
      return [eq(currencies.isEnabled, true)];
    },
    toOption: (row) => ({ id: text(row.id), label: text(row.label), description: joinText([row.name]), badge: null }),
  }),
  /** The pickers a requisition uses, behind the right to write one (a person who writes requisitions need not be able to write orders). */
  tableSource({
    key: 'requisition-products',
    permission: 'requisitions:create',
    table: products,
    id: products.id,
    label: products.name,
    searchColumns: [products.name, products.sku, products.stockCode],
    select: { sku: products.sku },
    scope: ({ filters }) => {
      acceptFilters(filters, {});
      return [isNull(products.deletedAt), eq(products.isActive, true)];
    },
    toOption: (row) => ({ id: text(row.id), label: text(row.label), description: joinText([row.sku]), badge: null }),
  }),
  tableSource({
    key: 'requisition-branches',
    permission: 'requisitions:create',
    table: branches,
    id: branches.id,
    label: branches.name,
    searchColumns: [branches.name, branches.code],
    select: { code: branches.code },
    scope: ({ companyId, filters }) => {
      acceptFilters(filters, {});
      return [eq(branches.companyId, companyId), eq(branches.isActive, true)];
    },
    toOption: (row) => ({ id: text(row.id), label: text(row.label), description: joinText([row.code]), badge: null }),
  }),
  tableSource({
    key: 'requisition-units',
    permission: 'requisitions:create',
    table: unitsOfMeasure,
    id: unitsOfMeasure.code,
    label: unitsOfMeasure.code,
    searchColumns: [unitsOfMeasure.code, unitsOfMeasure.name, unitsOfMeasure.symbol],
    select: { name: unitsOfMeasure.name },
    scope: ({ filters }) => {
      acceptFilters(filters, {});
      return [eq(unitsOfMeasure.isActive, true)];
    },
    toOption: (row) => ({ id: text(row.id), label: text(row.label), description: joinText([row.name]), badge: null }),
  }),
  staticSource({
    key: 'requisition-item-units',
    permission: 'requisitions:create',
    items: async ({ filters }) => {
      const { product, ...rest } = filters;
      if (Object.keys(rest).length > 0 || product === undefined || product === '' || product.length > 100) throw new LookupFilterError('Choose the item first.');
      const list = await unitsOfItem(drizzleDb, product);
      if (list === null) throw new LookupFilterError('That item does not exist.');
      const own = list[0];
      return list.map((u) => ({
        id: u.code,
        label: u.code,
        description: u.perBase === 1 ? `${u.name} · the item's own unit` : `${u.name} · 1 ${u.code} = ${String(u.perBase)} ${own?.code ?? ''}`.trim(),
        badge: u.usual ? 'Usual' : null,
        meta: { perBase: String(u.perBase) },
      }));
    },
  }),
  staticSource({
    key: 'requisition-sorts',
    permission: 'requisitions:read',
    items: ({ filters }) => {
      acceptFilters(filters, {});
      return Object.entries(REQ_SORTS).map(([id, label]) => ({ id, label, description: null }));
    },
  }),
  staticSource({
    key: 'requisition-statuses',
    permission: 'requisitions:read',
    items: ({ filters }) => {
      acceptFilters(filters, {});
      return Object.entries(REQUISITION_STATUS).map(([id, v]) => ({ id, label: v.label, description: null }));
    },
  }),
  tableSource({
    key: 'requisition-register-categories',
    permission: 'requisitions:read',
    table: procurementCategories,
    id: procurementCategories.id,
    label: procurementCategories.name,
    searchColumns: [procurementCategories.name, procurementCategories.code],
    select: { code: procurementCategories.code },
    scope: ({ companyId, filters }) => {
      acceptFilters(filters, {});
      return [eq(procurementCategories.companyId, companyId)];
    },
    toOption: (row) => ({ id: text(row.id), label: text(row.label), description: joinText([row.code]), badge: null }),
  }),
  tableSource({
    key: 'requisition-register-branches',
    permission: 'requisitions:read',
    table: branches,
    id: branches.id,
    label: branches.name,
    searchColumns: [branches.name, branches.code],
    select: { code: branches.code },
    scope: ({ companyId, filters }) => {
      acceptFilters(filters, {});
      return [eq(branches.companyId, companyId), eq(branches.isActive, true)];
    },
    toOption: (row) => ({ id: text(row.id), label: text(row.label), description: joinText([row.code]), badge: null }),
  }),
  /** The pickers a request for quotation's lines use, behind the right to write one. */
  ...lineSources('rfq', 'rfq:create'),
  ...lineSources('contract', 'contracts:create'),
  staticSource({
    key: 'po-statuses',
    permission: 'purchase_orders:read',
    items: ({ filters }) => {
      acceptFilters(filters, {});
      return Object.entries(PO_STATUS).map(([id, v]) => ({ id, label: v.label, description: null }));
    },
  }),
  staticSource({
    key: 'rfq-statuses',
    permission: 'rfq:read',
    items: ({ filters }) => {
      acceptFilters(filters, {});
      return Object.entries(RFQ_STATUS).map(([id, v]) => ({ id, label: v.label, description: null }));
    },
  }),
  staticSource({
    key: 'vendor-portal-roles',
    permission: 'vendors:read',
    vendorPortal: true,
    items: ({ filters }) => {
      acceptFilters(filters, {});
      return [
        { id: 'finance', label: 'Finance', description: 'Bank details and payment terms, documents, invoices' },
        { id: 'sales', label: 'Sales', description: 'Contacts, documents, quotations' },
        { id: 'readonly', label: 'Read-only', description: 'Can see everything their role allows, change nothing' },
      ];
    },
  }),
  staticSource({
    key: 'vendor-expiry-windows',
    permission: 'vendors:read',
    items: ({ filters }) => {
      acceptFilters(filters, {});
      return [30, 60, 90, 180, 365].map((d) => ({ id: String(d), label: `Within ${String(d)} days`, description: null }));
    },
  }),
  staticSource({
    key: 'vendor-statuses',
    permission: 'vendors:read',
    items: ({ filters }) => {
      acceptFilters(filters, {});
      return Object.entries(VENDOR_STATUS).map(([id, v]) => ({ id, label: v.label, description: null }));
    },
  }),
  /**
   * The places a vendor chooses its address from in the portal, as Setup > Places keeps them: country, county, city, town (a town belongs to a
   * city) and the postal codes of a city's towns. Every list opens with "Other", so a vendor whose place is not listed can say so.
   */
  ...(
    [
      tableSource({
        key: 'vendor-countries',
        permission: 'vendors:read',
        vendorPortal: true,
        table: countries,
        id: countries.code,
        label: countries.name,
        searchColumns: [countries.name, countries.code],
        select: { code: countries.code },
        scope: ({ filters }) => {
          acceptFilters(filters, {});
          return [eq(countries.isActive, true)];
        },
        toOption: (row) => ({ id: text(row.id), label: text(row.label), description: null, badge: null }),
      }),
      withOther(
        tableSource({
          key: 'vendor-regions',
          permission: 'vendors:read',
          vendorPortal: true,
          table: regions,
          id: regions.id,
          label: regions.name,
          searchColumns: [regions.name, regions.code],
          select: { code: regions.code },
          scope: ({ filters }) => [eq(regions.isActive, true), eq(regions.countryCode, countryOf(filters))],
          toOption: (row) => ({ id: text(row.id), label: text(row.label), description: null, badge: null }),
        }),
      ),
      withOther(
        tableSource({
          key: 'vendor-cities',
          permission: 'vendors:read',
          vendorPortal: true,
          table: cities,
          id: cities.id,
          label: cities.name,
          searchColumns: [cities.name],
          select: { code: cities.countryCode },
          scope: ({ filters }) => {
            const where = [eq(cities.isActive, true), eq(cities.countryCode, countryOf(filters))];
            const region = filters.region;
            if (region !== undefined) where.push(eq(cities.regionId, uuidOf(region)));
            return where;
          },
          toOption: (row) => ({ id: text(row.id), label: text(row.label), description: null, badge: null }),
        }),
      ),
      withOther(
        tableSource({
          key: 'vendor-towns',
          permission: 'vendors:read',
          vendorPortal: true,
          table: towns,
          id: towns.id,
          label: towns.name,
          searchColumns: [towns.name],
          select: { postal: towns.postalCode },
          // With no city from the list there are no towns to offer: only "Other" is shown.
          scope: ({ filters }) => [eq(towns.isActive, true), filters.city === undefined ? sql`false` : eq(towns.cityId, uuidOf(filters.city))],
          toOption: (row) => ({ id: text(row.id), label: text(row.label), description: text(row.postal) === '' ? null : text(row.postal), badge: null }),
        }),
      ),
      withOther(
        tableSource({
          key: 'vendor-postal-codes',
          permission: 'vendors:read',
          vendorPortal: true,
          table: towns,
          id: towns.id,
          label: towns.postalCode,
          searchColumns: [towns.postalCode, towns.name],
          select: { town: towns.name },
          scope: ({ filters }) => [eq(towns.isActive, true), sql`${towns.postalCode} is not null`, filters.city === undefined ? sql`false` : eq(towns.cityId, uuidOf(filters.city))],
          toOption: (row) => ({ id: text(row.id), label: text(row.label), description: text(row.town) === '' ? null : text(row.town), badge: null }),
        }),
      ),
    ]
  ),
  /**
   * Who can be named as an evaluator or an approver of a category: back-office staff who already hold the permission for that job. Nobody
   * else is offered, whatever their account type.
   */
  staticSource({
    key: 'prequal-staff',
    permission: 'prequalification:manage',
    items: async ({ filters, query }) => {
      const { job } = acceptFilters(filters, { job: ['evaluator', 'approver'] });
      if (job !== 'evaluator' && job !== 'approver') throw new LookupFilterError('Choose evaluators or approvers.');
      const { getContainer } = await import('@/server/di/container');
      return (await getContainer().prequalPanel.candidates(job, query)).map((u) => ({ id: u.id, label: u.name, description: u.email }));
    },
  }),
  /** The taxes a vendor may choose on a quote line: the company's own rules that are added to a price. The rate is read from the rule when the quote is saved. */
  tableSource({
    key: 'quote-taxes',
    permission: 'vendors:read',
    vendorPortal: true,
    table: taxCategories,
    id: taxCategories.id,
    label: taxCategories.name,
    searchColumns: [taxCategories.name, taxCategories.code],
    select: { rate: taxCategories.rate },
    scope: ({ filters }) => {
      acceptFilters(filters, {});
      return [eq(taxCategories.isActive, true), eq(taxCategories.isInclusive, false)];
    },
    toOption: (row) => ({ id: text(row.id), label: `${text(row.label)} (${String(Number(row.rate))}%)`, description: null, badge: null, meta: { rate: Number(row.rate).toFixed(2) } }),
  }),
  staticSource({
    key: 'vendor-types',
    permission: 'vendors:read',
    vendorPortal: true,
    items: ({ filters }) => {
      acceptFilters(filters, {});
      return VENDOR_TYPES.map((t) => ({ id: t.id, label: t.label, description: null }));
    },
  }),
  ...(
    [
      ['vendor-id-types', ID_TYPES],
      ['vendor-turnover-bands', TURNOVER_BANDS],
      ['vendor-contact-roles', CONTACT_ROLES],
      ['vendor-destination-kinds', DESTINATION_KINDS],
    ] as const
  ).map(([key, list]) =>
    staticSource({
      key,
      permission: 'vendors:read',
      vendorPortal: true,
      items: ({ filters }) => {
        acceptFilters(filters, {});
        return list.map((x) => ({ id: x.id, label: x.label, description: null }));
      },
    }),
  ),
  staticSource({
    key: 'invoice-reasons',
    permission: 'supplier_invoices:read',
    items: ({ filters }) => {
      acceptFilters(filters, {});
      return INVOICE_REASONS.map((r) => ({ id: r.code, label: r.label, description: null }));
    },
  }),
  /** Orders a staff member can record a vendor's invoice against: sent to the vendor and not yet fully invoiced or finished. The vendor is shown beside each. */
  tableSource({
    key: 'invoice-entry-orders',
    permission: 'supplier_invoices:create',
    table: purchaseOrders,
    id: purchaseOrders.id,
    label: purchaseOrders.number,
    searchColumns: [purchaseOrders.number],
    select: { vendor: sql`(SELECT v.legal_name FROM vendors v WHERE v.id = ${purchaseOrders.vendorId})`, currency: purchaseOrders.currency, total: purchaseOrders.total },
    scope: ({ companyId, filters }) => {
      acceptFilters(filters, {});
      return [eq(purchaseOrders.companyId, companyId), inArray(purchaseOrders.status, ['sent', 'confirmed', 'partially_received', 'received', 'partially_invoiced']), sql`${purchaseOrders.number} IS NOT NULL`];
    },
    toOption: (row) => ({ id: text(row.id), label: text(row.label), description: joinText([row.vendor, `${text(row.currency)} ${text(row.total)}`]), badge: null }),
  }),
  staticSource({
    key: 'invoice-sorts',
    permission: 'supplier_invoices:read',
    items: ({ filters }) => {
      acceptFilters(filters, {});
      return Object.entries(INVOICE_SORTS).map(([id, label]) => ({ id, label, description: null }));
    },
  }),
  tableSource({
    key: 'invoice-register-vendors',
    permission: 'supplier_invoices:read',
    table: vendors,
    id: vendors.id,
    label: vendors.legalName,
    searchColumns: [vendors.legalName, vendors.tradingName, vendors.number],
    select: { number: vendors.number },
    scope: ({ companyId, filters }) => {
      acceptFilters(filters, {});
      return [eq(vendors.companyId, companyId)];
    },
    toOption: (row) => ({ id: text(row.id), label: text(row.label), description: joinText([row.number]), badge: null }),
  }),
  staticSource({
    key: 'invoice-states',
    permission: 'supplier_invoices:read',
    items: ({ filters }) => {
      acceptFilters(filters, {});
      return Object.entries(INVOICE_STATE).map(([id, v]) => ({ id, label: v.label, description: null }));
    },
  }),
  /** Accounts a line of a supplier invoice that is not stock can be booked to: open, postable by hand. */
  tableSource({
    key: 'invoice-gl-accounts',
    permission: 'supplier_invoices:process',
    table: glAccounts,
    id: glAccounts.id,
    label: glAccounts.no,
    searchColumns: [glAccounts.no, glAccounts.name],
    select: { name: glAccounts.name },
    scope: ({ companyId, filters }) => {
      acceptFilters(filters, {});
      return [eq(glAccounts.companyId, companyId), eq(glAccounts.type, 'posting'), eq(glAccounts.blocked, false), eq(glAccounts.postingSource, 'manual'), sql`${glAccounts.category} IN ('expense','assets')`];
    },
    toOption: (row) => ({ id: text(row.id), label: `${text(row.label)} ${text(row.name)}`, description: null, badge: null }),
  }),
  /** The account the tax on supplier invoices is booked to: any open posting account under assets (the input tax account is a control account). */
  tableSource({
    key: 'invoice-tax-accounts',
    permission: 'vendor_settings:manage',
    table: glAccounts,
    id: glAccounts.id,
    label: glAccounts.no,
    searchColumns: [glAccounts.no, glAccounts.name],
    select: { name: glAccounts.name },
    scope: ({ companyId, filters }) => {
      acceptFilters(filters, {});
      return [and(eq(glAccounts.companyId, companyId), eq(glAccounts.type, 'posting'), eq(glAccounts.blocked, false), sql`${glAccounts.category} IN ('assets','liabilities')`)].filter((x): x is NonNullable<typeof x> => x !== undefined);
    },
    toOption: (row) => ({ id: text(row.id), label: `${text(row.label)} ${text(row.name)}`, description: null, badge: null }),
  }),
  staticSource({
    key: 'voucher-statuses',
    permission: 'payment_vouchers:read',
    items: ({ filters }) => {
      acceptFilters(filters, {});
      return Object.entries(VOUCHER_STATUS).map(([id, v]) => ({ id, label: v.label, description: null }));
    },
  }),
  /** The ways of paying a vendor: switched on for vendor payments, with an open bank account behind them. */
  tableSource({
    key: 'vendor-payment-methods',
    permission: 'payment_vouchers:read',
    table: paymentMethods,
    id: paymentMethods.id,
    label: paymentMethods.name,
    searchColumns: [paymentMethods.name, paymentMethods.code],
    select: { kind: paymentMethods.kind },
    scope: ({ companyId, filters }) => {
      acceptFilters(filters, {});
      return [
        eq(paymentMethods.companyId, companyId),
        eq(paymentMethods.enabled, true),
        sql`${paymentMethods.usableFor} @> '["vendor_payment"]'::jsonb`,
        sql`exists (select 1 from ${bankAccounts} where ${bankAccounts.id} = ${paymentMethods.balancingBankAccountId} and ${bankAccounts.blocked} = false)`,
      ];
    },
    toOption: (row) => ({ id: text(row.id), label: text(row.label), description: text(row.kind).replace('_', ' '), badge: null, meta: { kind: text(row.kind) } }),
  }),
  /** The ways of paying staff and anyone else who is not a supplier: switched on for staff payments, with an open bank account behind them. */
  tableSource({
    key: 'staff-payment-methods',
    permission: 'payment_vouchers:read',
    table: paymentMethods,
    id: paymentMethods.id,
    label: paymentMethods.name,
    searchColumns: [paymentMethods.name, paymentMethods.code],
    select: { kind: paymentMethods.kind },
    scope: ({ companyId, filters }) => {
      acceptFilters(filters, {});
      return [
        eq(paymentMethods.companyId, companyId),
        eq(paymentMethods.enabled, true),
        sql`${paymentMethods.usableFor} @> '["staff_payment"]'::jsonb`,
        sql`exists (select 1 from ${bankAccounts} where ${bankAccounts.id} = ${paymentMethods.balancingBankAccountId} and ${bankAccounts.blocked} = false)`,
      ];
    },
    toOption: (row) => ({ id: text(row.id), label: text(row.label), description: text(row.kind).replace('_', ' '), badge: null, meta: { kind: text(row.kind) } }),
  }),
  staticSource({
    key: 'bank-file-formats',
    permission: 'payment_vouchers:release',
    items: ({ filters }) => {
      acceptFilters(filters, {});
      return [{ id: 'csv', label: 'CSV', description: 'A spreadsheet the bank can read' }, { id: 'pain001', label: 'ISO 20022 (pain.001)', description: 'The standard bulk payment file' }];
    },
  }),
  /** Any account that can be posted to, for choosing the accounts payments post to. */
  tableSource({
    key: 'payment-gl-accounts',
    permission: 'payment_vouchers:manage_terms',
    table: glAccounts,
    id: glAccounts.id,
    label: glAccounts.no,
    searchColumns: [glAccounts.no, glAccounts.name],
    select: { name: glAccounts.name },
    scope: ({ companyId, filters }) => {
      acceptFilters(filters, {});
      return [eq(glAccounts.companyId, companyId), eq(glAccounts.type, 'posting'), eq(glAccounts.blocked, false)];
    },
    toOption: (row) => ({ id: text(row.id), label: `${text(row.label)} ${text(row.name)}`, description: null, badge: null }),
  }),
  staticSource({
    key: 'withholding-bases',
    permission: 'payment_vouchers:manage_terms',
    items: ({ filters }) => {
      acceptFilters(filters, {});
      return [{ id: 'net', label: 'The net amount (before tax)', description: null }, { id: 'gross', label: 'Everything that is paid', description: null }];
    },
  }),
  /** The withholding codes in use, for giving one to a vendor. */
  tableSource({
    key: 'withholding-codes',
    permission: 'vendors:read',
    table: withholdingCodes,
    id: withholdingCodes.id,
    label: withholdingCodes.code,
    searchColumns: [withholdingCodes.code, withholdingCodes.name],
    select: { name: withholdingCodes.name, rate: withholdingCodes.ratePercent, base: withholdingCodes.base },
    scope: ({ companyId, filters }) => {
      acceptFilters(filters, {});
      return [eq(withholdingCodes.companyId, companyId), eq(withholdingCodes.active, true)];
    },
    toOption: (row) => ({ id: text(row.id), label: `${text(row.label)} · ${text(row.name)} (${text(row.rate)}%)`, description: text(row.base) === 'net' ? 'On the net amount' : 'On everything paid', badge: null }),
  }),
  staticSource({
    key: 'credit-memo-reasons',
    permission: 'credit_memos:read',
    items: ({ filters }) => {
      acceptFilters(filters, {});
      return INVOICE_REASONS.map((r) => ({ id: r.code, label: r.label, description: null }));
    },
  }),
  staticSource({
    key: 'credit-memo-states',
    permission: 'credit_memos:read',
    items: ({ filters }) => {
      acceptFilters(filters, {});
      return Object.entries(CREDIT_STATE).filter(([id]) => id !== 'draft').map(([id, v]) => ({ id, label: v.label, description: null }));
    },
  }),
  /** Cash accounts that no float uses yet. */
  tableSource({
    key: 'petty-cash-accounts',
    permission: 'petty_cash:manage',
    table: bankAccounts,
    id: bankAccounts.id,
    label: bankAccounts.name,
    searchColumns: [bankAccounts.name, bankAccounts.code],
    select: { code: bankAccounts.code },
    scope: ({ companyId, filters }) => {
      acceptFilters(filters, {});
      return [eq(bankAccounts.companyId, companyId), eq(bankAccounts.kind, 'cash'), eq(bankAccounts.blocked, false), sql`NOT EXISTS (SELECT 1 FROM petty_cash_floats f WHERE f.bank_account_id = ${bankAccounts.id})`];
    },
    toOption: (row) => ({ id: text(row.id), label: `${text(row.code)} · ${text(row.label)}`, description: null, badge: null }),
  }),
  /** Open asset accounts the cash of a float is kept in. */
  tableSource({
    key: 'petty-cash-gl-accounts',
    permission: 'petty_cash:manage',
    table: glAccounts,
    id: glAccounts.id,
    label: glAccounts.no,
    searchColumns: [glAccounts.no, glAccounts.name],
    select: { name: glAccounts.name },
    scope: ({ companyId, filters }) => {
      acceptFilters(filters, {});
      return [eq(glAccounts.companyId, companyId), eq(glAccounts.type, 'posting'), eq(glAccounts.blocked, false), eq(glAccounts.category, 'assets')];
    },
    toOption: (row) => ({ id: text(row.id), label: `${text(row.label)} ${text(row.name)}`, description: null, badge: null }),
  }),
  /** Staff who can look after a float. */
  tableSource({
    key: 'petty-custodians',
    permission: 'petty_cash:manage',
    table: users,
    id: users.id,
    label: users.name,
    searchColumns: [users.name, users.email],
    select: { email: users.email },
    scope: ({ filters }) => {
      acceptFilters(filters, {});
      return [ACTIVE_STAFF_ACCOUNT];
    },
    toOption: (row) => ({ id: text(row.id), label: text(row.label), description: text(row.email), badge: null }),
  }),
  staticSource({
    key: 'petty-kinds',
    permission: 'petty_cash:create',
    items: ({ filters }) => {
      acceptFilters(filters, {});
      return [{ id: 'expense', label: 'An expense', description: 'No vendor: tea, fuel, a small repair' }, { id: 'vendor_invoice', label: 'A small vendor invoice', description: 'Pays an invoice already booked' }];
    },
  }),
  staticSource({
    key: 'petty-float-sorts',
    permission: 'petty_cash:read',
    items: ({ filters }) => {
      acceptFilters(filters, {});
      return Object.entries(FLOAT_SORTS).map(([id, label]) => ({ id, label, description: null }));
    },
  }),
  staticSource({
    key: 'petty-float-states',
    permission: 'petty_cash:read',
    items: ({ filters }) => {
      acceptFilters(filters, {});
      return Object.entries(FLOAT_STATES).map(([id, label]) => ({ id, label, description: null }));
    },
  }),
  /** Only the staff who look after a float, so the register's filter offers who it can actually narrow to. */
  tableSource({
    key: 'petty-float-custodians',
    permission: 'petty_cash:read',
    table: users,
    id: users.id,
    label: users.name,
    searchColumns: [users.name, users.email],
    select: { email: users.email },
    scope: ({ companyId, filters }) => {
      acceptFilters(filters, {});
      return [sql`${users.id}::text IN (SELECT custodian_id FROM petty_cash_floats WHERE company_id = ${companyId})`];
    },
    toOption: (row) => ({ id: text(row.id), label: text(row.label), description: text(row.email), badge: null }),
  }),
  tableSource({
    key: 'petty-float-currencies',
    permission: 'petty_cash:read',
    table: currencies,
    id: currencies.code,
    label: currencies.code,
    searchColumns: [currencies.code, currencies.name],
    select: { name: currencies.name },
    scope: ({ filters }) => {
      acceptFilters(filters, {});
      return [eq(currencies.isEnabled, true)];
    },
    toOption: (row) => ({ id: text(row.id), label: text(row.label), description: joinText([row.name]), badge: null }),
  }),
  staticSource({
    key: 'petty-voucher-sorts',
    permission: 'petty_cash:read',
    items: ({ filters }) => {
      acceptFilters(filters, {});
      return Object.entries(VOUCHER_SORTS).map(([id, label]) => ({ id, label, description: null }));
    },
  }),
  staticSource({
    key: 'petty-voucher-statuses',
    permission: 'petty_cash:read',
    items: ({ filters }) => {
      acceptFilters(filters, {});
      return Object.entries(PETTY_STATUS).map(([id, v]) => ({ id, label: v.label, description: null }));
    },
  }),
  staticSource({
    key: 'petty-voucher-kinds',
    permission: 'petty_cash:read',
    items: ({ filters }) => {
      acceptFilters(filters, {});
      return Object.entries(VOUCHER_KINDS).map(([id, label]) => ({ id, label, description: null }));
    },
  }),
  /** Every float, switched off ones included, because a cash-out stays on its float after it is switched off. */
  tableSource({
    key: 'petty-register-floats',
    permission: 'petty_cash:read',
    table: pettyCashFloats,
    id: pettyCashFloats.id,
    label: pettyCashFloats.name,
    searchColumns: [pettyCashFloats.name, pettyCashFloats.code],
    select: { code: pettyCashFloats.code },
    scope: ({ companyId, filters }) => {
      acceptFilters(filters, {});
      return [eq(pettyCashFloats.companyId, companyId)];
    },
    toOption: (row) => ({ id: text(row.id), label: text(row.label), description: text(row.code), badge: null }),
  }),
  tableSource({
    key: 'petty-cash-floats',
    permission: 'petty_cash:read',
    table: pettyCashFloats,
    id: pettyCashFloats.id,
    label: pettyCashFloats.name,
    searchColumns: [pettyCashFloats.name, pettyCashFloats.code],
    select: { code: pettyCashFloats.code },
    scope: ({ companyId, filters }) => {
      acceptFilters(filters, {});
      return [eq(pettyCashFloats.companyId, companyId), eq(pettyCashFloats.active, true)];
    },
    toOption: (row) => ({ id: text(row.id), label: text(row.label), description: text(row.code), badge: null }),
  }),
  /** Open expense accounts a petty cash payment can be booked to. */
  tableSource({
    key: 'petty-expense-accounts',
    permission: 'petty_cash:create',
    table: glAccounts,
    id: glAccounts.id,
    label: glAccounts.no,
    searchColumns: [glAccounts.no, glAccounts.name],
    select: { name: glAccounts.name },
    scope: ({ companyId, filters }) => {
      acceptFilters(filters, {});
      return [eq(glAccounts.companyId, companyId), eq(glAccounts.type, 'posting'), eq(glAccounts.blocked, false), eq(glAccounts.postingSource, 'manual'), sql`${glAccounts.category} IN ('expense','cost_of_sales')`];
    },
    toOption: (row) => ({ id: text(row.id), label: `${text(row.label)} ${text(row.name)}`, description: null, badge: null }),
  }),
  /** The ways of paying a top-up can come from: any open one. */
  tableSource({
    key: 'petty-topup-methods',
    permission: 'petty_cash:create',
    table: paymentMethods,
    id: paymentMethods.id,
    label: paymentMethods.name,
    searchColumns: [paymentMethods.name, paymentMethods.code],
    select: { kind: paymentMethods.kind },
    scope: ({ companyId, filters }) => {
      acceptFilters(filters, {});
      return [eq(paymentMethods.companyId, companyId), eq(paymentMethods.enabled, true), sql`${paymentMethods.usableFor} @> '["staff_payment"]'::jsonb`, sql`exists (select 1 from ${bankAccounts} where ${bankAccounts.id} = ${paymentMethods.balancingBankAccountId} and ${bankAccounts.blocked} = false)`];
    },
    toOption: (row) => ({ id: text(row.id), label: text(row.label), description: text(row.kind).replace('_', ' '), badge: null }),
  }),
  /** Booked vendor invoices that still have something open. */
  tableSource({
    key: 'payable-invoices',
    permission: 'petty_cash:create',
    table: purchaseInvoices,
    id: purchaseInvoices.id,
    label: purchaseInvoices.vendorInvoiceNo,
    searchColumns: [purchaseInvoices.vendorInvoiceNo, purchaseInvoices.number],
    select: {
      number: purchaseInvoices.number,
      vendor: sql<string>`(select ${vendors.legalName} from ${vendors} where ${vendors.id} = ${purchaseInvoices.vendorId})`,
      open: sql<string>`(select e.remaining_amount::text from vendor_ledger_entries e where e.id = ${purchaseInvoices.ledgerEntryId})`,
    },
    scope: ({ companyId, filters }) => {
      acceptFilters(filters, {});
      return [eq(purchaseInvoices.companyId, companyId), sql`exists (select 1 from vendor_ledger_entries e where e.id = ${purchaseInvoices.ledgerEntryId} and e.remaining_amount > 0)`];
    },
    toOption: (row) => ({ id: text(row.id), label: `${text(row.label)} · ${text(row.vendor)}`, description: `Open ${text(row.open)} · ${text(row.number)}`, badge: null, meta: { vendor: text(row.vendor), open: text(row.open) } }),
  }),
  /** The ways of paying money can come back through: any open one with a usable bank account. */
  tableSource({
    key: 'vendor-refund-methods',
    permission: 'vendor_refunds:create',
    table: paymentMethods,
    id: paymentMethods.id,
    label: paymentMethods.name,
    searchColumns: [paymentMethods.name, paymentMethods.code],
    select: { kind: paymentMethods.kind },
    scope: ({ companyId, filters }) => {
      acceptFilters(filters, {});
      return [eq(paymentMethods.companyId, companyId), eq(paymentMethods.enabled, true), sql`exists (select 1 from ${bankAccounts} where ${bankAccounts.id} = ${paymentMethods.balancingBankAccountId} and ${bankAccounts.blocked} = false)`];
    },
    toOption: (row) => ({ id: text(row.id), label: text(row.label), description: text(row.kind).replace('_', ' '), badge: null }),
  }),
  staticSource({
    key: 'purchase-return-reasons',
    permission: 'purchase_returns:create',
    items: ({ filters }) => {
      acceptFilters(filters, {});
      return RETURN_REASONS.map((r) => ({ id: r.id, label: r.label }));
    },
  }),
  staticSource({
    key: 'receiving-charge-kinds',
    permission: 'rgn:create',
    items: ({ filters }) => {
      acceptFilters(filters, {});
      return LANDED_KINDS.map((k) => ({ id: k.id, label: k.label }));
    },
  }),
  staticSource({
    key: 'landed-cost-kinds',
    permission: 'landed_costs:create',
    items: ({ filters }) => {
      acceptFilters(filters, {});
      return LANDED_KINDS.map((k) => ({ id: k.id, label: k.label }));
    },
  }),
  staticSource({
    key: 'landed-cost-methods',
    permission: 'landed_costs:create',
    items: ({ filters }) => {
      acceptFilters(filters, {});
      return LANDED_METHODS.map((m) => ({ id: m.id, label: m.label }));
    },
  }),
  staticSource({
    key: 'scorecard-sources',
    permission: 'scorecards:manage',
    items: ({ filters }) => {
      acceptFilters(filters, {});
      return Object.entries(SOURCE_WORDS).map(([id, label]) => ({ id, label }));
    },
  }),
];
