import { eq, sql } from 'drizzle-orm';
import { customerGroups, customerProfiles, dimensionValues, dimensions } from '@/server/db/drizzle/schema';
import { BLOCK_WORDS, CUSTOMER_SORTS } from '@/lib/customer-register';
import { ACCOUNT_TYPES, BLOCKS } from '@/lib/customer-forms';
import { CREDIT_LIMIT_DISPLAYS } from '@/lib/customer-credit-settings';
import { acceptFilters, LookupFilterError, staticSource, tableSource, type LookupSource } from '@/server/domains/lookups/runner';

const text = (v: unknown): string => (typeof v === 'string' || typeof v === 'number' ? String(v) : '');

const fixed = (key: string, list: readonly { id: string; label: string }[]) =>
  staticSource({
    key,
    permission: 'customers:read',
    items: ({ filters }) => {
      acceptFilters(filters, {});
      return list.map((c) => ({ ...c, description: null }));
    },
  });

/** The profiles a new customer can start from (they carry the account type and terms). */
const profiles = tableSource({
  key: 'customer-profiles',
  permission: 'customers:read',
  table: customerProfiles,
  id: customerProfiles.id,
  label: customerProfiles.name,
  searchColumns: [customerProfiles.name, customerProfiles.code],
  select: { code: customerProfiles.code, accountType: customerProfiles.accountType, creditLimit: customerProfiles.creditLimit, paymentTermDays: customerProfiles.paymentTermDays, transmit: customerProfiles.transmitInvoicesToKra, codes: customerProfiles.dimensionCodes },
  scope: ({ companyId, filters }) => {
    acceptFilters(filters, {});
    return [eq(customerProfiles.companyId, companyId), eq(customerProfiles.isActive, true)];
  },
  toOption: (row) => ({
    id: text(row.id),
    label: text(row.label),
    description: text(row.code),
    badge: row.accountType === 'credit' ? 'Credit' : null,
    meta: { accountType: text(row.accountType), creditLimit: text(row.creditLimit), paymentTermDays: text(row.paymentTermDays), transmit: row.transmit === true ? '1' : '', dimensions: JSON.stringify(row.codes ?? {}) },
  }),
});

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The open values of one dimension (the `dimension` filter) as a customer's default; the value's code is the choice. */
const dimensionChoices = tableSource({
  key: 'customer-dimension-values',
  permission: 'customers:read',
  table: dimensionValues,
  id: dimensionValues.code,
  label: dimensionValues.code,
  searchColumns: [dimensionValues.code, dimensionValues.name],
  select: { name: dimensionValues.name },
  scope: ({ companyId, filters }) => {
    const { dimension, ...rest } = filters;
    if (Object.keys(rest).length > 0 || dimension === undefined || !UUID.test(dimension)) throw new LookupFilterError('Choose the dimension first.');
    return [
      eq(dimensionValues.dimensionId, dimension),
      eq(dimensionValues.isActive, true),
      eq(dimensionValues.blocked, false),
      sql`exists (select 1 from ${dimensions} where ${dimensions.id} = ${dimensionValues.dimensionId} and ${dimensions.companyId} = ${companyId})`,
    ];
  },
  toOption: (row) => ({ id: text(row.id), label: `${text(row.label)} — ${text(row.name)}`, description: null, badge: null }),
});

const creditLimitDisplays = staticSource({
  key: 'customer-credit-limit-displays',
  permission: 'selling_settings:manage',
  items: ({ filters }) => {
    acceptFilters(filters, {});
    return CREDIT_LIMIT_DISPLAYS.map((d) => ({ id: d.id, label: d.label, description: d.description }));
  },
});

/** The customer groups the list can be narrowed to, or ticked customers added to. */
const registerGroups = tableSource({
  key: 'customer-register-groups',
  permission: 'customers:read',
  table: customerGroups,
  id: customerGroups.id,
  label: customerGroups.name,
  searchColumns: [customerGroups.name, customerGroups.code],
  select: { code: customerGroups.code },
  scope: ({ companyId, filters }) => {
    acceptFilters(filters, {});
    return [eq(customerGroups.companyId, companyId)];
  },
  toOption: (row) => ({ id: text(row.id), label: text(row.label), description: text(row.code), badge: null }),
});

export const CUSTOMER_LOOKUP_SOURCES: LookupSource[] = [
  dimensionChoices,
  fixed('customer-account-types', ACCOUNT_TYPES),
  fixed('customer-blocks', BLOCKS),
  fixed('customer-register-sorts', Object.entries(CUSTOMER_SORTS).map(([id, label]) => ({ id, label }))),
  fixed('customer-register-blocks', Object.entries(BLOCK_WORDS).map(([id, label]) => ({ id, label }))),
  fixed('customer-register-statuses', [{ id: 'active', label: 'Active' }, { id: 'inactive', label: 'Inactive' }]),
  registerGroups,
  profiles,
  creditLimitDisplays,
];
