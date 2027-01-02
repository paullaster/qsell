import { sql } from 'drizzle-orm';
import { STOCK_MOVEMENT_TYPES } from '@/lib/stock';
import {
  pgTable,
  text,
  timestamp,
  uuid,
  boolean,
  doublePrecision,
  integer,
  jsonb,
  bigint,
  numeric,
  date,
  smallint,
  unique,
  uniqueIndex,
  index,
  check,
  primaryKey,
  customType,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import type { CompanyUiConfigRaw } from '@/config/company-ui';
import type { ChargeRecord, ChoiceRecord, DestinationRecord } from '@/lib/order-delivery';
import type { MediaVisibility, StoredMediaProvider } from '@/server/ports/media';
import type {
  PaymentProviderCode,
  StoredProviderCode,
  PaymentProviderEnvironment,
  PaymentAttemptStatus,
  EncryptedCredentialsBlob,
} from '@/server/domains/payments/types';
import type {
  KraDocumentStatus,
  ModuleSigning,
  LoggedDocumentType,
  SigningModule,
  SigningOutcome,
  SigningReason,
} from '@/server/domains/kra/signing/types';
import type {
  FloorEnforcement,
  FloorScopeType,
  PriceListKind,
  PriceListStatus,
  PriceTrace,
  QuantityMode,
  Scopes,
  Tier,
} from '@/server/domains/pricing/domain/types';
import type { MixConfig } from '@/server/domains/pricing/domain/mix';
import type { KitAllocation } from '@/server/domains/pricing/domain/kits';
import type {
  DiscountConditions,
  DiscountKind,
  DiscountLimits,
  DiscountReward,
  DiscountSchedule,
  DiscountStatus,
  DiscountTarget,
  Stacking,
} from '@/server/domains/pricing/domain/discounts';
import type { RebateTier } from '@/server/domains/pricing/domain/rebate';
import type { LoyaltyTier } from '@/server/domains/pricing/domain/loyalty';
import type { EtimsItemStatus } from '@/server/domains/kra/etims/item-types';
import type {
  KraConfigSource,
  KraEnvironment,
  KraMode,
  KraTransmissionStatus,
} from '@/server/domains/kra/types';

/**
 * A quantity of goods: up to three decimals (a unit of measure allows 0 to 3), read back as a JS number.
 * Sums and differences are done by the database in exact decimals; code that adds in JS rounds with `roundQty`.
 */
const quantity = (name: string) => numeric(name, { precision: 16, scale: 3, mode: 'number' });

/** Top-level tenant. */
/** Raw bytes (files kept in the database). */
const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => 'bytea' });

export const organizations = pgTable('organizations', {
  id: uuid('id').defaultRandom().primaryKey(),
  name: text('name').notNull(),
  slug: text('slug').notNull().unique(),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Company profile used on invoices / receipts / emails.
 * Linked to an organization; branches hang off the company.
 */
export const companySettings = pgTable(
  'company_settings',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id').references(() => organizations.id, {
      onDelete: 'set null',
    }),
    legalName: text('legal_name').notNull(),
    tradingName: text('trading_name').notNull(),
    /** The company's short code. It is the code of the company's value on the Company dimension, and the company changes it in setup. */
    code: text('code'),
    email: text('email').notNull(),
    phone: text('phone').notNull(),
    tel: text('tel'),
    website: text('website'),
    streetAddress: text('street_address').notNull(),
    city: text('city').notNull(),
    countyOrState: text('county_or_state').notNull(),
    postalCode: text('postal_code').notNull(),
    country: text('country').notNull().default(''),
    locationLabel: text('location_label'),
    tagline: text('tagline'),
    /** The name the installed app goes by (null: the trading name), and the short one under its icon (null: made from the name). */
    appName: text('app_name'),
    appShortName: text('app_short_name'),
    kraPin: text('kra_pin').notNull().default(''),
    /** The tax authority the company reports to (a code from `src/lib/tax-authorities.ts`); empty until the company names one. */
    taxAuthority: text('tax_authority'),
    vatNumber: text('vat_number'),
    registrationNumber: text('registration_number'),
    bankName: text('bank_name'),
    bankAccountName: text('bank_account_name'),
    bankAccountNumber: text('bank_account_number'),
    bankBranch: text('bank_branch'),
    invoiceFooterNote: text('invoice_footer_note'),
    logoUrl: text('logo_url'),
    primaryColor: text('primary_color').notNull().default('#111827'),
    accentColor: text('accent_color').notNull().default('#4F46E5'),
    /** Absolute public base URL used to build payment callback URLs (no trailing slash). */
    publicBaseUrl: text('public_base_url'),
    /**
     * Extensible storefront/admin UI behaviour (grid density, module labels, …).
     * Validated at read-time via resolveCompanyUiConfig — never trust raw JSON.
     */
    uiConfig: jsonb('ui_config').$type<CompanyUiConfigRaw>().notNull().default({}),
    /**
     * The business's time zone (an IANA name such as Africa/Nairobi): the day a posting, a quiet hour, a delivery window or a report
     * period belongs to. Changed only in Settings, by someone with the timezone:manage permission, with a reason; read by every screen.
     */
    timezone: text('timezone').notNull().default('Africa/Nairobi'),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('company_settings_active_updated_idx')
      .on(t.updatedAt.desc())
      .where(sql`${t.isActive}`),
    check('company_settings_app_name_chk', sql`(${t.appName} IS NULL OR char_length(${t.appName}) BETWEEN 1 AND 45) AND (${t.appShortName} IS NULL OR char_length(${t.appShortName}) BETWEEN 1 AND 12)`),
    check('company_settings_timezone_chk', sql`${t.timezone} ~ '^[A-Za-z0-9_+-]+(/[A-Za-z0-9_+-]+)*$' AND char_length(${t.timezone}) <= 64`),
  ],
);

/**
 * Operating unit under a company. May act independently for tax / banking / paybills.
 */
export const branches = pgTable(
  'branches',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    code: text('code').notNull(),
    name: text('name').notNull(),
    email: text('email'),
    phone: text('phone'),
    streetAddress: text('street_address'),
    city: text('city'),
    countyOrState: text('county_or_state'),
    postalCode: text('postal_code'),
    country: text('country'),
    kraPin: text('kra_pin'),
    vatNumber: text('vat_number'),
    registrationNumber: text('registration_number'),
    bankName: text('bank_name'),
    bankAccountName: text('bank_account_name'),
    bankAccountNumber: text('bank_account_number'),
    bankBranch: text('bank_branch'),
    /** When true, branch uses its own KRA / paybill / bank configs for payments & invoices. */
    actsIndependently: boolean('acts_independently').notNull().default(false),
    publicBaseUrl: text('public_base_url'),
    isDefault: boolean('is_default').notNull().default(false),
    /** The head office. One branch at a time; only a person with `branches:set_hq` moves it. */
    isHq: boolean('is_hq').notNull().default(false),
    isActive: boolean('is_active').notNull().default(true),
    /** Where the branch is on the map. Delivery works out the nearest branch and its distance from this. Both or neither. */
    latitude: doublePrecision('latitude'),
    longitude: doublePrecision('longitude'),
    /** What the person who set the pin called the place (a shop front, a gate), when they said. */
    pinLabel: text('pin_label'),
    pinSetAt: timestamp('pin_set_at', { withTimezone: true }),
    pinSetBy: text('pin_set_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('branches_company_code_uidx').on(t.companyId, t.code),
    index('branches_company_idx').on(t.companyId),
    uniqueIndex('branches_one_hq_uidx').on(t.companyId).where(sql`${t.isHq}`),
    check(
      'branches_pin_chk',
      sql`(${t.latitude} IS NULL) = (${t.longitude} IS NULL) AND (${t.latitude} IS NULL OR (${t.latitude} BETWEEN -90 AND 90 AND ${t.longitude} BETWEEN -180 AND 180))`,
    ),
  ],
);

/**
 * A named delivery area (Westlands, Kisumu CBD, Nyali) a delivery charge can depend on. A zone is reached from a written address
 * through its areas, and from a map pin through its optional coverage circle. Zones are stopped, never deleted: charges and orders
 * refer to them.
 */
export const deliveryZones = pgTable(
  'delivery_zones',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    code: text('code').notNull(),
    name: text('name').notNull(),
    description: text('description'),
    /** The coverage circle: all three or none. A pin inside it belongs to this zone. */
    centreLatitude: doublePrecision('centre_latitude'),
    centreLongitude: doublePrecision('centre_longitude'),
    radiusKm: numeric('radius_km', { precision: 8, scale: 2 }),
    isActive: boolean('is_active').notNull().default(true),
    /** Raised on every change, so two people editing one zone cannot overwrite each other unseen. */
    version: integer('version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('delivery_zones_company_code_uidx').on(t.companyId, t.code),
    index('delivery_zones_company_active_idx').on(t.companyId, t.isActive),
    check(
      'delivery_zones_circle_chk',
      sql`(${t.centreLatitude} IS NULL) = (${t.centreLongitude} IS NULL) AND (${t.centreLatitude} IS NULL) = (${t.radiusKm} IS NULL) AND (${t.centreLatitude} IS NULL OR (${t.centreLatitude} BETWEEN -90 AND 90 AND ${t.centreLongitude} BETWEEN -180 AND 180 AND ${t.radiusKm} > 0 AND ${t.radiusKm} <= 2000))`,
    ),
  ],
);

/**
 * A place that belongs to a zone: a county, a town in a county, or an estate (any of the three, at least one). The keys are the
 * names reduced to what they mean (see `placeKey`), and one set of keys belongs to one zone only, so a written address never has
 * two answers. An empty key covers anything.
 */
export const deliveryZoneAreas = pgTable(
  'delivery_zone_areas',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    zoneId: uuid('zone_id')
      .notNull()
      .references(() => deliveryZones.id),
    county: text('county'),
    town: text('town'),
    area: text('area'),
    countyKey: text('county_key').notNull().default(''),
    townKey: text('town_key').notNull().default(''),
    areaKey: text('area_key').notNull().default(''),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('delivery_zone_areas_keys_uidx').on(t.companyId, t.countyKey, t.townKey, t.areaKey),
    index('delivery_zone_areas_zone_idx').on(t.zoneId, t.id),
    check(
      'delivery_zone_areas_words_chk',
      sql`${t.countyKey} <> '' OR ${t.townKey} <> '' OR ${t.areaKey} <> ''`,
    ),
  ],
);

/** How a branch can get an order to the customer. A method a branch does not offer is not offered for orders it processes. */
export const deliveryMethods = pgTable(
  'delivery_methods',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => branches.id, { onDelete: 'cascade' }),
    method: text('method')
      .$type<'own_fleet' | 'courier' | 'pickup' | 'scheduled_visit'>()
      .notNull(),
    isActive: boolean('is_active').notNull().default(true),
    /** The least time from the order to the goods being ready or on their way, in minutes. */
    leadTimeMinutes: integer('lead_time_minutes').notNull().default(0),
    note: text('note'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('delivery_methods_branch_method_uidx').on(t.branchId, t.method),
    index('delivery_methods_company_idx').on(t.companyId),
    check(
      'delivery_methods_method_chk',
      sql`${t.method} IN ('own_fleet','courier','pickup','scheduled_visit')`,
    ),
    check(
      'delivery_methods_lead_chk',
      sql`${t.leadTimeMinutes} >= 0 AND ${t.leadTimeMinutes} <= 43200`,
    ),
  ],
);

/**
 * How a delivery charge is worked out. A policy in force is never edited: a change is a new version (same `code`, next `version`),
 * so an order can point at the exact policy that priced it. Bands, steps and time rules are small lists kept here; the fees of a
 * rate card are rows in `charge_policy_rates`. Soundness (no gaps, no overlaps) is checked by the domain before a policy can go live.
 */
export const chargePolicies = pgTable(
  'charge_policies',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    /** The policy's name across versions. */
    code: text('code').notNull(),
    version: integer('version').notNull().default(1),
    name: text('name').notNull(),
    description: text('description'),
    method: text('method').$type<'zone_rate' | 'flat' | 'distance'>().notNull(),
    currency: text('currency').notNull(),
    status: text('status').$type<'draft' | 'in_force' | 'retired'>().notNull().default('draft'),
    priority: integer('priority').notNull().default(0),
    validFrom: timestamp('valid_from', { withTimezone: true }).notNull().defaultNow(),
    validTo: timestamp('valid_to', { withTimezone: true }),
    scopes: jsonb('scopes')
      .$type<Record<string, { op: 'in' | 'not_in'; values: string[] }>>()
      .notNull()
      .default({}),
    distanceBasis: text('distance_basis')
      .$type<'one_way' | 'longer_leg' | 'round_trip'>()
      .notNull()
      .default('one_way'),
    maxRangeKm: numeric('max_range_km', { precision: 8, scale: 2 }),
    perMinute: numeric('per_minute', { precision: 12, scale: 4 }).notNull().default('0'),
    includedKg: numeric('included_kg', { precision: 10, scale: 3 }),
    perExtraKg: numeric('per_extra_kg', { precision: 12, scale: 4 }).notNull().default('0'),
    maxWeightKg: numeric('max_weight_kg', { precision: 10, scale: 3 }),
    minCharge: numeric('min_charge', { precision: 14, scale: 4 }),
    maxCharge: numeric('max_charge', { precision: 14, scale: 4 }),
    roundTo: numeric('round_to', { precision: 12, scale: 4 }).notNull().default('0'),
    roundMode: text('round_mode').$type<'nearest' | 'up'>().notNull().default('nearest'),
    /** The tax on the delivery charge, in percent, and whether the amount the policy works out already includes it. */
    taxRate: numeric('tax_rate', { precision: 5, scale: 2 }).notNull().default('0'),
    taxInclusive: boolean('tax_inclusive').notNull().default(false),
    bands: jsonb('bands')
      .$type<{ fromKm: number; toKm: number | null; baseFee: number; perKm: number }[]>()
      .notNull()
      .default([]),
    tiers: jsonb('tiers')
      .$type<{ minOrderValue: number; percentOff: number }[]>()
      .notNull()
      .default([]),
    surcharges: jsonb('surcharges')
      .$type<
        {
          label: string;
          kind: 'fixed' | 'percent';
          amount: number;
          days: number[] | null;
          fromMinute: number | null;
          toMinute: number | null;
          dateFrom: string | null;
          dateTo: string | null;
        }[]
      >()
      .notNull()
      .default([]),
    /** Raised on every save of a draft, so two people editing one draft cannot overwrite each other unseen. */
    revision: integer('revision').notNull().default(1),
    createdBy: text('created_by').notNull(),
    activatedAt: timestamp('activated_at', { withTimezone: true }),
    activatedBy: text('activated_by'),
    retiredAt: timestamp('retired_at', { withTimezone: true }),
    retiredBy: text('retired_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('charge_policies_company_code_version_uidx').on(t.companyId, t.code, t.version),
    // One draft per policy at a time, and one version in force per policy.
    uniqueIndex('charge_policies_one_draft_uidx')
      .on(t.companyId, t.code)
      .where(sql`${t.status} = 'draft'`),
    uniqueIndex('charge_policies_one_in_force_uidx')
      .on(t.companyId, t.code)
      .where(sql`${t.status} = 'in_force'`),
    index('charge_policies_company_status_idx').on(t.companyId, t.status),
    check('charge_policies_status_chk', sql`${t.status} IN ('draft','in_force','retired')`),
    check('charge_policies_method_chk', sql`${t.method} IN ('zone_rate','flat','distance')`),
    check(
      'charge_policies_basis_chk',
      sql`${t.distanceBasis} IN ('one_way','longer_leg','round_trip')`,
    ),
    check(
      'charge_policies_round_chk',
      sql`${t.roundMode} IN ('nearest','up') AND ${t.roundTo} >= 0`,
    ),
    check('charge_policies_tax_chk', sql`${t.taxRate} >= 0 AND ${t.taxRate} <= 100`),
    check('charge_policies_currency_chk', sql`${t.currency} ~ '^[A-Z]{3}$'`),
    check('charge_policies_dates_chk', sql`${t.validTo} IS NULL OR ${t.validTo} > ${t.validFrom}`),
    check(
      'charge_policies_charges_chk',
      sql`(${t.minCharge} IS NULL OR ${t.minCharge} >= 0) AND (${t.maxCharge} IS NULL OR ${t.maxCharge} >= 0) AND (${t.minCharge} IS NULL OR ${t.maxCharge} IS NULL OR ${t.minCharge} <= ${t.maxCharge}) AND ${t.perMinute} >= 0 AND ${t.perExtraKg} >= 0`,
    ),
  ],
);

/** The fees of a rate card: one row per zone (or any zone) and weight band. */
export const chargePolicyRates = pgTable(
  'charge_policy_rates',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    policyId: uuid('policy_id')
      .notNull()
      .references(() => chargePolicies.id, { onDelete: 'cascade' }),
    /** Null is the fee for any zone without a row of its own. */
    zoneId: uuid('zone_id').references(() => deliveryZones.id),
    fromKg: numeric('from_kg', { precision: 10, scale: 3 }).notNull().default('0'),
    toKg: numeric('to_kg', { precision: 10, scale: 3 }),
    fee: numeric('fee', { precision: 14, scale: 4 }).notNull(),
    perExtraKg: numeric('per_extra_kg', { precision: 12, scale: 4 }).notNull().default('0'),
  },
  (t) => [
    uniqueIndex('charge_policy_rates_band_uidx').on(
      t.policyId,
      sql`coalesce(${t.zoneId}, '00000000-0000-0000-0000-000000000000'::uuid)`,
      t.fromKg,
    ),
    index('charge_policy_rates_zone_idx').on(t.zoneId),
    check(
      'charge_policy_rates_chk',
      sql`${t.fromKg} >= 0 AND (${t.toKg} IS NULL OR ${t.toKg} > ${t.fromKg}) AND ${t.fee} >= 0 AND ${t.perExtraKg} >= 0`,
    ),
  ],
);

/**
 * How an order is delivered: which branch processes it and why, where it goes, and the charge as it was quoted, with its working.
 * One row for each delivered order, written in the same transaction as the order. What is kept here is a snapshot: a later change
 * to a policy, a zone or a branch's stock never alters what an order was told.
 */
export const orderDeliveries = pgTable(
  'order_deliveries',
  {
    orderId: text('order_id')
      .primaryKey()
      .references(() => orders.id, { onDelete: 'cascade' }),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    method: text('method')
      .$type<'own_fleet' | 'courier' | 'pickup' | 'scheduled_visit'>()
      .notNull(),
    branchId: uuid('branch_id').references(() => branches.id, { onDelete: 'set null' }),
    destination: jsonb('destination').$type<DestinationRecord>().notNull(),
    choice: jsonb('choice').$type<ChoiceRecord>().notNull(),
    charge: jsonb('charge').$type<ChargeRecord>().notNull(),
    /** What the customer pays for delivery, and its parts: the charge before tax (the order's shipping fee), the tax on it, and the rate. */
    chargeAmount: numeric('charge_amount', { precision: 14, scale: 2 }).notNull(),
    chargeNet: numeric('charge_net', { precision: 14, scale: 2 }).notNull().default('0'),
    chargeTax: numeric('charge_tax', { precision: 14, scale: 2 }).notNull().default('0'),
    taxRate: numeric('tax_rate', { precision: 5, scale: 2 }).notNull().default('0'),
    /** Who receives it, when that is not the buyer, and anything the rider should know. These may be corrected before dispatch. */
    recipientName: text('recipient_name'),
    recipientPhone: text('recipient_phone'),
    notes: text('notes'),
    /** What became of the delivery's own invoice at KRA, when delivery is billed on a separate invoice. */
    invoiceKraStatus: text('invoice_kra_status').$type<'skipped' | 'failed' | 'transmitted' | 'deferred'>(),
    currency: text('currency').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('order_deliveries_company_branch_idx').on(t.companyId, t.branchId),
    check('order_deliveries_amount_chk', sql`${t.chargeAmount} >= 0`),
    check(
      'order_deliveries_split_chk',
      sql`${t.chargeNet} >= 0 AND ${t.chargeTax} >= 0 AND ${t.chargeNet} + ${t.chargeTax} = ${t.chargeAmount} AND ${t.taxRate} >= 0 AND ${t.taxRate} <= 100`,
    ),
    check(
      'order_deliveries_method_chk',
      sql`${t.method} IN ('own_fleet','courier','pickup','scheduled_visit')`,
    ),
  ],
);

/**
 * An order the customer comes to collect. The code the customer shows is kept sealed (so the customer can be shown it again) and as
 * a keyed hash (so a typed code is checked without opening anything). It works once; a few wrong tries lock it. Who handed the order
 * over, when and how are kept here, and each step is also a stage on the order's timeline.
 */
export const orderCollections = pgTable(
  'order_collections',
  {
    orderId: text('order_id')
      .primaryKey()
      .references(() => orders.id, { onDelete: 'cascade' }),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    /** The branch the customer collects from. A branch with orders waiting cannot be deleted. */
    branchId: uuid('branch_id')
      .notNull()
      .references(() => branches.id, { onDelete: 'restrict' }),
    status: text('status').$type<'waiting' | 'ready' | 'collected' | 'locked' | 'cancelled'>().notNull().default('waiting'),
    codeSealed: jsonb('code_sealed').$type<EncryptedCredentialsBlob>().notNull(),
    codeFingerprint: text('code_fingerprint').notNull(),
    failedAttempts: integer('failed_attempts').notNull().default(0),
    readyAt: timestamp('ready_at', { withTimezone: true }),
    readyBy: text('ready_by'),
    collectedAt: timestamp('collected_at', { withTimezone: true }),
    collectedBy: text('collected_by'),
    collectedHow: text('collected_how').$type<'code' | 'id_check'>(),
    /** What ID the person at the counter saw, when the hand-over was not by code. */
    idSeen: text('id_seen'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('order_collections_branch_status_idx').on(t.companyId, t.branchId, t.status),
    /** The orders left at the counter, longest wait first, without reading the collections that are done. */
    index('order_collections_waiting_idx').on(t.readyAt, t.orderId).where(sql`${t.status} IN ('ready','locked')`),
    check('order_collections_status_chk', sql`${t.status} IN ('waiting','ready','collected','locked','cancelled')`),
    check('order_collections_attempts_chk', sql`${t.failedAttempts} >= 0`),
    check('order_collections_how_chk', sql`${t.collectedHow} IS NULL OR ${t.collectedHow} IN ('code','id_check')`),
    // Collected means handed over by someone, at a time, in a way; and an ID hand-over says which ID was seen.
    check(
      'order_collections_collected_chk',
      sql`(${t.status} = 'collected') = (${t.collectedAt} IS NOT NULL AND ${t.collectedBy} IS NOT NULL AND ${t.collectedHow} IS NOT NULL)`,
    ),
    check('order_collections_id_chk', sql`${t.collectedHow} IS DISTINCT FROM 'id_check' OR (${t.idSeen} IS NOT NULL AND length(${t.idSeen}) >= 4)`),
  ],
);

export type OrderCollectionRow = typeof orderCollections.$inferSelect;

/**
 * A delivery slot: a window on certain weekdays at a branch, with room for so many deliveries a day and a cut-off before which it must be
 * booked. A slot is stopped, never deleted, because deliveries that were promised it point at it.
 */
export const deliverySlots = pgTable(
  'delivery_slots',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => branches.id, { onDelete: 'restrict' }),
    name: text('name').notNull(),
    /** ISO weekdays the slot runs on: Monday is 1, Sunday is 7. */
    weekdays: integer('weekdays').array().notNull(),
    /** Nairobi clock times, "HH:MM". */
    startsAt: text('starts_at').notNull(),
    endsAt: text('ends_at').notNull(),
    capacity: integer('capacity').notNull(),
    cutoffMinutes: integer('cutoff_minutes').notNull().default(0),
    /** The most the deliveries of a slot may weigh together in a day, in kg. Null: no limit by weight. */
    maxWeightKg: numeric('max_weight_kg', { precision: 10, scale: 2 }),
    isActive: boolean('is_active').notNull().default(true),
    version: integer('version').notNull().default(1),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('delivery_slots_branch_name_uidx').on(t.companyId, t.branchId, t.name),
    index('delivery_slots_branch_idx').on(t.companyId, t.branchId, t.isActive),
    check('delivery_slots_times_chk', sql`${t.startsAt} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' AND ${t.endsAt} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' AND ${t.endsAt} > ${t.startsAt}`),
    check('delivery_slots_weight_chk', sql`${t.maxWeightKg} IS NULL OR ${t.maxWeightKg} > 0`),
    check('delivery_slots_capacity_chk', sql`${t.capacity} BETWEEN 1 AND 10000 AND ${t.cutoffMinutes} BETWEEN 0 AND 10080`),
    check('delivery_slots_weekdays_chk', sql`cardinality(${t.weekdays}) BETWEEN 1 AND 7 AND ${t.weekdays} <@ ARRAY[1,2,3,4,5,6,7]`),
  ],
);
export type DeliverySlotRow = typeof deliverySlots.$inferSelect;

/**
 * The least time from the order to the goods being ready to go, for a delivery zone or for an item (fresh fish, made to order, large
 * goods). A delivery cannot be promised a slot that starts before the longest of these that apply to it, with the branch's own lead time.
 */
export const deliveryLeadTimes = pgTable(
  'delivery_lead_times',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    kind: text('kind').$type<'zone' | 'item'>().notNull(),
    /** The zone's id or the product's id. */
    refId: text('ref_id').notNull(),
    minutes: integer('minutes').notNull(),
    note: text('note'),
    updatedBy: text('updated_by').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('delivery_lead_times_ref_uidx').on(t.companyId, t.kind, t.refId),
    check('delivery_lead_times_kind_chk', sql`${t.kind} IN ('zone','item')`),
    check('delivery_lead_times_minutes_chk', sql`${t.minutes} BETWEEN 1 AND 43200`),
  ],
);

/** A day on which no slot is offered (a public holiday, a stocktake): for one branch, or for all of them when the branch is empty. */
export const deliveryClosedDays = pgTable(
  'delivery_closed_days',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id').references(() => branches.id, { onDelete: 'cascade' }),
    day: date('day').notNull(),
    reason: text('reason').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique('delivery_closed_days_uidx').on(t.companyId, t.branchId, t.day).nullsNotDistinct(), index('delivery_closed_days_day_idx').on(t.companyId, t.day)],
);

/**
 * A delivery of an order: what is got ready and sent, in one go. An order can have several (what is on the shelf now, the rest
 * later). The order's delivery status is worked out from them, never stored. Its history is `delivery_events`, which is kept.
 */
export const deliveries = pgTable(
  'deliveries',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    orderId: text('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'restrict' }),
    /** From the number series; unique within the company. */
    number: text('number').notNull(),
    method: text('method').$type<'own_fleet' | 'courier'>().notNull(),
    /** The branch the goods leave from, as the order's delivery chose it. */
    branchId: uuid('branch_id')
      .notNull()
      .references(() => branches.id, { onDelete: 'restrict' }),
    status: text('status')
      .$type<'draft' | 'released' | 'picking' | 'packed' | 'ready' | 'out_for_delivery' | 'delivered' | 'failed_attempt' | 'returned' | 'cancelled'>()
      .notNull()
      .default('draft'),
    /** Where it goes, copied from the order when the delivery is made, so it can be corrected here before it goes out. */
    destination: jsonb('destination').$type<DestinationRecord>().notNull(),
    recipientName: text('recipient_name'),
    recipientPhone: text('recipient_phone'),
    notes: text('notes'),
    /** For a courier: who has it and the courier's own tracking number, typed in. */
    courierName: text('courier_name'),
    trackingNumber: text('tracking_number'),
    /** Who received it, said when it is marked delivered. */
    receivedBy: text('received_by'),
    failedAttempts: integer('failed_attempts').notNull().default(0),
    /** The six digits the customer is sent when it goes out and says at the door, when the company asks for the code as proof. */
    handoverCode: text('handover_code'),
    /** Wrong codes typed at the door; past the limit the rider is sent to the office, so a six-digit code cannot be guessed. */
    codeTries: integer('code_tries').notNull().default(0),
    /** The day it is to be tried again, after a failed attempt: asked for by the customer or the office. Null when nobody asked. */
    scheduledFor: date('scheduled_for'),
    /** The slot the customer was promised, the day, and the window it means (kept as promised, whatever happens to the slot later). All or none. */
    slotId: uuid('slot_id').references((): AnyPgColumn => deliverySlots.id, { onDelete: 'restrict' }),
    slotDay: date('slot_day'),
    windowStart: timestamp('window_start', { withTimezone: true }),
    windowEnd: timestamp('window_end', { withTimezone: true }),
    slotBookedAt: timestamp('slot_booked_at', { withTimezone: true }),
    slotBookedBy: text('slot_booked_by'),
    /** Cash to be collected at the door: the order's total, set when the office marks the delivery to be paid there. Null when it is not. */
    doorAmount: numeric('door_amount', { precision: 14, scale: 2 }),
    doorMarkedBy: text('door_marked_by'),
    doorMarkedAt: timestamp('door_marked_at', { withTimezone: true }),
    doorReason: text('door_reason'),
    /** Two people changing a delivery at once: the second is told to reload instead of overwriting the first. */
    version: integer('version').notNull().default(1),
    createdBy: text('created_by'),
    releasedAt: timestamp('released_at', { withTimezone: true }),
    packedAt: timestamp('packed_at', { withTimezone: true }),
    readyAt: timestamp('ready_at', { withTimezone: true }),
    dispatchedAt: timestamp('dispatched_at', { withTimezone: true }),
    deliveredAt: timestamp('delivered_at', { withTimezone: true }),
    closedAt: timestamp('closed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('deliveries_company_number_uidx').on(t.companyId, t.number),
    index('deliveries_order_idx').on(t.orderId),
    index('deliveries_company_status_idx').on(t.companyId, t.status, t.createdAt.desc(), t.id),
    index('deliveries_company_branch_status_idx').on(t.companyId, t.branchId, t.status),
    check('deliveries_status_chk', sql`${t.status} IN ('draft','released','picking','packed','ready','out_for_delivery','delivered','failed_attempt','returned','cancelled')`),
    check('deliveries_method_chk', sql`${t.method} IN ('own_fleet','courier')`),
    check('deliveries_attempts_chk', sql`${t.failedAttempts} >= 0`),
    check('deliveries_version_chk', sql`${t.version} >= 1`),
    check('deliveries_door_chk', sql`(${t.doorAmount} IS NULL) = (${t.doorMarkedAt} IS NULL) AND (${t.doorAmount} IS NULL OR ${t.doorAmount} > 0)`),
    check('deliveries_slot_chk', sql`(${t.slotId} IS NULL) = (${t.slotDay} IS NULL) AND (${t.slotId} IS NULL) = (${t.windowStart} IS NULL) AND (${t.slotId} IS NULL) = (${t.windowEnd} IS NULL) AND (${t.windowEnd} IS NULL OR ${t.windowEnd} > ${t.windowStart})`),
    index('deliveries_slot_day_idx').on(t.slotId, t.slotDay).where(sql`${t.slotId} IS NOT NULL`),
    check('deliveries_code_tries_chk', sql`${t.codeTries} >= 0`),
    check('deliveries_handover_code_chk', sql`${t.handoverCode} IS NULL OR ${t.handoverCode} ~ '^[0-9]{6}$'`),
    // Delivered means delivered at a time; a finished delivery (delivered, returned, cancelled) has a closing time.
    check('deliveries_delivered_chk', sql`(${t.status} = 'delivered') = (${t.deliveredAt} IS NOT NULL)`),
    check('deliveries_closed_chk', sql`${t.status} NOT IN ('delivered','returned','cancelled') OR ${t.closedAt} IS NOT NULL`),
  ],
);

/** When a delivery is told it is at risk, late or still late, and how much slack the dispatcher gets before the supervisor is told. */
export const deliverySlaSettings = pgTable(
  'delivery_sla_settings',
  {
    companyId: uuid('company_id')
      .primaryKey()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    atRiskMinutes: integer('at_risk_minutes').notNull().default(60),
    escalateAfterMinutes: integer('escalate_after_minutes').notNull().default(60),
    /** Who is mailed when a delivery is at risk or late (the dispatchers) and when it has been late too long (the supervisors). */
    notifyDispatch: text('notify_dispatch').array().notNull().default(sql`'{}'::text[]`),
    notifySupervisor: text('notify_supervisor').array().notNull().default(sql`'{}'::text[]`),
    /** The same two groups by text message: mobile numbers, written with the country code. */
    notifyDispatchPhones: text('notify_dispatch_phones').array().notNull().default(sql`'{}'::text[]`),
    notifySupervisorPhones: text('notify_supervisor_phones').array().notNull().default(sql`'{}'::text[]`),
    /** Also text the rider whose run holds a delivery that is at risk or late. */
    textTheRider: boolean('text_the_rider').notNull().default(false),
    version: integer('version').notNull().default(1),
    updatedBy: text('updated_by'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('delivery_sla_settings_chk', sql`${t.atRiskMinutes} BETWEEN 0 AND 1440 AND ${t.escalateAfterMinutes} BETWEEN 1 AND 1440 AND cardinality(${t.notifyDispatch}) <= 10 AND cardinality(${t.notifySupervisor}) <= 10`),
    check('delivery_sla_settings_phones_chk', sql`cardinality(${t.notifyDispatchPhones}) <= 10 AND cardinality(${t.notifySupervisorPhones}) <= 10`),
  ],
);

/** The text message a delivery's lateness causes for one number, queued in the step that raises the lateness and sent with retries, like the mails. */
export const deliverySlaTexts = pgTable(
  'delivery_sla_texts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    eventId: uuid('event_id')
      .notNull()
      .references(() => deliverySlaEvents.id, { onDelete: 'restrict' }),
    /** International form, +254… */
    recipient: text('recipient').notNull(),
    audience: text('audience').$type<'staff' | 'rider'>().notNull(),
    status: text('status').$type<'queued' | 'sent' | 'failed'>().notNull().default('queued'),
    attempts: integer('attempts').notNull().default(0),
    lastError: text('last_error'),
    nextTryAt: timestamp('next_try_at', { withTimezone: true }).notNull().defaultNow(),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('delivery_sla_texts_once_uidx').on(t.eventId, t.recipient),
    index('delivery_sla_texts_due_idx').on(t.status, t.nextTryAt),
    check('delivery_sla_texts_audience_chk', sql`${t.audience} IN ('staff','rider')`),
    check('delivery_sla_texts_status_chk', sql`${t.status} IN ('queued','sent','failed')`),
    check('delivery_sla_texts_attempts_chk', sql`${t.attempts} >= 0`),
  ],
);

/**
 * Whether the shop lets a shopper choose a delivery time at checkout. One row for a company, made when it is first changed; with no row the
 * answer is yes, which is what the shop did before the setting existed. Off means every delivery is planned by dispatch.
 */
export const deliverySlotSettings = pgTable('delivery_slot_settings', {
  companyId: uuid('company_id')
    .primaryKey()
    .references(() => companySettings.id, { onDelete: 'cascade' }),
  shoppersChoose: boolean('shoppers_choose').notNull().default(true),
  version: integer('version').notNull().default(1),
  updatedBy: text('updated_by'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/**
 * A delivery reaching a lateness level against the window it was promised: once for each delivery, level and window (a delivery given a new
 * window starts again). Kept for good; the worker raises them, people acknowledge them (`delivery_sla_acks`).
 */
export const deliverySlaEvents = pgTable(
  'delivery_sla_events',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    deliveryId: uuid('delivery_id')
      .notNull()
      .references(() => deliveries.id, { onDelete: 'restrict' }),
    level: text('level').$type<'at_risk' | 'late' | 'escalated'>().notNull(),
    /** The window's end as promised when this was raised. */
    windowEnd: timestamp('window_end', { withTimezone: true }).notNull(),
    minutesLate: integer('minutes_late').notNull().default(0),
    raisedAt: timestamp('raised_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('delivery_sla_events_once_uidx').on(t.deliveryId, t.level, t.windowEnd),
    index('delivery_sla_events_company_idx').on(t.companyId, t.raisedAt.desc()),
    check('delivery_sla_events_level_chk', sql`${t.level} IN ('at_risk','late','escalated')`),
  ],
);

/**
 * A mail about a lateness level, one for each event and address: queued in the same transaction that raises the event, sent afterwards
 * by the worker (leased, retried with a growing wait, and in the end left visible as failed). The address is kept as it was when the event
 * was raised, so changing the settings later does not change who was told.
 */
export const deliverySlaNotices = pgTable(
  'delivery_sla_notices',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    eventId: uuid('event_id')
      .notNull()
      .references(() => deliverySlaEvents.id, { onDelete: 'restrict' }),
    recipient: text('recipient').notNull(),
    status: text('status').$type<'queued' | 'sent' | 'failed'>().notNull().default('queued'),
    attempts: integer('attempts').notNull().default(0),
    lastError: text('last_error'),
    nextTryAt: timestamp('next_try_at', { withTimezone: true }).notNull().defaultNow(),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('delivery_sla_notices_once_uidx').on(t.eventId, t.recipient),
    index('delivery_sla_notices_due_idx').on(t.status, t.nextTryAt),
    check('delivery_sla_notices_status_chk', sql`${t.status} IN ('queued','sent','failed')`),
    check('delivery_sla_notices_attempts_chk', sql`${t.attempts} >= 0`),
  ],
);
export type DeliverySlaNoticeRow = typeof deliverySlaNotices.$inferSelect;

/** Someone saying they have seen it and what is being done. */
export const deliverySlaAcks = pgTable('delivery_sla_acks', {
  eventId: uuid('event_id')
    .primaryKey()
    .references(() => deliverySlaEvents.id, { onDelete: 'restrict' }),
  acknowledgedBy: text('acknowledged_by').notNull(),
  acknowledgedAt: timestamp('acknowledged_at', { withTimezone: true }).notNull().defaultNow(),
  note: text('note'),
});

/**
 * The slot a shopper asked for at checkout. It sits beside the order's frozen delivery record and is turned into a booking when the delivery is
 * made; a slot that has filled up by then leaves the delivery unbooked and says so here, and the sale is never held back for it.
 */
export const orderSlotRequests = pgTable(
  'order_slot_requests',
  {
    orderId: text('order_id')
      .primaryKey()
      .references(() => orders.id, { onDelete: 'cascade' }),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    slotId: uuid('slot_id')
      .notNull()
      .references(() => deliverySlots.id, { onDelete: 'restrict' }),
    day: date('day').notNull(),
    requestedAt: timestamp('requested_at', { withTimezone: true }).notNull().defaultNow(),
    outcome: text('outcome').$type<'pending' | 'booked' | 'unavailable'>().notNull().default('pending'),
    deliveryId: uuid('delivery_id').references(() => deliveries.id, { onDelete: 'set null' }),
    outcomeNote: text('outcome_note'),
    settledAt: timestamp('settled_at', { withTimezone: true }),
  },
  (t) => [
    check('order_slot_requests_outcome_chk', sql`${t.outcome} IN ('pending','booked','unavailable')`),
    index('order_slot_requests_slot_idx').on(t.slotId, t.day),
  ],
);

/**
 * A vehicle of the delivery fleet, with what a run may carry in it: the most weight and the most stops, either or both or neither. A vehicle
 * that is no longer used is stopped, never removed (runs point at it). A run keeps the vehicle's name as it was when it was chosen.
 */
export const deliveryVehicles = pgTable(
  'delivery_vehicles',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    maxWeightKg: numeric('max_weight_kg', { precision: 12, scale: 3, mode: 'number' }),
    /** The most a run in this vehicle may fill, in litres. Null: no limit by volume. */
    maxVolumeLitres: numeric('max_volume_litres', { precision: 12, scale: 3, mode: 'number' }),
    maxStops: integer('max_stops'),
    isActive: boolean('is_active').notNull().default(true),
    version: integer('version').notNull().default(1),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('delivery_vehicles_company_name_uidx').on(t.companyId, sql`lower(${t.name})`),
    check('delivery_vehicles_volume_chk', sql`${t.maxVolumeLitres} IS NULL OR (${t.maxVolumeLitres} > 0 AND ${t.maxVolumeLitres} <= 1000000)`),
    check('delivery_vehicles_limits_chk', sql`(${t.maxWeightKg} IS NULL OR (${t.maxWeightKg} > 0 AND ${t.maxWeightKg} <= 1000000)) AND (${t.maxStops} IS NULL OR (${t.maxStops} BETWEEN 1 AND 500))`),
  ],
);

/** A rider's trip: several ready deliveries taken out together, in an order. Planned, then on the road, then closed. */
export const deliveryRuns = pgTable(
  'delivery_runs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    number: text('number').notNull(),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => branches.id, { onDelete: 'restrict' }),
    runDate: date('run_date').notNull(),
    riderName: text('rider_name').notNull(),
    /** The rider's account, when the run is given to someone who uses the rider app. The name above is kept as it was when the run was made. */
    riderId: uuid('rider_id').references(() => deliveryRiders.id, { onDelete: 'restrict' }),
    vehicle: text('vehicle'),
    /** The fleet vehicle the run goes in, when one was chosen from the register; its limits are checked as stops are added. */
    vehicleId: uuid('vehicle_id').references(() => deliveryVehicles.id, { onDelete: 'restrict' }),
    notes: text('notes'),
    status: text('status').$type<'planned' | 'started' | 'completed' | 'cancelled'>().notNull().default('planned'),
    startedAt: timestamp('started_at', { withTimezone: true }),
    closedAt: timestamp('closed_at', { withTimezone: true }),
    version: integer('version').notNull().default(1),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('delivery_runs_company_number_uidx').on(t.companyId, t.number),
    index('delivery_runs_day_idx').on(t.companyId, t.runDate, t.status),
    index('delivery_runs_rider_idx').on(t.riderId, t.runDate).where(sql`${t.riderId} IS NOT NULL`),
    index('delivery_runs_vehicle_idx').on(t.vehicleId).where(sql`${t.vehicleId} IS NOT NULL`),
    check('delivery_runs_status_chk', sql`${t.status} IN ('planned','started','completed','cancelled')`),
    check('delivery_runs_closed_chk', sql`(${t.status} IN ('completed','cancelled')) = (${t.closedAt} IS NOT NULL)`),
  ],
);
export type DeliveryRunRow = typeof deliveryRuns.$inferSelect;

/** A delivery on a run, in the run's order. A stop that leaves (taken off, or the delivery did not get through) keeps its row with when and why. */
export const deliveryRunStops = pgTable(
  'delivery_run_stops',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    runId: uuid('run_id')
      .notNull()
      .references(() => deliveryRuns.id, { onDelete: 'restrict' }),
    deliveryId: uuid('delivery_id')
      .notNull()
      .references(() => deliveries.id, { onDelete: 'restrict' }),
    sequence: integer('sequence').notNull(),
    addedBy: text('added_by').notNull(),
    addedAt: timestamp('added_at', { withTimezone: true }).notNull().defaultNow(),
    leftAt: timestamp('left_at', { withTimezone: true }),
    leftReason: text('left_reason'),
  },
  (t) => [
    // A delivery is on one run at a time; once a stop has left, the delivery can be put on another.
    uniqueIndex('delivery_run_stops_live_uidx').on(t.deliveryId).where(sql`${t.leftAt} IS NULL`),
    index('delivery_run_stops_run_idx').on(t.runId, t.sequence),
    check('delivery_run_stops_sequence_chk', sql`${t.sequence} >= 1`),
    check('delivery_run_stops_left_chk', sql`(${t.leftAt} IS NULL) = (${t.leftReason} IS NULL)`),
  ],
);
export type DeliveryRunStopRow = typeof deliveryRunStops.$inferSelect;

/**
 * One go at a door, by a rider, with its result. Kept for good (a trigger refuses any change): the delivery's state moves in the same
 * transaction, and this row says who, where, when and why. `client_key` is made by the phone once per try, so a try sent twice (a
 * dropped connection, a queue replayed) is one row and one change.
 */
export const deliveryAttempts = pgTable(
  'delivery_attempts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    deliveryId: uuid('delivery_id')
      .notNull()
      .references(() => deliveries.id, { onDelete: 'restrict' }),
    runId: uuid('run_id')
      .notNull()
      .references(() => deliveryRuns.id, { onDelete: 'restrict' }),
    riderId: uuid('rider_id')
      .notNull()
      .references(() => deliveryRiders.id, { onDelete: 'restrict' }),
    /** 1, 2, 3 ... per delivery, assigned under the delivery's row lock. */
    attemptNo: integer('attempt_no').notNull(),
    /** `delivered`, or why it did not happen (the failure reason codes). */
    result: text('result').notNull(),
    receivedBy: text('received_by'),
    note: text('note'),
    latitude: doublePrecision('latitude'),
    longitude: doublePrecision('longitude'),
    clientKey: text('client_key').notNull(),
    /** The phone's own clock, kept beside the server's and never used for order or deadlines. */
    clientTime: timestamp('client_time', { withTimezone: true }),
    /** The server's clock. */
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('delivery_attempts_client_uidx').on(t.companyId, t.clientKey),
    uniqueIndex('delivery_attempts_no_uidx').on(t.deliveryId, t.attemptNo),
    index('delivery_attempts_rider_idx').on(t.riderId, t.occurredAt),
    check('delivery_attempts_no_chk', sql`${t.attemptNo} >= 1`),
    check('delivery_attempts_place_chk', sql`(${t.latitude} IS NULL) = (${t.longitude} IS NULL)`),
  ],
);
export type DeliveryAttemptRow = typeof deliveryAttempts.$inferSelect;

/**
 * What the customer took, line by line, when a delivery was only partly accepted at the door. Kept for good with the attempt: what
 * the delivery carried, what was taken, and why the rest was not (refused, damaged, not what was ordered).
 */
export const deliveryAttemptLines = pgTable(
  'delivery_attempt_lines',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    attemptId: uuid('attempt_id')
      .notNull()
      .references(() => deliveryAttempts.id, { onDelete: 'restrict' }),
    productId: text('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'restrict' }),
    carried: quantity('carried').notNull(),
    accepted: quantity('accepted').notNull(),
    reasonCode: text('reason_code'),
    note: text('note'),
  },
  (t) => [
    uniqueIndex('delivery_attempt_lines_uidx').on(t.attemptId, t.productId),
    check('delivery_attempt_lines_qty_chk', sql`${t.accepted} >= 0 AND ${t.accepted} <= ${t.carried}`),
    check('delivery_attempt_lines_reason_chk', sql`(${t.accepted} < ${t.carried}) = (${t.reasonCode} IS NOT NULL)`),
  ],
);
export type DeliveryAttemptLineRow = typeof deliveryAttemptLines.$inferSelect;

/** What a rider showed at a door: the customer's code (matched) or a photo. Kept with the attempt, and a photo is used once. */
export const deliveryProofs = pgTable(
  'delivery_proofs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    attemptId: uuid('attempt_id')
      .notNull()
      .references(() => deliveryAttempts.id, { onDelete: 'restrict' }),
    kind: text('kind').$type<'code' | 'photo'>().notNull(),
    mediaId: text('media_id').references(() => mediaAssets.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('delivery_proofs_attempt_idx').on(t.attemptId),
    uniqueIndex('delivery_proofs_media_uidx').on(t.mediaId).where(sql`${t.mediaId} IS NOT NULL`),
    check('delivery_proofs_kind_chk', sql`${t.kind} IN ('code','photo')`),
    check('delivery_proofs_photo_chk', sql`(${t.kind} = 'photo') = (${t.mediaId} IS NOT NULL)`),
  ],
);
export type DeliveryProofRow = typeof deliveryProofs.$inferSelect;

/** How the company receives cash at the door: the payment method (of kind cash) that cash collected by riders is booked through. */
export const deliveryDoorSettings = pgTable('delivery_door_settings', {
  companyId: uuid('company_id')
    .primaryKey()
    .references(() => companySettings.id, { onDelete: 'cascade' }),
  cashMethodId: uuid('cash_method_id').references(() => paymentMethods.id, { onDelete: 'restrict' }),
  /** Shoppers may choose "Pay on delivery" at checkout, and the largest order taken that way (null: no limit). */
  payOnDelivery: boolean('pay_on_delivery').notNull().default(false),
  payOnDeliveryMax: numeric('pay_on_delivery_max', { precision: 14, scale: 2 }),
  /** A hand-in that comes out short or over by no more than this posts at once; a bigger difference waits for a second person. */
  varianceLimit: numeric('variance_limit', { precision: 14, scale: 2 }).notNull().default('0'),
  /** Where a difference at a hand-in is written (a cash over and short account). */
  varianceGlAccountId: uuid('variance_gl_account_id').references(() => glAccounts.id, { onDelete: 'restrict' }),
  version: integer('version').notNull().default(1),
  updatedBy: text('updated_by'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Cash in a rider's hands: what they collected at doors and what they handed in (the hand-in comes in a later slice). Kept for good
 * (a trigger refuses any change): a mistake is put right by an adjustment with its reason, never by editing. `key` makes a collection
 * happen once however often it is sent.
 */
export const cashCustodyEntries = pgTable(
  'cash_custody_entries',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    riderId: uuid('rider_id')
      .notNull()
      .references(() => deliveryRiders.id, { onDelete: 'restrict' }),
    kind: text('kind').$type<'collected' | 'handed_in' | 'adjusted'>().notNull(),
    /** Positive into the rider's custody (collected), negative out of it (handed in); an adjustment carries its own sign. */
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    currency: text('currency').notNull(),
    deliveryId: uuid('delivery_id').references(() => deliveries.id, { onDelete: 'restrict' }),
    orderId: text('order_id').references(() => orders.id, { onDelete: 'restrict' }),
    key: text('key').notNull(),
    note: text('note'),
    /** The hand-in that took this cash out of custody, for a handed-in entry (and the difference that came with it). */
    handInId: uuid('hand_in_id').references((): AnyPgColumn => cashHandIns.id, { onDelete: 'restrict' }),
    actorId: text('actor_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('cash_custody_handin_chk', sql`${t.kind} <> 'handed_in' OR ${t.handInId} IS NOT NULL`),
    uniqueIndex('cash_custody_key_uidx').on(t.companyId, t.key),
    index('cash_custody_rider_idx').on(t.riderId, t.createdAt),
    index('cash_custody_delivery_idx').on(t.deliveryId),
    check('cash_custody_kind_chk', sql`${t.kind} IN ('collected','handed_in','adjusted')`),
    check('cash_custody_sign_chk', sql`(${t.kind} = 'collected' AND ${t.amount} > 0) OR (${t.kind} = 'handed_in' AND ${t.amount} < 0) OR (${t.kind} = 'adjusted' AND ${t.amount} <> 0)`),
    check('cash_custody_collected_chk', sql`${t.kind} <> 'collected' OR (${t.deliveryId} IS NOT NULL AND ${t.orderId} IS NOT NULL)`),
    check('cash_custody_adjust_chk', sql`${t.kind} <> 'adjusted' OR ${t.note} IS NOT NULL`),
  ],
);
export type CashCustodyEntryRow = typeof cashCustodyEntries.$inferSelect;

/** What the company pays riders: an amount for each delivery made and an amount for each day a rider works a run (each may be nothing). */
export const deliveryPaySettings = pgTable(
  'delivery_pay_settings',
  {
    companyId: uuid('company_id')
      .primaryKey()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    perDelivery: numeric('per_delivery', { precision: 14, scale: 2 }).notNull().default('0'),
    perDay: numeric('per_day', { precision: 14, scale: 2 }).notNull().default('0'),
    /** Where rider pay is booked: the cost, and what is owed to riders until it is paid out. Both are needed before anything posts. */
    expenseGlAccountId: uuid('expense_gl_account_id').references(() => glAccounts.id, { onDelete: 'restrict' }),
    payableGlAccountId: uuid('payable_gl_account_id').references(() => glAccounts.id, { onDelete: 'restrict' }),
    version: integer('version').notNull().default(1),
    updatedBy: text('updated_by'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [check('delivery_pay_settings_chk', sql`${t.perDelivery} >= 0 AND ${t.perDay} >= 0`)],
);

/**
 * What delivery cost the company: rider pay earned (for a delivery made, and for a day on a run), what a courier charged, anything
 * else. Kept for good (a trigger refuses any change): a mistake is put right by a reversing entry with its reason, never by editing.
 * `key` makes each cost happen once however often it is sent.
 */
export const deliveryCosts = pgTable(
  'delivery_costs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    kind: text('kind').$type<'rider_delivery' | 'rider_day' | 'courier' | 'fuel' | 'vehicle' | 'other'>().notNull(),
    /** Positive is a cost; a reversal carries the opposite sign. */
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    currency: text('currency').notNull(),
    deliveryId: uuid('delivery_id').references(() => deliveries.id, { onDelete: 'restrict' }),
    runId: uuid('run_id').references(() => deliveryRuns.id, { onDelete: 'restrict' }),
    riderId: uuid('rider_id').references(() => deliveryRiders.id, { onDelete: 'restrict' }),
    /** The fleet vehicle a fuel, vehicle or other running cost belongs to; the report adds costs up by vehicle. */
    vehicleId: uuid('vehicle_id').references(() => deliveryVehicles.id, { onDelete: 'restrict' }),
    courierName: text('courier_name'),
    /** Fuel only, optional: the litres bought and the kilometres driven on them (since the last fill). A reversal carries both with the opposite sign, like the amount. */
    litres: numeric('litres', { precision: 8, scale: 2 }),
    km: numeric('km', { precision: 8, scale: 1 }),
    note: text('note'),
    key: text('key').notNull(),
    /** The cost this entry takes back. */
    reversesId: uuid('reverses_id').references((): AnyPgColumn => deliveryCosts.id, { onDelete: 'restrict' }),
    actorId: text('actor_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('delivery_costs_key_uidx').on(t.companyId, t.key),
    index('delivery_costs_delivery_idx').on(t.deliveryId),
    index('delivery_costs_rider_idx').on(t.riderId, t.createdAt),
    index('delivery_costs_vehicle_idx').on(t.vehicleId, t.createdAt).where(sql`${t.vehicleId} IS NOT NULL`),
    index('delivery_costs_company_time_idx').on(t.companyId, t.createdAt),
    check('delivery_costs_kind_chk', sql`${t.kind} IN ('rider_delivery','rider_day','courier','fuel','vehicle','other')`),
    check('delivery_costs_amount_chk', sql`${t.amount} <> 0`),
    check('delivery_costs_rider_chk', sql`${t.kind} NOT IN ('rider_delivery','rider_day') OR ${t.riderId} IS NOT NULL`),
    check('delivery_costs_delivery_chk', sql`${t.kind} NOT IN ('rider_delivery','courier') OR ${t.deliveryId} IS NOT NULL`),
    check('delivery_costs_vehicle_chk', sql`${t.vehicleId} IS NULL OR ${t.kind} IN ('fuel','vehicle','other')`),
    check('delivery_costs_courier_chk', sql`${t.kind} <> 'courier' OR ${t.courierName} IS NOT NULL`),
    // Litres and kilometres belong to fuel, are never zero, and lean the same way as the amount (a reversal takes both back).
    check('delivery_costs_fuel_figures_chk', sql`(${t.litres} IS NULL AND ${t.km} IS NULL) OR ${t.kind} = 'fuel'`),
    check('delivery_costs_litres_sign_chk', sql`${t.litres} IS NULL OR (${t.litres} <> 0 AND (${t.litres} > 0) = (${t.amount} > 0))`),
    check('delivery_costs_km_sign_chk', sql`${t.km} IS NULL OR (${t.km} <> 0 AND (${t.km} > 0) = (${t.amount} > 0))`),
    // A cost is positive; only a reversal is negative, and it names the cost it takes back.
    check('delivery_costs_reversal_chk', sql`(${t.reversesId} IS NULL) = (${t.amount} > 0)`),
  ],
);
export type DeliveryCostRow = typeof deliveryCosts.$inferSelect;

/**
 * An invoice a courier sent us, typed in as it reads, to be matched to the charges we have kept for its parcels. Its words never change; a
 * wrong one is voided with a reason (which lets its charges be matched to another). It is not a supplier invoice (those belong to a purchase
 * order); paying it is done in the usual way.
 */
export const courierInvoices = pgTable(
  'courier_invoices',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    courierName: text('courier_name').notNull(),
    invoiceNo: text('invoice_no').notNull(),
    invoiceDate: date('invoice_date', { mode: 'string' }).notNull(),
    total: numeric('total', { precision: 14, scale: 2 }).notNull(),
    currency: text('currency').notNull(),
    note: text('note'),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    voidedAt: timestamp('voided_at', { withTimezone: true }),
    voidedBy: text('voided_by'),
    voidReason: text('void_reason'),
  },
  (t) => [
    // One live invoice for a courier and a number, whatever the case; a voided one frees the number.
    uniqueIndex('courier_invoices_live_uidx')
      .on(t.companyId, sql`lower(${t.courierName})`, sql`lower(${t.invoiceNo})`)
      .where(sql`${t.voidedAt} IS NULL`),
    index('courier_invoices_company_idx').on(t.companyId, t.createdAt.desc()),
    check('courier_invoices_total_chk', sql`${t.total} > 0`),
    check('courier_invoices_void_chk', sql`(${t.voidedAt} IS NULL) = (${t.voidedBy} IS NULL) AND (${t.voidedAt} IS NULL) = (${t.voidReason} IS NULL)`),
  ],
);
export type CourierInvoiceRow = typeof courierInvoices.$inferSelect;

/** A courier charge counted on an invoice. A charge is on at most one invoice. */
export const courierInvoiceCharges = pgTable(
  'courier_invoice_charges',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    invoiceId: uuid('invoice_id')
      .notNull()
      .references(() => courierInvoices.id, { onDelete: 'restrict' }),
    costId: uuid('cost_id')
      .notNull()
      .references(() => deliveryCosts.id, { onDelete: 'restrict' }),
    matchedBy: text('matched_by').notNull(),
    matchedAt: timestamp('matched_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('courier_invoice_charges_cost_uidx').on(t.costId), index('courier_invoice_charges_invoice_idx').on(t.invoiceId)],
);

/**
 * A rider's PIN, for signing in to the rider app with a phone number. Only riders with an account of their own have one (a member of
 * staff never signs in with a PIN: it would open a back-office account with six digits). The PIN is never kept, only a hash made with a
 * secret of the server's own, so a copy of the table is no use to anyone. Wrong tries are counted in this row under a lock, so guesses
 * made at the same moment cannot get past the count. The phone number is kept as one canonical string and is the rider's alone.
 */
export const riderPins = pgTable(
  'rider_pins',
  {
    riderId: uuid('rider_id')
      .primaryKey()
      .references(() => deliveryRiders.id, { onDelete: 'cascade' }),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    /** 254 and nine digits. */
    phone: text('phone').notNull(),
    pinHash: text('pin_hash').notNull(),
    /** Handed out by the office: the rider must choose their own before anything else. */
    mustChange: boolean('must_change').notNull().default(true),
    failedAttempts: integer('failed_attempts').notNull().default(0),
    lastFailedAt: timestamp('last_failed_at', { withTimezone: true }),
    lockedUntil: timestamp('locked_until', { withTimezone: true }),
    lastSignedInAt: timestamp('last_signed_in_at', { withTimezone: true }),
    setBy: text('set_by').notNull(),
    setAt: timestamp('set_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('rider_pins_phone_uidx').on(t.phone), index('rider_pins_company_idx').on(t.companyId), check('rider_pins_phone_chk', sql`${t.phone} ~ '^254[17][0-9]{8}$'`), check('rider_pins_failed_chk', sql`${t.failedAttempts} >= 0`)],
);
export type RiderPinRow = typeof riderPins.$inferSelect;

/**
 * Whether a rider-pay cost has reached the books. A queue: the cost is saved first and posted afterwards, retrying with a growing
 * delay, so a mistake in the accounts can never stop a rider's delivery. One row for each cost.
 */
export const deliveryCostPostings = pgTable(
  'delivery_cost_postings',
  {
    costId: uuid('cost_id')
      .primaryKey()
      .references(() => deliveryCosts.id, { onDelete: 'restrict' }),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    status: text('status').$type<'posted' | 'failed'>().notNull(),
    registerId: uuid('register_id'),
    attempts: integer('attempts').notNull().default(0),
    nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }).notNull().defaultNow(),
    lastError: text('last_error'),
    postedAt: timestamp('posted_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('delivery_cost_postings_due_idx').on(t.status, t.nextAttemptAt), check('delivery_cost_postings_chk', sql`(${t.status} = 'posted') = (${t.registerId} IS NOT NULL OR ${t.postedAt} IS NOT NULL)`)],
);

/** Pay handed to a rider: all that was owed them at the time, in one payout. Kept for good; each cost is in at most one payout. */
export const deliveryPayPayouts = pgTable(
  'delivery_pay_payouts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    number: text('number').notNull(),
    riderId: uuid('rider_id')
      .notNull()
      .references(() => deliveryRiders.id, { onDelete: 'restrict' }),
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    currency: text('currency').notNull(),
    paymentMethodId: uuid('payment_method_id')
      .notNull()
      .references(() => paymentMethods.id, { onDelete: 'restrict' }),
    bankAccountId: uuid('bank_account_id')
      .notNull()
      .references(() => bankAccounts.id, { onDelete: 'restrict' }),
    paidOn: date('paid_on', { mode: 'string' }).notNull(),
    reference: text('reference'),
    note: text('note'),
    paidBy: text('paid_by').notNull(),
    registerId: uuid('register_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('delivery_pay_payouts_number_uidx').on(t.companyId, t.number), index('delivery_pay_payouts_rider_idx').on(t.riderId, t.createdAt), check('delivery_pay_payouts_amount_chk', sql`${t.amount} > 0`)],
);
export type DeliveryPayPayoutRow = typeof deliveryPayPayouts.$inferSelect;

/**
 * A booked visit: a crew goes to the customer's address at an agreed time for an order, for example to install what was bought. An
 * order has at most one live visit (a cancelled one can be replaced). The state moves along fixed steps (see `src/lib/visit.ts`),
 * each with its time, and a step is also a stage on the order's timeline.
 */
export const orderVisits = pgTable(
  'order_visits',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    orderId: text('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'restrict' }),
    status: text('status').$type<'scheduled' | 'crew_assigned' | 'on_site' | 'completed' | 'signed_off' | 'cancelled'>().notNull().default('scheduled'),
    startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
    endsAt: timestamp('ends_at', { withTimezone: true }).notNull(),
    address: text('address').notNull(),
    contactName: text('contact_name'),
    contactPhone: text('contact_phone'),
    notes: text('notes'),
    startedAt: timestamp('started_at', { withTimezone: true }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    signedOffAt: timestamp('signed_off_at', { withTimezone: true }),
    signedOffBy: text('signed_off_by'),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    cancelReason: text('cancel_reason'),
    /** What the customer wrote when they asked for another time, until the visit is moved, cancelled or the request set aside. At most one open request. */
    timeRequestNote: text('time_request_note'),
    timeRequestAt: timestamp('time_request_at', { withTimezone: true }),
    version: integer('version').notNull().default(1),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('order_visits_company_start_idx').on(t.companyId, t.startsAt, t.id),
    index('order_visits_company_status_idx').on(t.companyId, t.status),
    /** The visits a customer has asked another time for, found without reading the rest. */
    index('order_visits_asked_idx').on(t.companyId, t.startsAt).where(sql`${t.timeRequestNote} IS NOT NULL`),
    uniqueIndex('order_visits_one_live_per_order_idx').on(t.orderId).where(sql`${t.status} <> 'cancelled'`),
    check('order_visits_status_chk', sql`${t.status} IN ('scheduled','crew_assigned','on_site','completed','signed_off','cancelled')`),
    check('order_visits_window_chk', sql`${t.endsAt} > ${t.startsAt}`),
    check('order_visits_signoff_chk', sql`(${t.status} = 'signed_off') = (${t.signedOffAt} IS NOT NULL AND ${t.signedOffBy} IS NOT NULL)`),
    check('order_visits_time_request_chk', sql`(${t.timeRequestNote} IS NULL) = (${t.timeRequestAt} IS NULL) AND (${t.timeRequestNote} IS NULL OR char_length(${t.timeRequestNote}) BETWEEN 3 AND 300)`),
    check('order_visits_cancel_chk', sql`(${t.status} = 'cancelled') = (${t.cancelledAt} IS NOT NULL AND ${t.cancelReason} IS NOT NULL)`),
  ],
);
export type OrderVisitRow = typeof orderVisits.$inferSelect;

/** Who goes on a visit. */
export const orderVisitCrew = pgTable(
  'order_visit_crew',
  {
    visitId: uuid('visit_id')
      .notNull()
      .references(() => orderVisits.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    name: text('name').notNull(),
    addedAt: timestamp('added_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.visitId, t.userId] }), index('order_visit_crew_user_idx').on(t.userId)],
);

/**
 * Materials a crew used on a visit, taken from a stock location. Kept for good: a line is never edited; material that was not used
 * comes back as a negative line that points at the line it undoes, and the stock moves with each (see OrderVisits).
 */
export const orderVisitMaterials = pgTable(
  'order_visit_materials',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    visitId: uuid('visit_id')
      .notNull()
      .references(() => orderVisits.id, { onDelete: 'restrict' }),
    productId: text('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'restrict' }),
    locationId: uuid('location_id')
      .notNull()
      .references(() => stockLocations.id, { onDelete: 'restrict' }),
    /** Positive: used. Negative: given back (and then `reversesId` is the line it undoes). */
    quantity: numeric('quantity', { precision: 16, scale: 3 }).notNull(),
    unitCost: numeric('unit_cost', { precision: 14, scale: 4 }).notNull().default('0'),
    reversesId: uuid('reverses_id'),
    note: text('note'),
    recordedBy: text('recorded_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('order_visit_materials_visit_idx').on(t.visitId, t.createdAt),
    uniqueIndex('order_visit_materials_reverses_idx').on(t.reversesId).where(sql`${t.reversesId} IS NOT NULL`),
    check('order_visit_materials_qty_chk', sql`${t.quantity} <> 0 AND ((${t.reversesId} IS NULL) = (${t.quantity} > 0))`),
  ],
);

/** A photo the crew took on a visit (before, after, or something to remember). The picture itself is a private media asset; this says what it is for. */
export const orderVisitPhotos = pgTable(
  'order_visit_photos',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    visitId: uuid('visit_id')
      .notNull()
      .references(() => orderVisits.id, { onDelete: 'restrict' }),
    mediaId: text('media_id')
      .notNull()
      .references(() => mediaAssets.id, { onDelete: 'restrict' }),
    kind: text('kind').$type<'before' | 'after' | 'other'>().notNull(),
    caption: text('caption'),
    takenBy: text('taken_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('order_visit_photos_visit_idx').on(t.visitId, t.createdAt),
    uniqueIndex('order_visit_photos_media_uidx').on(t.mediaId),
    check('order_visit_photos_kind_chk', sql`${t.kind} IN ('before','after','other')`),
    check('order_visit_photos_caption_chk', sql`${t.caption} IS NULL OR char_length(${t.caption}) <= 200`),
  ],
);

/** What the crew does on a visit, in order, each ticked when done. */
export const orderVisitItems = pgTable(
  'order_visit_items',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    visitId: uuid('visit_id')
      .notNull()
      .references(() => orderVisits.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    label: text('label').notNull(),
    done: boolean('done').notNull().default(false),
    doneAt: timestamp('done_at', { withTimezone: true }),
    doneBy: text('done_by'),
  },
  (t) => [
    uniqueIndex('order_visit_items_position_idx').on(t.visitId, t.position),
    check('order_visit_items_done_chk', sql`${t.done} = (${t.doneAt} IS NOT NULL)`),
  ],
);

export const deliveryPayPayoutItems = pgTable(
  'delivery_pay_payout_items',
  {
    payoutId: uuid('payout_id')
      .notNull()
      .references(() => deliveryPayPayouts.id, { onDelete: 'restrict' }),
    costId: uuid('cost_id')
      .notNull()
      .references(() => deliveryCosts.id, { onDelete: 'restrict' }),
  },
  (t) => [primaryKey({ columns: [t.payoutId, t.costId] }), uniqueIndex('delivery_pay_payout_items_cost_uidx').on(t.costId)],
);

/**
 * An M-Pesa prompt a rider sent from a door, for the amount the delivery is to be paid at the door. The payment attempt itself (and the
 * platform's confirmation) is the payment engine's; this says which delivery, which rider and which number it was for. Kept for good.
 */
export const deliveryDoorPrompts = pgTable(
  'delivery_door_prompts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    deliveryId: uuid('delivery_id')
      .notNull()
      .references(() => deliveries.id, { onDelete: 'restrict' }),
    orderId: text('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'restrict' }),
    riderId: uuid('rider_id')
      .notNull()
      .references(() => deliveryRiders.id, { onDelete: 'restrict' }),
    attemptId: uuid('attempt_id')
      .notNull()
      .references(() => paymentAttempts.id, { onDelete: 'restrict' }),
    /** The last three digits of the number the prompt went to; the whole number is on the payment attempt. */
    phoneEnding: text('phone_ending').notNull(),
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('delivery_door_prompts_attempt_uidx').on(t.attemptId), index('delivery_door_prompts_delivery_idx').on(t.deliveryId, t.createdAt), check('delivery_door_prompts_amount_chk', sql`${t.amount} > 0`)],
);

/**
 * An M-Pesa prompt sent from the till for a counter sale that is still unpaid. The sale exists first; the prompt is for one part (or all) of
 * it. `consumed_at` is set when the sale is finished with this payment, so one payment can settle one sale only.
 */
export const counterPrompts = pgTable(
  'counter_prompts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    orderId: text('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'restrict' }),
    attemptId: uuid('attempt_id')
      .notNull()
      .references(() => paymentAttempts.id, { onDelete: 'restrict' }),
    methodId: uuid('method_id')
      .notNull()
      .references(() => paymentMethods.id, { onDelete: 'restrict' }),
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    /** The last three digits of the number the prompt went to; the whole number is on the payment attempt. */
    phoneEnding: text('phone_ending').notNull(),
    /** The M-Pesa receipt number, written when the platform confirms the payment. */
    receipt: text('receipt'),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    consumedAt: timestamp('consumed_at', { withTimezone: true }),
  },
  (t) => [uniqueIndex('counter_prompts_attempt_uidx').on(t.attemptId), index('counter_prompts_order_idx').on(t.orderId, t.createdAt), check('counter_prompts_amount_chk', sql`${t.amount} > 0`)],
);

/**
 * What a staff member owes the business, grouped as Business Central groups customers: a posting group names the one control account
 * their debts post to, and each staff member belongs to a group. The ledger below keeps who owes what; the general ledger sees only the
 * control account's total.
 */
export type PostingGroupKind = 'customer' | 'vendor' | 'item' | 'staff' | 'bank_account' | 'payment_method';

/**
 * Who is in which posting group, with the date it takes effect. A change is a new row, never an edit; the row takes effect on its date (at once when
 * the date is today) and the group the person, vendor, customer or item posts to is changed then. What was posted before keeps the accounts it posted to.
 * The key is the group's code for a customer (customers name their group by code) and its id for the other kinds.
 */
export const postingGroupAssignments = pgTable(
  'posting_group_assignments',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id').notNull().references(() => companySettings.id, { onDelete: 'cascade' }),
    kind: text('kind').$type<PostingGroupKind>().notNull(),
    entityId: text('entity_id').notNull(),
    /** Empty: back to the kind's default group. */
    groupKey: text('group_key'),
    effectiveFrom: date('effective_from', { mode: 'string' }).notNull(),
    /** When the change was carried into the group the postings read. Empty while it waits for its date. */
    appliedAt: timestamp('applied_at', { withTimezone: true }),
    reason: text('reason'),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('posting_group_assignments_date_uidx').on(t.companyId, t.kind, t.entityId, t.effectiveFrom),
    index('posting_group_assignments_due_idx').on(t.companyId, t.effectiveFrom).where(sql`${t.appliedAt} IS NULL`),
    index('posting_group_assignments_entity_idx').on(t.companyId, t.kind, t.entityId, t.effectiveFrom),
    check('posting_group_assignments_kind_chk', sql`${t.kind} IN ('customer','vendor','item','staff','bank_account','payment_method')`),
  ],
);

export const staffPostingGroups = pgTable(
  'staff_posting_groups',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    code: text('code').notNull(),
    name: text('name').notNull(),
    /** The control account staff debts post to. Only the staff ledger may post to it. */
    debtorsAccountId: uuid('debtors_account_id')
      .notNull()
      .references(() => glAccounts.id, { onDelete: 'restrict' }),
    /** The group a staff member is in when none was chosen for them. One per company. */
    isDefault: boolean('is_default').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('staff_posting_groups_code_uidx').on(t.companyId, t.code),
    uniqueIndex('staff_posting_groups_default_uidx').on(t.companyId).where(sql`${t.isDefault}`),
  ],
);

/** The group a staff member belongs to. A person with no row is in the company's default group. */
export const staffAccounts = pgTable(
  'staff_accounts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    postingGroupId: uuid('posting_group_id')
      .notNull()
      .references(() => staffPostingGroups.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('staff_accounts_user_uidx').on(t.companyId, t.userId)],
);

export type StaffEntryKind = 'unverified_mpesa' | 'repayment' | 'adjustment';

/** What a staff member owes: debts are positive and repayments negative. Kept for good; a mistake is answered by another entry. */
export const staffLedgerEntries = pgTable(
  'staff_ledger_entries',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    /** The group they were in when this was posted, kept so a later move between groups does not change what was posted. */
    postingGroupId: uuid('posting_group_id')
      .notNull()
      .references(() => staffPostingGroups.id, { onDelete: 'restrict' }),
    kind: text('kind').$type<StaffEntryKind>().notNull(),
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    description: text('description').notNull(),
    postingDate: date('posting_date', { mode: 'string' }).notNull(),
    sourceType: text('source_type'),
    sourceId: text('source_id'),
    registerId: uuid('register_id'),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('staff_ledger_user_idx').on(t.companyId, t.userId, t.createdAt),
    uniqueIndex('staff_ledger_source_uidx').on(t.kind, t.sourceType, t.sourceId),
    check('staff_ledger_amount_check', sql`${t.amount} <> 0`),
  ],
);

export type UnverifiedMpesaState = 'open' | 'verified' | 'debited';
export type UnverifiedMpesaRow = typeof unverifiedMpesaPayments.$inferSelect;

/**
 * An M-Pesa payment a cashier closed a sale with, on a code nothing could confirm. The sale stands; the shift cannot close while any of
 * these is open. It is settled by the till's bank statement: found there and confirmed against the till's payments received or Safaricom,
 * it is verified; otherwise its value is charged to the cashier through their staff posting group.
 */
export const unverifiedMpesaPayments = pgTable(
  'unverified_mpesa_payments',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    /** The sale the payment was taken for; empty for money collected against a customer's account. */
    orderId: text('order_id').references(() => orders.id, { onDelete: 'restrict' }),
    /** The customer receipt a collection made; empty for a sale. */
    receiptId: uuid('receipt_id').references(() => customerReceipts.id, { onDelete: 'restrict' }),
    /** The till shift it was taken in, when it was taken at a till; a collection in M-Pesa has none. */
    shiftId: uuid('shift_id').references(() => shifts.id, { onDelete: 'restrict' }),
    /** The van day it was taken on, which cannot be closed while this is open. */
    dayId: uuid('day_id').references(() => vanDays.id, { onDelete: 'restrict' }),
    /** How it came to be unverified: closed on the cashier's say-so with the permission, or written with no signal and not confirmable when it was brought in. */
    origin: text('origin').$type<'override' | 'offline'>().notNull().default('override'),
    methodId: uuid('method_id')
      .notNull()
      .references(() => paymentMethods.id, { onDelete: 'restrict' }),
    providerId: uuid('provider_id')
      .notNull()
      .references(() => paymentProviderConfigs.id, { onDelete: 'restrict' }),
    /** The bank account the till's M-Pesa payments land in: the statement to look in. */
    bankAccountId: uuid('bank_account_id')
      .notNull()
      .references(() => bankAccounts.id, { onDelete: 'restrict' }),
    shortcode: text('shortcode').notNull(),
    code: text('code').notNull(),
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    closedBy: uuid('closed_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    closedAt: timestamp('closed_at', { withTimezone: true }).notNull().defaultNow(),
    state: text('state').$type<UnverifiedMpesaState>().notNull().default('open'),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    /** What settled it: the statement line, the payment received or Safaricom's answer, or why it was charged. */
    evidence: jsonb('evidence').$type<Record<string, unknown>>().notNull().default({}),
    staffEntryId: uuid('staff_entry_id'),
  },
  (t) => [
    // Not unique: two sales may claim one code (one written with no signal), and the statement gives it to the earlier; the other is charged.
    index('unverified_mpesa_code_idx').on(t.companyId, t.code),
    index('unverified_mpesa_shift_idx').on(t.shiftId, t.state),
    index('unverified_mpesa_day_idx').on(t.dayId, t.state),
    check('unverified_mpesa_target_check', sql`${t.orderId} IS NOT NULL OR ${t.receiptId} IS NOT NULL`),
    index('unverified_mpesa_open_idx').on(t.bankAccountId, t.state),
    check('unverified_mpesa_amount_check', sql`${t.amount} > 0`),
  ],
);

/**
 * A rider handing in the cash they hold: counted by one person in front of a witness, against what the rider is expected to hold.
 * A difference within the company's limit posts at once; a bigger one waits for a second person, and nothing is posted or taken out of
 * custody until then. Posted, it moves the cash from the account riders' cash is held in to the till or bank, and writes any difference
 * to the difference account. Kept for good: a trigger refuses changes to a posted or rejected hand-in.
 */
export const cashHandIns = pgTable(
  'cash_hand_ins',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    number: text('number').notNull(),
    riderId: uuid('rider_id')
      .notNull()
      .references(() => deliveryRiders.id, { onDelete: 'restrict' }),
    status: text('status').$type<'pending_approval' | 'posted' | 'rejected'>().notNull(),
    /** What the rider was expected to hold when it was counted, what was counted, and the difference (counted less held). */
    expectedAmount: numeric('expected_amount', { precision: 14, scale: 2 }).notNull(),
    countedAmount: numeric('counted_amount', { precision: 14, scale: 2 }).notNull(),
    difference: numeric('difference', { precision: 14, scale: 2 }).notNull(),
    currency: text('currency').notNull(),
    /** The account riders' cash was held in, and the till or bank account the cash went into. */
    custodyBankAccountId: uuid('custody_bank_account_id')
      .notNull()
      .references(() => bankAccounts.id, { onDelete: 'restrict' }),
    toBankAccountId: uuid('to_bank_account_id')
      .notNull()
      .references(() => bankAccounts.id, { onDelete: 'restrict' }),
    varianceGlAccountId: uuid('variance_gl_account_id').references(() => glAccounts.id, { onDelete: 'restrict' }),
    witnessUserId: text('witness_user_id').notNull(),
    witnessName: text('witness_name').notNull(),
    note: text('note'),
    countedBy: text('counted_by').notNull(),
    approvedBy: text('approved_by'),
    decisionReason: text('decision_reason'),
    registerId: uuid('register_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('cash_hand_ins_number_uidx').on(t.companyId, t.number),
    index('cash_hand_ins_rider_idx').on(t.riderId, t.createdAt),
    index('cash_hand_ins_status_idx').on(t.companyId, t.status, t.createdAt),
    // At most one waiting hand-in per rider, so two cannot both be counted against the same cash.
    uniqueIndex('cash_hand_ins_one_pending_uidx').on(t.riderId).where(sql`${t.status} = 'pending_approval'`),
    check('cash_hand_ins_status_chk', sql`${t.status} IN ('pending_approval','posted','rejected')`),
    check('cash_hand_ins_amounts_chk', sql`${t.expectedAmount} > 0 AND ${t.countedAmount} >= 0 AND ${t.difference} = ${t.countedAmount} - ${t.expectedAmount}`),
    check('cash_hand_ins_accounts_chk', sql`${t.custodyBankAccountId} <> ${t.toBankAccountId}`),
    check('cash_hand_ins_variance_chk', sql`${t.difference} = 0 OR (${t.varianceGlAccountId} IS NOT NULL AND ${t.note} IS NOT NULL)`),
    check('cash_hand_ins_decided_chk', sql`(${t.status} = 'pending_approval') = (${t.decidedAt} IS NULL)`),
  ],
);
export type CashHandInRow = typeof cashHandIns.$inferSelect;

/** Which kinds of rider a company uses: its own staff signing in to the rider app, riders with an account of their own, or both. */
export const deliveryRiderSettings = pgTable(
  'delivery_rider_settings',
  {
    companyId: uuid('company_id')
      .primaryKey()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    allowStaff: boolean('allow_staff').notNull().default(true),
    allowSeparate: boolean('allow_separate').notNull().default(false),
    /** What a rider must show to mark a delivery delivered: nothing, the customer's code, a photo, or either. */
    proof: text('proof').$type<'none' | 'code' | 'photo' | 'code_or_photo'>().notNull().default('none'),
    version: integer('version').notNull().default(1),
    updatedBy: text('updated_by'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('delivery_rider_settings_one_chk', sql`${t.allowStaff} OR ${t.allowSeparate}`),
    check('delivery_rider_settings_proof_chk', sql`${t.proof} IN ('none','code','photo','code_or_photo')`),
  ],
);

/**
 * A person who carries deliveries. `kind` says what kind of account they sign in with: a staff member's own (`staff`) or an account
 * made only for riding (`separate`, which can never open the back office). The rider app lets someone in by this row, not by a
 * back-office permission, because a separate account is not staff. One row per person; leaving ends it, and it can be resumed.
 */
export const deliveryRiders = pgTable(
  'delivery_riders',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    kind: text('kind').$type<'staff' | 'separate'>().notNull(),
    /** The name the rider goes by on runs and lists, kept here so those never need the account. */
    name: text('name').notNull(),
    phone: text('phone'),
    vehicle: text('vehicle'),
    /** The rider's usual vehicle from the register: a run planned for them with no vehicle of its own goes in this one. */
    vehicleId: uuid('vehicle_id').references(() => deliveryVehicles.id, { onDelete: 'restrict' }),
    branchId: uuid('branch_id').references(() => branches.id, { onDelete: 'set null' }),
    status: text('status').$type<'active' | 'paused' | 'ended'>().notNull().default('active'),
    statusReason: text('status_reason'),
    statusChangedAt: timestamp('status_changed_at', { withTimezone: true }).notNull().defaultNow(),
    version: integer('version').notNull().default(1),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('delivery_riders_company_user_uidx').on(t.companyId, t.userId),
    index('delivery_riders_status_idx').on(t.companyId, t.status, t.kind),
    check('delivery_riders_name_chk', sql`btrim(${t.name}) <> ''`),
    check('delivery_riders_kind_chk', sql`${t.kind} IN ('staff','separate')`),
    check('delivery_riders_status_chk', sql`${t.status} IN ('active','paused','ended')`),
    check('delivery_riders_reason_chk', sql`(${t.status} = 'active') OR (${t.statusReason} IS NOT NULL)`),
  ],
);
export type DeliveryRiderRow = typeof deliveryRiders.$inferSelect;

/**
 * The customer's own link to follow an order, by a token nobody can guess. The token is kept sealed (so the link can be sent again)
 * and as a keyed hash (so it is found without opening anything). One per order; it can be switched off.
 */
export const orderTrackingLinks = pgTable(
  'order_tracking_links',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    orderId: text('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'restrict' }),
    tokenSealed: jsonb('token_sealed').$type<EncryptedCredentialsBlob>().notNull(),
    tokenHash: text('token_hash').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    views: integer('views').notNull().default(0),
    lastViewedAt: timestamp('last_viewed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('order_tracking_links_order_uidx').on(t.orderId), uniqueIndex('order_tracking_links_hash_uidx').on(t.tokenHash), check('order_tracking_links_views_chk', sql`${t.views} >= 0`)],
);
export type OrderTrackingLinkRow = typeof orderTrackingLinks.$inferSelect;

/** A message to a customer about their delivery, queued in the same transaction as the step that caused it and sent after. One for each thing that happened. */
export const deliveryMessages = pgTable(
  'delivery_messages',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    orderId: text('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'restrict' }),
    deliveryId: uuid('delivery_id').references(() => deliveries.id, { onDelete: 'restrict' }),
    kind: text('kind').notNull(),
    channel: text('channel').notNull().default('email'),
    recipient: text('recipient'),
    messageKey: text('message_key').notNull(),
    status: text('status').$type<'queued' | 'sent' | 'failed' | 'skipped'>().notNull().default('queued'),
    attempts: integer('attempts').notNull().default(0),
    lastError: text('last_error'),
    nextTryAt: timestamp('next_try_at', { withTimezone: true }).notNull().defaultNow(),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('delivery_messages_key_uidx').on(t.companyId, t.messageKey),
    index('delivery_messages_due_idx').on(t.status, t.nextTryAt),
    index('delivery_messages_delivery_idx').on(t.deliveryId, t.createdAt),
    /** A visit's messages are found by its order (they have no delivery). */
    index('delivery_messages_order_idx').on(t.orderId, t.createdAt),
    check('delivery_messages_status_chk', sql`${t.status} IN ('queued','sent','failed','skipped')`),
    check('delivery_messages_attempts_chk', sql`${t.attempts} >= 0`),
  ],
);
export type DeliveryMessageRow = typeof deliveryMessages.$inferSelect;

/** What a courier company has told us about a delivery sent with them. One per delivery; the courier's own news is typed in until an adapter brings it. */
/** A courier the company sends parcels with, and how we talk to it. The key and the webhook secret are kept sealed and are never read back to a screen. */
export const courierAccounts = pgTable(
  'courier_accounts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    adapter: text('adapter').$type<'manual' | 'http_json'>().notNull().default('manual'),
    /** Everything about the connection that is not a secret: the address, the paths, the mapping of its answers. */
    settings: jsonb('settings').$type<Record<string, unknown>>().notNull().default({}),
    secretsSealed: jsonb('secrets_sealed').$type<EncryptedCredentialsBlob>(),
    /** The unguessable part of the address the courier pushes its news to. */
    webhookKey: text('webhook_key').notNull(),
    isActive: boolean('is_active').notNull().default(true),
    /** What the last test parcel did, kept so the card can say it: when, whether the courier booked it, whether it was cancelled again, and the words. Not a setting: it does not change the version. All empty until a test is sent. */
    lastTestAt: timestamp('last_test_at', { withTimezone: true }),
    lastTestBooked: boolean('last_test_booked'),
    lastTestCancelled: boolean('last_test_cancelled'),
    lastTestMessage: text('last_test_message'),
    version: integer('version').notNull().default(1),
    createdBy: text('created_by').notNull(),
    updatedBy: text('updated_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('courier_accounts_name_uidx').on(t.companyId, sql`lower(${t.name})`),
    uniqueIndex('courier_accounts_webhook_uidx').on(t.webhookKey),
    check('courier_accounts_adapter_chk', sql`${t.adapter} IN ('manual','http_json')`),
    check('courier_accounts_last_test_chk', sql`(${t.lastTestAt} is null and ${t.lastTestBooked} is null and ${t.lastTestCancelled} is null and ${t.lastTestMessage} is null) or (${t.lastTestAt} is not null and ${t.lastTestBooked} is not null and ${t.lastTestCancelled} is not null and ${t.lastTestMessage} is not null and char_length(${t.lastTestMessage}) <= 500 and (${t.lastTestBooked} or not ${t.lastTestCancelled}))`),
  ],
);
export type CourierAccountRow = typeof courierAccounts.$inferSelect;

export const deliveryShipments = pgTable(
  'delivery_shipments',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    deliveryId: uuid('delivery_id')
      .notNull()
      .references(() => deliveries.id, { onDelete: 'restrict' }),
    adapter: text('adapter').notNull().default('manual'),
    courierName: text('courier_name').notNull(),
    trackingNumber: text('tracking_number'),
    status: text('status').$type<'booked' | 'in_transit' | 'delivered' | 'exception'>().notNull().default('in_transit'),
    lastNote: text('last_note'),
    lastUpdateAt: timestamp('last_update_at', { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    /** The courier's own connection used for this parcel, if it has one; a parcel with none is followed by hand. */
    accountId: uuid('account_id').references(() => courierAccounts.id, { onDelete: 'restrict' }),
    labelUrl: text('label_url'),
    trackingUrl: text('tracking_url'),
    podUrl: text('pod_url'),
    podName: text('pod_name'),
    /** What the background worker owes this parcel: booking it, cancelling it, or nothing. */
    syncState: text('sync_state').$type<'idle' | 'book_pending' | 'book_failed' | 'cancel_pending' | 'cancel_failed' | 'cancelled'>().notNull().default('idle'),
    syncTries: integer('sync_tries').notNull().default(0),
    /** When the worker next looks at this parcel: to try a booking again, or to ask the courier for news. */
    syncNextAt: timestamp('sync_next_at', { withTimezone: true }),
    syncError: text('sync_error'),
  },
  (t) => [
    uniqueIndex('delivery_shipments_delivery_uidx').on(t.deliveryId),
    index('delivery_shipments_company_idx').on(t.companyId, t.status),
    index('delivery_shipments_sync_idx').on(t.syncNextAt).where(sql`${t.accountId} IS NOT NULL AND ${t.syncNextAt} IS NOT NULL`),
    index('delivery_shipments_tracking_idx').on(t.accountId, t.trackingNumber).where(sql`${t.accountId} IS NOT NULL`),
    check('delivery_shipments_status_chk', sql`${t.status} IN ('booked','in_transit','delivered','exception')`),
    check('delivery_shipments_sync_chk', sql`${t.syncState} IN ('idle','book_pending','book_failed','cancel_pending','cancel_failed','cancelled')`),
  ],
);
export type DeliveryShipmentRow = typeof deliveryShipments.$inferSelect;

/** Every piece of news a courier gave us, as it came (pushed or asked for). The same piece sent twice is kept once. Kept for good. */
export const courierEvents = pgTable(
  'courier_events',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    shipmentId: uuid('shipment_id')
      .notNull()
      .references(() => deliveryShipments.id, { onDelete: 'restrict' }),
    source: text('source').$type<'webhook' | 'poll'>().notNull(),
    dedupKey: text('dedup_key').notNull(),
    state: text('state').notNull(),
    note: text('note'),
    /** The courier's own time for it, beside ours; never used to order anything. */
    courierAt: timestamp('courier_at', { withTimezone: true }),
    receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('courier_events_once_uidx').on(t.shipmentId, t.dedupKey),
    check('courier_events_source_chk', sql`${t.source} IN ('webhook','poll')`),
  ],
);

/** What a delivery carries, product by product: planned, then picked (possibly short), then delivered. */
export const deliveryLines = pgTable(
  'delivery_lines',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    deliveryId: uuid('delivery_id')
      .notNull()
      .references(() => deliveries.id, { onDelete: 'cascade' }),
    productId: text('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'restrict' }),
    quantity: numeric('quantity', { precision: 16, scale: 3 }).notNull(),
    /** Null until it is counted. A short pick leaves the difference open on the order. */
    picked: numeric('picked', { precision: 16, scale: 3 }),
    delivered: numeric('delivered', { precision: 16, scale: 3 }).notNull().default('0'),
    /** How much of this line has left the shelf, when the shop issues stock as deliveries go out or arrive. Never more than was picked. */
    issued: numeric('issued', { precision: 16, scale: 3 }).notNull().default('0'),
  },
  (t) => [
    check('delivery_lines_issued_chk', sql`${t.issued} >= 0 AND ${t.issued} <= COALESCE(${t.picked}, ${t.quantity})`),
    uniqueIndex('delivery_lines_delivery_product_uidx').on(t.deliveryId, t.productId),
    index('delivery_lines_product_idx').on(t.productId),
    check('delivery_lines_quantity_chk', sql`${t.quantity} > 0`),
    check('delivery_lines_picked_chk', sql`${t.picked} IS NULL OR (${t.picked} >= 0 AND ${t.picked} <= ${t.quantity})`),
    check('delivery_lines_delivered_chk', sql`${t.delivered} >= 0 AND ${t.delivered} <= COALESCE(${t.picked}, ${t.quantity})`),
  ],
);

/** What happened to a delivery, in order, with who and why. Never changed or removed: a correction is a new event. */
export const deliveryEvents = pgTable(
  'delivery_events',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    deliveryId: uuid('delivery_id')
      .notNull()
      .references(() => deliveries.id, { onDelete: 'restrict' }),
    /** 1, 2, 3 ... per delivery, assigned under the delivery's row lock. */
    sequence: integer('sequence').notNull(),
    action: text('action').notNull(),
    fromStatus: text('from_status'),
    toStatus: text('to_status'),
    actorType: text('actor_type').notNull(),
    actorId: text('actor_id'),
    reasonCode: text('reason_code'),
    note: text('note'),
    detail: jsonb('detail').$type<Record<string, unknown>>().notNull().default({}),
    /** The server's clock, never a phone's. */
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('delivery_events_delivery_seq_uidx').on(t.deliveryId, t.sequence),
    check('delivery_events_sequence_chk', sql`${t.sequence} >= 1`),
  ],
);

export type DeliveryRow = typeof deliveries.$inferSelect;
export type DeliveryLineRow = typeof deliveryLines.$inferSelect;
export type DeliveryEventRow = typeof deliveryEvents.$inferSelect;

/** What a return receipt did to stock. A correction undoes these and does the new thing. */
export interface ReturnEffects {
  movements?: { type: string; locationId: string; quantity: number }[];
  holds?: string[];
  journalBack?: number;
}

/** What came back with a returned delivery, product by product, and what was done with it. Kept: a receipt is never changed; a correction is a new revision. */
export const deliveryReturns = pgTable(
  'delivery_returns',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    deliveryId: uuid('delivery_id')
      .notNull()
      .references(() => deliveries.id, { onDelete: 'restrict' }),
    productId: text('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'restrict' }),
    quantity: numeric('quantity', { precision: 16, scale: 3 }).notNull(),
    /** The same words the finance returns use: return_to_stock, quarantine, scrap; and keep, for goods that stay with the order. */
    disposition: text('disposition').notNull(),
    /** Where it was counted back, or written off from; null when nothing moved. */
    locationId: uuid('location_id').references(() => stockLocations.id, { onDelete: 'restrict' }),
    note: text('note'),
    receivedBy: text('received_by').notNull(),
    receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
    /** 1 for the receipt; each correction is a new row with the next number, and the highest is the one in force. */
    revision: integer('revision').notNull().default(1),
    correctionReason: text('correction_reason'),
    /** What this receipt did to stock, so that a correction can undo exactly that: the movements, the holds made again and the journal. */
    effects: jsonb('effects').$type<ReturnEffects>().notNull().default(sql`'{}'::jsonb`),
  },
  (t) => [
    uniqueIndex('delivery_returns_delivery_product_rev_uidx').on(t.deliveryId, t.productId, t.revision),
    check('delivery_returns_revision_chk', sql`${t.revision} >= 1 AND (${t.revision} = 1 OR ${t.correctionReason} IS NOT NULL)`),
    index('delivery_returns_company_idx').on(t.companyId, t.receivedAt),
    check('delivery_returns_quantity_chk', sql`${t.quantity} >= 0`),
    check('delivery_returns_disposition_chk', sql`${t.disposition} IN ('return_to_stock','quarantine','scrap','keep')`),
  ],
);
export type DeliveryReturnRow = typeof deliveryReturns.$inferSelect;

/**
 * The map service a company has chosen, and its settings (addresses of servers, a contact email). Nothing secret is kept here: a
 * provider that needs a key will keep it sealed with the other credentials. One row for each company; changes are version-checked
 * and written to the decision log.
 */
export const geoSettings = pgTable(
  'geo_settings',
  {
    companyId: uuid('company_id')
      .primaryKey()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    driver: text('driver').notNull(),
    config: jsonb('config').$type<Record<string, unknown>>().notNull().default({}),
    version: integer('version').notNull().default(1),
    updatedBy: text('updated_by').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('geo_settings_driver_chk', sql`${t.driver} IN ('builtin','osm','google','mapbox')`),
  ],
);

/**
 * What the map service was asked and how it answered, added up by the hour: how many calls, how many failed or fell back to the
 * built-in estimate, and how long they took. This is the evidence for choosing between services, and it grows by one row for each
 * provider, kind of call and hour, never for each call.
 */
export const geoUsage = pgTable(
  'geo_usage',
  {
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    provider: text('provider').notNull(),
    op: text('op').notNull(),
    bucket: timestamp('bucket', { withTimezone: true }).notNull(),
    calls: integer('calls').notNull().default(0),
    failures: integer('failures').notNull().default(0),
    fallbacks: integer('fallbacks').notNull().default(0),
    totalMs: bigint('total_ms', { mode: 'number' }).notNull().default(0),
    maxMs: integer('max_ms').notNull().default(0),
    under500: integer('under_500').notNull().default(0),
    under1000: integer('under_1000').notNull().default(0),
    under2500: integer('under_2500').notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.companyId, t.provider, t.op, t.bucket] }),
    index('geo_usage_company_bucket_idx').on(t.companyId, t.bucket),
    check('geo_usage_op_chk', sql`${t.op} IN ('search','resolve','reverse','distance')`),
  ],
);

/**
 * How delivery is billed when an order is invoiced and signed for KRA: as a line of the same invoice as the products, or on an
 * invoice of its own. The delivery service is a registered item (a service) so KRA can be sent a line for it. One row for each
 * company; changes are version-checked and logged.
 */
export const deliveryBillingSettings = pgTable(
  'delivery_billing_settings',
  {
    companyId: uuid('company_id')
      .primaryKey()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    mode: text('mode').$type<'with_goods' | 'separate'>().notNull().default('with_goods'),
    /** The product that stands for the delivery service on invoices and at KRA. */
    serviceProductId: text('service_product_id').references(() => products.id, { onDelete: 'restrict' }),
    version: integer('version').notNull().default(1),
    updatedBy: text('updated_by').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [check('delivery_billing_mode_chk', sql`${t.mode} IN ('with_goods','separate')`)],
);

/**
 * Per-branch payment provider configuration. Credentials are encrypted JSON blobs —
 * never read provider secrets from process.env.
 */
export const paymentProviderConfigs = pgTable(
  'payment_provider_configs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    /**
     * Only for the older way of working: before payment methods are set up for a branch, the
     * storefront still finds the provider that was configured for it. A provider belongs to the
     * company; the branch is chosen on each payment method.
     */
    branchId: uuid('branch_id').references(() => branches.id, { onDelete: 'set null' }),
    providerCode: text('provider_code').$type<StoredProviderCode>().notNull(),
    /** The built-in "Manual" provider: no outside service, cannot be deleted. */
    isSystem: boolean('is_system').notNull().default(false),
    displayName: text('display_name').notNull(),
    isEnabled: boolean('is_enabled').notNull().default(false),
    environment: text('environment')
      .$type<PaymentProviderEnvironment>()
      .notNull()
      .default('staging'),
    /** Provider API base URL for this environment (stored in DB, not env). */
    apiBaseUrl: text('api_base_url').notNull(),
    credentialsEncrypted: jsonb('credentials_encrypted').$type<EncryptedCredentialsBlob | null>(),
    /** Non-secret provider settings (timeouts, till type flags, etc.). */
    settings: jsonb('settings').$type<Record<string, unknown>>().notNull().default({}),
    /** The last "Test connection" and what it said. */
    lastTestAt: timestamp('last_test_at', { withTimezone: true }),
    lastTestOk: boolean('last_test_ok'),
    lastTestMessage: text('last_test_message'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('payment_provider_configs_company_name_uidx').on(
      t.companyId,
      sql`lower(${t.displayName})`,
    ),
    index('payment_provider_configs_company_idx').on(t.companyId),
    index('payment_provider_configs_branch_idx').on(t.branchId),
  ],
);

/**
 * KRA tax-invoicing mode for the whole company. Used for every branch that does NOT
 * act independently. Kept in its own table so branch lookups can never touch it.
 */
export const companyKraConfigs = pgTable(
  'company_kra_configs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    mode: text('mode').$type<KraMode>().notNull(),
    isEnabled: boolean('is_enabled').notNull().default(false),
    environment: text('environment').$type<KraEnvironment>().notNull().default('sandbox'),
    /** eTIMS gateway base URL (stored in DB, not env). Unused for TIMS. */
    apiBaseUrl: text('api_base_url'),
    credentialsEncrypted: jsonb('credentials_encrypted').$type<EncryptedCredentialsBlob | null>(),
    /** Non-secret mode settings (TIMS: ZFPLabServer URL, connection, CU serial). */
    /** Explicit permission to sign invoices when this scope's mode is eTIMS. Off until chosen. */
    allowEtimsSigning: boolean('allow_etims_signing').notNull().default(false),
    /** Explicit permission to sign invoices when this scope's mode is TIMS. Off until chosen. */
    allowTimsSigning: boolean('allow_tims_signing').notNull().default(false),
    /**
     * Per-module signing switches. Company: a missing module is off. Branch: a missing module
     * is not set here and inherits the company's value.
     */
    moduleSigning: jsonb('module_signing').$type<ModuleSigning>().notNull().default({}),
    settings: jsonb('settings').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('company_kra_configs_company_uidx').on(t.companyId)],
);

/**
 * KRA tax-invoicing mode for one branch. Read ONLY when branches.acts_independently
 * is true; it never falls back to the company row.
 */
export const branchKraConfigs = pgTable(
  'branch_kra_configs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => branches.id, { onDelete: 'cascade' }),
    mode: text('mode').$type<KraMode>().notNull(),
    isEnabled: boolean('is_enabled').notNull().default(false),
    environment: text('environment').$type<KraEnvironment>().notNull().default('sandbox'),
    apiBaseUrl: text('api_base_url'),
    credentialsEncrypted: jsonb('credentials_encrypted').$type<EncryptedCredentialsBlob | null>(),
    /** Explicit permission to sign invoices when this scope's mode is eTIMS. Off until chosen. */
    allowEtimsSigning: boolean('allow_etims_signing').notNull().default(false),
    /** Explicit permission to sign invoices when this scope's mode is TIMS. Off until chosen. */
    allowTimsSigning: boolean('allow_tims_signing').notNull().default(false),
    /**
     * Per-module signing switches. Company: a missing module is off. Branch: a missing module
     * is not set here and inherits the company's value.
     */
    moduleSigning: jsonb('module_signing').$type<ModuleSigning>().notNull().default({}),
    settings: jsonb('settings').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('branch_kra_configs_branch_uidx').on(t.branchId)],
);

/** One row per invoice sent (or attempted) to KRA. trader_invoice_no makes retries idempotent. */
export const kraTransmissions = pgTable(
  'kra_transmissions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    orderId: text('order_id'),
    branchId: uuid('branch_id').references(() => branches.id, { onDelete: 'set null' }),
    /** Which config row was used — recorded for audit. */
    configSource: text('config_source').$type<KraConfigSource>().notNull(),
    mode: text('mode').$type<KraMode>().notNull(),
    traderInvoiceNo: text('trader_invoice_no').notNull(),
    status: text('status').$type<KraTransmissionStatus>().notNull().default('pending'),
    attempts: integer('attempts').notNull().default(0),
    request: jsonb('request').$type<Record<string, unknown>>().notNull(),
    response: jsonb('response').$type<Record<string, unknown> | null>(),
    errorCode: text('error_code'),
    errorMessage: text('error_message'),
    scuReceiptNo: text('scu_receipt_no'),
    verificationUrl: text('verification_url'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('kra_transmissions_trader_invoice_uidx').on(t.traderInvoiceNo),
    index('kra_transmissions_status_idx').on(t.status),
  ],
);

/**
 * A product registered with KRA eTIMS, in exactly one scope — the same split as the KRA
 * mode configuration:
 *  - scope 'company': branch_id is null. Used by every branch that does NOT act independently.
 *  - scope 'branch':  branch_id is set. Used only by that independently-acting branch.
 * The two never mix: an invoice reads the scope its branch resolves to, nothing else.
 */
export const etimsItems = pgTable(
  'etims_items',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    productId: text('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'restrict' }),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'restrict' }),
    /** Which configuration source owns this item. Column keeps its original name. */
    scope: text('config_source').$type<KraConfigSource>().notNull(),
    /** Null for company-scope items. */
    branchId: uuid('branch_id').references(() => branches.id, { onDelete: 'restrict' }),
    /** KRA-issued code. Null until KRA confirms it (pending, failed, unconfirmed). */
    kraItemCode: text('kra_item_code'),
    status: text('status').$type<EtimsItemStatus>().notNull().default('pending'),
    name: text('name').notNull(),
    orgCountryCode: text('org_country_code').notNull().default('KE'),
    unitPrice: numeric('unit_price', { precision: 14, scale: 2 }).notNull().default('0'),
    itemTypeCode: text('item_type_code').notNull(),
    taxCode: text('tax_code').notNull(),
    qtyUnitCode: text('qty_unit_code').notNull(),
    pkgUnitCode: text('pkg_unit_code').notNull(),
    itemClassCode: text('item_class_code').notNull(),
    /** Last quantity we told KRA about. */
    stockQuantity: quantity('stock_quantity').notNull().default(0),
    errorCode: text('error_code'),
    errorMessage: text('error_message'),
    lastSyncedAt: timestamp('last_synced_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check(
      'etims_items_scope_branch_chk',
      sql`(${t.scope} = 'company' and ${t.branchId} is null) or (${t.scope} = 'branch' and ${t.branchId} is not null)`,
    ),
    // A deleted registration frees the product to be registered again in that scope.
    uniqueIndex('etims_items_company_product_uidx')
      .on(t.companyId, t.productId)
      .where(sql`${t.scope} = 'company' and ${t.status} <> 'deleted'`),
    uniqueIndex('etims_items_branch_product_uidx')
      .on(t.branchId, t.productId)
      .where(sql`${t.scope} = 'branch' and ${t.status} <> 'deleted'`),
    uniqueIndex('etims_items_company_code_uidx')
      .on(t.companyId, t.kraItemCode)
      .where(
        sql`${t.scope} = 'company' and ${t.kraItemCode} is not null and ${t.status} <> 'deleted'`,
      ),
    uniqueIndex('etims_items_branch_code_uidx')
      .on(t.branchId, t.kraItemCode)
      .where(
        sql`${t.scope} = 'branch' and ${t.kraItemCode} is not null and ${t.status} <> 'deleted'`,
      ),
    index('etims_items_branch_idx').on(t.branchId),
  ],
);

/**
 * Append-only log of what happened to a document on its way to KRA: the signing decision
 * (every gate, the value it read and where that value came from) and, when a signing was
 * attempted, its result. Reading a document's rows in order gives its whole flow, and
 * `payload` keeps the settings that were in force at the time even if they change later.
 */
export const kraSigningEvents = pgTable(
  'kra_signing_events',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id').references(() => branches.id, { onDelete: 'set null' }),
    /** Identifies the document across events, e.g. "order:ord_123:tax_invoice". */
    documentKey: text('document_key').notNull(),
    documentType: text('document_type').$type<LoggedDocumentType>().notNull(),
    /** The source record (e.g. the order id) and a human reference (e.g. the order number). */
    documentId: text('document_id').notNull(),
    documentRef: text('document_ref'),
    module: text('module').$type<SigningModule>().notNull(),
    eventType: text('event_type').$type<'decision' | 'transmission'>().notNull(),
    outcome: text('outcome').$type<SigningOutcome>().notNull(),
    reason: text('reason').$type<SigningReason>().notNull(),
    scope: text('scope').$type<KraConfigSource>(),
    mode: text('mode').$type<KraMode>(),
    /** Gate-by-gate trace for decisions; request/response summary for transmissions. */
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull().default({}),
    transmissionId: uuid('transmission_id').references(() => kraTransmissions.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('kra_signing_events_document_idx').on(t.documentKey, t.createdAt),
    index('kra_signing_events_created_idx').on(t.createdAt),
    index('kra_signing_events_outcome_idx').on(t.outcome),
  ],
);

/**
 * A credit note against one tax invoice, from any module. The signing columns mirror what the
 * signing service decided; nothing else writes `kra_status`.
 */
export const creditNotes = pgTable(
  'credit_notes',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    /** The branch the original invoice was issued from. */
    branchId: uuid('branch_id').references(() => branches.id, { onDelete: 'set null' }),
    module: text('module').$type<SigningModule>().notNull(),
    /** The record the credit note belongs to (e.g. the order) and a human reference for it. */
    sourceKind: text('source_kind').notNull(),
    sourceId: text('source_id').notNull(),
    sourceRef: text('source_ref').notNull(),
    creditNoteNo: text('credit_note_no').notNull(),
    /** Signing-log key of the tax invoice being credited, e.g. "order:ord_1:tax_invoice". */
    originalDocumentKey: text('original_document_key').notNull(),
    reasonCode: text('reason_code').notNull(),
    reasonNote: text('reason_note'),
    currency: text('currency').notNull(),
    totalAmount: numeric('total_amount', { precision: 14, scale: 2 }).notNull(),
    kraStatus: text('kra_status')
      .$type<KraDocumentStatus | 'pending'>()
      .notNull()
      .default('pending'),
    issuedBy: text('issued_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('credit_notes_no_uidx').on(t.creditNoteNo),
    index('credit_notes_original_idx').on(t.originalDocumentKey),
    index('credit_notes_source_idx').on(t.sourceKind, t.sourceId),
  ],
);

export const creditNoteLines = pgTable(
  'credit_note_lines',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    creditNoteId: uuid('credit_note_id')
      .notNull()
      .references(() => creditNotes.id, { onDelete: 'cascade' }),
    productId: text('product_id').notNull(),
    description: text('description').notNull(),
    quantity: quantity('quantity').notNull(),
    unitPrice: numeric('unit_price', { precision: 14, scale: 2 }).notNull(),
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    /**
     * The unit the goods were sold in (null when sold in the base unit, or in a mix of units): `quantity`
     * is always base units, as on the order line this came from.
     */
    unitId: uuid('unit_id').references(() => unitsOfMeasure.id, { onDelete: 'restrict' }),
    unitCode: text('unit_code'),
    /** Base units in one of that unit, as on the order when it was sold. */
    qtyPerUnit: numeric('qty_per_unit', { precision: 24, scale: 10 }),
    /** The quantity in that unit (2 crates), where `quantity` is what it comes to in base units. */
    enteredQuantity: quantity('entered_quantity'),
  },
  (t) => [
    index('credit_note_lines_cn_idx').on(t.creditNoteId),
    index('credit_note_lines_product_idx').on(t.productId),
    index('credit_note_lines_unit_idx').on(t.unitId),
  ],
);

/**
 * KERNEL — decision log. Append-only record of every decision and state change: who, what,
 * when, why (reason code + text), which policy version, and a snapshot of the inputs.
 * The migration adds a trigger that rejects UPDATE and DELETE.
 */
export const decisionLog = pgTable(
  'decision_log',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull().defaultNow(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    /** Ties together everything done for one user request, job or integration call. */
    correlationId: text('correlation_id').notNull(),
    /** The event or decision that directly caused this one, if any. */
    causationId: text('causation_id'),
    subjectType: text('subject_type').notNull(),
    subjectId: text('subject_id').notNull(),
    action: text('action').notNull(),
    actorType: text('actor_type').$type<'user' | 'system' | 'job' | 'integration'>().notNull(),
    actorId: text('actor_id'),
    reasonCode: text('reason_code'),
    reasonText: text('reason_text'),
    policyId: text('policy_id'),
    policyVersion: text('policy_version'),
    fromState: text('from_state'),
    toState: text('to_state'),
    inputs: jsonb('inputs').$type<Record<string, unknown>>().notNull().default({}),
    outcome: jsonb('outcome').$type<Record<string, unknown>>().notNull().default({}),
  },
  (t) => [
    index('decision_log_subject_idx').on(t.subjectType, t.subjectId, t.occurredAt),
    index('decision_log_correlation_idx').on(t.correlationId),
    index('decision_log_company_time_idx').on(t.companyId, t.occurredAt),
  ],
);

/** KERNEL — controlled catalogue of reasons (Business Central "Reason Code"). */
export const reasonCodes = pgTable(
  'reason_codes',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    code: text('code').notNull(),
    description: text('description').notNull(),
    /** Actions or document kinds it may be used for; empty means anywhere. */
    appliesTo: jsonb('applies_to').$type<string[]>().notNull().default([]),
    requiresComment: boolean('requires_comment').notNull().default(false),
    isSystem: boolean('is_system').notNull().default(false),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('reason_codes_company_code_uidx').on(t.companyId, t.code)],
);

/** KERNEL — number series (Business Central "No. Series"), see the blueprint §4.4. */
export const numberSeries = pgTable(
  'number_series',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    code: text('code').notNull(),
    description: text('description').notNull(),
    /** gap_free: counter locked inside the document's transaction. allow_gaps: blocks of numbers. */
    mode: text('mode').$type<'gap_free' | 'allow_gaps'>().notNull().default('gap_free'),
    /** Numbers may be typed in by hand (and are checked for uniqueness). */
    manualAllowed: boolean('manual_allowed').notNull().default(false),
    /** Documents are numbered automatically. When false, a number must be typed in. */
    defaultNumbers: boolean('default_numbers').notNull().default(true),
    /** Reject a document dated before the last one numbered (gap-free only). */
    dateOrder: boolean('date_order').notNull().default(false),
    /** allow_gaps: how many numbers an app instance takes per trip to the database. */
    blockSize: integer('block_size').notNull().default(50),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('number_series_company_code_uidx').on(t.companyId, t.code)],
);

export const numberSeriesLines = pgTable(
  'number_series_lines',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    seriesId: uuid('series_id')
      .notNull()
      .references(() => numberSeries.id, { onDelete: 'cascade' }),
    lineNo: integer('line_no').notNull(),
    /** Null: applies to every branch. A branch-scoped line wins over a general one. */
    branchId: uuid('branch_id').references(() => branches.id, { onDelete: 'restrict' }),
    startsOn: text('starts_on').notNull(),
    endsOn: text('ends_on'),
    /** Tokens: {YYYY} {YY} {MM} {BRANCH}. */
    prefix: text('prefix').notNull().default(''),
    suffix: text('suffix').notNull().default(''),
    digits: integer('digits').notNull().default(6),
    startNo: bigint('start_no', { mode: 'number' }).notNull().default(1),
    endNo: bigint('end_no', { mode: 'number' }),
    increment: integer('increment').notNull().default(1),
    warnAt: bigint('warn_at', { mode: 'number' }),
    /** never | yearly | monthly: when the counter restarts at start_no. */
    reset: text('reset').$type<'never' | 'yearly' | 'monthly'>().notNull().default('never'),
    isOpen: boolean('is_open').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('number_series_lines_series_no_uidx').on(t.seriesId, t.lineNo),
    index('number_series_lines_series_idx').on(t.seriesId),
  ],
);

/** One counter per (line, period): the row that is locked (gap-free) or reserved in blocks. */
export const numberSeriesCounters = pgTable(
  'number_series_counters',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    lineId: uuid('line_id')
      .notNull()
      .references(() => numberSeriesLines.id, { onDelete: 'cascade' }),
    /** '' for reset=never, 'YYYY' for yearly, 'YYYY-MM' for monthly. */
    periodKey: text('period_key').notNull().default(''),
    /** Last sequence number issued (or, for allow_gaps, the end of the last block reserved). */
    lastNo: bigint('last_no', { mode: 'number' }),
    lastDate: text('last_date'),
    warned: boolean('warned').notNull().default(false),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('number_series_counters_line_period_uidx').on(t.lineId, t.periodKey)],
);

/**
 * Every number ever issued. The unique (series, number) constraint is what makes a duplicate
 * number impossible, whatever else goes wrong. Append-only (trigger in the migration).
 */
export const numberSeriesAllocations = pgTable(
  'number_series_allocations',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    seriesId: uuid('series_id')
      .notNull()
      .references(() => numberSeries.id, { onDelete: 'restrict' }),
    lineId: uuid('line_id').references(() => numberSeriesLines.id, { onDelete: 'restrict' }),
    number: text('number').notNull(),
    sequence: bigint('sequence', { mode: 'number' }),
    periodKey: text('period_key').notNull().default(''),
    branchId: uuid('branch_id').references(() => branches.id, { onDelete: 'set null' }),
    documentKind: text('document_kind'),
    documentId: text('document_id'),
    source: text('source').$type<'auto' | 'manual'>().notNull().default('auto'),
    documentDate: text('document_date').notNull(),
    allocatedBy: text('allocated_by'),
    allocatedAt: timestamp('allocated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('number_series_alloc_number_uidx').on(t.seriesId, t.number),
    // One document gets one number: asking again returns the same one.
    uniqueIndex('number_series_alloc_document_uidx')
      .on(t.companyId, t.documentKind, t.documentId)
      .where(sql`${t.documentKind} is not null and ${t.documentId} is not null`),
    index('number_series_alloc_time_idx').on(t.seriesId, t.allocatedAt),
  ],
);

/** Which series numbers which document kind, with an optional per-branch override. */
export const numberSeriesBindings = pgTable(
  'number_series_bindings',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    documentKind: text('document_kind').notNull(),
    branchId: uuid('branch_id').references(() => branches.id, { onDelete: 'cascade' }),
    seriesId: uuid('series_id')
      .notNull()
      .references(() => numberSeries.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('number_series_bind_default_uidx')
      .on(t.companyId, t.documentKind)
      .where(sql`${t.branchId} is null`),
    uniqueIndex('number_series_bind_branch_uidx')
      .on(t.companyId, t.documentKind, t.branchId)
      .where(sql`${t.branchId} is not null`),
  ],
);

/** Alternatives a document may offer in place of its default series (BC "No. Series Relationship"). */
export const numberSeriesRelationships = pgTable(
  'number_series_relationships',
  {
    seriesId: uuid('series_id')
      .notNull()
      .references(() => numberSeries.id, { onDelete: 'cascade' }),
    relatedSeriesId: uuid('related_series_id')
      .notNull()
      .references(() => numberSeries.id, { onDelete: 'cascade' }),
  },
  (t) => [primaryKey({ columns: [t.seriesId, t.relatedSeriesId] })],
);

/** KERNEL — approvals. Switches: a module or trigger (optionally per branch) turned on or off. */
export const approvalSwitches = pgTable(
  'approval_switches',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    module: text('module').notNull(),
    /** Null = the whole module. */
    trigger: text('trigger'),
    /** Null = every branch. */
    branchId: uuid('branch_id').references(() => branches.id, { onDelete: 'cascade' }),
    enabled: boolean('enabled').notNull(),
    changedBy: text('changed_by'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('approval_switches_scope_uidx').on(
      t.companyId,
      t.module,
      sql`coalesce(${t.trigger}, '')`,
      sql`coalesce(${t.branchId}::text, '')`,
    ),
  ],
);

/** One configurable approval rule for a trigger. Its steps and conditions live in versions. */
export const approvalWorkflows = pgTable(
  'approval_workflows',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    code: text('code').notNull(),
    name: text('name').notNull(),
    description: text('description'),
    module: text('module').notNull(),
    trigger: text('trigger').notNull(),
    /** Null = every branch. */
    branchId: uuid('branch_id').references(() => branches.id, { onDelete: 'cascade' }),
    /** Lower runs first; only affects the order requests are created in. */
    priority: integer('priority').notNull().default(100),
    status: text('status')
      .$type<'draft' | 'enabled' | 'disabled' | 'retired'>()
      .notNull()
      .default('draft'),
    /** The work in progress, validated and frozen into a version when published. */
    draft: jsonb('draft').$type<Record<string, unknown>>().notNull().default({}),
    currentVersionId: uuid('current_version_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('approval_workflows_company_code_uidx').on(t.companyId, t.code),
    index('approval_workflows_trigger_idx').on(t.companyId, t.trigger, t.status),
  ],
);

/** Immutable once written: requests in flight keep the version they started under. */
/**
 * Whether a step the approvers decide is carried out for them when they agree (posted, approved or applied in the name of the last approver) or is left
 * with a person, per company and step. A step with no row follows the shipped default; a change is recorded with who and when.
 */
export const approvalStepCompletion = pgTable(
  'approval_step_completion',
  {
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    stepCode: text('step_code').notNull(),
    autoComplete: boolean('auto_complete').notNull(),
    updatedBy: text('updated_by'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.companyId, t.stepCode] })],
);

export const approvalWorkflowVersions = pgTable(
  'approval_workflow_versions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    workflowId: uuid('workflow_id')
      .notNull()
      .references(() => approvalWorkflows.id, { onDelete: 'cascade' }),
    version: integer('version').notNull(),
    definition: jsonb('definition').$type<Record<string, unknown>>().notNull(),
    publishedBy: text('published_by'),
    publishedAt: timestamp('published_at', { withTimezone: true }).notNull().defaultNow(),
    reason: text('reason'),
  },
  (t) => [uniqueIndex('approval_workflow_versions_uidx').on(t.workflowId, t.version)],
);

/** An approver: who is above them, who covers for them, and whether they can approve at all. */
export const approverProfiles = pgTable(
  'approver_profiles',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** The next link up the approval chain. */
    approverUserId: uuid('approver_user_id').references(() => users.id, { onDelete: 'set null' }),
    substituteUserId: uuid('substitute_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    substituteFrom: text('substitute_from'),
    substituteTo: text('substitute_to'),
    isActive: boolean('is_active').notNull().default(true),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('approver_profiles_user_uidx').on(t.companyId, t.userId)],
);

/** What an approver may approve, per kind of document, in the company's base currency. */
export const approverLimits = pgTable(
  'approver_limits',
  {
    profileId: uuid('profile_id')
      .notNull()
      .references(() => approverProfiles.id, { onDelete: 'cascade' }),
    documentKind: text('document_kind').notNull(),
    maxAmount: numeric('max_amount', { precision: 18, scale: 2 }),
    unlimited: boolean('unlimited').notNull().default(false),
  },
  (t) => [primaryKey({ columns: [t.profileId, t.documentKind] })],
);

export const approverGroups = pgTable(
  'approver_groups',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    code: text('code').notNull(),
    name: text('name').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('approver_groups_company_code_uidx').on(t.companyId, t.code)],
);

export const approverGroupMembers = pgTable(
  'approver_group_members',
  {
    groupId: uuid('group_id')
      .notNull()
      .references(() => approverGroups.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    sequence: integer('sequence').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.groupId, t.userId] }),
    index('approver_group_members_seq_idx').on(t.groupId, t.sequence),
  ],
);

/** One approval requirement for one document, under one workflow version. */
export const approvalRequests = pgTable(
  'approval_requests',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    /** Requests created by one submit; the document is released when all are approved. */
    submissionId: uuid('submission_id').notNull(),
    workflowId: uuid('workflow_id')
      .notNull()
      .references(() => approvalWorkflows.id, { onDelete: 'restrict' }),
    workflowVersionId: uuid('workflow_version_id')
      .notNull()
      .references(() => approvalWorkflowVersions.id, { onDelete: 'restrict' }),
    trigger: text('trigger').notNull(),
    documentKind: text('document_kind').notNull(),
    documentId: text('document_id').notNull(),
    branchId: uuid('branch_id').references(() => branches.id, { onDelete: 'set null' }),
    requestedBy: uuid('requested_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    /** In the company's base currency; what approver limits are compared with. */
    amount: numeric('amount', { precision: 18, scale: 2 }).notNull().default('0'),
    /** The document as it was submitted; also what the conditions were evaluated on. */
    snapshot: jsonb('snapshot').$type<Record<string, unknown>>().notNull(),
    documentHash: text('document_hash').notNull(),
    status: text('status')
      .$type<'pending' | 'approved' | 'rejected' | 'canceled' | 'superseded' | 'reopened'>()
      .notNull()
      .default('pending'),
    currentStep: integer('current_step').notNull(),
    previousRequestId: uuid('previous_request_id'),
    attempt: integer('attempt').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    closedAt: timestamp('closed_at', { withTimezone: true }),
  },
  (t) => [
    // One live request per document and workflow: the database, not the code, forbids duplicates.
    uniqueIndex('approval_requests_one_pending_uidx')
      .on(t.companyId, t.documentKind, t.documentId, t.workflowId)
      .where(sql`${t.status} = 'pending'`),
    index('approval_requests_document_idx').on(t.documentKind, t.documentId, t.createdAt),
    index('approval_requests_submission_idx').on(t.submissionId),
    // "My requests": one person's requests, newest first, a page at a time.
    index('approval_requests_requester_idx').on(t.companyId, t.requestedBy, t.createdAt),
  ],
);

/** One approver's turn at one step. Created only when the previous approver has approved. */
export const approvalEntries = pgTable(
  'approval_entries',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    requestId: uuid('request_id')
      .notNull()
      .references(() => approvalRequests.id, { onDelete: 'cascade' }),
    stepSequence: integer('step_sequence').notNull(),
    /** Position inside the step: group member order, or hops up an approver chain. */
    position: integer('position').notNull().default(0),
    approverUserId: uuid('approver_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    /** Set when a substitute covers for this person. */
    onBehalfOfUserId: uuid('on_behalf_of_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    status: text('status')
      .$type<'open' | 'approved' | 'rejected' | 'canceled'>()
      .notNull()
      .default('open'),
    comment: text('comment'),
    reasonCode: text('reason_code'),
    dueAt: timestamp('due_at', { withTimezone: true }),
    /** The entry this one took over from, when it was escalated or rerouted. */
    replacesEntryId: uuid('replaces_entry_id'),
    /** Set once the overdue sweep has dealt with this entry (escalated it, or found nobody above). */
    escalatedAt: timestamp('escalated_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    actedAt: timestamp('acted_at', { withTimezone: true }),
  },
  (t) => [
    // The approver's inbox.
    index('approval_entries_inbox_idx')
      .on(t.approverUserId, t.createdAt)
      .where(sql`${t.status} = 'open'`),
    index('approval_entries_request_idx').on(t.requestId, t.stepSequence, t.position),
    index('approval_entries_overdue_idx')
      .on(t.dueAt)
      .where(sql`${t.status} = 'open' and ${t.escalatedAt} is null`),
  ],
);

/**
 * An action (issue a credit note, change stock) waiting for approval. The action's inputs are kept
 * here so it can be carried out, in the approver's transaction, the moment the last approval is given.
 */
export const approvalParkedActions = pgTable(
  'approval_parked_actions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    /** The approval document kind this is parked under, e.g. credit_note. */
    documentKind: text('document_kind').notNull(),
    /** Which action, within that kind, e.g. order_credit_note or stock_write_off. */
    action: text('action').notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    /** One plain sentence for the approver: what will happen if they approve. */
    summary: text('summary').notNull(),
    requestedBy: uuid('requested_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    status: text('status')
      .$type<'parked' | 'applied' | 'rejected' | 'canceled'>()
      .notNull()
      .default('parked'),
    /** What carrying it out produced (a credit note id, a stock reference ...). */
    result: jsonb('result').$type<Record<string, unknown>>(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    closedAt: timestamp('closed_at', { withTimezone: true }),
  },
  (t) => [index('approval_parked_actions_kind_idx').on(t.documentKind, t.status, t.createdAt)],
);

export const paymentAttempts = pgTable(
  'payment_attempts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => branches.id, { onDelete: 'restrict' }),
    providerConfigId: uuid('provider_config_id')
      .notNull()
      .references(() => paymentProviderConfigs.id, { onDelete: 'restrict' }),
    providerCode: text('provider_code').$type<PaymentProviderCode>().notNull(),
    orderId: text('order_id').notNull(),
    orderNumber: text('order_number').notNull(),
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    currency: text('currency').notNull(),
    status: text('status').$type<PaymentAttemptStatus>().notNull().default('initiated'),
    /** Unique last path segment for provider callbacks (UUIDv7). */
    callbackToken: text('callback_token').notNull().unique(),
    callbackUrl: text('callback_url').notNull(),
    customerPhone: text('customer_phone'),
    customerEmail: text('customer_email'),
    providerReference: text('provider_reference'),
    externalReference: text('external_reference'),
    redirectUrl: text('redirect_url'),
    requestPayload: jsonb('request_payload').$type<Record<string, unknown>>().default({}),
    responsePayload: jsonb('response_payload').$type<Record<string, unknown>>().default({}),
    errorMessage: text('error_message'),
    /** `customer_claim`: the shopper says they already paid and gave the provider's code; there was no prompt from us. */
    source: text('source').$type<'checkout' | 'customer_claim'>().notNull().default('checkout'),
    /** The provider's own transaction code the shopper gave, written as the provider writes it. Only on a claim. */
    claimedReceipt: text('claimed_receipt'),
    paidAt: timestamp('paid_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('payment_attempts_order_idx').on(t.orderId),
    check('payment_attempts_source_chk', sql`${t.source} IN ('checkout', 'customer_claim')`),
    check('payment_attempts_claim_chk', sql`(${t.source} = 'customer_claim') = (${t.claimedReceipt} IS NOT NULL)`),
    // A provider's transaction code is unique across that provider, so it is claimed once while the claim is alive; a refused or failed
    // claim can be tried again with a corrected code.
    uniqueIndex('payment_attempts_claim_once_idx')
      .on(t.providerCode, t.claimedReceipt)
      .where(sql`${t.source} = 'customer_claim' AND ${t.status} NOT IN ('failed', 'cancelled')`),
    index('payment_attempts_callback_token_idx').on(t.callbackToken),
    index('payment_attempts_branch_idx').on(t.branchId),
    index('payment_attempts_settled_idx')
      .on(t.paidAt)
      .where(sql`${t.status} = 'successful'`),
  ],
);

export const paymentCallbackEvents = pgTable(
  'payment_callback_events',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    paymentAttemptId: uuid('payment_attempt_id').references(() => paymentAttempts.id, {
      onDelete: 'set null',
    }),
    callbackToken: text('callback_token').notNull(),
    providerCode: text('provider_code').$type<PaymentProviderCode>().notNull(),
    httpMethod: text('http_method').notNull().default('POST'),
    headers: jsonb('headers').$type<Record<string, string>>().default({}),
    /** Raw provider payload dump — never mutated after insert. */
    rawBody: jsonb('raw_body').$type<unknown>(),
    /**
     * Exact status the provider sent in the callback payload.
     * M-Pesa / KCB: stkCallback.ResultCode ("0" is the only success).
     * Pesapal / Jenga: their status text.
     * Fallbacks that are not provider statuses: received | unmatched_token | error.
     */
    processingStatus: text('processing_status').notNull().default('received'),
    /**
     * Derived from processing_status by the callback rulebook.
     * M-Pesa: ResultCode 0 = successful, any other value = failed.
     * successful | failed | pending | unclassified
     */
    outcome: text('outcome').notNull().default('unclassified'),
    processingError: text('processing_error'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('payment_callback_events_token_idx').on(t.callbackToken),
    index('payment_callback_events_attempt_idx').on(t.paymentAttemptId),
    index('payment_callback_events_outcome_idx').on(t.outcome),
  ],
);

export const invoiceDocuments = pgTable('invoice_documents', {
  id: uuid('id').defaultRandom().primaryKey(),
  orderId: text('order_id').notNull(),
  orderNumber: text('order_number').notNull(),
  invoiceNumber: text('invoice_number').notNull().unique(),
  documentType: text('document_type').notNull().default('tax_invoice'),
  customerEmail: text('customer_email').notNull(),
  customerName: text('customer_name').notNull(),
  currency: text('currency').notNull(),
  subtotal: numeric('subtotal', { precision: 14, scale: 2 }).notNull(),
  tax: numeric('tax', { precision: 14, scale: 2 }).notNull(),
  shippingFee: numeric('shipping_fee', { precision: 14, scale: 2 }).notNull(),
  totalAmount: numeric('total_amount', { precision: 14, scale: 2 }).notNull(),
  pdfStorageKey: text('pdf_storage_key'),
  emailStatus: text('email_status').notNull().default('pending'),
  emailError: text('email_error'),
  emailedAt: timestamp('emailed_at', { withTimezone: true }),
  meta: jsonb('meta').$type<Record<string, unknown>>().default({}),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index('invoice_documents_order_idx').on(t.orderId, t.documentType)]);

export const communicationOutbox = pgTable('communication_outbox', {
  id: uuid('id').defaultRandom().primaryKey(),
  channel: text('channel').notNull(), // email | sms
  templateKey: text('template_key').notNull(),
  recipient: text('recipient').notNull(),
  subject: text('subject'),
  payload: jsonb('payload').$type<Record<string, unknown>>().notNull().default({}),
  status: text('status').notNull().default('pending'),
  attempts: integer('attempts').notNull().default(0),
  lastError: text('last_error'),
  sentAt: timestamp('sent_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/** Auth.js / application users (credentials). */
export const users = pgTable(
  'users',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    email: text('email').notNull(),
    passwordHash: text('password_hash').notNull(),
    name: text('name').notNull(),
    title: text('title'),
    phone: text('phone'),
    avatarUrl: text('avatar_url'),
    role: text('role').notNull().default('customer'), // primary role: super_admin | admin | manager | customer
    status: text('status').notNull().default('active'), // active | suspended
    /** Per-account colour scheme: light | dark | system. Null = use the app default. */
    themeMode: text('theme_mode'),
    customerStoreId: text('customer_store_id'),
    branchId: uuid('branch_id').references(() => branches.id, { onDelete: 'set null' }),
    /** Bumped on every grant change so the access-control cache can invalidate eagerly. */
    permissionsVersion: integer('permissions_version').notNull().default(0),
    mustChangePassword: boolean('must_change_password').notNull().default(false),
    lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
    /** Null until the owner proves control of `email`; sign-in is refused while null. */
    emailVerifiedAt: timestamp('email_verified_at', { withTimezone: true }),
    /** Only the provisioned super-admin has this — gates visibility of super-admin accounts to others. */
    canViewSuperAdmin: boolean('can_view_super_admin').notNull().default(false),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('users_email_uidx').on(t.email),
    index('users_role_idx').on(t.role),
    index('users_status_idx').on(t.status),
    index('users_branch_idx').on(t.branchId),
  ],
);

export type AuthTokenPurpose = 'email_verification' | 'password_reset';

/**
 * Single-use, expiring tokens mailed to users (email verification, password reset).
 * Only a SHA-256 hash is stored, so a database leak cannot be replayed.
 */
export const authTokens = pgTable(
  'auth_tokens',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    purpose: text('purpose').$type<AuthTokenPurpose>().notNull(),
    tokenHash: text('token_hash').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    consumedAt: timestamp('consumed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('auth_tokens_token_hash_uidx').on(t.tokenHash),
    index('auth_tokens_user_purpose_created_idx').on(t.userId, t.purpose, t.createdAt),
    index('auth_tokens_expires_idx').on(t.expiresAt),
  ],
);

/**
 * RBAC role catalog. `key` is the stable identity referenced by users.role and user_roles;
 * admin/maintenance UIs edit descriptions and permission bindings, never the key.
 */
export const roles = pgTable(
  'roles',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    key: text('key').notNull().unique(),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    /** Lower number = higher precedence; used to break ties between roles. */
    priority: integer('priority').notNull().default(100),
    /**
     * Back-office role: holders may sign in to /admin (their permissions still decide what they
     * can do). Off by default for custom roles; locked for super_admin (always) and customer (never).
     */
    isStaff: boolean('is_staff').notNull().default(false),
    /** When true the role cannot be deleted (rank of the permission set only). */
    isSystem: boolean('is_system').notNull().default(false),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('roles_key_idx').on(t.key)],
);

/** Static permission catalog mirror — seeded from the registry, edited only by code. */
export const permissions = pgTable(
  'permissions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    key: text('key').notNull().unique(), // e.g. "orders:update"
    resource: text('resource').notNull(), // e.g. "orders"
    action: text('action').notNull(), // e.g. "update"
    category: text('category').notNull().default('General'), // UI grouping
    description: text('description').notNull().default(''),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('permissions_resource_idx').on(t.resource),
    index('permissions_category_idx').on(t.category),
  ],
);

/** Permission bindings for roles. */
export const rolePermissions = pgTable(
  'role_permissions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    roleId: uuid('role_id')
      .notNull()
      .references(() => roles.id, { onDelete: 'cascade' }),
    permissionId: uuid('permission_id')
      .notNull()
      .references(() => permissions.id, { onDelete: 'cascade' }),
    effect: text('effect').notNull().default('allow').$type<'allow' | 'deny'>(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('role_permissions_role_perm_uidx').on(t.roleId, t.permissionId),
    index('role_permissions_perm_idx').on(t.permissionId),
  ],
);

/** Extra role assignments per user (beyond the primary users.role), optionally branch-scoped. */
export const userRoles = pgTable(
  'user_roles',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    roleId: uuid('role_id')
      .notNull()
      .references(() => roles.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id').references(() => branches.id, { onDelete: 'set null' }),
    assignedBy: uuid('assigned_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('user_roles_user_role_branch_uidx').on(t.userId, t.roleId, t.branchId),
    index('user_roles_user_idx').on(t.userId),
    index('user_roles_role_idx').on(t.roleId),
  ],
);

/** Explicit per-user permission grants/denials that override role-derived permissions. */
export const userPermissions = pgTable(
  'user_permissions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    permissionId: uuid('permission_id')
      .notNull()
      .references(() => permissions.id, { onDelete: 'cascade' }),
    effect: text('effect').notNull().$type<'allow' | 'deny'>(),
    branchId: uuid('branch_id').references(() => branches.id, { onDelete: 'set null' }),
    assignedBy: uuid('assigned_by').references(() => users.id, { onDelete: 'set null' }),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('user_permissions_user_perm_eff_branch_uidx').on(
      t.userId,
      t.permissionId,
      t.effect,
      t.branchId,
    ),
    index('user_permissions_user_idx').on(t.userId),
    index('user_permissions_perm_idx').on(t.permissionId),
  ],
);

/**
 * ABAC policy rules. `permissionKey` is the permission dimension, `condition` is a
 * structured expression evaluated against `user` attributes + request `ctx`.
 */
export const accessPolicies = pgTable(
  'access_policies',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    key: text('key').notNull().unique(),
    name: text('name').notNull(),
    permissionKey: text('permission_key').notNull(),
    description: text('description').notNull().default(''),
    resource: text('resource'),
    /** Raw JSON condition AST — validated/normalized at write time. */
    condition: jsonb('condition').$type<Record<string, unknown>>().notNull().default({}),
    effect: text('effect').notNull().default('allow').$type<'allow' | 'deny'>(),
    /** Lower number evaluates first; the first enabled matching policy wins. */
    priority: integer('priority').notNull().default(100),
    isEnabled: boolean('is_enabled').notNull().default(true),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('access_policies_perm_idx').on(t.permissionKey)],
);

/** Immutable security audit trail for sensitive operations. */
export const auditLogs = pgTable(
  'audit_logs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    actorUserId: uuid('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
    action: text('action').notNull(), // users:create, role_permissions:update ...
    resource: text('resource').notNull(),
    resourceId: text('resource_id'),
    /** before/after snapshots and other contextual detail. */
    detail: jsonb('detail').$type<Record<string, unknown> | null>(),
    ip: text('ip'),
    userAgent: text('user_agent'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('audit_logs_actor_idx').on(t.actorUserId),
    index('audit_logs_resource_idx').on(t.resource, t.resourceId),
    index('audit_logs_created_idx').on(t.createdAt),
  ],
);

export const orders = pgTable(
  'orders',
  {
    id: text('id').primaryKey(),
    orderNumber: text('order_number').notNull(),
    userId: text('user_id'),
    branchId: uuid('branch_id').references(() => branches.id, { onDelete: 'set null' }),
    customerName: text('customer_name').notNull(),
    customerEmail: text('customer_email').notNull(),
    customerPhone: text('customer_phone').notNull(),
    /** The mobile number the latest payment was asked of or made from (2547XXXXXXXX). It can differ from the contact number; each attempt keeps its own in payment_attempts. */
    paymentPhone: text('payment_phone'),
    shippingAddress: jsonb('shipping_address')
      .$type<{
        street: string;
        city: string;
        countyOrState: string;
        postalCode?: string;
        country: string;
      }>()
      .notNull(),
    subtotal: numeric('subtotal', { precision: 14, scale: 2 }).notNull(),
    tax: numeric('tax', { precision: 14, scale: 2 }).notNull(),
    shippingFee: numeric('shipping_fee', { precision: 14, scale: 2 }).notNull(),
    totalAmount: numeric('total_amount', { precision: 14, scale: 2 }).notNull(),
    currency: text('currency').notNull(),
    status: text('status').notNull().default('pending'),
    paymentStatus: text('payment_status').notNull().default('unpaid'),
    /** What the customer chose, as the provider/legacy code (kept; reports and rules read it). */
    paymentMethod: text('payment_method').notNull(),
    /** The finance payment method this stands for (filled by a backfill and on new orders). */
    paymentMethodId: uuid('payment_method_id'),
    shippingCourier: text('shipping_courier'),
    trackingNumber: text('tracking_number'),
    internalNotes: text('internal_notes'),
    shippedAt: timestamp('shipped_at', { withTimezone: true }),
    deliveredAt: timestamp('delivered_at', { withTimezone: true }),
    /**
     * The order's stage times and current stage, maintained by the one stage writer from `order_stage_events`
     * (docs/architecture/order-stage-timeline.md). The events are the truth; these are for filtering and "why is it stuck".
     * `shipped_at` and `delivered_at` above are part of the same set.
     */
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    paymentStartedAt: timestamp('payment_started_at', { withTimezone: true }),
    paidAt: timestamp('paid_at', { withTimezone: true }),
    releasedAt: timestamp('released_at', { withTimezone: true }),
    packedAt: timestamp('packed_at', { withTimezone: true }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    failedAt: timestamp('failed_at', { withTimezone: true }),
    refundedAt: timestamp('refunded_at', { withTimezone: true }),
    currentStage: text('current_stage'),
    currentStageSince: timestamp('current_stage_since', { withTimezone: true }),
    /** How many stage events the order has. The writer raises it with every event; a change that did not raise it is caught by a trigger. */
    stageSeq: integer('stage_seq').notNull().default(0),
    transactionReference: text('transaction_reference'),
    mpesaReceiptNumber: text('mpesa_receipt_number'),
    pesapalTrackingId: text('pesapal_tracking_id'),
    dimensionSetId: uuid('dimension_set_id').references((): AnyPgColumn => dimensionSets.id, {
      onDelete: 'set null',
    }),
    dimensionCodes: jsonb('dimension_codes')
      .$type<{ global: Record<string, string>; shortcut: Record<string, string> }>()
      .notNull()
      .default({ global: {}, shortcut: {} }),
    tradeCustomerId: uuid('trade_customer_id').references((): AnyPgColumn => customers.id, {
      onDelete: 'restrict',
    }),
    customerAccountType: text('customer_account_type'),
    /** Which invoicing module the sale belongs to; decides which signing switch applies. */
    salesModule: text('sales_module').$type<SigningModule>().notNull().default('ecommerce'),
    /** When this order's reserved stock is issued, decided when it was placed (a staff document's kind, or Hold until paid); null follows the stock module's own setting, as web shop orders always have. */
    stockRelease: text('stock_release').$type<'on_issue' | 'on_payment' | 'on_delivery'>(),
    /** Its tax invoice is to be made automatically once an approval that held it releases it (decided when it was placed). */
    invoiceWhenApproved: boolean('invoice_when_approved').notNull().default(false),
    /** The till shift a counter sale was rung up in (a cash sale only); the shift's takings are the tenders of the orders that name it. */
    shiftId: uuid('shift_id').references((): AnyPgColumn => shifts.id, { onDelete: 'restrict' }),
    /** The screen's key for one attempt at placing a sale: a retry of the same sale finds the order it made instead of making another. */
    idempotencyKey: text('idempotency_key'),
    /** The quote this order was made from, when it was (the quote shows its order the other way, in `converted_order_id`). */
    sourceQuoteId: uuid('source_quote_id').references((): AnyPgColumn => salesQuotes.id, { onDelete: 'set null' }),
    /** 'none' until approvals apply; 'pending'/'rejected'/'draft' block the order from moving on. */
    approvalStatus: text('approval_status')
      .$type<'none' | 'pending' | 'approved' | 'rejected' | 'draft'>()
      .notNull()
      .default('none'),
    /** The discounts applied to this order (rules, coupons, amounts), as recorded when it was priced. */
    discounts: jsonb('discounts').$type<Record<string, unknown>>(),
    /** Paid with gift cards or loyalty points rather than through a payment gateway. */
    tenderedAmount: numeric('tendered_amount', { precision: 14, scale: 2 }).notNull().default('0'),
    transmitInvoicesToKra: boolean('transmit_invoices_to_kra').notNull().default(true),
    kraTransmissionStatus: text('kra_transmission_status').notNull().default('not_applicable'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('orders_order_number_uidx').on(t.orderNumber),
    index('orders_customer_email_idx').on(t.customerEmail),
    index('orders_status_idx').on(t.status),
    index('orders_source_quote_idx').on(t.sourceQuoteId).where(sql`${t.sourceQuoteId} IS NOT NULL`),
    index('orders_shift_idx').on(t.shiftId).where(sql`${t.shiftId} IS NOT NULL`),
    uniqueIndex('orders_idempotency_key_uidx').on(t.idempotencyKey).where(sql`${t.idempotencyKey} IS NOT NULL`),
    check('orders_stock_release_chk', sql`${t.stockRelease} IS NULL OR ${t.stockRelease} IN ('on_issue', 'on_payment', 'on_delivery')`),
    index('orders_stock_release_due_idx').on(t.createdAt).where(sql`${t.stockRelease} IN ('on_issue', 'on_payment')`),
    // Orders still waiting for their timeline to be rebuilt (the worker's backfill reads only these).
    index('orders_stage_unseeded_idx')
      .on(t.id)
      .where(sql`${t.stageSeq} = 0`),
    // The SLA sweep: orders that have waited in a stage since before a cut-off.
    index('orders_stage_since_idx')
      .on(t.currentStage, t.currentStageSince)
      .where(sql`${t.currentStage} IS NOT NULL`),
    index('orders_created_at_idx').on(t.createdAt),
    index('orders_sales_module_created_idx').on(t.salesModule, t.createdAt, t.id),
    index('orders_branch_created_idx').on(t.branchId, t.createdAt),
    index('orders_payment_attention_idx')
      .on(t.branchId)
      .where(sql`${t.paymentStatus} in ('pending_verification', 'discrepancy')`),
    index('orders_dimension_set_idx').on(t.dimensionSetId),
    index('orders_trade_customer_idx').on(t.tradeCustomerId),
    check('orders_customer_chk', sql`${t.tradeCustomerId} IS NOT NULL`),
    index('orders_user_created_idx').on(t.userId, t.createdAt),
  ],
);

/**
 * Reusable customer configuration (BC customer template).
 * Cash and credit are both first-class. KRA transmission is chosen here and can be overridden per customer.
 */
export const customerProfiles = pgTable(
  'customer_profiles',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    code: text('code').notNull(),
    name: text('name').notNull(),
    description: text('description'),
    accountType: text('account_type').notNull(),
    creditLimit: numeric('credit_limit', { precision: 14, scale: 2 }).notNull().default('0'),
    paymentTermDays: integer('payment_term_days').notNull().default(0),
    transmitInvoicesToKra: boolean('transmit_invoices_to_kra').notNull().default(true),
    dimensionCodes: jsonb('dimension_codes')
      .$type<{ global: Record<string, string>; shortcut: Record<string, string> }>()
      .notNull()
      .default({ global: {}, shortcut: {} }),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('customer_profiles_company_code_uidx').on(t.companyId, t.code),
    index('customer_profiles_company_idx').on(t.companyId),
  ],
);

/** Sell-to customer card. Account type is required at creation — cash or credit. */
export const customers = pgTable(
  'customers',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    profileId: uuid('profile_id').references(() => customerProfiles.id, {
      onDelete: 'set null',
    }),
    /** The least shelf life a batch must have left to be sent to this customer: a share of its whole life, or a number of days. Empty means any. */
    minShelfLifePercent: integer('min_shelf_life_percent'),
    minShelfLifeDays: integer('min_shelf_life_days'),
    number: text('number').notNull(),
    /** The company's one walk-in customer: who a counter sale is to when the buyer gives no details. It can never be put on credit. */
    isWalkIn: boolean('is_walk_in').notNull().default(false),
    name: text('name').notNull(),
    email: text('email'),
    phone: text('phone'),
    street: text('street'),
    city: text('city'),
    countyOrState: text('county_or_state'),
    postalCode: text('postal_code'),
    country: text('country'),
    accountType: text('account_type').notNull(),
    creditLimit: numeric('credit_limit', { precision: 14, scale: 2 }).notNull().default('0'),
    paymentTermDays: integer('payment_term_days').notNull().default(0),
    /** none | ship | invoice | all */
    blocked: text('blocked').notNull().default('none'),
    transmitInvoicesToKra: boolean('transmit_invoices_to_kra').notNull().default(true),
    buyerKraPin: text('buyer_kra_pin'),
    dimensionSetId: uuid('dimension_set_id').references(() => dimensionSets.id, {
      onDelete: 'set null',
    }),
    dimensionCodes: jsonb('dimension_codes')
      .$type<{ global: Record<string, string>; shortcut: Record<string, string> }>()
      .notNull()
      .default({ global: {}, shortcut: {} }),
    /** Customer posting group code (which receivables / deposits accounts); null = the default. */
    postingGroupCode: text('posting_group_code'),
    /** Open receivable. Cash customers stay at 0. */
    balance: numeric('balance', { precision: 14, scale: 2 }).notNull().default('0'),
    isActive: boolean('is_active').notNull().default(true),
    notes: text('notes'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('customers_company_number_uidx').on(t.companyId, t.number),
    uniqueIndex('customers_one_walk_in_uidx').on(t.companyId).where(sql`${t.isWalkIn}`),
    index('customers_company_idx').on(t.companyId),
    index('customers_company_email_idx').on(t.companyId, t.email),
    index('customers_profile_idx').on(t.profileId),
    // The customer list sorts and pages by these, so each page costs the same at a hundred thousand customers as at a hundred.
    index('customers_company_name_idx').on(t.companyId, sql`lower(${t.name})`, t.id),
    index('customers_company_created_idx').on(t.companyId, t.createdAt, t.id),
    index('customers_company_balance_idx').on(t.companyId, t.balance, t.id),
    index('customers_company_limit_idx').on(t.companyId, t.creditLimit, t.id),
    index('customers_company_type_idx').on(t.companyId, t.accountType),
    // Typing part of a name, number, email, phone or tax PIN finds it without reading every customer: one index over all five, which
    // the customer list searches with the same expression (customerSearchText in customer-register.ts).
    index('customers_search_trgm_idx').using(
      'gin',
      sql`(coalesce(${t.name}, '') || ' ' || coalesce(${t.number}, '') || ' ' || coalesce(${t.email}, '') || ' ' || coalesce(${t.phone}, '') || ' ' || coalesce(${t.buyerKraPin}, '')) gin_trgm_ops`,
    ),
    check('customers_min_shelf_life_chk', sql`(${t.minShelfLifePercent} IS NULL OR ${t.minShelfLifePercent} BETWEEN 1 AND 100) AND (${t.minShelfLifeDays} IS NULL OR ${t.minShelfLifeDays} >= 0)`),
  ],
);

/**
 * Delivery / bill-to addresses for a trade customer.
 * Exactly one row per customer may have isDefault = true (partial unique index).
 * Customer card street/city/… fields are a denormalized mirror of the default address.
 */
export const customerAddresses = pgTable(
  'customer_addresses',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => customers.id, { onDelete: 'cascade' }),
    label: text('label').notNull(),
    recipientName: text('recipient_name').notNull(),
    recipientPhone: text('recipient_phone').notNull(),
    street: text('street').notNull(),
    city: text('city').notNull(),
    countyOrState: text('county_or_state').notNull(),
    postalCode: text('postal_code'),
    country: text('country').notNull(),
    /** The place on the map the shopper chose for this address (a dropped pin, a searched place or the device's location); both empty when they only wrote it. */
    latitude: numeric('latitude', { precision: 9, scale: 6 }),
    longitude: numeric('longitude', { precision: 9, scale: 6 }),
    isDefault: boolean('is_default').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('customer_addresses_pin_chk', sql`(${t.latitude} is null and ${t.longitude} is null) or (${t.latitude} is not null and ${t.longitude} is not null and ${t.latitude} between -90 and 90 and ${t.longitude} between -180 and 180)`),
    index('customer_addresses_customer_idx').on(t.customerId),
    uniqueIndex('customer_addresses_one_default_uidx')
      .on(t.customerId)
      .where(sql`${t.isDefault} = true`),
  ],
);

/** Posted customer ledger: invoices increase what a credit customer owes; payments apply to the oldest open invoice. */
export const customerLedgerEntries = pgTable(
  'customer_ledger_entries',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => customers.id, { onDelete: 'cascade' }),
    orderId: text('order_id'),
    documentType: text('document_type').notNull(),
    documentNo: text('document_no').notNull(),
    description: text('description'),
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    remainingAmount: numeric('remaining_amount', { precision: 14, scale: 2 }).notNull(),
    dueDate: timestamp('due_date', { withTimezone: true }),
    kraTransmissionStatus: text('kra_transmission_status').notNull().default('not_applicable'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    /** Date the entry belongs to in the books (not when the row was written). */
    postingDate: date('posting_date', { mode: 'string' }),
    currency: text('currency'),
    /** The document behind it, when it is not an order: a receipt id. */
    documentId: uuid('document_id'),
    registerId: uuid('register_id'),
  },
  (t) => [
    index('customer_ledger_customer_idx').on(t.customerId),
    index('customer_ledger_document_idx').on(t.documentId),
    index('customer_ledger_order_idx').on(t.orderId),
    index('customer_ledger_open_due_idx')
      .on(t.dueDate)
      .where(sql`${t.remainingAmount} > 0`),
  ],
);

/**
 * Financial journal. Rows are inserted only by TransactionLedgerService.
 * Invoices post a debit; payments post a credit. Entries are not edited in place.
 */
export const transactionLedgerEntries = pgTable(
  'transaction_ledger_entries',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    customerId: uuid('customer_id').references(() => customers.id, { onDelete: 'set null' }),
    orderId: text('order_id'),
    documentType: text('document_type').notNull(),
    documentNo: text('document_no').notNull(),
    description: text('description'),
    /** debit | credit. Exactly one side is posted; amount is always positive. */
    direction: text('direction').notNull(),
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    currency: text('currency').notNull(),
    idempotencyKey: text('idempotency_key').notNull(),
    /** Provider payment reference. Required on payment credits. Null on invoice debits. */
    transactionReference: text('transaction_reference'),
    postedAt: timestamp('posted_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('transaction_ledger_idempotency_uidx').on(t.idempotencyKey),
    index('transaction_ledger_company_posted_idx').on(t.companyId, t.postedAt),
    index('transaction_ledger_order_idx').on(t.orderId),
  ],
);

export const orderItems = pgTable(
  'order_items',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    orderId: text('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    /** The line's place on the order, from 1, in the order it was rung up. Null on orders from before this was kept: they read in the order they always did, by id. */
    lineNo: integer('line_no'),
    productId: text('product_id').notNull(),
    productName: text('product_name').notNull(),
    sku: text('sku').notNull(),
    quantity: quantity('quantity').notNull(),
    unitPrice: numeric('unit_price', { precision: 14, scale: 2 }).notNull(),
    totalPrice: numeric('total_price', { precision: 14, scale: 2 }).notNull(),
    imageUrl: text('image_url').notNull().default(''),
    /** Why this unit price: the pricing engine's recorded explanation. Null for older orders. */
    priceTrace: jsonb('price_trace').$type<PriceTrace>(),
    /** A free gift added by a promotion, not something the customer asked for. */
    isGift: boolean('is_gift').notNull().default(false),
    /** What one unit cost when it was sold (null on orders from before this was kept). */
    unitCost: numeric('unit_cost', { precision: 14, scale: 4 }),
    /**
     * The unit this line was entered in (null on lines from before units, and on kit parts): `quantity` is
     * always in the product's base unit, so stock and prices work as ever, and these say how it was typed.
     */
    unitId: uuid('unit_id').references(() => unitsOfMeasure.id, { onDelete: 'restrict' }),
    /** The unit's code when the line was made, so a document never changes its words later. */
    unitCode: text('unit_code'),
    /** The quantity in that unit (3 crates), where `quantity` is what it comes to in base units (60 kg). */
    enteredQuantity: quantity('entered_quantity'),
    /** Base units in one of that unit. */
    qtyPerUnit: numeric('qty_per_unit', { precision: 24, scale: 10 }),
    /** The price per one of that unit, exactly as typed or worked out: the line's amount is this times the entered quantity. */
    enteredUnitPrice: numeric('entered_unit_price', { precision: 14, scale: 4 }),
    /** The batch the person who made the line asked for, for a product followed by batch. Left empty, the removal rules choose. */
    lotId: uuid('lot_id').references(() => stockLots.id, { onDelete: 'restrict' }),
  },
  (t) => [
    index('order_items_order_idx').on(t.orderId),
    index('order_items_lot_idx').on(t.lotId).where(sql`${t.lotId} IS NOT NULL`),
    index('order_items_unit_idx').on(t.unitId),
    index('order_items_product_idx').on(t.productId),
    // A place on an order is used once, and is a real place.
    uniqueIndex('order_items_order_line_uidx').on(t.orderId, t.lineNo).where(sql`${t.lineNo} IS NOT NULL`),
    check('order_items_line_no_chk', sql`${t.lineNo} IS NULL OR ${t.lineNo} > 0`),
  ],
);

/**
 * User-defined classification axes for identifying any record.
 * option_string is a closed catalog validated in application code.
 */
export const dimensions = pgTable(
  'dimensions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    code: text('code').notNull(),
    name: text('name').notNull(),
    description: text('description'),
    parentId: uuid('parent_id').references((): AnyPgColumn => dimensions.id, {
      onDelete: 'set null',
    }),
    dimensionNo: integer('dimension_no'),
    isGlobal: boolean('is_global').notNull().default(false),
    isDefault: boolean('is_default').notNull().default(false),
    isShortcut: boolean('is_shortcut').notNull().default(false),
    optionString: text('option_string'),
    /** Made by the system (Company, Branch). It can be renamed but never deleted or given another meaning. */
    isSystem: boolean('is_system').notNull().default(false),
    isActive: boolean('is_active').notNull().default(true),
    blocked: boolean('blocked').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('dimensions_company_code_uidx').on(t.companyId, t.code),
    uniqueIndex('dimensions_company_option_uidx').on(t.companyId, t.optionString),
    uniqueIndex('dimensions_company_no_uidx').on(t.companyId, t.dimensionNo),
    index('dimensions_company_idx').on(t.companyId),
    index('dimensions_parent_idx').on(t.parentId),
  ],
);

export const dimensionValues = pgTable(
  'dimension_values',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    dimensionId: uuid('dimension_id')
      .notNull()
      .references(() => dimensions.id, { onDelete: 'cascade' }),
    dimensionCode: text('dimension_code').notNull(),
    code: text('code').notNull(),
    name: text('name').notNull(),
    description: text('description'),
    parentId: uuid('parent_id').references((): AnyPgColumn => dimensionValues.id, {
      onDelete: 'set null',
    }),
    /** When parent dimension has option_string=branch, links the operational branches row. */
    linkedBranchId: uuid('linked_branch_id').references(() => branches.id, {
      onDelete: 'set null',
    }),
    /** On the Company dimension: the company this value stands for. Its name and code follow the company's setup. */
    linkedCompanyId: uuid('linked_company_id').references(() => companySettings.id, {
      onDelete: 'cascade',
    }),
    isSystem: boolean('is_system').notNull().default(false),
    isActive: boolean('is_active').notNull().default(true),
    blocked: boolean('blocked').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('dimension_values_dim_code_uidx').on(t.dimensionId, t.code),
    index('dimension_values_dimension_idx').on(t.dimensionId),
    index('dimension_values_parent_idx').on(t.parentId),
    index('dimension_values_dimension_code_idx').on(t.dimensionCode),
    index('dimension_values_linked_branch_idx').on(t.linkedBranchId),
    uniqueIndex('dimension_values_linked_company_uidx').on(t.linkedCompanyId).where(sql`${t.linkedCompanyId} IS NOT NULL`),
  ],
);

/**
 * Unique combination of dimension values (BC-style set).
 * Records reference dimension_set_id; dimension_codes jsonb is a rebuildable projection.
 */
export const dimensionSets = pgTable(
  'dimension_sets',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    /** Sorted dimension_value ids joined — lookup key for get-or-create. */
    contentHash: text('content_hash').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('dimension_sets_company_hash_uidx').on(t.companyId, t.contentHash),
    index('dimension_sets_company_idx').on(t.companyId),
  ],
);

export const dimensionSetEntries = pgTable(
  'dimension_set_entries',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    dimensionSetId: uuid('dimension_set_id')
      .notNull()
      .references(() => dimensionSets.id, { onDelete: 'cascade' }),
    dimensionId: uuid('dimension_id')
      .notNull()
      .references(() => dimensions.id, { onDelete: 'restrict' }),
    dimensionValueId: uuid('dimension_value_id')
      .notNull()
      .references(() => dimensionValues.id, { onDelete: 'restrict' }),
    dimensionCode: text('dimension_code').notNull(),
    dimensionValueCode: text('dimension_value_code').notNull(),
    dimensionNo: integer('dimension_no'),
    isGlobal: boolean('is_global').notNull().default(false),
    isShortcut: boolean('is_shortcut').notNull().default(false),
  },
  (t) => [
    uniqueIndex('dimension_set_entries_set_dim_uidx').on(t.dimensionSetId, t.dimensionId),
    index('dimension_set_entries_set_idx').on(t.dimensionSetId),
  ],
);

export type OrganizationRow = typeof organizations.$inferSelect;
export type CompanySettingsRow = typeof companySettings.$inferSelect;
export type CompanySettingsInsert = typeof companySettings.$inferInsert;
export type BranchRow = typeof branches.$inferSelect;
export type BranchInsert = typeof branches.$inferInsert;
export type DeliveryZoneRow = typeof deliveryZones.$inferSelect;
export type DeliveryZoneAreaRow = typeof deliveryZoneAreas.$inferSelect;
export type DeliveryMethodRow = typeof deliveryMethods.$inferSelect;
export type ChargePolicyRow = typeof chargePolicies.$inferSelect;
export type ChargePolicyRateRow = typeof chargePolicyRates.$inferSelect;
export type OrderDeliveryRow = typeof orderDeliveries.$inferSelect;
export type GeoSettingsRow = typeof geoSettings.$inferSelect;
export type DeliveryBillingRow = typeof deliveryBillingSettings.$inferSelect;
export type PaymentProviderConfigRow = typeof paymentProviderConfigs.$inferSelect;
export type PaymentAttemptRow = typeof paymentAttempts.$inferSelect;
export type PaymentCallbackEventRow = typeof paymentCallbackEvents.$inferSelect;
/* ============================================================================
 * CATALOG & INVENTORY
 *
 * These six tables replace the former in-memory `PostgresStore` Maps. Column
 * names mirror the domain types in `src/types/index.ts` so the repositories can
 * map rows 1:1 without a translation layer.
 * ========================================================================== */

/** Storefront merchandising category. Products reference this by id. */
export const categories = pgTable(
  'categories',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    slug: text('slug').notNull(),
    description: text('description').notNull().default(''),
    imageUrl: text('image_url'),
    isActive: boolean('is_active').notNull().default(true),
    displayOrder: integer('display_order').notNull().default(0),
    /** The category this one sits under (a sub-category). Null for a top-level category. */
    parentId: text('parent_id').references((): AnyPgColumn => categories.id, {
      onDelete: 'restrict',
    }),
    /** Customs (HS) code, digits only. Items in the category use it unless they have their own. */
    hsCode: text('hs_code'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('categories_slug_uidx').on(t.slug),
    check('categories_hs_code_chk', sql`${t.hsCode} IS NULL OR ${t.hsCode} ~ '^[0-9]{4,10}$'`),
    index('categories_parent_idx').on(t.parentId),
    index('categories_display_order_idx').on(t.displayOrder),
  ],
);

/**
 * User-defined item classification (raw material, finished good, service…).
 * `code` is the integer code from the tax authority. It is optional (eTIMS
 * needs it, nothing else does) and unique when given.
 */
export const itemTypes = pgTable(
  'item_types',
  {
    id: text('id').primaryKey(),
    code: integer('code'),
    name: text('name').notNull(),
    /** Non-sellable types (raw materials) must not carry a selling price. */
    isSellable: boolean('is_sellable').notNull().default(true),
    /** How a new product of this classification is stocked. The product keeps its own copy, so changing this never rewrites existing products. */
    defaultInventoryKind: text('default_inventory_kind').notNull().default('inventory'),
    /** Exactly one default is used when a product is created without a type. */
    isDefault: boolean('is_default').notNull().default(false),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('item_types_code_uidx').on(t.code),
    uniqueIndex('item_types_name_uidx').on(t.name),
    check('item_types_default_inventory_kind_chk', sql`${t.defaultInventoryKind} IN ('inventory', 'non_inventory', 'service')`),
  ],
);

/** VAT/GST/excise rate definitions. A product may be pinned to one. */
export const taxCategories = pgTable(
  'tax_categories',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    code: text('code').notNull(),
    /** Percentage, e.g. 16 for 16%. */
    rate: numeric('rate', { precision: 7, scale: 4 }).notNull(),
    /** KRA TIMS (control unit) VAT class letter. Differs from the eTIMS letter for the same rate. */
    timsCode: text('tims_code').notNull().default(''),
    /** KRA eTIMS tax type code (A exempt, B 16%, C 0%, D non-VAT, E 8%). */
    etimsCode: text('etims_code').notNull().default(''),
    type: text('type').notNull(),
    countryCode: text('country_code').notNull().default(''),
    countryName: text('country_name').notNull().default(''),
    description: text('description').notNull().default(''),
    isInclusive: boolean('is_inclusive').notNull().default(false),
    isDefault: boolean('is_default').notNull().default(false),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('tax_categories_code_uidx').on(t.code),
    index('tax_categories_active_idx').on(t.isActive),
  ],
);

/**
 * Units of measure, managed once and shared by the whole system. Units of one family (`kind`) convert
 * through their factor to the family's base unit ("1 g = 0.001 kg"); packaging units (box, crate)
 * convert per product instead (`product_units`). Like the rest of the catalog these are not per company.
 */
export const unitsOfMeasure = pgTable(
  'units_of_measure',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    code: text('code').notNull(),
    name: text('name').notNull(),
    description: text('description'),
    symbol: text('symbol'),
    kind: text('kind').notNull(),
    /** The base unit of this unit's family; null for a base unit and for packaging. */
    baseUnitId: uuid('base_unit_id').references((): AnyPgColumn => unitsOfMeasure.id, {
      onDelete: 'restrict',
    }),
    /** How many base units make one of this unit (1 for a base unit). */
    factorToBase: numeric('factor_to_base', { precision: 24, scale: 10 }).notNull().default('1'),
    /** Digits after the point a quantity in this unit may have, 0 to 3 (0 for pieces, 3 for kilograms): the most a stored quantity holds. */
    decimals: smallint('decimals').notNull().default(0),
    /** UN/ECE Recommendation 20 code (KGM, C62, LTR), the one e-invoicing and customs use. */
    internationalCode: text('international_code'),
    /** KRA eTIMS quantity unit code. */
    etimsCode: text('etims_code'),
    /** The unit a new product starts with. Exactly one. */
    isDefault: boolean('is_default').notNull().default(false),
    isActive: boolean('is_active').notNull().default(true),
    /** Counts saves, so two people editing the same unit cannot overwrite each other unseen. */
    version: integer('version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('units_of_measure_code_uidx').on(t.code),
    uniqueIndex('units_of_measure_name_uidx').on(sql`lower(${t.name})`),
    uniqueIndex('units_of_measure_default_uidx')
      .on(t.isDefault)
      .where(sql`${t.isDefault}`),
    index('units_of_measure_base_idx').on(t.baseUnitId),
    index('units_of_measure_kind_idx').on(t.kind, t.code),
    check('units_of_measure_code_chk', sql`${t.code} ~ '^[A-Z0-9][A-Z0-9._-]{0,19}$'`),
    check('units_of_measure_name_chk', sql`char_length(btrim(${t.name})) BETWEEN 1 AND 80`),
    check(
      'units_of_measure_kind_chk',
      sql`${t.kind} IN ('count','mass','volume','length','area','time','packaging')`,
    ),
    check('units_of_measure_decimals_chk', sql`${t.decimals} BETWEEN 0 AND 3`),
    check('units_of_measure_factor_chk', sql`${t.factorToBase} > 0`),
    check(
      'units_of_measure_base_chk',
      sql`(${t.baseUnitId} IS NULL AND ${t.factorToBase} = 1) OR (${t.baseUnitId} IS NOT NULL AND ${t.baseUnitId} <> ${t.id} AND ${t.kind} <> 'packaging')`,
    ),
    check('units_of_measure_default_active_chk', sql`NOT ${t.isDefault} OR ${t.isActive}`),
    check('units_of_measure_version_chk', sql`${t.version} >= 1`),
  ],
);

/**
 * The other units a product is kept, bought or sold in, beside its base unit ("1 CRATE = 20 KG").
 * The base unit itself has no row: it is one of itself by definition.
 */
export const productUnits = pgTable(
  'product_units',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    productId: text('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    unitId: uuid('unit_id')
      .notNull()
      .references(() => unitsOfMeasure.id, { onDelete: 'restrict' }),
    /** How many of the product's base unit one of this unit holds. */
    qtyPerBase: numeric('qty_per_base', { precision: 24, scale: 10 }).notNull(),
    /** Shipping weight of one of this unit, in kg. */
    weightKg: numeric('weight_kg', { precision: 12, scale: 4 }),
    /** The unit offered first when selling this product. At most one per product. */
    isSalesDefault: boolean('is_sales_default').notNull().default(false),
    /** The unit offered first when buying this product. At most one per product. */
    isPurchaseDefault: boolean('is_purchase_default').notNull().default(false),
    /** The standard price of one of this unit, in the item's own tax basis (as `products.price` is). Null: the unit is priced as the base price times `qty_per_base`. Design: docs/architecture/unit-pricing.md. */
    price: numeric('price', { precision: 14, scale: 2 }),
    /** The unit is offered to shoppers on the web shop (the base unit always is). Design: docs/architecture/unit-pricing-shop.md. */
    soldOnWebShop: boolean('sold_on_web_shop').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('product_units_product_unit_uidx').on(t.productId, t.unitId),
    uniqueIndex('product_units_sales_default_uidx')
      .on(t.productId)
      .where(sql`${t.isSalesDefault}`),
    uniqueIndex('product_units_purchase_default_uidx')
      .on(t.productId)
      .where(sql`${t.isPurchaseDefault}`),
    index('product_units_unit_idx').on(t.unitId),
    check('product_units_qty_chk', sql`${t.qtyPerBase} > 0`),
    check('product_units_weight_chk', sql`${t.weightKg} IS NULL OR ${t.weightKg} >= 0`),
    check('product_units_price_chk', sql`${t.price} IS NULL OR ${t.price} >= 0`),
  ],
);

/** How a company prices units of an item that have a price of their own. One row for each company; no row means the defaults. */
export const pricingSettings = pgTable(
  'pricing_settings',
  {
    companyId: uuid('company_id')
      .primaryKey()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    /** 'none': a price set on the item for a unit is that unit's price. 'piece_breaks': the lists' piece prices and breaks reach it by share. */
    unitPriceBreaks: text('unit_price_breaks').notNull().default('none'),
    /** How a carton's weight is worked out for a delivery charge: 'own' (the unit's own weight when it has one, else its pieces) or 'pieces' (always the pieces inside). */
    cartonWeight: text('carton_weight').notNull().default('own'),
    version: integer('version').notNull().default(1),
    updatedBy: text('updated_by'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [check('pricing_settings_breaks_chk', sql`${t.unitPriceBreaks} IN ('none', 'piece_breaks')`), check('pricing_settings_weight_chk', sql`${t.cartonWeight} IN ('own', 'pieces')`)],
);

/**
 * The barcodes of an item. One code belongs to one item in a company, whatever unit it stands for: a carton of twelve has a code of
 * its own and names the carton unit, so a scan of it sells or counts a carton. At most one barcode of an item is its main one (the one
 * printed on its label). A code is text, kept with its leading zeros, in capitals, without spaces. The kind is worked out from the
 * code by the server. Design: docs/architecture/item-card.md §4.
 */
export const itemBarcodes = pgTable(
  'item_barcodes',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    productId: text('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    /** The unit this code stands for: the item's base unit or one of its other units. Null means the base unit. */
    unitId: uuid('unit_id').references(() => unitsOfMeasure.id, { onDelete: 'restrict' }),
    code: text('code').notNull(),
    kind: text('kind').notNull().default('other'),
    isPrimary: boolean('is_primary').notNull().default(false),
    note: text('note').notNull().default(''),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('item_barcodes_company_code_uidx').on(t.companyId, t.code),
    uniqueIndex('item_barcodes_primary_uidx')
      .on(t.productId)
      .where(sql`${t.isPrimary}`),
    index('item_barcodes_product_idx').on(t.productId),
    check('item_barcodes_code_chk', sql`${t.code} ~ '^[A-Z0-9._/-]{1,48}$'`),
    check('item_barcodes_kind_chk', sql`${t.kind} IN ('ean13', 'ean8', 'upca', 'gtin14', 'other')`),
    check('item_barcodes_note_chk', sql`char_length(${t.note}) <= 200`),
  ],
);

/**
 * When an item should be ordered, and how much: the reorder point, the most to hold, the safety stock and the lead time. One row
 * with no location is the item's own numbers; a row with a location overrides them for that place. A blank number is not set.
 */
export const itemReplenishment = pgTable(
  'item_replenishment',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    productId: text('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    locationId: uuid('location_id').references(() => stockLocations.id, { onDelete: 'cascade' }),
    reorderPoint: quantity('reorder_point'),
    reorderMax: quantity('reorder_max'),
    safetyStock: quantity('safety_stock'),
    leadTimeDays: integer('lead_time_days'),
    updatedBy: text('updated_by').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('item_replenishment_item_uidx')
      .on(t.productId)
      .where(sql`${t.locationId} IS NULL`),
    uniqueIndex('item_replenishment_place_uidx')
      .on(t.productId, t.locationId)
      .where(sql`${t.locationId} IS NOT NULL`),
    index('item_replenishment_company_idx').on(t.companyId),
    check('item_replenishment_numbers_chk', sql`(${t.reorderPoint} IS NULL OR ${t.reorderPoint} >= 0) AND (${t.reorderMax} IS NULL OR ${t.reorderMax} >= 0) AND (${t.safetyStock} IS NULL OR ${t.safetyStock} >= 0)`),
    check('item_replenishment_max_chk', sql`${t.reorderMax} IS NULL OR ${t.reorderMax} = 0 OR ${t.reorderPoint} IS NULL OR ${t.reorderMax} >= ${t.reorderPoint}`),
    check('item_replenishment_lead_chk', sql`${t.leadTimeDays} IS NULL OR (${t.leadTimeDays} >= 0 AND ${t.leadTimeDays} <= 365)`),
  ],
);

/** The vendors an item is bought from, with the vendor's own code for it. At most one is the preferred vendor. */
export const itemVendors = pgTable(
  'item_vendors',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    productId: text('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    vendorId: uuid('vendor_id')
      .notNull()
      .references(() => vendors.id, { onDelete: 'restrict' }),
    vendorItemCode: text('vendor_item_code').notNull().default(''),
    vendorBarcode: text('vendor_barcode').notNull().default(''),
    lastCost: numeric('last_cost', { precision: 18, scale: 4 }),
    leadTimeDays: integer('lead_time_days'),
    minOrderQuantity: quantity('min_order_quantity'),
    isPreferred: boolean('is_preferred').notNull().default(false),
    note: text('note').notNull().default(''),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('item_vendors_item_vendor_uidx').on(t.productId, t.vendorId),
    uniqueIndex('item_vendors_preferred_uidx')
      .on(t.productId)
      .where(sql`${t.isPreferred}`),
    uniqueIndex('item_vendors_code_uidx')
      .on(t.vendorId, t.vendorItemCode)
      .where(sql`${t.vendorItemCode} <> ''`),
    index('item_vendors_company_idx').on(t.companyId, t.vendorId),
    check('item_vendors_cost_chk', sql`${t.lastCost} IS NULL OR ${t.lastCost} >= 0`),
    check('item_vendors_lead_chk', sql`${t.leadTimeDays} IS NULL OR (${t.leadTimeDays} >= 0 AND ${t.leadTimeDays} <= 365)`),
    check('item_vendors_min_chk', sql`${t.minOrderQuantity} IS NULL OR ${t.minOrderQuantity} >= 0`),
    check('item_vendors_text_chk', sql`char_length(${t.vendorItemCode}) <= 60 AND char_length(${t.vendorBarcode}) <= 48 AND char_length(${t.note}) <= 200`),
  ],
);

/** The company's own list of currencies. Its base currency is `finance_settings.base_currency`; no row here says which one it is (rule 29). */
export const currencies = pgTable('currencies', {
  /** ISO 4217 alpha code, e.g. "KES". Primary key. */
  code: text('code').primaryKey(),
  name: text('name').notNull(),
  symbol: text('symbol').notNull(),
  /** Multiplier against the store base currency. */
  exchangeRate: numeric('exchange_rate', { precision: 18, scale: 8 }).notNull().default('1'),
  decimalDigits: integer('decimal_digits').notNull().default(2),
  symbolPosition: text('symbol_position').notNull().default('prefix'),
  isEnabled: boolean('is_enabled').notNull().default(true),
  flagEmoji: text('flag_emoji'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/**
 * The places every address is built from, country first: a country carries its nationality, dialling code and usual currency;
 * a region (county, state or province) belongs to a country, a city to a country and optionally a region, a town to a city.
 * Shared reference data, like currencies. Each has its own list and its own lookup.
 */
export const countries = pgTable(
  'countries',
  {
    /** ISO 3166 alpha-2 code, e.g. "KE". */
    code: text('code').primaryKey(),
    alpha3: text('alpha3').notNull(),
    name: text('name').notNull(),
    /** What a person of this country is called, e.g. "Kenyan". Kept with the country, not as a list of its own. */
    nationality: text('nationality').notNull(),
    /** The dialling code without the plus, e.g. "254". */
    phoneCode: text('phone_code'),
    /** The country's usual currency (ISO 4217). It need not be one the company has enabled. */
    currencyCode: text('currency_code'),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('countries_alpha3_uidx').on(t.alpha3),
    uniqueIndex('countries_name_uidx').on(sql`lower(${t.name})`),
    check('countries_code_chk', sql`${t.code} ~ '^[A-Z]{2}$' AND ${t.alpha3} ~ '^[A-Z]{3}$'`),
    check('countries_text_chk', sql`char_length(${t.name}) BETWEEN 1 AND 80 AND char_length(${t.nationality}) BETWEEN 1 AND 60`),
    check('countries_phone_chk', sql`${t.phoneCode} IS NULL OR ${t.phoneCode} ~ '^[0-9]{1,4}$'`),
    check('countries_currency_chk', sql`${t.currencyCode} IS NULL OR ${t.currencyCode} ~ '^[A-Z]{3}$'`),
  ],
);

/**
 * The currency a company uses for everything to do with a country (rule 29): a company may say that everything for Uganda is in USD.
 * A country with no row here uses the company's base currency.
 */
export const companyCountryCurrencies = pgTable(
  'company_country_currencies',
  {
    companyId: uuid('company_id').notNull().references(() => companySettings.id, { onDelete: 'cascade' }),
    countryCode: text('country_code').notNull().references(() => countries.code, { onDelete: 'cascade' }),
    currencyCode: text('currency_code').notNull().references(() => currencies.code, { onDelete: 'restrict' }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.companyId, t.countryCode] })],
);

/** A county, state or province of a country. */
export const regions = pgTable(
  'regions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    countryCode: text('country_code').notNull().references(() => countries.code, { onDelete: 'restrict' }),
    /** The government's code for it where there is one (Kenya's counties are numbered 1 to 47). */
    code: text('code'),
    name: text('name').notNull(),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('regions_name_uidx').on(t.countryCode, sql`lower(${t.name})`),
    index('regions_country_idx').on(t.countryCode, t.name),
    check('regions_text_chk', sql`char_length(${t.name}) BETWEEN 1 AND 80 AND (${t.code} IS NULL OR char_length(${t.code}) <= 10)`),
  ],
);

export const cities = pgTable(
  'cities',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    countryCode: text('country_code').notNull().references(() => countries.code, { onDelete: 'restrict' }),
    regionId: uuid('region_id').references(() => regions.id, { onDelete: 'restrict' }),
    name: text('name').notNull(),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('cities_name_uidx').on(t.countryCode, sql`coalesce(${t.regionId}::text, '')`, sql`lower(${t.name})`),
    index('cities_country_idx').on(t.countryCode, t.name),
    index('cities_region_idx').on(t.regionId, t.name),
    check('cities_text_chk', sql`char_length(${t.name}) BETWEEN 1 AND 80`),
  ],
);

/** A town, estate or area inside a city. */
export const towns = pgTable(
  'towns',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    cityId: uuid('city_id').notNull().references(() => cities.id, { onDelete: 'restrict' }),
    name: text('name').notNull(),
    postalCode: text('postal_code'),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('towns_name_uidx').on(t.cityId, sql`lower(${t.name})`),
    index('towns_city_idx').on(t.cityId, t.name),
    check('towns_text_chk', sql`char_length(${t.name}) BETWEEN 1 AND 80 AND (${t.postalCode} IS NULL OR char_length(${t.postalCode}) <= 12)`),
  ],
);

/**
 * Sellable or stock-holding catalog item.
 *
 * `reserved_quantity` is the checkout hold and is only ever mutated by
 * InventoryReservationService inside a row-locked transaction; `stock_quantity`
 * is the physical on-hand count. Available = stock - reserved.
 */
export const products = pgTable(
  'products',
  {
    id: text('id').primaryKey(),
    sku: text('sku').notNull(),
    stockCode: text('stock_code').notNull(),
    name: text('name').notNull(),
    slug: text('slug').notNull(),
    description: text('description').notNull().default(''),
    categoryId: text('category_id').references(() => categories.id, { onDelete: 'set null' }),
    /** Kept for display when the category row is missing or renamed. */
    categoryName: text('category_name').notNull().default(''),
    brand: text('brand'),
    /** Customs (HS) code of the item, digits only. Null follows its category. */
    hsCode: text('hs_code'),
    itemTypeId: text('item_type_id')
      .notNull()
      .references(() => itemTypes.id, { onDelete: 'restrict' }),
    /** Operational stock contract, independent of the seller-defined item classification. */
    inventoryKind: text('inventory_kind')
      .$type<'inventory' | 'non_inventory' | 'service'>()
      .notNull()
      .default('inventory'),
    /** Whether stock of this product is followed by batch (`lot`) and by batch and expiry date (`lot_expiry`) inside the bins of a location. */
    tracking: text('tracking').$type<'none' | 'lot' | 'lot_expiry'>().notNull().default('none'),
    /** How long the product keeps from the day it was made, so an expiry date can be suggested when it is received. */
    shelfLifeDays: integer('shelf_life_days'),
    /** How many days before its expiry stock of this product counts as near expiry; empty means 30. */
    nearExpiryDays: integer('near_expiry_days'),
    /** The class of bin the product must be put in (cold, secure, hazardous); empty when any bin will do. */
    storageClass: text('storage_class'),
    /** How fast it sells, set by hand: A is fast. Used by put-away rules that keep fast sellers near the dock. */
    velocityClass: text('velocity_class'),
    /**
     * Whether this product is sold to customers at all (web shop, quotes, orders and the invoices made from them). Kept in step with
     * the business classification by the database itself (`item_types_cascade_trg`): the classification says whether its products may
     * be sold, a product also needs a selling price, and nobody sets this by hand.
     */
    isSellable: boolean('is_sellable').notNull().default(true),
    /** Of the products that are sold: whether the web shop shows this one. Quotes and staff orders are not affected. */
    showOnWebShop: boolean('show_on_web_shop').notNull().default(true),
    price: numeric('price', { precision: 14, scale: 2 }),
    /**
     * The price the pricing engine starts from. Empty means "the selling price"; set by someone with
     * `products:set_standard_price`, it stands on its own.
     */
    standardPrice: numeric('standard_price', { precision: 14, scale: 2 }),
    /** The least and most that may be bought at once, in the base unit. Empty = no limit. */
    minOrderQty: quantity('min_order_qty'),
    maxOrderQty: quantity('max_order_qty'),
    compareAtPrice: numeric('compare_at_price', { precision: 14, scale: 2 }),
    costPrice: numeric('cost_price', { precision: 14, scale: 2 }).notNull().default('0'),
    taxCategoryId: text('tax_category_id').references(() => taxCategories.id, {
      onDelete: 'set null',
    }),
    taxRate: numeric('tax_rate', { precision: 7, scale: 4 }),
    isTaxInclusive: boolean('is_tax_inclusive'),
    /** Shipping weight of one base unit, in kg. */
    weight: numeric('weight', { precision: 12, scale: 4 }),
    /** The space one base unit takes in a vehicle, in litres (1,000 litres is a cubic metre). Null: not known, counted as nothing on a run. */
    volumeLitres: numeric('volume_litres', { precision: 12, scale: 4 }),
    /**
     * The unit stock is counted in. Rows written without one take the default unit
     * (`default_unit_id()`); the application always sets it explicitly.
     */
    baseUnitId: uuid('base_unit_id')
      .notNull()
      .default(sql`default_unit_id()`)
      .references(() => unitsOfMeasure.id, { onDelete: 'restrict' }),
    specifications: jsonb('specifications')
      .$type<{ key: string; value: string }[]>()
      .notNull()
      .default([]),
    stockQuantity: quantity('stock_quantity').notNull().default(0),
    reservedQuantity: quantity('reserved_quantity').notNull().default(0),
    lowStockThreshold: quantity('low_stock_threshold').notNull().default(0),
    /** The finance group whose accounts this item posts to (sales, stock, cost of sales and the rest). Null: the company-wide default group. Set from the item card. */
    productPostingGroupId: uuid('product_posting_group_id').references((): AnyPgColumn => productPostingGroups.id, { onDelete: 'restrict' }),
    isActive: boolean('is_active').notNull().default(true),
    /** Checkout-only packaging item: inventory-bearing, but excluded from ordinary catalogue browsing. */
    isCheckoutPackaging: boolean('is_checkout_packaging').notNull().default(false),
    /**
     * Sold only inside a package (docs/architecture/configurable-packages.md section 4): real stock, cost and tax, but not listed,
     * not found, not sold on its own. A package may sell it; nothing else may. Such a product is never shown in the web shop.
     */
    soldOnlyInPackages: boolean('sold_only_in_packages').notNull().default(false),
    /** The selling documents this is offered in (quotes, sales orders, credit sales, cash sales, sales invoices); the web shop has its own switch. Everything by default. */
    offeredIn: text('offered_in').array().notNull().default(sql`ARRAY['quote','sales_order','credit_sale','pos_cash_sale','sales_invoice']::text[]`),
    imageUrl: text('image_url').notNull().default(''),
    additionalImages: jsonb('additional_images').$type<string[]>().notNull().default([]),
    rating: numeric('rating', { precision: 3, scale: 2 }).notNull().default('0'),
    reviewCount: integer('review_count').notNull().default(0),
    tags: jsonb('tags').$type<string[]>().notNull().default([]),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    /**
     * Soft delete. A deleted product keeps its row so the stock ledger and any
     * order/quote history still resolve; every catalog read filters on this.
     */
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => [
    // Partial: a deleted product must not hold on to its codes and slug.
    uniqueIndex('products_sku_uidx')
      .on(t.sku)
      .where(sql`${t.deletedAt} is null`),
    uniqueIndex('products_stock_code_uidx')
      .on(t.stockCode)
      .where(sql`${t.deletedAt} is null`),
    uniqueIndex('products_slug_uidx')
      .on(t.slug)
      .where(sql`${t.deletedAt} is null`),
    check('products_package_only_hidden_chk', sql`NOT ${t.soldOnlyInPackages} OR NOT ${t.showOnWebShop}`),
    check('products_package_only_not_packaging_chk', sql`NOT ${t.soldOnlyInPackages} OR NOT ${t.isCheckoutPackaging}`),
    check('products_hs_code_chk', sql`${t.hsCode} IS NULL OR ${t.hsCode} ~ '^[0-9]{4,10}$'`),
    check('products_volume_chk', sql`${t.volumeLitres} IS NULL OR (${t.volumeLitres} > 0 AND ${t.volumeLitres} <= 1000000)`),
    check('products_min_order_qty_chk', sql`${t.minOrderQty} IS NULL OR ${t.minOrderQty} > 0`),
    check('products_storage_class_chk', sql`${t.storageClass} IS NULL OR ${t.storageClass} IN ('ambient','chilled','frozen','secure','hazard')`),
    check('products_velocity_class_chk', sql`${t.velocityClass} IS NULL OR ${t.velocityClass} IN ('A','B','C')`),
    check('products_tracking_chk', sql`${t.tracking} IN ('none','lot','lot_expiry')`),
    check('products_shelf_life_chk', sql`${t.shelfLifeDays} IS NULL OR (${t.shelfLifeDays} > 0 AND ${t.shelfLifeDays} <= 36500)`),
    check('products_near_expiry_chk', sql`${t.nearExpiryDays} IS NULL OR (${t.nearExpiryDays} >= 0 AND ${t.nearExpiryDays} <= 3650)`),
    check('products_max_order_qty_chk', sql`${t.maxOrderQty} IS NULL OR ${t.maxOrderQty} > 0`),
    check(
      'products_order_qty_range_chk',
      sql`${t.minOrderQty} IS NULL OR ${t.maxOrderQty} IS NULL OR ${t.minOrderQty} <= ${t.maxOrderQty}`,
    ),
    check(
      'products_standard_price_chk',
      sql`${t.standardPrice} IS NULL OR ${t.standardPrice} >= 0`,
    ),
    check(
      'products_inventory_kind_chk',
      sql`${t.inventoryKind} IN ('inventory','non_inventory','service') AND (${t.inventoryKind} = 'inventory' OR (${t.stockQuantity} = 0 AND ${t.reservedQuantity} = 0 AND ${t.lowStockThreshold} = 0))`,
    ),
    index('products_category_idx').on(t.categoryId),
    index('products_posting_group_idx').on(t.productPostingGroupId).where(sql`${t.productPostingGroupId} IS NOT NULL`),
    index('products_item_type_idx').on(t.itemTypeId),
    index('products_inventory_kind_idx').on(t.inventoryKind, t.id),
    index('products_active_idx').on(t.isActive),
    index('products_base_unit_idx').on(t.baseUnitId),
    // The shop reads only live, sellable products, in one of four orders, a page at a time.
    index('products_shop_name_idx')
      .on(t.name, t.id)
      .where(sql`${t.isActive} and ${t.isSellable} and ${t.deletedAt} is null`),
    index('products_shop_price_idx')
      .on(sql`coalesce(${t.price}, 0)`, t.id)
      .where(sql`${t.isActive} and ${t.isSellable} and ${t.deletedAt} is null`),
    index('products_shop_newest_idx')
      .on(t.createdAt, t.id)
      .where(sql`${t.isActive} and ${t.isSellable} and ${t.deletedAt} is null`),
    // Substring search (`ilike '%word%'`) in the shop's search box.
    index('products_name_trgm_idx').using('gin', t.name.op('gin_trgm_ops')),
    index('products_sku_trgm_idx').using('gin', t.sku.op('gin_trgm_ops')),
    index('products_brand_trgm_idx').using('gin', t.brand.op('gin_trgm_ops')),
    index('products_category_name_trgm_idx').using('gin', t.categoryName.op('gin_trgm_ops')),
  ],
);

/** Explicit fit rules. A seller can maintain the same relationship from either product's editor. */
export const packagingFits = pgTable(
  'packaging_fits',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    productId: text('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'restrict' }),
    packagingProductId: text('packaging_product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'restrict' }),
    /** Product base units safely accommodated by one packaging product. */
    capacity: numeric('capacity', { precision: 14, scale: 4 }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('packaging_fits_pair_uidx').on(t.productId, t.packagingProductId),
    index('packaging_fits_package_idx').on(t.packagingProductId, t.productId),
    check('packaging_fits_capacity_chk', sql`${t.capacity} > 0`),
    check('packaging_fits_distinct_products_chk', sql`${t.productId} <> ${t.packagingProductId}`),
  ],
);

export type { MediaVisibility };
/** Where an asset lives: a storage provider, or 'external' for a pasted link. */
export type MediaProvider = StoredMediaProvider | 'external';
export type MediaStatus = 'pending' | 'ready';

/**
 * One row per stored (or externally linked) file, independent of who uses it.
 * Consumers (products today; logo, avatars, documents later) reference an asset
 * id, never a provider URL, so the storage provider can change without touching
 * them. `storage_key` is the provider's own handle; the URL is derived from it.
 */
export const mediaAssets = pgTable(
  'media_assets',
  {
    id: text('id').primaryKey(),
    provider: text('provider').$type<MediaProvider>().notNull(),
    /** Private assets are only reachable through an authorised, signed delivery. */
    visibility: text('visibility').$type<MediaVisibility>().notNull().default('public'),
    resourceType: text('resource_type').notNull().default('image'),
    /** Namespace / folder: 'product', 'company', 'avatar', 'document'… */
    purpose: text('purpose').notNull().default('product'),
    /** Provider handle (Cloudinary public_id, local relative path). Null for external links. */
    storageKey: text('storage_key'),
    /** The linked URL, external assets only. */
    sourceUrl: text('source_url'),
    mime: text('mime').notNull().default(''),
    bytes: integer('bytes'),
    width: integer('width'),
    height: integer('height'),
    sha256: text('sha256'),
    originalName: text('original_name').notNull().default(''),
    altText: text('alt_text').notNull().default(''),
    /** 'pending' = uploaded but never attached; swept after a day. */
    status: text('status').$type<MediaStatus>().notNull().default('ready'),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdByEmail: text('created_by_email').notNull().default(''),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('media_assets_storage_uidx')
      .on(t.provider, t.storageKey)
      .where(sql`${t.storageKey} is not null`),
    uniqueIndex('media_assets_external_url_uidx')
      .on(t.sourceUrl)
      .where(sql`${t.provider} = 'external' and ${t.deletedAt} is null`),
    index('media_assets_sha_idx').on(t.sha256),
    index('media_assets_library_idx').on(t.status, t.purpose, t.createdAt),
    check(
      'media_assets_location_chk',
      sql`(${t.provider} = 'external' and ${t.sourceUrl} is not null) or (${t.provider} <> 'external' and ${t.storageKey} is not null)`,
    ),
  ],
);

/** A product's gallery: ordered assets, exactly one primary. Assets are shared across products. */
export const productMedia = pgTable(
  'product_media',
  {
    productId: text('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    assetId: text('asset_id')
      .notNull()
      .references(() => mediaAssets.id, { onDelete: 'restrict' }),
    position: integer('position').notNull().default(0),
    isPrimary: boolean('is_primary').notNull().default(false),
    /** Per-product alt text; falls back to the asset's. */
    altText: text('alt_text'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.productId, t.assetId] }),
    uniqueIndex('product_media_primary_uidx')
      .on(t.productId)
      .where(sql`${t.isPrimary}`),
    index('product_media_asset_idx').on(t.assetId),
  ],
);

export type ProductImportStatus = 'queued' | 'processing' | 'completed' | 'failed';
export type ProductImportRowStatus = 'pending' | 'created' | 'failed';

/**
 * One bulk CSV import. The file is fully validated before this row exists; the
 * worker then turns its staged rows into products. Counters are derived from
 * the rows, which are the source of truth.
 */
export const productImportJobs = pgTable(
  'product_import_jobs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    status: text('status').$type<ProductImportStatus>().notNull().default('queued'),
    fileName: text('file_name').notNull(),
    /** Guards against the same file being submitted twice while one run is active. */
    fileSha256: text('file_sha256').notNull(),
    totalRows: integer('total_rows').notNull(),
    createdCount: integer('created_count').notNull().default(0),
    failedCount: integer('failed_count').notNull().default(0),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    /** Recorded on each stock-ledger entry the import writes. */
    createdByEmail: text('created_by_email').notNull().default(''),
    errorMessage: text('error_message'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    startedAt: timestamp('started_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('product_import_jobs_created_idx').on(t.createdAt),
    uniqueIndex('product_import_jobs_active_file_uidx')
      .on(t.fileSha256)
      .where(sql`${t.status} in ('queued', 'processing')`),
  ],
);

/** A validated CSV row waiting to become (or that became) a product. */
export const productImportRows = pgTable(
  'product_import_rows',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    jobId: uuid('job_id')
      .notNull()
      .references(() => productImportJobs.id, { onDelete: 'cascade' }),
    /** Line in the uploaded file, as the user's spreadsheet numbers it. */
    rowNumber: integer('row_number').notNull(),
    status: text('status').$type<ProductImportRowStatus>().notNull().default('pending'),
    /** Normalised, format-checked values (ProductImportDraft). */
    data: jsonb('data').$type<Record<string, unknown>>().notNull(),
    /** The original cells by header, for the error report. */
    raw: jsonb('raw').$type<Record<string, string>>().notNull(),
    errors: jsonb('errors').$type<string[]>().notNull().default([]),
    productId: text('product_id').references(() => products.id, { onDelete: 'set null' }),
    processedAt: timestamp('processed_at', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('product_import_rows_job_row_uidx').on(t.jobId, t.rowNumber),
    index('product_import_rows_job_status_idx').on(t.jobId, t.status, t.rowNumber),
  ],
);

/**
 * Append-only stock movement journal — the durable replacement for the old
 * in-memory `inventoryLedger` array.
 *
 * It is also the idempotency guard for order reservations: a second
 * fulfill/release for the same `referenceId` is a no-op if a row already exists.
 */
export const inventoryMovements = pgTable(
  'inventory_movements',
  {
    id: text('id').primaryKey(),
    productId: text('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    /** Denormalized so history survives a product rename. */
    productName: text('product_name').notNull().default(''),
    changeAmount: quantity('change_amount').notNull(),
    previousStock: quantity('previous_stock').notNull(),
    newStock: quantity('new_stock').notNull(),
    changeType: text('change_type').notNull(),
    /** PO number, order id, or adjustment reference. */
    referenceId: text('reference_id').notNull().default(''),
    actor: text('actor').notNull().default('admin'),
    note: text('note').notNull().default(''),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('inventory_movements_product_idx').on(t.productId),
    index('inventory_movements_reference_idx').on(t.referenceId),
    index('inventory_movements_created_idx').on(t.createdAt),
    // Reservation settlement must be idempotent. A payment gateway can deliver
    // the same webhook concurrently (or on retry), and without this constraint
    // two transactions would each pass the "already settled?" check and deduct
    // stock twice. Only settlement types are constrained; ordinary adjustments
    // to the same reference remain unrestricted.
    uniqueIndex('inventory_movements_settlement_uidx')
      .on(t.referenceId, t.productId, t.changeType)
      .where(sql`${t.changeType} in ('order_fulfillment', 'order_cancellation_release')`),
  ],
);

/**
 * Where stock can be held: a warehouse, a shop, a van. Every quantity of stock is held at a location.
 * Design: docs/architecture/stock-locations.md §4.1.
 */
export const stockLocations = pgTable(
  'stock_locations',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    /** The branch it belongs to: the books' dimension and the access scope. None means company stock. */
    branchId: uuid('branch_id').references(() => branches.id, { onDelete: 'set null' }),
    code: text('code').notNull(),
    name: text('name').notNull(),
    kind: text('kind').notNull().default('warehouse'),
    address: text('address').notNull().default(''),
    isSellable: boolean('is_sellable').notNull().default(true),
    sellsChannels: text('sells_channels')
      .array()
      .notNull()
      .default(sql`ARRAY['ecommerce','sales_order','credit_sale','pos_cash_sale','sales_invoice']::text[]`),
    fulfilsDelivery: boolean('fulfils_delivery').notNull().default(true),
    allowNegative: boolean('allow_negative').notNull().default(false),
    isDefault: boolean('is_default').notNull().default(false),
    isActive: boolean('is_active').notNull().default(true),
    /** Reserved for bins and zones inside a location; unused until then. */
    parentId: uuid('parent_id'),
    /** Bins inside the location: off (none), track (recorded) or directed (tasks). Design: docs/architecture/bins-and-putaway.md §4.1. */
    binMode: text('bin_mode').notNull().default('off'),
    /** The company's own names for the levels, outermost first (1 to 5). */
    binLevels: jsonb('bin_levels').$type<string[]>(),
    binCodeSeparator: text('bin_code_separator').notNull().default('-'),
    binsWentLiveAt: timestamp('bins_went_live_at', { withTimezone: true }),
    /** Stock that cannot be sold is marked inside the bins ('column') or kept in a location of its own ('locations'). */
    binUnavailableHandling: text('bin_unavailable_handling').notNull().default('column'),
    /** Who chooses the bin when a sale takes stock in Track mode: the system by rule, or a person afterwards. */
    binPicking: text('bin_picking').notNull().default('system'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('stock_locations_company_code_uidx').on(t.companyId, sql`lower(${t.code})`),
    // Exactly one default location per company.
    uniqueIndex('stock_locations_one_default_uidx')
      .on(t.companyId)
      .where(sql`${t.isDefault}`),
    index('stock_locations_branch_idx').on(t.branchId),
    check(
      'stock_locations_kind_chk',
      sql`${t.kind} IN ('warehouse','store','van','quarantine','damaged','consignment_in','transit')`,
    ),
    check('stock_locations_default_active_chk', sql`NOT ${t.isDefault} OR ${t.isActive}`),
    check('stock_locations_bin_mode_chk', sql`${t.binMode} IN ('off','track','directed')`),
    check('stock_locations_bin_unavailable_chk', sql`${t.binUnavailableHandling} IN ('column','locations')`),
    check('stock_locations_bin_picking_chk', sql`${t.binPicking} IN ('system','manual')`),
    check('stock_locations_bin_separator_chk', sql`${t.binCodeSeparator} IN ('-','.','/',':')`),
    check('stock_locations_bin_levels_chk', sql`${t.binLevels} IS NULL OR (jsonb_typeof(${t.binLevels}) = 'array' AND jsonb_array_length(${t.binLevels}) BETWEEN 1 AND 5)`),
    check('stock_locations_bin_mode_levels_chk', sql`${t.binMode} = 'off' OR ${t.binLevels} IS NOT NULL`),
  ],
);

/** What a bin is for and what may be done in it. Ten are made for every company; a company may add its own. */
export const stockBinTypes = pgTable(
  'stock_bin_types',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    code: text('code').notNull(),
    name: text('name').notNull(),
    role: text('role').notNull(),
    countsAsAvailable: boolean('counts_as_available').notNull(),
    allowsReceipt: boolean('allows_receipt').notNull(),
    allowsPutaway: boolean('allows_putaway').notNull(),
    allowsPick: boolean('allows_pick').notNull(),
    allowsDispatch: boolean('allows_dispatch').notNull(),
    allowsCount: boolean('allows_count').notNull(),
    defaultMixing: text('default_mixing').notNull().default('any'),
    isSystem: boolean('is_system').notNull().default(false),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('stock_bin_types_company_code_uidx').on(t.companyId, sql`lower(${t.code})`),
    check(
      'stock_bin_types_role_chk',
      sql`${t.role} IN ('storage','pick_face','bulk','receiving','dispatch','quarantine','damaged','returns','floor_stack','van_shelf')`,
    ),
    check('stock_bin_types_mixing_chk', sql`${t.defaultMixing} IN ('any','one_product','one_lot')`),
  ],
);

/**
 * The structure of a location: containers (zone, aisle, rack) and the bins inside them. Only a leaf holds stock. A trigger keeps the
 * tree honest (parent in the same location, one level down, never under a leaf).
 */
export const stockBins = pgTable(
  'stock_bins',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    locationId: uuid('location_id')
      .notNull()
      .references(() => stockLocations.id, { onDelete: 'restrict' }),
    parentId: uuid('parent_id').references((): AnyPgColumn => stockBins.id, { onDelete: 'restrict' }),
    level: smallint('level').notNull(),
    segment: text('segment').notNull(),
    fullCode: text('full_code').notNull(),
    /** Segments joined by `/`, for finding everything under an aisle with a prefix search. */
    path: text('path').notNull(),
    binTypeId: uuid('bin_type_id').references(() => stockBinTypes.id, { onDelete: 'restrict' }),
    /** The short code printed on the shelf label and scanned. It never changes when the bin is renamed. */
    labelCode: text('label_code')
      .notNull()
      .default(sql`'B' || lpad(nextval('stock_bin_label_seq')::text, 7, '0')`),
    isLeaf: boolean('is_leaf').notNull(),
    isActive: boolean('is_active').notNull().default(true),
    isSystem: boolean('is_system').notNull().default(false),
    blockInbound: boolean('block_inbound').notNull().default(false),
    blockOutbound: boolean('block_outbound').notNull().default(false),
    blockCount: boolean('block_count').notNull().default(false),
    blockReason: text('block_reason'),
    pickSequence: integer('pick_sequence'),
    ranking: smallint('ranking').notNull().default(50),
    storageClass: text('storage_class').notNull().default('ambient'),
    mixing: text('mixing'),
    capacityUnits: quantity('capacity_units'),
    capacityWeightKg: quantity('capacity_weight_kg'),
    capacityVolumeM3: quantity('capacity_volume_m3'),
    capacityPositions: integer('capacity_positions'),
    usedWeightKg: quantity('used_weight_kg').notNull().default(0),
    usedVolumeM3: quantity('used_volume_m3').notNull().default(0),
    usedPositions: integer('used_positions').notNull().default(0),
    version: integer('version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    retiredAt: timestamp('retired_at', { withTimezone: true }),
    retiredReason: text('retired_reason'),
  },
  (t) => [
    uniqueIndex('stock_bins_location_code_uidx').on(t.locationId, sql`lower(${t.fullCode})`),
    uniqueIndex('stock_bins_company_label_uidx').on(t.companyId, t.labelCode),
    uniqueIndex('stock_bins_one_system_uidx')
      .on(t.locationId)
      .where(sql`${t.isSystem}`),
    index('stock_bins_path_idx').using('btree', t.locationId, sql`${t.path} COLLATE "C"`),
    index('stock_bins_parent_idx').on(t.parentId),
    // The search for an empty place to put stock away (used from the put-away rules on).
    index('stock_bins_empty_search_idx')
      .on(t.locationId, t.storageClass, sql`${t.ranking} desc`, t.pickSequence)
      .where(sql`${t.isLeaf} AND ${t.isActive} AND NOT ${t.blockInbound} AND NOT ${t.isSystem}`),
    check('stock_bins_level_chk', sql`${t.level} BETWEEN 1 AND 5`),
    check('stock_bins_top_chk', sql`(${t.parentId} IS NULL) = (${t.level} = 1)`),
    check('stock_bins_leaf_type_chk', sql`${t.isLeaf} = (${t.binTypeId} IS NOT NULL)`),
    check('stock_bins_system_chk', sql`NOT ${t.isSystem} OR (${t.isLeaf} AND ${t.level} = 1 AND ${t.isActive})`),
    check('stock_bins_class_chk', sql`${t.storageClass} IN ('ambient','chilled','frozen','secure','hazard')`),
    check('stock_bins_mixing_chk', sql`${t.mixing} IS NULL OR ${t.mixing} IN ('any','one_product','one_lot')`),
    check('stock_bins_ranking_chk', sql`${t.ranking} BETWEEN 1 AND 100`),
    check(
      'stock_bins_capacity_chk',
      sql`(${t.capacityUnits} IS NULL OR ${t.capacityUnits} > 0) AND (${t.capacityWeightKg} IS NULL OR ${t.capacityWeightKg} > 0) AND (${t.capacityVolumeM3} IS NULL OR ${t.capacityVolumeM3} > 0) AND (${t.capacityPositions} IS NULL OR ${t.capacityPositions} > 0)`,
    ),
    check('stock_bins_used_chk', sql`${t.usedWeightKg} >= 0 AND ${t.usedVolumeM3} >= 0 AND ${t.usedPositions} >= 0`),
    check('stock_bins_retired_chk', sql`${t.isActive} OR ${t.retiredAt} IS NOT NULL`),
  ],
);

/** Says a product belongs in a bin: a pick face with a minimum and maximum, a default bin for receipts, or a soft preference. */
export const stockBinAssignments = pgTable(
  'stock_bin_assignments',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    locationId: uuid('location_id')
      .notNull()
      .references(() => stockLocations.id, { onDelete: 'restrict' }),
    productId: text('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    binId: uuid('bin_id')
      .notNull()
      .references(() => stockBins.id, { onDelete: 'restrict' }),
    role: text('role').notNull(),
    minQuantity: quantity('min_quantity'),
    maxQuantity: quantity('max_quantity'),
    fixed: boolean('fixed').notNull().default(false),
    /** Moves on with every change, so a save made on an old copy is refused. */
    version: integer('version').notNull().default(1),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('stock_bin_assignments_product_bin_uidx').on(t.productId, t.binId),
    // One default bin per product and location.
    uniqueIndex('stock_bin_assignments_one_default_uidx')
      .on(t.productId, t.locationId)
      .where(sql`${t.role} = 'default'`),
    // A pick face is one product's slot: two products cannot both be fixed to the same bin.
    uniqueIndex('stock_bin_assignments_one_pick_face_uidx')
      .on(t.binId)
      .where(sql`${t.role} = 'pick_face'`),
    index('stock_bin_assignments_bin_idx').on(t.binId),
    check('stock_bin_assignments_role_chk', sql`${t.role} IN ('pick_face','default','preferred')`),
    check(
      'stock_bin_assignments_limits_chk',
      sql`(${t.minQuantity} IS NULL OR ${t.minQuantity} >= 0) AND (${t.maxQuantity} IS NULL OR ${t.maxQuantity} > 0) AND (${t.minQuantity} IS NULL OR ${t.maxQuantity} IS NULL OR ${t.minQuantity} <= ${t.maxQuantity})`,
    ),
  ],
);

/**
 * How much of a product is at a location: a projection of the movement ledger (on hand) and of the holds (reserved), kept in the
 * transaction that changes either. A hot product can have several shards; reads sum them.
 */
export const stockBalances = pgTable(
  'stock_balances',
  {
    companyId: uuid('company_id').notNull(),
    productId: text('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    locationId: uuid('location_id')
      .notNull()
      .references(() => stockLocations.id, { onDelete: 'restrict' }),
    shard: smallint('shard').notNull().default(0),
    onHand: quantity('on_hand').notNull().default(0),
    reserved: quantity('reserved').notNull().default(0),
    /** The part of `on_hand` that sits in bins that cannot be sold. Always 0 for a location with bins off. Available is on hand minus reserved minus this. */
    unavailable: quantity('unavailable').notNull().default(0),
    version: bigint('version', { mode: 'number' }).notNull().default(0),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.productId, t.locationId, t.shard] }),
    index('stock_balances_location_idx').on(t.locationId, t.productId),
    check('stock_balances_reserved_chk', sql`${t.reserved} >= 0`),
    check('stock_balances_unavailable_chk', sql`${t.unavailable} >= 0 AND (${t.unavailable} = 0 OR ${t.unavailable} <= ${t.onHand})`),
    check('stock_balances_shard_chk', sql`${t.shard} >= 0`),
  ],
);

/**
 * The movement ledger: one physical change of stock at one location, append-only. The quantity is signed; the cost is the one in
 * force at that moment and travels with the movement. `legacy_movement_id` ties a row to the old `inventory_movements` journal it
 * was copied or mirrored from, so nothing is counted twice while both exist.
 */
export const stockMovements = pgTable(
  'stock_movements',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    companyId: uuid('company_id').notNull(),
    productId: text('product_id').notNull(),
    locationId: uuid('location_id')
      .notNull()
      .references(() => stockLocations.id, { onDelete: 'restrict' }),
    shard: smallint('shard').notNull().default(0),
    movementType: text('movement_type').notNull(),
    quantity: quantity('quantity').notNull(),
    unitCost: numeric('unit_cost', { precision: 14, scale: 4 }).notNull().default('0'),
    documentType: text('document_type'),
    documentId: text('document_id'),
    documentLineId: text('document_line_id'),
    reasonCode: text('reason_code'),
    actorType: text('actor_type').notNull().default('system'),
    actorId: text('actor_id'),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull().defaultNow(),
    recordedAt: timestamp('recorded_at', { withTimezone: true }).notNull().defaultNow(),
    correlationId: text('correlation_id'),
    note: text('note').notNull().default(''),
    legacyMovementId: text('legacy_movement_id'),
    migrated: boolean('migrated').notNull().default(false),
  },
  (t) => [
    index('stock_movements_product_idx').on(t.productId, t.locationId, t.id),
    index('stock_movements_document_idx').on(t.documentType, t.documentId),
    index('stock_movements_occurred_idx').on(t.occurredAt),
    index('stock_movements_company_idx').on(t.companyId, t.id),
    uniqueIndex('stock_movements_legacy_uidx')
      .on(t.legacyMovementId)
      .where(sql`${t.legacyMovementId} IS NOT NULL`),
    // The same line of the same document moves the same product at the same location once, so a retry changes nothing.
    uniqueIndex('stock_movements_document_line_uidx')
      .on(t.documentType, t.documentId, t.documentLineId, t.productId, t.movementType, t.locationId)
      .where(sql`${t.documentLineId} IS NOT NULL`),
    check(
      'stock_movements_type_chk',
      sql`${t.movementType} IN (${sql.raw(STOCK_MOVEMENT_TYPES.map((x) => `'${x}'`).join(','))})`,
    ),
    check(
      'stock_movements_quantity_chk',
      sql`${t.quantity} <> 0 OR ${t.movementType} = 'cost_revaluation'`,
    ),
  ],
);

/** The states of a hold on stock. `held` and `partly_consumed` are open. */
export const RESERVATION_STATES = [
  'held',
  'partly_consumed',
  'consumed',
  'released',
  'expired',
] as const;

/**
 * A hold on a quantity of a product at a location, with a life: held, partly or fully used, or given back. The balance's `reserved`
 * is the sum of what is still open here. Design: docs/architecture/stock-locations.md §4.4.
 */
export const stockReservations = pgTable(
  'stock_reservations',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id').notNull(),
    productId: text('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    locationId: uuid('location_id')
      .notNull()
      .references(() => stockLocations.id, { onDelete: 'restrict' }),
    shard: smallint('shard').notNull().default(0),
    purpose: text('purpose').notNull().default('order_line'),
    refType: text('ref_type').notNull(),
    refId: text('ref_id').notNull(),
    refLineId: text('ref_line_id').notNull(),
    quantity: quantity('quantity').notNull(),
    consumed: quantity('consumed').notNull().default(0),
    released: quantity('released').notNull().default(0),
    state: text('state').notNull().default('held'),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    /** Why this location: the rule that chose it and what was available where, like a price trace. */
    sourcing: jsonb('sourcing').$type<Record<string, unknown>>().notNull().default({}),
    reason: text('reason'),
    actor: text('actor').notNull().default('system'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    stateChangedAt: timestamp('state_changed_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // Holding the same line of the same document at the same place twice is one hold.
    uniqueIndex('stock_reservations_open_uidx')
      .on(t.refType, t.refId, t.refLineId, t.productId, t.locationId, t.shard)
      .where(sql`${t.state} IN ('held','partly_consumed')`),
    index('stock_reservations_ref_idx').on(t.refType, t.refId),
    index('stock_reservations_expiry_idx')
      .on(t.expiresAt)
      .where(sql`${t.state} IN ('held','partly_consumed') AND ${t.expiresAt} IS NOT NULL`),
    index('stock_reservations_balance_idx')
      .on(t.productId, t.locationId, t.shard)
      .where(sql`${t.state} IN ('held','partly_consumed')`),
    check(
      'stock_reservations_state_chk',
      sql`${t.state} IN ('held','partly_consumed','consumed','released','expired')`,
    ),
    check(
      'stock_reservations_quantity_chk',
      sql`${t.quantity} > 0 AND ${t.consumed} >= 0 AND ${t.released} >= 0 AND ${t.consumed} + ${t.released} <= ${t.quantity}`,
    ),
  ],
);
export type StockReservationRow = typeof stockReservations.$inferSelect;

/**
 * A transfer of stock between two locations, or a count of the stock at one. The state machine, every step's time and person, and
 * the lines live here; the movements they cause are in the ledger. Design: docs/architecture/stock-locations.md §4.5 to §4.7.
 */
export const stockDocuments = pgTable(
  'stock_documents',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    number: text('number').notNull(),
    kind: text('kind').notNull(),
    state: text('state').notNull(),
    /** Transfer: where the stock leaves. Count: the location counted. */
    fromLocationId: uuid('from_location_id').references(() => stockLocations.id, {
      onDelete: 'restrict',
    }),
    toLocationId: uuid('to_location_id').references(() => stockLocations.id, {
      onDelete: 'restrict',
    }),
    /** The system location that holds a transfer's stock while it is on its way; made when it ships. */
    transitLocationId: uuid('transit_location_id').references(() => stockLocations.id, {
      onDelete: 'restrict',
    }),
    countMode: text('count_mode'),
    blind: boolean('blind').notNull().default(false),
    /** A second person counts the same lines without seeing the first count, and the two figures must agree before it is handed in. */
    twoPerson: boolean('two_person').notNull().default(false),
    /** The last movement in the ledger when a count was opened; what is "expected" is the ledger up to it. */
    snapshotMovementId: bigint('snapshot_movement_id', { mode: 'number' }),
    /** For a count by bin: the last line of the bin ledger when it opened. */
    snapshotBinMovementId: bigint('snapshot_bin_movement_id', { mode: 'number' }),
    /** For a count by bin: the container or bin it is limited to; none means the whole location. */
    scopeBinId: uuid('scope_bin_id').references((): AnyPgColumn => stockBins.id, { onDelete: 'restrict' }),
    reasonCode: text('reason_code'),
    note: text('note').notNull().default(''),
    sourceType: text('source_type'),
    sourceId: text('source_id'),
    createdBy: text('created_by').notNull(),
    requestedBy: text('requested_by'),
    requestedAt: timestamp('requested_at', { withTimezone: true }),
    approvedBy: text('approved_by'),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    shippedBy: text('shipped_by'),
    shippedAt: timestamp('shipped_at', { withTimezone: true }),
    lastReceivedAt: timestamp('last_received_at', { withTimezone: true }),
    closedAt: timestamp('closed_at', { withTimezone: true }),
    postedBy: text('posted_by'),
    postedAt: timestamp('posted_at', { withTimezone: true }),
    cancelledBy: text('cancelled_by'),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    cancelReason: text('cancel_reason'),
    /** Raised by every change, so two people editing the same draft cannot overwrite each other. */
    version: integer('version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('stock_documents_company_number_uidx').on(t.companyId, t.number),
    index('stock_documents_kind_state_idx').on(t.companyId, t.kind, t.state, t.createdAt),
    index('stock_documents_from_idx').on(t.fromLocationId),
    index('stock_documents_to_idx').on(t.toLocationId),
    index('stock_documents_open_transit_idx')
      .on(t.transitLocationId)
      .where(sql`${t.transitLocationId} IS NOT NULL`),
    check('stock_documents_kind_chk', sql`${t.kind} IN ('transfer','count','adjustment')`),
    check(
      'stock_documents_state_chk',
      sql`${t.state} IN ('draft','requested','approved','shipped','partly_received','received','closed','cancelled','counting','counted','posted')`,
    ),
    check(
      'stock_documents_transfer_places_chk',
      sql`${t.kind} <> 'transfer' OR (${t.fromLocationId} IS NOT NULL AND ${t.toLocationId} IS NOT NULL AND ${t.fromLocationId} <> ${t.toLocationId})`,
    ),
    check(
      'stock_documents_count_place_chk',
      sql`${t.kind} <> 'count' OR (${t.fromLocationId} IS NOT NULL AND ${t.countMode} IN ('cycle','full','bin'))`,
    ),
  ],
);

export const stockDocumentLines = pgTable(
  'stock_document_lines',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    documentId: uuid('document_id')
      .notNull()
      .references(() => stockDocuments.id, { onDelete: 'restrict' }),
    lineNo: integer('line_no').notNull(),
    /** No foreign key: a document's history outlives the product (as the movement ledger does). */
    productId: text('product_id').notNull(),
    /** Transfer: the quantity asked for. */
    quantity: quantity('quantity').notNull().default(0),
    shippedQuantity: quantity('shipped_quantity').notNull().default(0),
    receivedQuantity: quantity('received_quantity').notNull().default(0),
    writtenOffQuantity: quantity('written_off_quantity').notNull().default(0),
    returnedQuantity: quantity('returned_quantity').notNull().default(0),
    /** A transfer on its way: how much of what is still on its way has been counted as arrived, kept until the count is recorded. Empty means not counted, which is taken as all of it. */
    arrivingQuantity: quantity('arriving_quantity'),
    /** The cost the goods carry, frozen when the transfer ships or the count posts. */
    unitCost: numeric('unit_cost', { precision: 14, scale: 4 }).notNull().default('0'),
    expectedQuantity: quantity('expected_quantity'),
    countedQuantity: quantity('counted_quantity'),
    /** The second person's figure on a two-person count, kept apart from the first. */
    secondQuantity: quantity('second_quantity'),
    secondBy: text('second_by'),
    secondAt: timestamp('second_at', { withTimezone: true }),
    countedBy: text('counted_by'),
    countedAt: timestamp('counted_at', { withTimezone: true }),
    varianceQuantity: quantity('variance_quantity'),
    /** A count by bin: the bin this line is in, and the batch, as counted. Empty for a count by product. */
    binId: uuid('bin_id').references((): AnyPgColumn => stockBins.id, { onDelete: 'restrict' }),
    lotCode: text('lot_code'),
    lotExpiresOn: date('lot_expires_on'),
    note: text('note').notNull().default(''),
    /** An adjustment line: more (in), less (out) or set to what is really there (set). `quantity` is the amount in the item's base unit (for set, `counted_quantity` is the figure). */
    adjustMode: text('adjust_mode'),
    /** An adjustment line: what was typed and in which unit, kept as typed beside the base quantity. */
    enteredQuantity: quantity('entered_quantity'),
    enteredUnitId: uuid('entered_unit_id').references(() => unitsOfMeasure.id, { onDelete: 'restrict' }),
    /** An adjustment line: the reason code from the company's list. */
    reasonCode: text('reason_code'),
    /** An adjustment line: the cost per base unit typed for stock added. Null means the item's cost was used. */
    costGiven: numeric('cost_given', { precision: 14, scale: 4 }),
  },
  (t) => [
    check('stock_document_lines_adjust_mode_chk', sql`${t.adjustMode} IS NULL OR ${t.adjustMode} IN ('in','out','set')`),
    uniqueIndex('stock_document_lines_product_uidx').on(
      t.documentId,
      t.productId,
      sql`coalesce(${t.binId}, '00000000-0000-0000-0000-000000000000'::uuid)`,
      sql`coalesce(lower(${t.lotCode}), '')`,
    ),
    uniqueIndex('stock_document_lines_no_uidx').on(t.documentId, t.lineNo),
    index('stock_document_lines_product_idx').on(t.productId),
    check(
      'stock_document_lines_quantity_chk',
      sql`${t.quantity} >= 0 AND ${t.shippedQuantity} >= 0 AND ${t.receivedQuantity} >= 0 AND ${t.writtenOffQuantity} >= 0 AND ${t.returnedQuantity} >= 0`,
    ),
    check('stock_document_lines_shipped_chk', sql`${t.shippedQuantity} <= ${t.quantity}`),
    check('stock_document_lines_arriving_chk', sql`${t.arrivingQuantity} IS NULL OR ${t.arrivingQuantity} >= 0`),
    check(
      'stock_document_lines_accounted_chk',
      sql`${t.receivedQuantity} + ${t.writtenOffQuantity} + ${t.returnedQuantity} <= ${t.shippedQuantity}`,
    ),
    check(
      'stock_document_lines_counted_chk',
      sql`${t.countedQuantity} IS NULL OR ${t.countedQuantity} >= 0`,
    ),
  ],
);
export type StockDocumentRow = typeof stockDocuments.$inferSelect;
export type StockDocumentLineRow = typeof stockDocumentLines.$inferSelect;

/**
 * Every time the new ledger was compared with the old counters: when, what it found, and why it ran (a person, the nightly job, or the
 * cut-over itself). The newest one is what the cut-over screen shows, and what a person looks at before switching over.
 */
export const stockIntegrityRuns = pgTable(
  'stock_integrity_runs',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    ranAt: timestamp('ran_at', { withTimezone: true }).notNull().defaultNow(),
    trigger: text('trigger').notNull(),
    ok: boolean('ok').notNull(),
    /** The counts and the first few differences, as the comparison reported them. */
    report: jsonb('report').$type<Record<string, unknown>>().notNull().default({}),
    ranBy: text('ran_by'),
  },
  (t) => [
    index('stock_integrity_runs_company_idx').on(t.companyId, t.ranAt),
    check('stock_integrity_runs_trigger_chk', sql`${t.trigger} IN ('manual','nightly','cutover')`),
  ],
);

/** Whether the old stock counters are mirrored into the new ledger (the shadow of the migration), and how far the backfill has got. */
/** The reasons a stock adjustment can give, one list per company. Used ones are stopped, never deleted. Design: docs/architecture/stock-adjustments.md. */
export const stockAdjustmentReasons = pgTable(
  'stock_adjustment_reasons',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    code: text('code').notNull(),
    name: text('name').notNull(),
    /** gain, loss or either. */
    direction: text('direction').notNull().default('either'),
    requiresNote: boolean('requires_note').notNull().default(false),
    /** Whatever its size, an adjustment with this reason needs a second person. */
    requiresApproval: boolean('requires_approval').notNull().default(false),
    /** A loss up to this share of what is on hand is expected and does not count toward the approval limit. */
    allowancePercent: numeric('allowance_percent', { precision: 5, scale: 2 }).notNull().default('0'),
    /** A loss with this reason is recorded as a write-off. */
    asWriteOff: boolean('as_write_off').notNull().default(false),
    isActive: boolean('is_active').notNull().default(true),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('stock_adjustment_reasons_code_uidx').on(t.companyId, t.code),
    check('stock_adjustment_reasons_direction_chk', sql`${t.direction} IN ('gain','loss','either')`),
    check('stock_adjustment_reasons_allowance_chk', sql`${t.allowancePercent} >= 0 AND ${t.allowancePercent} <= 100`),
  ],
);

/** How a company runs stock adjustments: who must agree, what may be typed, how stock added is valued. */
export const stockAdjustmentSettings = pgTable(
  'stock_adjustment_settings',
  {
    companyId: uuid('company_id')
      .primaryKey()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    alwaysApprove: boolean('always_approve').notNull().default(false),
    /** Stock added worth more than this needs a second person. 0 means no limit. */
    approvalGainValue: numeric('approval_gain_value', { precision: 14, scale: 2 }).notNull().default('0'),
    approvalLossValue: numeric('approval_loss_value', { precision: 14, scale: 2 }).notNull().default('0'),
    approverMustDiffer: boolean('approver_must_differ').notNull().default(true),
    otherUnits: boolean('other_units').notNull().default(true),
    allowSetMode: boolean('allow_set_mode').notNull().default(true),
    gainCostRule: text('gain_cost_rule').notNull().default('item_cost'),
    requireNote: boolean('require_note').notNull().default(false),
    allowBelowReserved: boolean('allow_below_reserved').notNull().default(false),
    postWhenReady: boolean('post_when_ready').notNull().default(true),
    updatedBy: text('updated_by').notNull().default(''),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('stock_adjustment_settings_cost_rule_chk', sql`${t.gainCostRule} IN ('item_cost','entered','entered_or_item')`),
    check('stock_adjustment_settings_limits_chk', sql`${t.approvalGainValue} >= 0 AND ${t.approvalLossValue} >= 0`),
  ],
);

/** How a company receives goods from vendors: where they go, whether the receiver sees the ordered quantity, which units may be used at the dock. */
export const receivingSettings = pgTable('receiving_settings', {
  companyId: uuid('company_id')
    .primaryKey()
    .references(() => companySettings.id, { onDelete: 'cascade' }),
  /** Where received goods go when the note does not say. Empty means the default location. */
  locationId: uuid('location_id').references(() => stockLocations.id, { onDelete: 'restrict' }),
  /** The receiver counts without seeing what was ordered or what is still to come. */
  blindReceiving: boolean('blind_receiving').notNull().default(false),
  /** Where goods held for inspection are put. Empty means holding is not offered. */
  quarantineLocationId: uuid('quarantine_location_id').references(() => stockLocations.id, { onDelete: 'restrict' }),
  /** Goods with fewer days of life left than this are not taken without a second person. 0 means no minimum. */
  minShelfLifeDays: integer('min_shelf_life_days').notNull().default(0),
  /** What happens when more arrives than the order and its tolerance allow: `refuse`, or `approval` (a second person may accept it). */
  overDeliveryAction: text('over_delivery_action').notNull().default('refuse'),
  /** A note worth more than this needs a second person. 0 means no limit. */
  approvalValue: numeric('approval_value', { precision: 14, scale: 2 }).notNull().default('0'),
  approverMustDiffer: boolean('approver_must_differ').notNull().default(true),
  /** Goods may be received with no order, by people allowed to, up to a value. */
  allowNoOrder: boolean('allow_no_order').notNull().default(false),
  noOrderMaxValue: numeric('no_order_max_value', { precision: 14, scale: 2 }).notNull().default('0'),
  /** Where goods received under duty suspension are put: a place that does not sell, until duty is paid and they are moved out. */
  bondedLocationId: uuid('bonded_location_id').references(() => stockLocations.id, { onDelete: 'restrict' }),
  /** Goods may not be refused without a photograph or paper attached to the note. */
  photoForRefusals: boolean('photo_for_refusals').notNull().default(false),
  /** Goods that arrive warmer than this (degrees C) need a second person. Empty means no limit. */
  temperatureLimitC: numeric('temperature_limit_c', { precision: 5, scale: 1 }),
  /** The vendor is told by email when a delivery was refused in part, came short, or came over the order. */
  notifyVendor: boolean('notify_vendor').notNull().default(true),
  /** Items of this category are returnable containers (crates, kegs, bottles with a deposit): the vendor is owed them back. */
  containerCategoryId: text('container_category_id').references(() => categories.id, { onDelete: 'set null' }),
  /** Goods may be counted in a case, pack or other unit of the item, not only in its own unit. */
  otherUnits: boolean('other_units').notNull().default(true),
  updatedBy: text('updated_by').notNull().default(''),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  check('receiving_settings_action_chk', sql`${t.overDeliveryAction} IN ('refuse','approval')`),
  check('receiving_settings_limits_chk', sql`${t.minShelfLifeDays} >= 0 AND ${t.approvalValue} >= 0 AND ${t.noOrderMaxValue} >= 0`),
]);

/** Why goods are refused at the dock, and what happens to them. A company starts with a list and may change it. */
export const receivingReasons = pgTable(
  'receiving_reasons',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id').notNull().references(() => companySettings.id, { onDelete: 'cascade' }),
    code: text('code').notNull(),
    name: text('name').notNull(),
    disposition: text('disposition').notNull().default('return'),
    isActive: boolean('is_active').notNull().default(true),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('receiving_reasons_code_uidx').on(t.companyId, t.code),
    check('receiving_reasons_disposition_chk', sql`${t.disposition} IN ('return','dispose')`),
  ],
);

/** Rules that differ from the company's for one vendor, one item category, or the two together. A blank figure means the company's own. */
export const receivingRules = pgTable(
  'receiving_rules',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id').notNull().references(() => companySettings.id, { onDelete: 'cascade' }),
    vendorId: uuid('vendor_id').references(() => vendors.id, { onDelete: 'cascade' }),
    categoryId: text('category_id').references(() => categories.id, { onDelete: 'cascade' }),
    overPercent: numeric('over_percent', { precision: 5, scale: 2 }),
    minShelfLifeDays: integer('min_shelf_life_days'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('receiving_rules_scope_uidx').on(t.companyId, sql`coalesce(${t.vendorId}::text, '')`, sql`coalesce(${t.categoryId}, '')`),
    check('receiving_rules_scope_chk', sql`${t.vendorId} IS NOT NULL OR ${t.categoryId} IS NOT NULL`),
    check('receiving_rules_figures_chk', sql`(${t.overPercent} IS NULL OR (${t.overPercent} >= 0 AND ${t.overPercent} <= 100)) AND (${t.minShelfLifeDays} IS NULL OR ${t.minShelfLifeDays} >= 0)`),
  ],
);

export const stockSettings = pgTable('stock_settings', {
  companyId: uuid('company_id')
    .primaryKey()
    .references(() => companySettings.id, { onDelete: 'cascade' }),
  shadowWrite: boolean('shadow_write').notNull().default(false),
  /**
   * Whether the per-location ledger is the truth for reservations and for the product counters, which then follow the balances.
   * Switching it on belongs to the cut-over (design §10, steps 3 and 4); nothing exposes it before the stock documents exist.
   */
  ledgerMode: boolean('ledger_mode').notNull().default(false),
  /** Whether a transfer needs a second person to approve it before it can be shipped. */
  transferRequiresApproval: boolean('transfer_requires_approval').notNull().default(false),
  /** A count whose differences are worth more than this needs a second person to approve it. 0 means never. */
  countApprovalValue: numeric('count_approval_value', { precision: 14, scale: 2 })
    .notNull()
    .default('0'),
  /** How long an unpaid shop order holds stock, in minutes. 0 holds it until the order is settled or released (today's behaviour). */
  unpaidHoldMinutes: integer('unpaid_hold_minutes').notNull().default(0),
  /**
   * When the stock of an order that is delivered leaves the shelf: 'payment' (always, and today's behaviour), 'dispatch' (as each
   * delivery goes out) or 'delivery' (as each delivery arrives). The later two need the ledger, which can issue part of a hold.
   */
  issueMoment: text('issue_moment').notNull().default('payment'),
  /** Backfill progress: the last product id handled, and when it finished. */
  backfillCursor: text('backfill_cursor'),
  backfillDoneAt: timestamp('backfill_done_at', { withTimezone: true }),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [check('stock_settings_issue_moment_chk', sql`${t.issueMoment} IN ('payment','dispatch','delivery')`)]);
/**
 * A batch of a product, with the date it expires. Lots are made when stock is received or counted; once stock has moved, only the
 * state changes. Design: docs/architecture/bins-and-putaway.md §4.6. Nothing makes lots until slice B-2.
 */
export const stockLots = pgTable(
  'stock_lots',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    productId: text('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    code: text('code').notNull(),
    manufacturedOn: date('manufactured_on'),
    expiresOn: date('expires_on'),
    receivedOn: date('received_on'),
    supplierLot: text('supplier_lot'),
    state: text('state').notNull().default('ok'),
    stateReason: text('state_reason'),
    createdBy: text('created_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('stock_lots_product_code_uidx').on(t.productId, sql`lower(${t.code})`),
    check('stock_lots_state_chk', sql`${t.state} IN ('ok','hold','recalled','expired')`),
  ],
);

/**
 * What is in each bin: one row per product, bin and lot. The bin side of the stock, under the location's balance; for a location
 * switched on for bins the rows of a product add up to the location's on hand. Design: §4.7.
 */
export const stockBinBalances = pgTable(
  'stock_bin_balances',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    locationId: uuid('location_id')
      .notNull()
      .references(() => stockLocations.id, { onDelete: 'restrict' }),
    productId: text('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    binId: uuid('bin_id')
      .notNull()
      .references(() => stockBins.id, { onDelete: 'restrict' }),
    lotId: uuid('lot_id').references(() => stockLots.id, { onDelete: 'restrict' }),
    expiresOn: date('expires_on'),
    onHand: quantity('on_hand').notNull().default(0),
    /** Held by open pick tasks (from slice B-4); never more than is there. */
    allocated: quantity('allocated').notNull().default(0),
    /** True when the bin's type is not for sale or the lot is not ok: this stock is counted in the location's `unavailable`. */
    unavailable: boolean('unavailable').notNull().default(false),
    version: integer('version').notNull().default(1),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    lastMovedAt: timestamp('last_moved_at', { withTimezone: true }).notNull().defaultNow(),
    lastCountedAt: timestamp('last_counted_at', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('stock_bin_balances_key_uidx').on(
      t.locationId,
      t.productId,
      t.binId,
      sql`coalesce(${t.lotId}, '00000000-0000-0000-0000-000000000000'::uuid)`,
    ),
    index('stock_bin_balances_bin_idx').on(t.binId),
    index('stock_bin_balances_product_idx').on(t.locationId, t.productId),
    // The search for what to take first: oldest expiry first, among what can be sold and is not already promised to a pick.
    index('stock_bin_balances_fefo_idx')
      .on(t.locationId, t.productId, sql`${t.expiresOn} nulls last`, t.lastMovedAt)
      .where(sql`${t.onHand} > ${t.allocated} AND NOT ${t.unavailable}`),
    check('stock_bin_balances_onhand_chk', sql`${t.onHand} >= 0`),
    check('stock_bin_balances_allocated_chk', sql`${t.allocated} >= 0 AND ${t.allocated} <= ${t.onHand}`),
  ],
);

/** The kinds of change the bin ledger records. */
export const BIN_MOVEMENT_KINDS = ['receipt', 'issue', 'move_out', 'move_in', 'count_variance', 'adjust', 'status_change', 'opening', 'wind_down'] as const;

/**
 * The bin ledger: every change of what is in a bin, append-only. A change that alters the location's stock points at the
 * `stock_movements` row it belongs to; a move inside the location points at none and posts nothing to the books. Design: §4.8.
 */
export const stockBinMovements = pgTable(
  'stock_bin_movements',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    companyId: uuid('company_id').notNull(),
    locationId: uuid('location_id')
      .notNull()
      .references(() => stockLocations.id, { onDelete: 'restrict' }),
    productId: text('product_id').notNull(),
    lotId: uuid('lot_id').references(() => stockLots.id, { onDelete: 'restrict' }),
    binId: uuid('bin_id')
      .notNull()
      .references(() => stockBins.id, { onDelete: 'restrict' }),
    quantity: quantity('quantity').notNull(),
    kind: text('kind').notNull(),
    movementId: bigint('movement_id', { mode: 'number' }).references((): AnyPgColumn => stockMovements.id, { onDelete: 'restrict' }),
    /** Joins the two halves of a move inside the location. */
    pairId: uuid('pair_id'),
    documentType: text('document_type'),
    documentId: text('document_id'),
    documentLineId: text('document_line_id'),
    reasonCode: text('reason_code'),
    actorType: text('actor_type').notNull().default('system'),
    actorId: text('actor_id'),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull().defaultNow(),
    recordedAt: timestamp('recorded_at', { withTimezone: true }).notNull().defaultNow(),
    correlationId: text('correlation_id'),
    note: text('note').notNull().default(''),
  },
  (t) => [
    index('stock_bin_movements_bin_idx').on(t.binId, t.id),
    index('stock_bin_movements_product_idx').on(t.productId, t.locationId, t.id),
    index('stock_bin_movements_movement_idx').on(t.movementId),
    index('stock_bin_movements_document_idx').on(t.documentType, t.documentId),
    // The same line of the same document changes the same bin and lot in the same way once, so a retry changes nothing.
    uniqueIndex('stock_bin_movements_document_line_uidx')
      .on(t.documentType, t.documentId, t.documentLineId, t.productId, t.binId, sql`coalesce(${t.lotId}, '00000000-0000-0000-0000-000000000000'::uuid)`, t.kind)
      .where(sql`${t.documentLineId} IS NOT NULL`),
    check('stock_bin_movements_quantity_chk', sql`${t.quantity} <> 0`),
    check('stock_bin_movements_kind_chk', sql`${t.kind} IN (${sql.raw(BIN_MOVEMENT_KINDS.map((x) => `'${x}'`).join(','))})`),
    check('stock_bin_movements_pair_chk', sql`${t.kind} NOT IN ('move_out','move_in') OR ${t.pairId} IS NOT NULL`),
  ],
);

/**
 * Put-away rules (and, later, removal rules) as data: when each applies, how it chooses, where it looks. Only a draft can be edited;
 * publishing makes it active, and a rule that replaces another retires it in the same step. Design: §4.9.
 */
export const stockBinRules = pgTable(
  'stock_bin_rules',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    /** Empty means every location that uses bins. */
    locationId: uuid('location_id').references(() => stockLocations.id, { onDelete: 'restrict' }),
    kind: text('kind').notNull().default('put_away'),
    name: text('name').notNull(),
    sequence: integer('sequence').notNull().default(100),
    state: text('state').notNull().default('draft'),
    conditions: jsonb('conditions').$type<Record<string, unknown>>().notNull().default({}),
    method: text('method').notNull(),
    target: jsonb('target').$type<Record<string, unknown>>().notNull().default({}),
    tieBreaks: text('tie_breaks').array().notNull().default(sql`ARRAY['ranking','pick_sequence']::text[]`),
    respectCapacity: boolean('respect_capacity').notNull().default(true),
    respectClass: boolean('respect_class').notNull().default(true),
    respectMixing: boolean('respect_mixing').notNull().default(true),
    /** Why a safeguard is switched off; needed whenever one is. */
    constraintReason: text('constraint_reason'),
    /** The active rule this draft will replace when it is published. */
    replacesId: uuid('replaces_id').references((): AnyPgColumn => stockBinRules.id, { onDelete: 'set null' }),
    version: integer('version').notNull().default(1),
    createdBy: text('created_by').notNull(),
    publishedBy: text('published_by'),
    publishedAt: timestamp('published_at', { withTimezone: true }),
    retiredAt: timestamp('retired_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('stock_bin_rules_active_idx').on(t.companyId, t.kind, t.sequence).where(sql`${t.state} = 'active'`),
    index('stock_bin_rules_location_idx').on(t.locationId),
    check('stock_bin_rules_kind_chk', sql`${t.kind} IN ('put_away','removal')`),
    check('stock_bin_rules_state_chk', sql`${t.state} IN ('draft','active','retired')`),
    check(
      'stock_bin_rules_method_chk',
      sql`${t.kind} <> 'put_away' OR ${t.method} IN ('pick_face','default_bin','same_product_same_lot','same_product','empty_bin','bulk_by_capacity','nearest_to_dock','fixed_bin')`,
    ),
    check(
      'stock_bin_rules_removal_method_chk',
      sql`${t.kind} <> 'removal' OR ${t.method} IN ('fefo','fifo','lifo','fewest_bins','pick_face_first','nearest','whole_pallet_first')`,
    ),
    check('stock_bin_rules_published_chk', sql`${t.state} = 'draft' OR ${t.publishedAt} IS NOT NULL`),
    check(
      'stock_bin_rules_reason_chk',
      sql`(${t.respectCapacity} AND ${t.respectClass} AND ${t.respectMixing}) OR (${t.constraintReason} IS NOT NULL AND ${t.constraintReason} <> '')`,
    ),
  ],
);

/**
 * The bin a category's products go to when a receipt names no bin and the product has none of its own (the second step of the
 * default-bin ladder). One per category and location. Design: §4.5.
 */
export const stockCategoryBins = pgTable(
  'stock_category_bins',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    locationId: uuid('location_id')
      .notNull()
      .references(() => stockLocations.id, { onDelete: 'cascade' }),
    categoryId: text('category_id')
      .notNull()
      .references(() => categories.id, { onDelete: 'cascade' }),
    binId: uuid('bin_id')
      .notNull()
      .references(() => stockBins.id, { onDelete: 'restrict' }),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('stock_category_bins_uidx').on(t.locationId, t.categoryId), index('stock_category_bins_bin_idx').on(t.binId)],
);

/**
 * A list of jobs for the people on the warehouse floor: put goods away, pick an order, refill a pick face, move stock, count a bin.
 * Numbered from its own series. Design: §4.10.
 */
export const stockTaskLists = pgTable(
  'stock_task_lists',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    locationId: uuid('location_id')
      .notNull()
      .references(() => stockLocations.id, { onDelete: 'restrict' }),
    number: text('number').notNull(),
    kind: text('kind').notNull(),
    state: text('state').notNull().default('open'),
    /** What the list was made for: a delivery, an order, a transfer, a van load or a count. */
    sourceType: text('source_type'),
    sourceId: text('source_id'),
    assigneeUserId: text('assignee_user_id'),
    priority: integer('priority').notNull().default(0),
    note: text('note').notNull().default(''),
    /** What the removal rule needs to know about who the goods are for: the customer, the day of delivery, the channel. */
    context: jsonb('context').$type<Record<string, unknown>>().notNull().default({}),
    createdBy: text('created_by').notNull(),
    assignedAt: timestamp('assigned_at', { withTimezone: true }),
    startedAt: timestamp('started_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    cancelledReason: text('cancelled_reason'),
    version: integer('version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('stock_task_lists_number_uidx').on(t.companyId, t.number),
    index('stock_task_lists_open_idx').on(t.companyId, t.kind, t.state, t.createdAt),
    index('stock_task_lists_assignee_idx').on(t.assigneeUserId, t.state),
    index('stock_task_lists_source_idx').on(t.sourceType, t.sourceId),
    check('stock_task_lists_kind_chk', sql`${t.kind} IN ('put_away','pick','replenish','move','count')`),
    check('stock_task_lists_state_chk', sql`${t.state} IN ('open','assigned','in_progress','done','partly_done','cancelled')`),
    check('stock_task_lists_cancel_chk', sql`${t.state} <> 'cancelled' OR (${t.cancelledReason} IS NOT NULL AND ${t.cancelledReason} <> '')`),
  ],
);

/** One job on a list: take this much of this product (this batch) from here and put it there, in walking order. */
export const stockTasks = pgTable(
  'stock_tasks',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    listId: uuid('list_id')
      .notNull()
      .references(() => stockTaskLists.id, { onDelete: 'cascade' }),
    sequence: integer('sequence').notNull(),
    productId: text('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    lotId: uuid('lot_id').references(() => stockLots.id, { onDelete: 'restrict' }),
    /** Either end may be empty: goods taken off a truck have no bin yet, goods sent out have none after. */
    fromBinId: uuid('from_bin_id').references(() => stockBins.id, { onDelete: 'restrict' }),
    toBinId: uuid('to_bin_id').references(() => stockBins.id, { onDelete: 'restrict' }),
    quantity: quantity('quantity').notNull(),
    quantityDone: quantity('quantity_done').notNull().default(0),
    /** For a pick: how much of what was picked has left the location, so stock that is issued is not issued twice. */
    quantityIssued: quantity('quantity_issued').notNull().default(0),
    state: text('state').notNull().default('open'),
    sourceLineId: text('source_line_id'),
    ruleId: uuid('rule_id').references(() => stockBinRules.id, { onDelete: 'set null' }),
    /** Why here, in plain words: which rule, which tie-break, what was free. */
    trace: text('trace').notNull().default(''),
    doneBy: text('done_by'),
    doneAt: timestamp('done_at', { withTimezone: true }),
    /** Where it was really put, when the person chose another bin than the one suggested. */
    doneToBinId: uuid('done_to_bin_id').references(() => stockBins.id, { onDelete: 'restrict' }),
    overrideReason: text('override_reason'),
    shortReason: text('short_reason'),
    /** The phone's clock when it was confirmed, kept beside the server time and never used for order. */
    deviceTime: timestamp('device_time', { withTimezone: true }),
    /** Sent by the phone so a confirmation that is sent twice changes nothing. */
    clientKey: text('client_key'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('stock_tasks_list_seq_uidx').on(t.listId, t.sequence),
    uniqueIndex('stock_tasks_client_key_uidx').on(t.companyId, t.clientKey).where(sql`${t.clientKey} IS NOT NULL`),
    index('stock_tasks_from_open_idx').on(t.fromBinId, t.productId).where(sql`${t.state} = 'open'`),
    index('stock_tasks_to_open_idx').on(t.toBinId).where(sql`${t.state} = 'open'`),
    index('stock_tasks_source_idx').on(t.companyId, t.sourceLineId),
    index('stock_tasks_product_idx').on(t.companyId, t.productId, t.state),
    check('stock_tasks_state_chk', sql`${t.state} IN ('open','done','short','skipped','cancelled')`),
    check('stock_tasks_quantity_chk', sql`${t.quantity} > 0 AND ${t.quantityDone} >= 0 AND ${t.quantityDone} <= ${t.quantity} AND ${t.quantityIssued} >= 0 AND ${t.quantityIssued} <= ${t.quantityDone}`),
    check('stock_tasks_short_chk', sql`${t.state} <> 'short' OR (${t.shortReason} IS NOT NULL AND ${t.shortReason} <> '')`),
  ],
);

/** When each part of a location is counted again: by zone, by how fast the products move, every so many days. */
export const stockCountSchedules = pgTable(
  'stock_count_schedules',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    locationId: uuid('location_id')
      .notNull()
      .references(() => stockLocations.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    /** Limits the count to one container or bin; empty means the whole location. */
    scopeBinId: uuid('scope_bin_id').references(() => stockBins.id, { onDelete: 'restrict' }),
    /** Only products of this velocity class (A, B or C); empty means all. */
    velocityClass: text('velocity_class'),
    everyDays: integer('every_days').notNull(),
    nextDueOn: date('next_due_on').notNull(),
    blind: boolean('blind').notNull().default(true),
    /** A second person counts the same bins without seeing the first count, and the two must agree. */
    twoPerson: boolean('two_person').notNull().default(false),
    isActive: boolean('is_active').notNull().default(true),
    lastRunOn: date('last_run_on'),
    version: integer('version').notNull().default(1),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('stock_count_schedules_due_idx').on(t.companyId, t.nextDueOn).where(sql`${t.isActive}`),
    check('stock_count_schedules_days_chk', sql`${t.everyDays} BETWEEN 1 AND 366`),
    check('stock_count_schedules_class_chk', sql`${t.velocityClass} IS NULL OR ${t.velocityClass} IN ('A','B','C')`),
  ],
);

/** The result of each check of the bin ledgers against the location ledgers (I1 to I6 and the extra findings), kept so a person can see when it last passed. */
export const stockBinChecks = pgTable(
  'stock_bin_checks',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    ranAt: timestamp('ran_at', { withTimezone: true }).notNull().defaultNow(),
    trigger: text('trigger').notNull(),
    ok: boolean('ok').notNull(),
    findings: jsonb('findings').$type<Record<string, unknown>[]>().notNull().default([]),
    ranBy: text('ran_by'),
  },
  (t) => [index('stock_bin_checks_company_idx').on(t.companyId, t.ranAt), check('stock_bin_checks_trigger_chk', sql`${t.trigger} IN ('manual','nightly')`)],
);

export type StockLocationRow = typeof stockLocations.$inferSelect;
export type StockBinTypeRow = typeof stockBinTypes.$inferSelect;
export type StockBinRow = typeof stockBins.$inferSelect;
export type StockBalanceRow = typeof stockBalances.$inferSelect;
export type StockMovementRow = typeof stockMovements.$inferSelect;

/**
 * Gateway transaction record for a single payment attempt.
 *
 * Distinct from `payment_attempts` (the branch-scoped, credential-aware
 * provider flow) and from `transaction_ledger_entries` (the financial journal).
 * This is the operational record the reconciliation screen and the legacy
 * M-Pesa / Pesapal callbacks read and write.
 */
export const paymentTransactions = pgTable(
  'payment_transactions',
  {
    id: text('id').primaryKey(),
    orderId: text('order_id').notNull(),
    orderNumber: text('order_number').notNull().default(''),
    gatewayProvider: text('gateway_provider').notNull(),
    transactionReference: text('transaction_reference').notNull(),
    externalReference: text('external_reference'),
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull().default('0'),
    currency: text('currency').notNull(),
    status: text('status').notNull().default('initiated'),
    customerPhone: text('customer_phone'),
    customerEmail: text('customer_email'),
    requestPayload: jsonb('request_payload').$type<Record<string, unknown>>().notNull().default({}),
    responsePayload: jsonb('response_payload')
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    ipnStatus: text('ipn_status').notNull().default('pending'),
    reconciliationStatus: text('reconciliation_status').notNull().default('pending'),
    errorMessage: text('error_message'),
    // Callback/webhook linkage for async processing
    callbackPayload: jsonb('callback_payload').$type<Record<string, unknown>>(),
    callbackReceivedAt: timestamp('callback_received_at', { withTimezone: true }),
    callbackProcessedAt: timestamp('callback_processed_at', { withTimezone: true }),
    callbackAuditId: uuid('callback_audit_id').references(() => integrationAuditLog.id, {
      onDelete: 'set null',
    }),
    queueJobId: text('queue_job_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('payment_transactions_order_idx').on(t.orderId),
    index('payment_transactions_ref_idx').on(t.transactionReference),
    index('payment_transactions_status_idx').on(t.status),
    index('payment_transactions_settled_idx')
      .on(t.updatedAt)
      .where(sql`${t.status} = 'successful'`),
    index('payment_transactions_callback_audit_idx').on(t.callbackAuditId),
  ],
);

/** Outcome of matching a gateway transaction against its order. */
/**
 * Server-side session records for the legacy `AuthService` login path, so
 * sessions survive a process restart. The token is a bearer secret, therefore
 * only a hash is stored and the plaintext is returned to the caller once.
 */
export const userSessions = pgTable(
  'user_sessions',
  {
    id: text('id').primaryKey(),
    tokenHash: text('token_hash').notNull().unique(),
    userId: text('user_id').notNull(),
    email: text('email').notNull().default(''),
    name: text('name').notNull().default(''),
    role: text('role').notNull().default('customer'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('user_sessions_user_idx').on(t.userId)],
);

/**
 * Unified audit log for ALL outbound HTTP calls and inbound webhooks.
 * Replaces ad-hoc logging in payment services, email, SMS, etc.
 * Encrypted payloads at rest; headers sanitized.
 */
export const integrationAuditLog = pgTable(
  'integration_audit_log',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    correlationId: text('correlation_id').notNull(),
    direction: text('direction', { enum: ['outbound', 'inbound'] }).notNull(),
    provider: text('provider').notNull(),
    operation: text('operation').notNull(),
    requestPayload: jsonb('request_payload').$type<Record<string, unknown>>(),
    responsePayload: jsonb('response_payload').$type<Record<string, unknown>>(),
    requestHeaders: jsonb('request_headers').$type<Record<string, string>>(),
    responseHeaders: jsonb('response_headers').$type<Record<string, string>>(),
    httpMethod: text('http_method'),
    url: text('url'),
    statusCode: integer('status_code'),
    errorCode: text('error_code'),
    errorMessage: text('error_message'),
    durationMs: integer('duration_ms'),
    requestSentAt: timestamp('request_sent_at', { withTimezone: true }),
    responseReceivedAt: timestamp('response_received_at', { withTimezone: true }),
    callbackReceivedAt: timestamp('callback_received_at', { withTimezone: true }),
    callbackPayload: jsonb('callback_payload').$type<Record<string, unknown>>(),
    retryCount: integer('retry_count').notNull().default(0),
    queueJobId: text('queue_job_id'),
    /** Which provider connection, and which operation, this call or callback belongs to. */
    providerId: uuid('provider_id'),
    operationId: uuid('operation_id'),
    /** Who called us (inbound): the address the request came from. */
    sourceIp: text('source_ip'),
    companyId: uuid('company_id'),
    /** The request body exactly as it was sent or as it arrived, before anything was read from it. Credentials in a header are replaced. */
    requestBodyText: text('request_body_text'),
    /** The answer exactly as it was received (outbound) or as we sent it back (inbound). */
    responseBodyText: text('response_body_text'),
    /** The server we called, as the address its name resolved to. */
    remoteIp: text('remote_ip'),
    /** The software that sent the request (inbound: the caller's User-Agent; outbound: ours) and the one that answered (its Server header). */
    userAgent: text('user_agent'),
    remoteAgent: text('remote_agent'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    retentionUntil: timestamp('retention_until', { withTimezone: true }),
  },
  (t) => [
    index('integration_audit_provider_created_idx').on(t.providerId, t.createdAt),
    index('integration_audit_correlation_idx').on(t.correlationId),
    index('integration_audit_provider_op_idx').on(t.provider, t.operation),
    index('integration_audit_created_idx').on(t.createdAt),
    index('integration_audit_queue_job_idx').on(t.queueJobId),
    index('integration_audit_operation_idx').on(t.operationId),
    index('integration_audit_retention_idx').on(t.retentionUntil),
  ],
);

export const reconciliationLogs = pgTable(
  'reconciliation_logs',
  {
    id: text('id').primaryKey(),
    transactionId: text('transaction_id').notNull().default(''),
    orderId: text('order_id').notNull(),
    orderNumber: text('order_number').notNull().default(''),
    provider: text('provider').notNull(),
    reconciliationType: text('reconciliation_type').notNull().default('manual_override'),
    orderTotal: numeric('order_total', { precision: 14, scale: 2 }).notNull().default('0'),
    receivedAmount: numeric('received_amount', { precision: 14, scale: 2 }).notNull().default('0'),
    discrepancyFound: boolean('discrepancy_found').notNull().default(false),
    discrepancyType: text('discrepancy_type').notNull().default('none'),
    status: text('status').notNull().default('matched'),
    details: text('details').notNull().default(''),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('reconciliation_logs_order_idx').on(t.orderId),
    index('reconciliation_logs_transaction_idx').on(t.transactionId),
    index('reconciliation_logs_created_idx').on(t.createdAt),
  ],
);

/** Per-company gross-margin approval floor for sales quotes. */
/**
 * A till: where cash sales are rung up, in one branch. A person works a shift on it (docs/architecture/selling-documents.md section 4.5).
 */
export const registers = pgTable(
  'registers',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => branches.id, { onDelete: 'restrict' }),
    name: text('name').notNull(),
    /** The cash account this till's money is kept in (the books): where a difference at the close is written against. */
    cashAccountId: uuid('cash_account_id').references(() => bankAccounts.id, { onDelete: 'restrict' }),
    isActive: boolean('is_active').notNull().default(true),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('registers_branch_name_uidx').on(t.companyId, t.branchId, t.name)],
);

/**
 * One person's period on one register: opened with a counted float, closed with a counted declaration, a difference with its reason, and
 * a Z report number. One open shift per register and per person; a closed shift is never changed (a trigger refuses).
 */
export const shifts = pgTable(
  'shifts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    registerId: uuid('register_id')
      .notNull()
      .references(() => registers.id, { onDelete: 'restrict' }),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => branches.id, { onDelete: 'restrict' }),
    status: text('status').$type<'open' | 'closing' | 'closed'>().notNull().default('open'),
    openedBy: text('opened_by').notNull(),
    openedAt: timestamp('opened_at', { withTimezone: true }).notNull().defaultNow(),
    openingFloat: numeric('opening_float', { precision: 14, scale: 2 }).notNull(),
    openingCounted: jsonb('opening_counted').$type<{ value: number; count: number }[]>().notNull().default([]),
    closedBy: text('closed_by'),
    closedAt: timestamp('closed_at', { withTimezone: true }),
    declaredCash: numeric('declared_cash', { precision: 14, scale: 2 }),
    closingCounted: jsonb('closing_counted').$type<{ value: number; count: number }[]>().notNull().default([]),
    expectedCash: numeric('expected_cash', { precision: 14, scale: 2 }),
    variance: numeric('variance', { precision: 14, scale: 2 }),
    varianceReason: text('variance_reason'),
    /** What the shift's figures were when it closed (paid in, paid out, cash sales), kept so the Z report never changes. */
    closingFigures: jsonb('closing_figures').$type<Record<string, number>>(),
    zNumber: text('z_number'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('shifts_one_open_per_register_uidx').on(t.registerId).where(sql`${t.status} IN ('open', 'closing')`),
    uniqueIndex('shifts_one_open_per_person_uidx').on(t.openedBy).where(sql`${t.status} IN ('open', 'closing')`),
    uniqueIndex('shifts_z_number_uidx').on(t.companyId, t.zNumber).where(sql`${t.zNumber} IS NOT NULL`),
    index('shifts_company_opened_idx').on(t.companyId, t.openedAt),
    check('shifts_status_chk', sql`${t.status} IN ('open', 'closing', 'closed')`),
    check('shifts_closed_chk', sql`(${t.status} IN ('open', 'closing') AND ${t.closedAt} IS NULL) OR (${t.status} = 'closed' AND ${t.closedAt} IS NOT NULL AND ${t.declaredCash} IS NOT NULL AND ${t.zNumber} IS NOT NULL)`),
    check('shifts_float_chk', sql`${t.openingFloat} >= 0`),
  ],
);

/** Cash put into a till or taken out of it during a shift, each with its reason. */
export const shiftMovements = pgTable(
  'shift_movements',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    shiftId: uuid('shift_id')
      .notNull()
      .references(() => shifts.id, { onDelete: 'restrict' }),
    kind: text('kind').$type<'paid_in' | 'paid_out'>().notNull(),
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    reason: text('reason').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('shift_movements_shift_idx').on(t.shiftId, t.createdAt),
    check('shift_movements_kind_chk', sql`${t.kind} IN ('paid_in', 'paid_out')`),
    check('shift_movements_amount_chk', sql`${t.amount} > 0`),
  ],
);

/** How far a till may be out before only a supervisor can close its shift: an amount or a percent, either is enough. */
/**
 * A close the approval queue is deciding: the count, the figures it was worked out from and the reason, kept while the shift waits in
 * `closing` (no cash moves in that time). Approved, it closes the shift from exactly these figures; rejected or withdrawn, the shift is
 * open again for a recount.
 */
export const shiftCloseRequests = pgTable(
  'shift_close_requests',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    shiftId: uuid('shift_id').notNull().references(() => shifts.id, { onDelete: 'restrict' }),
    requestedBy: text('requested_by').notNull(),
    declaredCash: numeric('declared_cash', { precision: 14, scale: 2 }).notNull(),
    closingCounted: jsonb('closing_counted').$type<{ value: number; count: number }[]>().notNull().default(sql`'[]'::jsonb`),
    expectedCash: numeric('expected_cash', { precision: 14, scale: 2 }).notNull(),
    variance: numeric('variance', { precision: 14, scale: 2 }).notNull(),
    varianceReason: text('variance_reason').notNull(),
    closingFigures: jsonb('closing_figures').$type<{ paidIn: number; paidOut: number; cashSales: number; cashRefunds?: number }>().notNull(),
    status: text('status').$type<'pending' | 'approved' | 'rejected' | 'canceled'>().notNull().default('pending'),
    decisionNote: text('decision_note'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('shift_close_requests_one_pending_uidx').on(t.shiftId).where(sql`${t.status} = 'pending'`),
    index('shift_close_requests_shift_idx').on(t.shiftId, t.createdAt),
    check('shift_close_requests_status_chk', sql`${t.status} IN ('pending', 'approved', 'rejected', 'canceled')`),
  ],
);

/**
 * A return at the till: what was sent back from a counter sale, with the credit note that corrects the invoice, the refund of the money
 * and (for cash handed back at the till) the shift it came out of. One key per return makes a repeat find it; the steps (credit note,
 * goods back, refund asked, refund paid) are each safe to run again, so a return that stopped half way is finished from where it was.
 */
export const counterReturns = pgTable(
  'counter_returns',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id').notNull().references(() => companySettings.id, { onDelete: 'cascade' }),
    orderId: text('order_id').notNull().references(() => orders.id, { onDelete: 'restrict' }),
    idempotencyKey: text('idempotency_key').notNull(),
    creditNoteId: uuid('credit_note_id').references(() => creditNotes.id, { onDelete: 'restrict' }),
    refundId: uuid('refund_id').references(() => refundRequests.id, { onDelete: 'restrict' }),
    /** The shift the cash came out of, when it was handed back at the till. */
    shiftId: uuid('shift_id').references(() => shifts.id, { onDelete: 'restrict' }),
    requestedBy: text('requested_by').notNull(),
    reasonCode: text('reason_code').notNull(),
    reasonText: text('reason_text'),
    /** The goods came back in a state to be sold again and go back into stock. */
    restock: boolean('restock').notNull(),
    /** Where goods fit to be sold again are counted back, when it is not the default place (a van sale goes back on its van). */
    restockLocationId: uuid('restock_location_id').references(() => stockLocations.id, { onDelete: 'set null' }),
    stockBack: boolean('stock_back').notNull().default(false),
    refundMethodId: uuid('refund_method_id').references(() => paymentMethods.id, { onDelete: 'restrict' }),
    /** The phone number or details the refund is paid to, for a method that is not cash. */
    payoutDetails: jsonb('payout_details').$type<Record<string, string>>().notNull().default(sql`'{}'::jsonb`),
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    cashPaid: numeric('cash_paid', { precision: 14, scale: 2 }).notNull().default('0'),
    lines: jsonb('lines').$type<{ productId: string; quantity: number }[]>().notNull(),
    status: text('status').$type<'credited' | 'refund_pending' | 'refund_approved' | 'completed'>().notNull().default('credited'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('counter_returns_key_uidx').on(t.idempotencyKey),
    index('counter_returns_order_idx').on(t.orderId),
    index('counter_returns_shift_idx').on(t.shiftId).where(sql`${t.shiftId} IS NOT NULL`),
    check('counter_returns_status_chk', sql`${t.status} IN ('credited', 'refund_pending', 'refund_approved', 'completed')`),
    check('counter_returns_cash_chk', sql`${t.cashPaid} >= 0 AND ${t.cashPaid} <= ${t.amount} AND (${t.cashPaid} = 0 OR ${t.shiftId} IS NOT NULL)`),
  ],
);

/**
 * The closing difference of a shift on its way to the books: written at the close in the same transaction as the Z number, posted
 * afterwards (and retried) so that a set-up gap in the accounts never stops a till from being closed. Kept apart from `shifts`, which
 * never changes once closed. `amount` is counted less expected: negative is short.
 */
export const shiftVariancePostings = pgTable(
  'shift_variance_postings',
  {
    shiftId: uuid('shift_id').primaryKey().references(() => shifts.id, { onDelete: 'restrict' }),
    companyId: uuid('company_id').notNull().references(() => companySettings.id, { onDelete: 'cascade' }),
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    status: text('status').$type<'pending' | 'posted'>().notNull().default('pending'),
    /** Why it has not been posted yet, in words (an account not chosen, a period closed). */
    note: text('note'),
    attempts: integer('attempts').notNull().default(0),
    registerId: text('register_id'),
    bankEntryId: bigint('bank_entry_id', { mode: 'number' }),
    postedAt: timestamp('posted_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('shift_variance_postings_due_idx').on(t.createdAt).where(sql`${t.status} = 'pending'`),
    check('shift_variance_postings_status_chk', sql`${t.status} IN ('pending', 'posted')`),
    check('shift_variance_postings_amount_chk', sql`${t.amount} <> 0`),
  ],
);

/** Whether a company invoices part of an order (docs/architecture/partial-billing.md). Off by default; changed only with its own permission. */
export const billingSettings = pgTable('billing_settings', {
  companyId: uuid('company_id').primaryKey().references(() => companySettings.id, { onDelete: 'cascade' }),
  partialBilling: boolean('partial_billing').notNull().default(false),
  version: integer('version').notNull().default(1),
  updatedBy: text('updated_by').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/**
 * A part invoice: some lines of an order, by quantity, as a tax invoice of its own (its own number from the tax invoice series, its own
 * signing). Numbered 1, 2, 3 for the order. A billing is a document: it is never changed (only its KRA status is written, by signing).
 */
export const orderBillings = pgTable(
  'order_billings',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id').notNull().references(() => companySettings.id, { onDelete: 'cascade' }),
    orderId: text('order_id').notNull().references(() => orders.id, { onDelete: 'restrict' }),
    sequence: integer('sequence').notNull(),
    invoiceNumber: text('invoice_number').notNull(),
    goodsAmount: numeric('goods_amount', { precision: 14, scale: 2 }).notNull(),
    /** What this invoice takes beyond its goods: the delivery charge and any rounding, on the invoice that finishes the order. */
    remainderAmount: numeric('remainder_amount', { precision: 14, scale: 2 }).notNull().default('0'),
    taxAmount: numeric('tax_amount', { precision: 14, scale: 2 }).notNull(),
    totalAmount: numeric('total_amount', { precision: 14, scale: 2 }).notNull(),
    finishesOrder: boolean('finishes_order').notNull().default(false),
    kraStatus: text('kra_status').notNull().default('not_applicable'),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('order_billings_order_sequence_uidx').on(t.orderId, t.sequence),
    uniqueIndex('order_billings_invoice_number_uidx').on(t.invoiceNumber),
    index('order_billings_company_created_idx').on(t.companyId, t.createdAt),
    check('order_billings_amounts_chk', sql`${t.goodsAmount} > 0 AND ${t.remainderAmount} >= 0 AND ${t.totalAmount} = ${t.goodsAmount} + ${t.remainderAmount}`),
  ],
);

export const orderBillingLines = pgTable(
  'order_billing_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    billingId: uuid('billing_id').notNull().references(() => orderBillings.id, { onDelete: 'restrict' }),
    orderItemId: uuid('order_item_id').notNull().references(() => orderItems.id, { onDelete: 'restrict' }),
    productId: text('product_id').notNull(),
    description: text('description').notNull(),
    quantity: quantity('quantity').notNull(),
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
  },
  (t) => [
    index('order_billing_lines_billing_idx').on(t.billingId),
    index('order_billing_lines_item_idx').on(t.orderItemId),
    uniqueIndex('order_billing_lines_billing_item_uidx').on(t.billingId, t.orderItemId),
    check('order_billing_lines_chk', sql`${t.quantity} > 0 AND ${t.amount} >= 0`),
  ],
);

/** Whether tills may keep selling with no connection, and the limits that keep it honest (docs/architecture/offline-selling.md). Off by default; changed only with its own permission. */
export const offlineSellingSettings = pgTable('offline_selling_settings', {
  companyId: uuid('company_id').primaryKey().references(() => companySettings.id, { onDelete: 'cascade' }),
  enabled: boolean('enabled').notNull().default(false),
  /** The most (in KES) that may be sold offline in one shift. */
  maxPerShift: numeric('max_per_shift', { precision: 14, scale: 2 }).notNull().default('50000'),
  /** The longest (in hours) an offline sale may wait before it is sent. */
  maxHours: integer('max_hours').notNull().default(24),
  version: integer('version').notNull().default(1),
  updatedBy: text('updated_by').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/** How the company runs van sales and pre-sales: which modes are on and the rules every van day follows (docs/architecture/van-sales.md §16). Both modes are off until the company switches them on. */
export const vanSalesSettings = pgTable(
  'van_sales_settings',
  {
    companyId: uuid('company_id').primaryKey().references(() => companySettings.id, { onDelete: 'cascade' }),
    vanSell: boolean('van_sell').notNull().default(false),
    preSell: boolean('pre_sell').notNull().default(false),
    offRoute: text('off_route').notNull().default('allow'),
    overnightStock: boolean('overnight_stock').notNull().default(false),
    shortage: text('shortage').notNull().default('charge_rep'),
    /** A shortage worth more than this (KES, at cost) needs a second person; 0 means every shortage does. */
    shortageApprovalAbove: numeric('shortage_approval_above', { precision: 14, scale: 2 }).notNull().default('1000'),
    position: text('position').notNull().default('record'),
    nearMetres: integer('near_metres').notNull().default(200),
    /** A customer who pays a rep more than they owe: the extra is taken and held on their account, flagged for the office. Off: it is refused while the rep is online. */
    acceptExtraPayment: boolean('accept_extra_payment').notNull().default(true),
    /** A van holding more cash than its limit: `warn` tells the rep and the office and lets selling go on; `stop` refuses a cash sale or collection until cash is taken off the van. */
    cashLimitRule: text('cash_limit_rule').notNull().default('warn'),
    version: integer('version').notNull().default(1),
    updatedBy: text('updated_by').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('van_sales_settings_off_route_chk', sql`${t.offRoute} IN ('allow','refuse')`),
    check('van_sales_settings_shortage_chk', sql`${t.shortage} IN ('charge_rep','write_off')`),
    check('van_sales_settings_position_chk', sql`${t.position} IN ('record','require')`),
    check('van_sales_settings_limit_chk', sql`${t.shortageApprovalAbove} >= 0`),
    check('van_sales_settings_near_chk', sql`${t.nearMetres} BETWEEN 20 AND 5000`),
    check('van_sales_settings_cash_rule_chk', sql`${t.cashLimitRule} IN ('warn','stop')`),
  ],
);

/**
 * A van: one stock location (its stock) and one till (its cash), held together so the three can never drift apart
 * (docs/architecture/van-sales.md §4.1). A van is stopped, never deleted; its location and till stop and start with it.
 */
export const vans = pgTable(
  'vans',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id').notNull().references(() => companySettings.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id').notNull().references(() => branches.id, { onDelete: 'restrict' }),
    name: text('name').notNull(),
    locationId: uuid('location_id').notNull().references(() => stockLocations.id, { onDelete: 'restrict' }),
    registerId: uuid('register_id').notNull().references(() => registers.id, { onDelete: 'restrict' }),
    vehicleId: uuid('vehicle_id').references(() => deliveryVehicles.id, { onDelete: 'restrict' }),
    /** The most cash the van should hold before a cash drop is asked for; null for no limit. */
    maxCash: numeric('max_cash', { precision: 14, scale: 2 }),
    status: text('status').notNull().default('active'),
    statusReason: text('status_reason'),
    version: integer('version').notNull().default(1),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('vans_company_name_uidx').on(t.companyId, sql`lower(${t.name})`),
    uniqueIndex('vans_location_uidx').on(t.locationId),
    uniqueIndex('vans_register_uidx').on(t.registerId),
    // A vehicle is behind one van that is in use at a time.
    uniqueIndex('vans_active_vehicle_uidx').on(t.vehicleId).where(sql`${t.vehicleId} IS NOT NULL AND ${t.status} = 'active'`),
    index('vans_company_status_idx').on(t.companyId, t.status, t.name),
    check('vans_status_chk', sql`${t.status} IN ('active','stopped')`),
    check('vans_stopped_reason_chk', sql`${t.status} = 'active' OR (${t.statusReason} IS NOT NULL AND length(btrim(${t.statusReason})) > 0)`),
    check('vans_max_cash_chk', sql`${t.maxCash} IS NULL OR ${t.maxCash} > 0`),
  ],
);

/** A person who sells outside: which modes they do and what they may do on their own (docs/architecture/van-sales.md §4.1). Ended, never deleted. */
export const salesReps = pgTable(
  'sales_reps',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id').notNull().references(() => companySettings.id, { onDelete: 'cascade' }),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'restrict' }),
    /** The name they go by on days and lists, kept here so those never need the account. */
    name: text('name').notNull(),
    phone: text('phone'),
    homeBranchId: uuid('home_branch_id').references(() => branches.id, { onDelete: 'restrict' }),
    modes: text('modes').array().notNull().default(sql`ARRAY['van_sell','pre_sell']::text[]`),
    maxDiscountPercent: numeric('max_discount_percent', { precision: 5, scale: 2 }).notNull().default('0'),
    /** The most credit they may give in one day; 0 means no limit while they may sell on credit. */
    maxCreditPerDay: numeric('max_credit_per_day', { precision: 14, scale: 2 }).notNull().default('0'),
    mayOverridePrice: boolean('may_override_price').notNull().default(false),
    maySellOnCredit: boolean('may_sell_on_credit').notNull().default(false),
    status: text('status').notNull().default('active'),
    statusReason: text('status_reason'),
    version: integer('version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('sales_reps_company_user_uidx').on(t.companyId, t.userId),
    index('sales_reps_company_status_idx').on(t.companyId, t.status, t.name),
    check('sales_reps_status_chk', sql`${t.status} IN ('active','paused','ended')`),
    check('sales_reps_reason_chk', sql`${t.status} = 'active' OR (${t.statusReason} IS NOT NULL AND length(btrim(${t.statusReason})) > 0)`),
    check('sales_reps_modes_chk', sql`cardinality(${t.modes}) > 0 AND ${t.modes} <@ ARRAY['van_sell','pre_sell']::text[]`),
    check('sales_reps_discount_chk', sql`${t.maxDiscountPercent} BETWEEN 0 AND 100`),
    check('sales_reps_credit_chk', sql`${t.maxCreditPerDay} >= 0`),
  ],
);

/**
 * A route: a named round of customers (docs/architecture/van-sales.md §4.2), for van sell, pre-sell or both, with the van and rep it
 * usually has. Stopped, never deleted, so the days that ran on it keep it.
 */
export const salesRoutes = pgTable(
  'sales_routes',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id').notNull().references(() => companySettings.id, { onDelete: 'cascade' }),
    code: text('code').notNull(),
    name: text('name').notNull(),
    branchId: uuid('branch_id').notNull().references(() => branches.id, { onDelete: 'restrict' }),
    mode: text('mode').notNull(),
    defaultVanId: uuid('default_van_id').references(() => vans.id, { onDelete: 'restrict' }),
    defaultRepId: uuid('default_rep_id').references(() => salesReps.id, { onDelete: 'restrict' }),
    status: text('status').notNull().default('active'),
    statusReason: text('status_reason'),
    version: integer('version').notNull().default(1),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('sales_routes_company_code_uidx').on(t.companyId, sql`lower(${t.code})`),
    uniqueIndex('sales_routes_company_name_uidx').on(t.companyId, sql`lower(${t.name})`),
    index('sales_routes_company_status_idx').on(t.companyId, t.status, t.name),
    index('sales_routes_van_idx').on(t.defaultVanId),
    index('sales_routes_rep_idx').on(t.defaultRepId),
    check('sales_routes_mode_chk', sql`${t.mode} IN ('van_sell','pre_sell','both')`),
    check('sales_routes_status_chk', sql`${t.status} IN ('active','stopped')`),
    check('sales_routes_stopped_reason_chk', sql`${t.status} = 'active' OR (${t.statusReason} IS NOT NULL AND length(btrim(${t.statusReason})) > 0)`),
    // A route that only takes orders has no van to sell from.
    check('sales_routes_pre_sell_van_chk', sql`${t.mode} <> 'pre_sell' OR ${t.defaultVanId} IS NULL`),
  ],
);

/**
 * One customer on a route: the weekdays they are visited (a mask, Monday the lowest bit), how often (every 1, 2 or 4 weeks, counted from
 * the week of the start date) and their place in the round. Taken off the route, never deleted, so a past visit keeps its stop.
 */
export const routeStops = pgTable(
  'route_stops',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id').notNull().references(() => companySettings.id, { onDelete: 'cascade' }),
    routeId: uuid('route_id').notNull().references(() => salesRoutes.id, { onDelete: 'restrict' }),
    customerId: uuid('customer_id').notNull().references(() => customers.id, { onDelete: 'restrict' }),
    sequence: integer('sequence').notNull(),
    visitDays: smallint('visit_days').notNull(),
    everyWeeks: smallint('every_weeks').notNull(),
    anchorDate: date('anchor_date').notNull(),
    note: text('note'),
    active: boolean('active').notNull().default(true),
    version: integer('version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // A customer is on a route once at a time.
    uniqueIndex('route_stops_route_customer_uidx').on(t.routeId, t.customerId).where(sql`${t.active}`),
    index('route_stops_route_idx').on(t.routeId, t.active, t.sequence, t.id),
    index('route_stops_customer_idx').on(t.customerId),
    check('route_stops_days_chk', sql`${t.visitDays} BETWEEN 1 AND 127`),
    check('route_stops_every_chk', sql`${t.everyWeeks} IN (1,2,4)`),
    check('route_stops_sequence_chk', sql`${t.sequence} > 0`),
  ],
);

/** What a route's van should start the day with: one quantity per product, in the product's base unit. */
export const routeParLevels = pgTable(
  'route_par_levels',
  {
    routeId: uuid('route_id').notNull().references(() => salesRoutes.id, { onDelete: 'restrict' }),
    productId: text('product_id').notNull().references(() => products.id, { onDelete: 'cascade' }),
    companyId: uuid('company_id').notNull().references(() => companySettings.id, { onDelete: 'cascade' }),
    quantity: quantity('quantity').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.routeId, t.productId] }), index('route_par_product_idx').on(t.productId), check('route_par_quantity_chk', sql`${t.quantity} > 0`)],
);

/**
 * A van day: one rep's one outing on one route on one date (docs/architecture/van-sales.md §4.3). It holds the rep and the van for that date, and
 * its life is planned, being loaded, out, back, counted, closed (or cancelled before it goes out). Never deleted.
 */
export const vanDays = pgTable(
  'van_days',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id').notNull().references(() => companySettings.id, { onDelete: 'cascade' }),
    number: text('number').notNull(),
    routeId: uuid('route_id').notNull().references(() => salesRoutes.id, { onDelete: 'restrict' }),
    branchId: uuid('branch_id').notNull().references(() => branches.id, { onDelete: 'restrict' }),
    repId: uuid('rep_id').notNull().references(() => salesReps.id, { onDelete: 'restrict' }),
    /** The van that sells; none for a day that only takes orders. */
    vanId: uuid('van_id').references(() => vans.id, { onDelete: 'restrict' }),
    dayDate: date('day_date').notNull(),
    mode: text('mode').notNull(),
    status: text('status').notNull().default('planned'),
    statusReason: text('status_reason'),
    /** The till shift the van sells in; set when the day goes out. */
    shiftId: uuid('shift_id').references(() => shifts.id, { onDelete: 'restrict' }),
    version: integer('version').notNull().default(1),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('van_days_company_number_uidx').on(t.companyId, t.number),
    // A rep, a van and a route have one day on a date (a cancelled day gives them back).
    uniqueIndex('van_days_rep_date_uidx').on(t.repId, t.dayDate).where(sql`${t.status} <> 'cancelled'`),
    uniqueIndex('van_days_van_date_uidx').on(t.vanId, t.dayDate).where(sql`${t.vanId} IS NOT NULL AND ${t.status} <> 'cancelled'`),
    uniqueIndex('van_days_route_date_uidx').on(t.routeId, t.dayDate).where(sql`${t.status} <> 'cancelled'`),
    index('van_days_company_date_idx').on(t.companyId, t.dayDate, t.id),
    index('van_days_route_idx').on(t.routeId, t.status),
    index('van_days_rep_idx').on(t.repId, t.status),
    index('van_days_van_idx').on(t.vanId, t.status),
    check('van_days_status_chk', sql`${t.status} IN ('planned','loading','out','returning','reconciling','closed','cancelled')`),
    check('van_days_mode_chk', sql`${t.mode} IN ('van_sell','pre_sell','both')`),
    check('van_days_cancelled_reason_chk', sql`${t.status} <> 'cancelled' OR (${t.statusReason} IS NOT NULL AND length(btrim(${t.statusReason})) > 0)`),
    // A day that sells from a van has one; a day that only takes orders has none.
    check('van_days_van_chk', sql`(${t.mode} = 'pre_sell' AND ${t.vanId} IS NULL) OR (${t.mode} <> 'pre_sell' AND ${t.vanId} IS NOT NULL)`),
  ],
);

/** One call on one customer in a van day: copied from the route's due stops when the day is planned, then its time and result. */
export const vanVisits = pgTable(
  'van_visits',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id').notNull().references(() => companySettings.id, { onDelete: 'cascade' }),
    dayId: uuid('day_id').notNull().references(() => vanDays.id, { onDelete: 'restrict' }),
    customerId: uuid('customer_id').notNull().references(() => customers.id, { onDelete: 'restrict' }),
    /** The route stop it came from; none for a customer added to the day by hand. */
    stopId: uuid('stop_id').references(() => routeStops.id, { onDelete: 'restrict' }),
    sequence: integer('sequence').notNull(),
    status: text('status').notNull().default('planned'),
    outcome: text('outcome'),
    noSaleReason: text('no_sale_reason'),
    arrivedAt: timestamp('arrived_at', { withTimezone: true }),
    departedAt: timestamp('departed_at', { withTimezone: true }),
    /** The time on the rep's phone when they arrived, kept beside the server's and never used to order anything. */
    deviceArrivedAt: timestamp('device_arrived_at', { withTimezone: true }),
    /** Where the phone said it was on arrival, and how far that was from the customer's map pin (metres; none when either is not known). */
    arrivedLatitude: numeric('arrived_latitude', { precision: 9, scale: 6 }),
    arrivedLongitude: numeric('arrived_longitude', { precision: 9, scale: 6 }),
    arrivedDistanceM: integer('arrived_distance_m'),
    version: integer('version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('van_visits_day_customer_uidx').on(t.dayId, t.customerId),
    index('van_visits_day_idx').on(t.dayId, t.sequence, t.id),
    index('van_visits_customer_idx').on(t.customerId, t.createdAt),
    check('van_visits_status_chk', sql`${t.status} IN ('planned','arrived','done','skipped','closed_shop')`),
    check('van_visits_outcome_chk', sql`${t.outcome} IS NULL OR ${t.outcome} IN ('sold','order_taken','sold_and_ordered','delivered_only','collected_only','returned_only','no_sale')`),
    check('van_visits_sequence_chk', sql`${t.sequence} > 0`),
    check('van_visits_position_chk', sql`(${t.arrivedLatitude} IS NULL) = (${t.arrivedLongitude} IS NULL)`),
    check('van_visits_distance_chk', sql`${t.arrivedDistanceM} IS NULL OR ${t.arrivedDistanceM} >= 0`),
    // A visit with no sale ends with its reason.
    check('van_visits_no_sale_chk', sql`${t.outcome} IS DISTINCT FROM 'no_sale' OR (${t.noSaleReason} IS NOT NULL AND length(btrim(${t.noSaleReason})) > 0)`),
  ],
);

/**
 * A load put on a van for a day: a stock transfer from a warehouse to the van's own stock place, with who signed for it (the rep, or the office
 * on the rep's behalf with a reason) and when (docs/architecture/van-sales.md §6.2, §6.3). The first is the day's load; later ones are top-ups
 * while the day is out. The transfer holds the stock and its steps; this holds what belongs to the day.
 */
export const vanLoads = pgTable(
  'van_loads',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id').notNull().references(() => companySettings.id, { onDelete: 'cascade' }),
    dayId: uuid('day_id').notNull().references(() => vanDays.id, { onDelete: 'restrict' }),
    kind: text('kind').notNull(),
    transferId: uuid('transfer_id').notNull().references(() => stockDocuments.id, { onDelete: 'restrict' }),
    fromLocationId: uuid('from_location_id').notNull().references(() => stockLocations.id, { onDelete: 'restrict' }),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    signedBy: text('signed_by'),
    signedAt: timestamp('signed_at', { withTimezone: true }),
    /** Signed by someone other than the rep (with the reason in `signReason`): the office, when the rep signed on paper or is on the road. */
    signedOnBehalf: boolean('signed_on_behalf').notNull().default(false),
    signReason: text('sign_reason'),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    cancelReason: text('cancel_reason'),
  },
  (t) => [
    uniqueIndex('van_loads_transfer_uidx').on(t.transferId),
    // A day has one load that is still wanted; top-ups may be several.
    uniqueIndex('van_loads_day_load_uidx').on(t.dayId).where(sql`${t.kind} = 'load' AND ${t.cancelledAt} IS NULL`),
    index('van_loads_day_idx').on(t.dayId, t.createdAt),
    check('van_loads_kind_chk', sql`${t.kind} IN ('load','top_up','unload')`),
    uniqueIndex('van_loads_day_unload_uidx').on(t.dayId).where(sql`${t.kind} = 'unload' AND ${t.cancelledAt} IS NULL`),
    check('van_loads_signed_chk', sql`(${t.signedBy} IS NULL) = (${t.signedAt} IS NULL)`),
    check('van_loads_behalf_chk', sql`NOT ${t.signedOnBehalf} OR (${t.signReason} IS NOT NULL AND length(btrim(${t.signReason})) > 0)`),
    check('van_loads_cancelled_chk', sql`((${t.cancelledAt} IS NULL) = (${t.cancelReason} IS NULL)) AND (${t.cancelledAt} IS NULL OR ${t.signedAt} IS NULL)`),
  ],
);

/**
 * A sale made from a van, or an order taken, at a visit (docs/architecture/van-sales.md §3, §8): a sale is an ordinary cash or credit sale issued
 * from the van's own stock, an order is an ordinary sales order for later delivery; this ties it to the day and the visit it was made at, so the day's sales, takings and credit are read from here.
 */
export const vanDayOrders = pgTable(
  'van_day_orders',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id').notNull().references(() => companySettings.id, { onDelete: 'cascade' }),
    dayId: uuid('day_id').notNull().references(() => vanDays.id, { onDelete: 'restrict' }),
    visitId: uuid('visit_id').notNull().references(() => vanVisits.id, { onDelete: 'restrict' }),
    orderId: text('order_id').notNull().references(() => orders.id, { onDelete: 'restrict' }),
    kind: text('kind').notNull(),
    total: numeric('total', { precision: 14, scale: 2 }).notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('van_day_orders_order_uidx').on(t.orderId),
    index('van_day_orders_day_idx').on(t.dayId, t.createdAt),
    index('van_day_orders_visit_idx').on(t.visitId),
    check('van_day_orders_kind_chk', sql`${t.kind} IN ('cash','credit','order')`),
    check('van_day_orders_total_chk', sql`${t.total} >= 0`),
  ],
);

/**
 * A pre-sold order to be delivered from the van on a day (docs/architecture/van-sales.md §4.6). The delivery itself is an ordinary delivery
 * document; this ties the order to the day and the customer's visit and says where its stock is: at the warehouse until the load leaves,
 * on the way with the load, then held on the van for it. Only one drop of an order is live at a time.
 */
export const vanDrops = pgTable(
  'van_drops',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id').notNull().references(() => companySettings.id, { onDelete: 'cascade' }),
    dayId: uuid('day_id').notNull().references(() => vanDays.id, { onDelete: 'restrict' }),
    visitId: uuid('visit_id').notNull().references(() => vanVisits.id, { onDelete: 'restrict' }),
    orderId: text('order_id').notNull().references(() => orders.id, { onDelete: 'restrict' }),
    state: text('state').notNull().default('planned'),
    stockState: text('stock_state').notNull().default('at_warehouse'),
    /** The sales channel the order's stock was held under, kept so a hold put back looks as the first one did. */
    holdChannel: text('hold_channel'),
    reason: text('reason'),
    deliveryId: uuid('delivery_id'),
    version: integer('version').notNull().default(1),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('van_drops_live_order_uidx').on(t.orderId).where(sql`${t.state} = 'planned'`),
    index('van_drops_day_idx').on(t.dayId, t.createdAt),
    index('van_drops_visit_idx').on(t.visitId),
    check('van_drops_state_chk', sql`${t.state} IN ('planned','delivered','partly','refused','failed')`),
    check('van_drops_stock_chk', sql`${t.stockState} IN ('at_warehouse','on_the_way','on_van','short')`),
    check('van_drops_reason_chk', sql`${t.state} NOT IN ('refused','failed') OR (${t.reason} IS NOT NULL AND length(btrim(${t.reason})) >= 3)`),
  ],
);

/**
 * Cash the rep took off the van during the day (docs/architecture/van-sales.md §7, cash limit): paid out of the van's till shift to the safe, a bank
 * run or the office. The cash leaves the shift through its own paid-out movement, so the till's expected cash falls by the same amount; this
 * says what the money was for and, later, who counted it in.
 */
export const vanCashDrops = pgTable(
  'van_cash_drops',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id').notNull().references(() => companySettings.id, { onDelete: 'cascade' }),
    dayId: uuid('day_id').notNull().references(() => vanDays.id, { onDelete: 'restrict' }),
    movementId: uuid('movement_id').notNull().references(() => shiftMovements.id, { onDelete: 'restrict' }),
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    destination: text('destination').notNull(),
    note: text('note'),
    /** Who counted it in at the other end, and when: set when the day is reconciled. */
    witnessedBy: text('witnessed_by'),
    witnessedAt: timestamp('witnessed_at', { withTimezone: true }),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('van_cash_drops_movement_uidx').on(t.movementId),
    index('van_cash_drops_day_idx').on(t.dayId, t.createdAt),
    check('van_cash_drops_amount_chk', sql`${t.amount} > 0`),
    check('van_cash_drops_destination_chk', sql`${t.destination} IN ('safe','bank_run','office')`),
    check('van_cash_drops_witness_chk', sql`(${t.witnessedBy} IS NULL) = (${t.witnessedAt} IS NULL)`),
  ],
);

/**
 * Money a customer paid the rep at a visit against what they owe (docs/architecture/van-sales.md §7, collections). The payment itself is an
 * ordinary customer receipt, posted and applied to the customer's open invoices oldest first; this ties it to the day and the visit, and, for
 * cash, to the paid-in that puts the cash into the van's till shift.
 */
export const vanDayCollections = pgTable(
  'van_day_collections',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id').notNull().references(() => companySettings.id, { onDelete: 'cascade' }),
    dayId: uuid('day_id').notNull().references(() => vanDays.id, { onDelete: 'restrict' }),
    visitId: uuid('visit_id').notNull().references(() => vanVisits.id, { onDelete: 'restrict' }),
    receiptId: uuid('receipt_id').notNull().references(() => customerReceipts.id, { onDelete: 'restrict' }),
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    /** How it was paid: cash goes into the van's till; mobile money and card go straight to the company's account. */
    methodKind: text('method_kind').notNull(),
    movementId: uuid('movement_id').references(() => shiftMovements.id, { onDelete: 'restrict' }),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('van_day_collections_receipt_uidx').on(t.receiptId),
    uniqueIndex('van_day_collections_movement_uidx').on(t.movementId),
    index('van_day_collections_day_idx').on(t.dayId, t.createdAt),
    index('van_day_collections_visit_idx').on(t.visitId),
    check('van_day_collections_amount_chk', sql`${t.amount} > 0`),
    check('van_day_collections_kind_chk', sql`${t.methodKind} IN ('cash','mobile_money','card')`),
    check('van_day_collections_cash_chk', sql`(${t.methodKind} = 'cash') = (${t.movementId} IS NOT NULL)`),
  ],
);

/**
 * Goods a customer gave back to the rep at a visit (docs/architecture/van-sales.md §7, returns). The return itself is an ordinary counter return
 * of the cash sale: a credit note, the goods back into stock when fit to be sold, and the cash handed back out of the van's till shift. This ties
 * it to the day and the visit.
 */
export const vanDayReturns = pgTable(
  'van_day_returns',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id').notNull().references(() => companySettings.id, { onDelete: 'cascade' }),
    dayId: uuid('day_id').notNull().references(() => vanDays.id, { onDelete: 'restrict' }),
    visitId: uuid('visit_id').notNull().references(() => vanVisits.id, { onDelete: 'restrict' }),
    orderId: text('order_id').notNull().references(() => orders.id, { onDelete: 'restrict' }),
    counterReturnId: uuid('counter_return_id').notNull().references(() => counterReturns.id, { onDelete: 'restrict' }),
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    restock: boolean('restock').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('van_day_returns_return_uidx').on(t.counterReturnId),
    index('van_day_returns_day_idx').on(t.dayId, t.createdAt),
    index('van_day_returns_visit_idx').on(t.visitId),
    check('van_day_returns_amount_chk', sql`${t.amount} > 0`),
  ],
);

/**
 * Stock that came off the van short at the unload (docs/architecture/van-sales.md §5.3): what the system said was on the van and the warehouse did not
 * count. It waits in transit until the office decides it: the stock is written off, and by the company's rule the value is also charged to the rep. A
 * shortage worth more than the company's limit is decided by a manager, never by the person who is settling the day.
 */
export const vanDayShortages = pgTable(
  'van_day_shortages',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id').notNull().references(() => companySettings.id, { onDelete: 'cascade' }),
    dayId: uuid('day_id').notNull().references(() => vanDays.id, { onDelete: 'restrict' }),
    loadId: uuid('load_id').notNull().references(() => vanLoads.id, { onDelete: 'restrict' }),
    productId: text('product_id').notNull().references(() => products.id, { onDelete: 'restrict' }),
    /** The line of the unload's transfer the stock is still in transit on. */
    lineId: uuid('line_id').notNull(),
    quantity: numeric('quantity', { precision: 14, scale: 3 }).notNull(),
    unitCost: numeric('unit_cost', { precision: 14, scale: 4 }).notNull(),
    /** What it is worth at cost. */
    value: numeric('value', { precision: 14, scale: 2 }).notNull(),
    /** The company's rule when this was found: charge the rep, or write it off. */
    rule: text('rule').notNull(),
    /** Above the company's limit when found: a manager decides it. */
    needsApproval: boolean('needs_approval').notNull().default(false),
    decision: text('decision'),
    reason: text('reason'),
    decidedBy: text('decided_by'),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    /** The rep the value is charged to, and how much, when the decision charges the rep. */
    chargedRepId: uuid('charged_rep_id').references(() => salesReps.id, { onDelete: 'restrict' }),
    chargedAmount: numeric('charged_amount', { precision: 14, scale: 2 }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('van_day_shortages_line_uidx').on(t.loadId, t.productId),
    index('van_day_shortages_day_idx').on(t.dayId, t.createdAt),
    check('van_day_shortages_quantity_chk', sql`${t.quantity} > 0 AND ${t.value} >= 0 AND ${t.unitCost} >= 0`),
    check('van_day_shortages_rule_chk', sql`${t.rule} IN ('charge_rep','write_off')`),
    check('van_day_shortages_decision_chk', sql`${t.decision} IS NULL OR ${t.decision} IN ('charge_rep','write_off')`),
    check('van_day_shortages_decided_chk', sql`(${t.decision} IS NULL) = (${t.decidedBy} IS NULL) AND (${t.decision} IS NULL) = (${t.decidedAt} IS NULL) AND (${t.decision} IS NULL) = (${t.reason} IS NULL)`),
    check('van_day_shortages_charge_chk', sql`(${t.chargedAmount} IS NULL) = (${t.decision} IS DISTINCT FROM 'charge_rep') AND (${t.chargedRepId} IS NULL) = (${t.chargedAmount} IS NULL)`),
  ],
);

/** Whether reps may keep working from a van with no connection, and its limits (docs/architecture/van-sales.md §9). Off until a company switches it on, behind its own permission. */
export const vanOfflineSettings = pgTable(
  'van_offline_settings',
  {
    companyId: uuid('company_id').primaryKey().references(() => companySettings.id, { onDelete: 'cascade' }),
    enabled: boolean('enabled').notNull().default(false),
    /** The most that may be put on customers' accounts from one day's phone with no signal (KES). */
    maxCreditPerDay: numeric('max_credit_per_day', { precision: 14, scale: 2 }).notNull().default('20000'),
    /** The longest a document may wait on the phone before it is sent, in hours. */
    maxHours: integer('max_hours').notNull().default(24),
    version: integer('version').notNull().default(1),
    updatedBy: text('updated_by'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [check('van_offline_settings_chk', sql`${t.maxCreditPerDay} >= 0 AND ${t.maxHours} BETWEEN 1 AND 168`)],
);

/** Whether the company pays reps commission. Off until switched on. */
export const vanCommissionSettings = pgTable('van_commission_settings', {
  companyId: uuid('company_id').primaryKey().references(() => companySettings.id, { onDelete: 'cascade' }),
  enabled: boolean('enabled').notNull().default(false),
  version: integer('version').notNull().default(1),
  updatedBy: text('updated_by'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/** How one rep, or every rep with no rule of their own (no rep), is paid. */
export const vanCommissionRules = pgTable(
  'van_commission_rules',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id').notNull().references(() => companySettings.id, { onDelete: 'cascade' }),
    repId: uuid('rep_id').references(() => salesReps.id, { onDelete: 'restrict' }),
    method: text('method').notNull(),
    rate: numeric('rate', { precision: 14, scale: 4 }).notNull(),
    bonusStrikeRate: numeric('bonus_strike_rate', { precision: 5, scale: 2 }),
    bonusAmount: numeric('bonus_amount', { precision: 14, scale: 2 }),
    updatedBy: text('updated_by').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('van_commission_rules_rep_uidx').on(t.repId).where(sql`${t.repId} IS NOT NULL`),
    uniqueIndex('van_commission_rules_everyone_uidx').on(t.companyId).where(sql`${t.repId} IS NULL`),
    index('van_commission_rules_company_idx').on(t.companyId),
    check('van_commission_rules_method_chk', sql`${t.method} IN ('percent','per_unit')`),
    check('van_commission_rules_rate_chk', sql`${t.rate} >= 0 AND (${t.method} <> 'percent' OR ${t.rate} <= 100)`),
    check('van_commission_rules_bonus_chk', sql`(${t.bonusStrikeRate} IS NULL) = (${t.bonusAmount} IS NULL) AND (${t.bonusStrikeRate} IS NULL OR (${t.bonusStrikeRate} > 0 AND ${t.bonusStrikeRate} <= 100 AND ${t.bonusAmount} > 0))`),
  ],
);

/** What one closed van day earned its rep, worked out once from the day's records and the rule at the time; the figures never change. */
export const vanCommissions = pgTable(
  'van_commissions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id').notNull().references(() => companySettings.id, { onDelete: 'cascade' }),
    dayId: uuid('day_id').notNull().references(() => vanDays.id, { onDelete: 'restrict' }),
    repId: uuid('rep_id').notNull().references(() => salesReps.id, { onDelete: 'restrict' }),
    dayDate: date('day_date').notNull(),
    sales: numeric('sales', { precision: 14, scale: 2 }).notNull(),
    units: numeric('units', { precision: 14, scale: 3 }).notNull(),
    visitsMade: integer('visits_made').notNull(),
    visitsWithSale: integer('visits_with_sale').notNull(),
    strikeRate: numeric('strike_rate', { precision: 5, scale: 2 }),
    /** The rule as it was, in words, so the statement still reads right after the rule changes. */
    ruleWords: text('rule_words').notNull(),
    baseAmount: numeric('base_amount', { precision: 14, scale: 2 }).notNull(),
    bonusAmount: numeric('bonus_amount', { precision: 14, scale: 2 }).notNull(),
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    status: text('status').notNull().default('earned'),
    approvedBy: text('approved_by'),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    paidBy: text('paid_by'),
    paidAt: timestamp('paid_at', { withTimezone: true }),
    paidReference: text('paid_reference'),
    setAsideBy: text('set_aside_by'),
    setAsideAt: timestamp('set_aside_at', { withTimezone: true }),
    setAsideReason: text('set_aside_reason'),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('van_commissions_day_uidx').on(t.dayId),
    index('van_commissions_company_date_idx').on(t.companyId, t.dayDate, t.id),
    index('van_commissions_rep_idx').on(t.repId, t.status, t.dayDate),
    check('van_commissions_status_chk', sql`${t.status} IN ('earned','approved','paid','set_aside')`),
    check('van_commissions_amount_chk', sql`${t.baseAmount} >= 0 AND ${t.bonusAmount} >= 0 AND ${t.amount} = ${t.baseAmount} + ${t.bonusAmount}`),
    check('van_commissions_paid_chk', sql`${t.status} <> 'paid' OR (${t.paidAt} IS NOT NULL AND ${t.paidReference} IS NOT NULL AND length(btrim(${t.paidReference})) > 0 AND ${t.approvedAt} IS NOT NULL)`),
    check('van_commissions_set_aside_chk', sql`${t.status} <> 'set_aside' OR (${t.setAsideAt} IS NOT NULL AND ${t.setAsideReason} IS NOT NULL AND length(btrim(${t.setAsideReason})) > 0)`),
  ],
);

/** The secret kept with a van day, sealed, from which the phone signs each document it writes offline. */
export const vanDayKeys = pgTable('van_day_keys', {
  dayId: uuid('day_id').primaryKey().references(() => vanDays.id, { onDelete: 'cascade' }),
  companyId: uuid('company_id').notNull().references(() => companySettings.id, { onDelete: 'cascade' }),
  secret: text('secret').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

/**
 * What the rep's phone wrote with no signal and later sent (docs/architecture/van-sales.md §9): each kept whole, with what was done with it. A
 * document is never lost and never done twice (its key is unique), and what was received is never changed: only what became of it is.
 */
export const vanOfflineDocs = pgTable(
  'van_offline_docs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id').notNull().references(() => companySettings.id, { onDelete: 'cascade' }),
    dayId: uuid('day_id').notNull().references(() => vanDays.id, { onDelete: 'restrict' }),
    visitId: uuid('visit_id').notNull().references(() => vanVisits.id, { onDelete: 'restrict' }),
    docKey: uuid('doc_key').notNull(),
    kind: text('kind').notNull(),
    deviceRef: text('device_ref').notNull(),
    /** The time on the phone's clock: kept beside the server's, never used for order. */
    deviceTime: timestamp('device_time', { withTimezone: true }).notNull(),
    receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
    status: text('status').notNull(),
    flags: jsonb('flags').$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    reason: text('reason'),
    /** The order number (or other result) it became, when it became one. */
    result: text('result'),
    total: numeric('total', { precision: 14, scale: 2 }),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('van_offline_docs_key_uidx').on(t.docKey),
    index('van_offline_docs_day_idx').on(t.dayId, t.status),
    index('van_offline_docs_review_idx').on(t.companyId, t.receivedAt).where(sql`${t.status} IN ('needs_review', 'parked', 'rejected')`),
    check('van_offline_docs_kind_chk', sql`${t.kind} IN ('arrive','finish','skip','closed_shop','sale','order','collect','return')`),
    check('van_offline_docs_status_chk', sql`${t.status} IN ('accepted','needs_review','parked','rejected','discarded')`),
    check('van_offline_docs_total_chk', sql`${t.total} IS NULL OR ${t.total} >= 0`),
  ],
);

/**
 * What happened to a van day, in order, each with its server time, who did it and why: append-only (a database trigger refuses any change
 * or delete). The day's status is a projection of this.
 */
export const vanDayEvents = pgTable(
  'van_day_events',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    companyId: uuid('company_id').notNull().references(() => companySettings.id, { onDelete: 'cascade' }),
    dayId: uuid('day_id').notNull().references(() => vanDays.id, { onDelete: 'restrict' }),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
    action: text('action').notNull(),
    actorType: text('actor_type').notNull().default('user'),
    actorId: text('actor_id'),
    fromStatus: text('from_status'),
    toStatus: text('to_status'),
    reason: text('reason'),
    /** The time on the rep's phone, kept beside the server's and never used to order anything. */
    deviceTime: timestamp('device_time', { withTimezone: true }),
    detail: jsonb('detail').$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
  },
  (t) => [index('van_day_events_day_idx').on(t.dayId, t.id)],
);

/** How the counter looks: inside the admin page (default) or as a full-screen till. A preference of the company, not a control. */
export const cashSaleSettings = pgTable(
  'cash_sale_settings',
  {
    companyId: uuid('company_id').primaryKey().references(() => companySettings.id, { onDelete: 'cascade' }),
    tillMode: text('till_mode').notNull().default('admin'),
    /** What a receipt says about discounts: nothing (the price charged), one total near the end, or the discount under each item. */
    receiptDiscount: text('receipt_discount').notNull().default('hidden'),
    /** The counter sells only pieces (the item's base unit) unless this is on, when it also offers the item's other units (a box, a pack). */
    sellOtherUnits: boolean('sell_other_units').notNull().default(false),
    updatedBy: text('updated_by').notNull().default(''),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('cash_sale_settings_mode_chk', sql`${t.tillMode} IN ('admin','fullscreen')`),
    check('cash_sale_settings_receipt_discount_chk', sql`${t.receiptDiscount} IN ('hidden','total','per_item')`),
  ],
);

/** A sale set aside at the counter while the next customer is served, kept with the shift and the person: held, then recalled (once) or given up. Never a sale: nothing is priced, held or paid until it is completed. */
export const heldSales = pgTable(
  'held_sales',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id').notNull().references(() => companySettings.id, { onDelete: 'cascade' }),
    shiftId: uuid('shift_id').notNull().references(() => shifts.id, { onDelete: 'restrict' }),
    userId: text('user_id').notNull(),
    label: text('label').notNull().default(''),
    /** The lines, the customer and the way of paying as the till had them: a draft the server reads again when it is recalled. */
    payload: jsonb('payload').notNull(),
    lineCount: integer('line_count').notNull(),
    status: text('status').notNull().default('held'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
  },
  (t) => [
    index('held_sales_shift_idx').on(t.shiftId, t.status, t.createdAt),
    check('held_sales_status_chk', sql`${t.status} IN ('held','recalled','discarded')`),
    check('held_sales_lines_chk', sql`${t.lineCount} BETWEEN 1 AND 200`),
    check('held_sales_label_chk', sql`char_length(${t.label}) <= 60`),
    check('held_sales_resolved_chk', sql`(${t.status} = 'held') = (${t.resolvedAt} IS NULL)`),
  ],
);

/** The secret a till signs its offline sales with, made while the shift is online and kept with the shift: a sale changed after it was signed is refused. */
export const offlineShiftKeys = pgTable('offline_shift_keys', {
  shiftId: uuid('shift_id').primaryKey().references(() => shifts.id, { onDelete: 'restrict' }),
  companyId: uuid('company_id').notNull().references(() => companySettings.id, { onDelete: 'cascade' }),
  secret: text('secret').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

/**
 * A sale rung up with no connection, as it arrived: kept whole (`payload`) whatever became of it. `accepted` made a normal cash sale,
 * `needs_review` did too but something differs (the price, the product no longer offered), `parked` could not be made yet (the stock was
 * not there: it is kept until the shortage is put right), `rejected` was refused (changed after it was signed, over a limit, into a shift
 * that is closed), `discarded` was given up by a supervisor with a reason.
 */
export const offlineSales = pgTable(
  'offline_sales',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id').notNull().references(() => companySettings.id, { onDelete: 'cascade' }),
    shiftId: uuid('shift_id').notNull().references(() => shifts.id, { onDelete: 'restrict' }),
    saleKey: text('sale_key').notNull(),
    deviceRef: text('device_ref').notNull(),
    /** The time on the till's clock when it was sold: kept beside the server's, never used for order. */
    deviceTime: timestamp('device_time', { withTimezone: true }).notNull(),
    receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
    total: numeric('total', { precision: 14, scale: 2 }).notNull(),
    status: text('status').$type<'accepted' | 'needs_review' | 'parked' | 'rejected' | 'discarded'>().notNull(),
    flags: jsonb('flags').$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    reason: text('reason'),
    orderId: text('order_id').references(() => orders.id, { onDelete: 'restrict' }),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('offline_sales_key_uidx').on(t.saleKey),
    index('offline_sales_shift_idx').on(t.shiftId, t.status),
    index('offline_sales_review_idx').on(t.companyId, t.receivedAt).where(sql`${t.status} IN ('needs_review', 'parked', 'rejected')`),
    check('offline_sales_status_chk', sql`${t.status} IN ('accepted', 'needs_review', 'parked', 'rejected', 'discarded')`),
    check('offline_sales_total_chk', sql`${t.total} > 0`),
  ],
);

export const shiftSettings = pgTable(
  'shift_settings',
  {
    companyId: uuid('company_id')
      .primaryKey()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    toleranceAmount: numeric('tolerance_amount', { precision: 14, scale: 2 }).notNull().default('100'),
    tolerancePercent: numeric('tolerance_percent', { precision: 7, scale: 3 }).notNull().default('1'),
    /** The account a till's difference at the close is written to (usually a cash over/short expense). */
    varianceGlAccountId: uuid('variance_gl_account_id').references(() => glAccounts.id, { onDelete: 'restrict' }),
    /** How a difference beyond the allowance is closed: by a supervisor on the spot, or through the approval queue. */
    supervisorClose: text('supervisor_close').$type<'direct' | 'approval'>().notNull().default('direct'),
    version: integer('version').notNull().default(1),
    updatedBy: text('updated_by').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
},
  (t) => [check('shift_settings_supervisor_close_chk', sql`${t.supervisorClose} IN ('direct', 'approval')`)],
);

/**
 * How each selling document type (sales order, sales invoice, credit sale, cash sale) behaves for this company: the credit check, credit
 * days, when stock is released, approval, invoice timing (docs/architecture/selling-documents.md section 4.6). Read through the pure
 * `readSellingSettings`, never trusted as stored; a type with no row behaves by its defaults.
 */
export const sellingDocumentSettings = pgTable(
  'selling_document_settings',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    docType: text('doc_type').notNull(),
    config: jsonb('config').$type<Record<string, unknown>>().notNull().default({}),
    version: integer('version').notNull().default(1),
    updatedBy: text('updated_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('selling_document_settings_company_type_uidx').on(t.companyId, t.docType)],
);

export const customerCreditSettings = pgTable(
  'customer_credit_settings',
  {
    companyId: uuid('company_id')
      .primaryKey()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    creditLimitDisplay: text('credit_limit_display').notNull().default('running'),
    allowOverCreditLimit: boolean('allow_over_credit_limit').notNull().default(false),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [check('customer_credit_settings_display_chk', sql`${t.creditLimitDisplay} IN ('running','static')`)],
);

/**
 * Who each business mail is written to, copied, blind-copied and answered by, and which business emails a quote shows, per point
 * (see docs/architecture/email-routing.md). The config is read through the pure `readRouteConfig`, never trusted as stored.
 */
export const emailRoutes = pgTable(
  'email_routes',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    point: text('point').notNull(),
    config: jsonb('config').$type<Record<string, unknown>>().notNull().default({}),
    version: integer('version').notNull().default(1),
    updatedBy: text('updated_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('email_routes_company_point_uidx').on(t.companyId, t.point)],
);

export const salesQuoteSettings = pgTable('sales_quote_settings', {
  companyId: uuid('company_id')
    .primaryKey()
    .references(() => companySettings.id, { onDelete: 'cascade' }),
  minimumGrossMarginPercent: numeric('minimum_gross_margin_percent', {
    precision: 7,
    scale: 3,
  })
    .notNull()
    .default('0'),
  nextQuoteNumber: integer('next_quote_number').notNull().default(1),
  /**
   * What happens when a customer accepts a quote from their link: only tell staff (`notify`), or also make a sales order, a sales invoice
   * or a credit sale. Sales orders are what always happened, so that stays the default.
   */
  onAcceptance: text('on_acceptance').notNull().default('sales_order'),
  /** How staff are told that a customer accepted: by email (to the people chosen in Email routing), by text message, and by a browser alert. */
  notifyEmail: boolean('notify_email').notNull().default(true),
  notifySms: boolean('notify_sms').notNull().default(false),
  notifyPush: boolean('notify_push').notNull().default(true),
  updatedBy: text('updated_by'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [check('sales_quote_settings_acceptance_chk', sql`${t.onAcceptance} IN ('notify', 'sales_order', 'sales_invoice', 'credit_sale')`)]);

/** Reusable quote defaults; product prices can either refresh or be fixed. */
export const salesQuoteTemplates = pgTable(
  'sales_quote_templates',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    customerId: uuid('customer_id').references(() => customers.id, { onDelete: 'set null' }),
    name: text('name').notNull(),
    category: text('category'),
    description: text('description'),
    status: text('status').notNull().default('active'),
    isDefault: boolean('is_default').notNull().default(false),
    tags: jsonb('tags').$type<string[]>().notNull().default([]),
    currency: text('currency').notNull(),
    paymentMethod: text('payment_method').notNull().default('mpesa_daraja'),
    paymentTerms: text('payment_terms'),
    showBillingAddress: boolean('show_billing_address').notNull().default(true),
    paymentDetails: text('payment_details'),
    termsAndConditions: text('terms_and_conditions'),
    validityDays: integer('validity_days').notNull().default(30),
    quoteDiscountPercent: numeric('quote_discount_percent', { precision: 7, scale: 3 })
      .notNull()
      .default('0'),
    shippingFee: numeric('shipping_fee', { precision: 14, scale: 2 }).notNull().default('0'),
    billingAddress: jsonb('billing_address').$type<Record<string, string>>().notNull().default({}),
    deliveryAddress: jsonb('delivery_address')
      .$type<Record<string, string>>()
      .notNull()
      .default({}),
    publicNotes: text('public_notes'),
    internalNotes: text('internal_notes'),
    usageCount: integer('usage_count').notNull().default(0),
    createdBy: text('created_by'),
    updatedBy: text('updated_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('sales_quote_templates_company_name_uidx').on(t.companyId, t.name),
    uniqueIndex('sales_quote_templates_one_default_uidx')
      .on(t.companyId)
      .where(sql`${t.isDefault} = true`),
    index('sales_quote_templates_company_status_idx').on(t.companyId, t.status),
  ],
);

export const salesQuoteTemplateSections = pgTable(
  'sales_quote_template_sections',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    templateId: uuid('template_id')
      .notNull()
      .references(() => salesQuoteTemplates.id, { onDelete: 'cascade' }),
    sectionNumber: integer('section_number').notNull(),
    title: text('title').notNull(),
    description: text('description'),
    /** Print the section's items under its title; otherwise only the title and its total. */
    showLines: boolean('show_lines').notNull().default(false),
  },
  (t) => [
    uniqueIndex('sales_quote_template_sections_number_uidx').on(t.templateId, t.sectionNumber),
  ],
);

export const salesQuoteTemplateLines = pgTable(
  'sales_quote_template_lines',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    templateId: uuid('template_id')
      .notNull()
      .references(() => salesQuoteTemplates.id, { onDelete: 'cascade' }),
    sectionId: uuid('section_id').references(() => salesQuoteTemplateSections.id, {
      onDelete: 'set null',
    }),
    productId: text('product_id').references(() => products.id, { onDelete: 'set null' }),
    lineNumber: integer('line_number').notNull(),
    sku: text('sku').notNull().default(''),
    description: text('description').notNull(),
    quantity: numeric('quantity', { precision: 16, scale: 3 }).notNull().default('1'),
    priceMode: text('price_mode').notNull().default('catalog'),
    unitPrice: numeric('unit_price', { precision: 14, scale: 4 }),
    discountPercent: numeric('discount_percent', { precision: 7, scale: 3 }).notNull().default('0'),
  },
  (t) => [uniqueIndex('sales_quote_template_lines_number_uidx').on(t.templateId, t.lineNumber)],
);

export const salesQuoteTemplateEvents = pgTable(
  'sales_quote_template_events',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    templateId: uuid('template_id')
      .notNull()
      .references(() => salesQuoteTemplates.id, { onDelete: 'cascade' }),
    eventType: text('event_type').notNull(),
    actorId: text('actor_id'),
    details: jsonb('details').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('sales_quote_template_events_idx').on(t.templateId, t.createdAt)],
);

/**
 * A reusable section: a titled group of items that can be added to any quote. Adding one copies it,
 * so later edits here do not change quotes that already used it.
 */
export const salesSectionTemplates = pgTable(
  'sales_section_templates',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    category: text('category'),
    description: text('description'),
    status: text('status').notNull().default('active'),
    /** What the section on a quote is titled when it is made from this template. */
    sectionTitle: text('section_title').notNull(),
    sectionDescription: text('section_description'),
    showLines: boolean('show_lines').notNull().default(false),
    usageCount: integer('usage_count').notNull().default(0),
    createdBy: text('created_by'),
    updatedBy: text('updated_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('sales_section_templates_company_name_uidx').on(t.companyId, t.name),
    index('sales_section_templates_company_status_idx').on(t.companyId, t.status),
  ],
);

export const salesSectionTemplateLines = pgTable(
  'sales_section_template_lines',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    templateId: uuid('template_id')
      .notNull()
      .references(() => salesSectionTemplates.id, { onDelete: 'cascade' }),
    productId: text('product_id').references(() => products.id, { onDelete: 'set null' }),
    lineNumber: integer('line_number').notNull(),
    sku: text('sku').notNull().default(''),
    description: text('description').notNull(),
    quantity: numeric('quantity', { precision: 16, scale: 3 }).notNull().default('1'),
    priceMode: text('price_mode').notNull().default('catalog'),
    unitPrice: numeric('unit_price', { precision: 14, scale: 4 }),
    discountPercent: numeric('discount_percent', { precision: 7, scale: 3 }).notNull().default('0'),
  },
  (t) => [uniqueIndex('sales_section_template_lines_number_uidx').on(t.templateId, t.lineNumber)],
);

export const salesSectionTemplateEvents = pgTable(
  'sales_section_template_events',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    templateId: uuid('template_id')
      .notNull()
      .references(() => salesSectionTemplates.id, { onDelete: 'cascade' }),
    eventType: text('event_type').notNull(),
    actorId: text('actor_id'),
    details: jsonb('details').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('sales_section_template_events_idx').on(t.templateId, t.createdAt)],
);

/** Sales quotation header; line/cost/tax values are price snapshots. */
export const salesQuotes = pgTable(
  'sales_quotes',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id').references(() => branches.id, { onDelete: 'set null' }),
    customerId: uuid('customer_id').references(() => customers.id, { onDelete: 'set null' }),
    templateId: uuid('template_id').references(() => salesQuoteTemplates.id, {
      onDelete: 'set null',
    }),
    templateName: text('template_name'),
    quoteNumber: text('quote_number').notNull(),
    status: text('status').notNull().default('draft'),
    customerName: text('customer_name').notNull(),
    customerEmail: text('customer_email'),
    customerPhone: text('customer_phone'),
    billingAddress: jsonb('billing_address').$type<Record<string, string>>().notNull().default({}),
    deliveryAddress: jsonb('delivery_address')
      .$type<Record<string, string>>()
      .notNull()
      .default({}),
    paymentTerms: text('payment_terms'),
    showBillingAddress: boolean('show_billing_address').notNull().default(true),
    paymentDetails: text('payment_details'),
    termsAndConditions: text('terms_and_conditions'),
    currency: text('currency').notNull(),
    subtotal: numeric('subtotal', { precision: 14, scale: 2 }).notNull().default('0'),
    taxAmount: numeric('tax_amount', { precision: 14, scale: 2 }).notNull().default('0'),
    discountAmount: numeric('discount_amount', { precision: 14, scale: 2 }).notNull().default('0'),
    quoteDiscountPercent: numeric('quote_discount_percent', { precision: 7, scale: 3 })
      .notNull()
      .default('0'),
    shippingFee: numeric('shipping_fee', { precision: 14, scale: 2 }).notNull().default('0'),
    totalAmount: numeric('total_amount', { precision: 14, scale: 2 }).notNull().default('0'),
    totalCost: numeric('total_cost', { precision: 14, scale: 2 }).notNull().default('0'),
    grossProfit: numeric('gross_profit', { precision: 14, scale: 2 }).notNull().default('0'),
    grossMarginPercent: numeric('gross_margin_percent', { precision: 7, scale: 3 })
      .notNull()
      .default('0'),
    minimumMarginPercent: numeric('minimum_margin_percent', { precision: 7, scale: 3 })
      .notNull()
      .default('0'),
    approvalStatus: text('approval_status').notNull().default('not_required'),
    /** Coupon codes entered on the quote. */
    couponCodes: jsonb('coupon_codes').$type<string[]>().notNull().default([]),
    /** The discounts applied to the quote (rules, coupons, amounts), as recorded when it was priced. */
    discounts: jsonb('discounts').$type<Record<string, unknown>>(),
    /** 'workflow' when the approvals engine owns this quote's approval; null for the old margin-floor check. */
    approvalManagedBy: text('approval_managed_by'),
    paymentMethod: text('payment_method').notNull().default('mpesa_daraja'),
    validUntil: timestamp('valid_until', { withTimezone: true }),
    customerReference: text('customer_reference'),
    /** The date the goods or the service are needed (`YYYY-MM-DD`), when it matters: a package's notice, closing day and daily limit are counted against it when the quote becomes an order. */
    neededOn: text('needed_on'),
    publicNotes: text('public_notes'),
    internalNotes: text('internal_notes'),
    /** The business emails this quote shows, chosen on the quote (a list of email-routing sources); null means the default for its flow. */
    contactEmails: jsonb('contact_emails').$type<Record<string, unknown>[] | null>(),
    createdBy: text('created_by'),
    approvedBy: text('approved_by'),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    /** The staff member who emailed the quote to the customer (the latest send). */
    sentBy: text('sent_by'),
    acceptedAt: timestamp('accepted_at', { withTimezone: true }),
    rejectedAt: timestamp('rejected_at', { withTimezone: true }),
    /** Where the quote came from: `staff` (made in the admin) or `shop` (a shopper asked for it on the web shop). */
    source: text('source').$type<'staff' | 'shop'>().notNull().default('staff'),
    /** `quote` for a quotation; `proforma` for a proforma invoice raised on its own, which is numbered from its own series and shown only in the Proforma invoices module. */
    documentKind: text('document_kind').$type<'quote' | 'proforma'>().notNull().default('quote'),
    convertedOrderId: text('converted_order_id').references(() => orders.id, {
      onDelete: 'set null',
    }),
    shareTokenHash: text('share_token_hash'),
    revisedFromQuoteId: uuid('revised_from_quote_id').references(
      (): AnyPgColumn => salesQuotes.id,
      {
        onDelete: 'set null',
      },
    ),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('sales_quotes_company_number_uidx').on(t.companyId, t.quoteNumber),
    index('sales_quotes_company_status_idx').on(t.companyId, t.status, t.createdAt),
    index('sales_quotes_customer_idx').on(t.customerId, t.createdAt),
    check('sales_quotes_source_chk', sql`${t.source} IN ('staff', 'shop')`),
    check('sales_quotes_kind_chk', sql`${t.documentKind} IN ('quote', 'proforma')`),
    // A quotation is always for a customer card, by its id; only a proforma invoice may be raised with no one named.
    check('sales_quotes_customer_chk', sql`${t.documentKind} <> 'quote' OR ${t.customerId} IS NOT NULL`),
    index('sales_quotes_company_kind_idx').on(t.companyId, t.documentKind, t.updatedAt),
  ],
);

export const salesQuoteSections = pgTable(
  'sales_quote_sections',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    quoteId: uuid('quote_id')
      .notNull()
      .references(() => salesQuotes.id, { onDelete: 'cascade' }),
    sectionNumber: integer('section_number').notNull(),
    title: text('title').notNull(),
    description: text('description'),
    /** Print the section's items under its title; otherwise only the title and its total. */
    showLines: boolean('show_lines').notNull().default(false),
    /** Came from the quote's template, so switching template replaces it; false when added by hand. */
    fromTemplate: boolean('from_template').notNull().default(false),
    /** The section template this section was made from; switching it replaces its template items. */
    sectionTemplateId: uuid('section_template_id').references(() => salesSectionTemplates.id, {
      onDelete: 'set null',
    }),
    sectionTemplateName: text('section_template_name'),
  },
  (t) => [uniqueIndex('sales_quote_sections_number_uidx').on(t.quoteId, t.sectionNumber)],
);

export const salesQuoteLines = pgTable(
  'sales_quote_lines',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    quoteId: uuid('quote_id')
      .notNull()
      .references(() => salesQuotes.id, { onDelete: 'cascade' }),
    sectionId: uuid('section_id').references(() => salesQuoteSections.id, { onDelete: 'set null' }),
    productId: text('product_id').references(() => products.id, { onDelete: 'set null' }),
    lineNumber: integer('line_number').notNull(),
    sku: text('sku').notNull().default(''),
    description: text('description').notNull(),
    quantity: numeric('quantity', { precision: 16, scale: 3 }).notNull(),
    unitPrice: numeric('unit_price', { precision: 14, scale: 4 }).notNull(),
    unitCost: numeric('unit_cost', { precision: 14, scale: 4 }).notNull(),
    taxRate: numeric('tax_rate', { precision: 7, scale: 3 }).notNull().default('0'),
    isTaxInclusive: boolean('is_tax_inclusive').notNull().default(true),
    discountPercent: numeric('discount_percent', { precision: 7, scale: 3 }).notNull().default('0'),
    netAmount: numeric('net_amount', { precision: 14, scale: 2 }).notNull(),
    taxAmount: numeric('tax_amount', { precision: 14, scale: 2 }).notNull(),
    lineAmount: numeric('line_amount', { precision: 14, scale: 2 }).notNull(),
    costAmount: numeric('cost_amount', { precision: 14, scale: 2 }).notNull(),
    /** Why this unit price: the pricing engine's recorded explanation. Null for typed prices. */
    priceTrace: jsonb('price_trace').$type<PriceTrace>(),
    /** A free gift added by a promotion, not something the customer asked for. */
    isGift: boolean('is_gift').notNull().default(false),
    /** What an order-level discount took off this line, as a percentage. */
    ruleDiscountPercent: numeric('rule_discount_percent', { precision: 9, scale: 6 })
      .notNull()
      .default('0'),
    /** Came from the quote's template, so switching template replaces it; false when added by hand. */
    fromTemplate: boolean('from_template').notNull().default(false),
    /** Came from the section template of the section it sits in; false when added by hand. */
    fromSectionTemplate: boolean('from_section_template').notNull().default(false),
    /**
     * The unit this line was entered in (null on lines from before units, and on kit parts): `quantity` is
     * always in the product's base unit, so stock and prices work as ever, and these say how it was typed.
     */
    unitId: uuid('unit_id').references(() => unitsOfMeasure.id, { onDelete: 'restrict' }),
    /** The unit's code when the line was made, so a document never changes its words later. */
    unitCode: text('unit_code'),
    /** The quantity in that unit (3 crates), where `quantity` is what it comes to in base units (60 kg). */
    enteredQuantity: quantity('entered_quantity'),
    /** Base units in one of that unit. */
    qtyPerUnit: numeric('qty_per_unit', { precision: 24, scale: 10 }),
    /** The price per one of that unit, exactly as typed or worked out: the line's amount is this times the entered quantity. */
    enteredUnitPrice: numeric('entered_unit_price', { precision: 14, scale: 4 }),
  },
  (t) => [
    uniqueIndex('sales_quote_lines_number_uidx').on(t.quoteId, t.lineNumber),
    index('sales_quote_lines_unit_idx').on(t.unitId),
    index('sales_quote_lines_product_idx').on(t.productId),
  ],
);

export const salesQuoteEvents = pgTable(
  'sales_quote_events',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    quoteId: uuid('quote_id')
      .notNull()
      .references(() => salesQuotes.id, { onDelete: 'cascade' }),
    eventType: text('event_type').notNull(),
    actorId: text('actor_id'),
    details: jsonb('details').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('sales_quote_events_quote_idx').on(t.quoteId, t.createdAt)],
);

/**
 * The proforma invoice made from a quote: one request for payment, numbered once and kept as it was issued. It belongs to the quote
 * stage only; once the quote becomes an order the proforma can no longer be printed. What it became (the order, the tax invoice that
 * settled it) is read from the quote and the invoices, never copied here.
 */
export const proformaInvoices = pgTable(
  'proforma_invoices',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    quoteId: uuid('quote_id')
      .notNull()
      .references(() => salesQuotes.id, { onDelete: 'restrict' }),
    proformaNumber: text('proforma_number').notNull(),
    customerName: text('customer_name').notNull(),
    customerEmail: text('customer_email'),
    currency: text('currency').notNull(),
    subtotal: numeric('subtotal', { precision: 14, scale: 2 }).notNull(),
    tax: numeric('tax', { precision: 14, scale: 2 }).notNull(),
    shippingFee: numeric('shipping_fee', { precision: 14, scale: 2 }).notNull(),
    totalAmount: numeric('total_amount', { precision: 14, scale: 2 }).notNull(),
    /** The date the request for payment stands until: the quote's own. */
    validUntil: timestamp('valid_until', { withTimezone: true }),
    /** The lines and wording as they were when it was issued, so a later change to the quote never changes a document already given out. */
    snapshot: jsonb('snapshot').$type<Record<string, unknown>>().notNull(),
    issuedBy: text('issued_by'),
    emailedAt: timestamp('emailed_at', { withTimezone: true }),
    emailedBy: text('emailed_by'),
    emailedTo: text('emailed_to'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('proforma_invoices_quote_uq').on(t.quoteId),
    uniqueIndex('proforma_invoices_number_uq').on(t.companyId, t.proformaNumber),
    index('proforma_invoices_company_created_idx').on(t.companyId, t.createdAt.desc(), t.id.desc()),
  ],
);

/**
 * Admin-facing gateway toggle and credentials, keyed by the legacy gateway id
 * (e.g. "gw_mpesa_daraja") so the M-Pesa / Pesapal services can look one up by
 * a stable key. Complements the branch-scoped `payment_provider_configs`.
 */
export const paymentGatewayConfigs = pgTable('payment_gateway_configs', {
  id: text('id').primaryKey(),
  provider: text('provider').notNull(),
  name: text('name').notNull(),
  isEnabled: boolean('is_enabled').notNull().default(false),
  environment: text('environment').notNull().default('sandbox'),
  /**
   * Sealed credential blob. Never store gateway secrets as plain jsonb here —
   * `encryptCredentials`/`decryptCredentials` from the payments crypto module own
   * this column, mirroring `payment_provider_configs.credentialsEncrypted`.
   */
  credentialsEncrypted: jsonb('credentials_encrypted').$type<EncryptedCredentialsBlob>(),
  supportedCurrencies: jsonb('supported_currencies').$type<string[]>().notNull().default([]),
  icon: text('icon').notNull().default(''),
  description: text('description').notNull().default(''),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export type IntegrationAuditLogRow = typeof integrationAuditLog.$inferSelect;
export type IntegrationAuditLogInsert = typeof integrationAuditLog.$inferInsert;
export type UserSessionRow = typeof userSessions.$inferSelect;
export type UserSessionInsert = typeof userSessions.$inferInsert;
export type InvoiceDocumentRow = typeof invoiceDocuments.$inferSelect;
export type UserRow = typeof users.$inferSelect;
export type AuthTokenRow = typeof authTokens.$inferSelect;
export type ProductImportJobRow = typeof productImportJobs.$inferSelect;
export type ProductImportRowRow = typeof productImportRows.$inferSelect;
export type RoleRow = typeof roles.$inferSelect;
export type RoleInsert = typeof roles.$inferInsert;
export type PermissionRow = typeof permissions.$inferSelect;
export type PermissionInsert = typeof permissions.$inferInsert;
export type RolePermissionRow = typeof rolePermissions.$inferSelect;
export type UserRoleRow = typeof userRoles.$inferSelect;
export type UserPermissionRow = typeof userPermissions.$inferSelect;
export type AccessPolicyRow = typeof accessPolicies.$inferSelect;
export type AccessPolicyInsert = typeof accessPolicies.$inferInsert;
export type AuditLogRow = typeof auditLogs.$inferSelect;
export type AuditLogInsert = typeof auditLogs.$inferInsert;
/**
 * Every stage an order goes through, from initiation to success or failure, with its server time, actor, source and reason.
 * Append-only (a trigger refuses update and delete). Written only by the stage writer (`orders/stages.ts`); a change of the
 * order's stage columns that did not come through it is recorded here by a trigger with source 'trigger' and the stage
 * 'unrecorded_change', so a bypass is seen. See docs/architecture/order-stage-timeline.md.
 */
export const orderStageEvents = pgTable(
  'order_stage_events',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    companyId: uuid('company_id'),
    orderId: text('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'restrict' }),
    /** 1, 2, 3 ... per order; assigned under the order's row lock, so it neither gaps nor repeats. */
    sequence: integer('sequence').notNull(),
    stage: text('stage').notNull(),
    outcome: text('outcome').notNull(),
    fromStatus: text('from_status'),
    toStatus: text('to_status'),
    /** Every stage column the event changed: { status: {from, to}, payment_status: {...}, approval_status: {...}, kra_transmission_status: {...} }. */
    changes: jsonb('changes')
      .$type<Record<string, { from: string | null; to: string | null }>>()
      .notNull()
      .default({}),
    /** Database time of the transition. */
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull().defaultNow(),
    /** Insert time. Equal to occurred_at except for back-dated entries. */
    recordedAt: timestamp('recorded_at', { withTimezone: true }).notNull().defaultNow(),
    backDated: boolean('back_dated').notNull().default(false),
    /** What a phone or a provider said the time was. Kept beside the server time, never used for order or targets. */
    clientTime: timestamp('client_time', { withTimezone: true }),
    providerTime: timestamp('provider_time', { withTimezone: true }),
    source: text('source').notNull(),
    actorType: text('actor_type').notNull().default('system'),
    actorId: text('actor_id'),
    reasonCode: text('reason_code'),
    message: text('message'),
    refType: text('ref_type'),
    refId: text('ref_id'),
    attemptNo: integer('attempt_no'),
    correlationId: text('correlation_id'),
    detail: jsonb('detail').$type<Record<string, unknown>>().notNull().default({}),
    /** True for events rebuilt from what an order already held when the timeline was introduced. */
    approximate: boolean('approximate').notNull().default(false),
  },
  (t) => [
    uniqueIndex('order_stage_events_order_seq_uidx').on(t.orderId, t.sequence),
    // The same thing (a payment attempt, a refund, an approval) cannot reach the same stage twice.
    uniqueIndex('order_stage_events_ref_uidx')
      .on(t.orderId, t.stage, t.outcome, t.refType, t.refId)
      .where(sql`${t.refId} IS NOT NULL AND ${t.stage} <> 'unrecorded_change'`),
    index('order_stage_events_stage_idx').on(t.companyId, t.stage, t.outcome, t.occurredAt),
    index('order_stage_events_failed_idx')
      .on(t.occurredAt)
      .where(sql`${t.outcome} = 'failed'`),
    index('order_stage_events_recorded_idx').using('brin', t.recordedAt),
    check(
      'order_stage_events_outcome_chk',
      sql`${t.outcome} IN ('entered','succeeded','failed','skipped','cancelled')`,
    ),
    check('order_stage_events_seq_chk', sql`${t.sequence} > 0`),
  ],
);

/**
 * A checkout the shopper started. Written before any order exists, so a refusal (a quantity limit, stock short, a rate limit,
 * input that could not be read) leaves a trace with its time and reason. A guest is a salted hash, never an address or phone.
 * When the attempt becomes an order, `order_id` is set and the order's own timeline carries on from the same start time.
 */
export const checkoutAttempts = pgTable(
  'checkout_attempts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id'),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    channel: text('channel').notNull().default('ecommerce'),
    customerId: text('customer_id'),
    sessionRef: text('session_ref'),
    cartSummary: jsonb('cart_summary').$type<Record<string, unknown>>().notNull().default({}),
    outcome: text('outcome').notNull().default('started'),
    refusedStage: text('refused_stage'),
    reasonCode: text('reason_code'),
    message: text('message'),
    orderId: text('order_id'),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (t) => [
    index('checkout_attempts_started_idx').on(t.startedAt),
    index('checkout_attempts_order_channel_idx').on(t.orderId, t.channel),
    index('checkout_attempts_outcome_idx').on(t.outcome, t.startedAt),
    check(
      'checkout_attempts_outcome_chk',
      sql`${t.outcome} IN ('started','refused','placed','abandoned_after_payment_start')`,
    ),
  ],
);

/**
 * How long an order may wait in a stage before it counts as late, and how long after that before the second alert. Only
 * overrides are stored; a stage with no row uses the built-in default (src/lib/order-sla.ts).
 * Design: docs/architecture/order-stage-timeline.md §14.
 */
export const orderStageTargets = pgTable(
  'order_stage_targets',
  {
    companyId: uuid('company_id').notNull(),
    stage: text('stage').notNull(),
    targetMinutes: integer('target_minutes').notNull(),
    escalateAfterMinutes: integer('escalate_after_minutes').notNull(),
    enabled: boolean('enabled').notNull().default(true),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: text('updated_by'),
  },
  (t) => [
    primaryKey({ columns: [t.companyId, t.stage] }),
    check('order_stage_targets_target_chk', sql`${t.targetMinutes} BETWEEN 5 AND 129600`),
    check('order_stage_targets_escalate_chk', sql`${t.escalateAfterMinutes} BETWEEN 5 AND 43200`),
  ],
);

/** Who is mailed when a target is missed (raise) and when it stays missed (escalate). An empty list means the company email. */
export const orderSlaSettings = pgTable('order_sla_settings', {
  companyId: uuid('company_id').primaryKey(),
  raiseEmails: text('raise_emails')
    .array()
    .notNull()
    .default(sql`'{}'::text[]`),
  escalateEmails: text('escalate_emails')
    .array()
    .notNull()
    .default(sql`'{}'::text[]`),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  updatedBy: text('updated_by'),
});

/**
 * One row per episode of an order waiting in a stage past its target. `entered_at` is the order's `current_stage_since`, so the same
 * wait is raised once however often the sweep runs. Resolved when the order leaves the stage; `resolved_at` is when it left.
 */
export const orderSlaBreaches = pgTable(
  'order_sla_breaches',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id').notNull(),
    orderId: text('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'restrict' }),
    stage: text('stage').notNull(),
    enteredAt: timestamp('entered_at', { withTimezone: true }).notNull(),
    targetMinutes: integer('target_minutes').notNull(),
    escalateAfterMinutes: integer('escalate_after_minutes').notNull(),
    raisedAt: timestamp('raised_at', { withTimezone: true }).notNull().defaultNow(),
    escalatedAt: timestamp('escalated_at', { withTimezone: true }),
    acknowledgedAt: timestamp('acknowledged_at', { withTimezone: true }),
    acknowledgedBy: text('acknowledged_by'),
    note: text('note'),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('order_sla_breaches_episode_uidx').on(t.orderId, t.stage, t.enteredAt),
    index('order_sla_breaches_open_idx')
      .on(t.companyId, t.raisedAt)
      .where(sql`${t.resolvedAt} IS NULL`),
    index('order_sla_breaches_resolved_idx')
      .on(t.resolvedAt)
      .where(sql`${t.resolvedAt} IS NOT NULL`),
    check('order_sla_breaches_note_chk', sql`${t.note} IS NULL OR length(${t.note}) <= 500`),
  ],
);
export type OrderStageTargetRow = typeof orderStageTargets.$inferSelect;
export type OrderSlaBreachRow = typeof orderSlaBreaches.$inferSelect;

export type OrderRow = typeof orders.$inferSelect;
export type OrderItemRow = typeof orderItems.$inferSelect;
export type SalesQuoteRow = typeof salesQuotes.$inferSelect;
export type SalesQuoteLineRow = typeof salesQuoteLines.$inferSelect;
export type SalesQuoteEventRow = typeof salesQuoteEvents.$inferSelect;
export type SalesQuoteTemplateRow = typeof salesQuoteTemplates.$inferSelect;
export type SalesQuoteTemplateLineRow = typeof salesQuoteTemplateLines.$inferSelect;
export type SalesQuoteTemplateEventRow = typeof salesQuoteTemplateEvents.$inferSelect;
export type SalesSectionTemplateRow = typeof salesSectionTemplates.$inferSelect;
export type SalesSectionTemplateLineRow = typeof salesSectionTemplateLines.$inferSelect;
export type SalesSectionTemplateEventRow = typeof salesSectionTemplateEvents.$inferSelect;
export type DimensionRow = typeof dimensions.$inferSelect;
export type DimensionInsert = typeof dimensions.$inferInsert;
export type DimensionValueRow = typeof dimensionValues.$inferSelect;
export type DimensionValueInsert = typeof dimensionValues.$inferInsert;
export type DimensionSetRow = typeof dimensionSets.$inferSelect;
export type DimensionSetEntryRow = typeof dimensionSetEntries.$inferSelect;
export interface DimensionCodesProjection {
  global: Record<string, string>;
  shortcut: Record<string, string>;
}
export type CustomerProfileRow = typeof customerProfiles.$inferSelect;
export type CustomerRow = typeof customers.$inferSelect;
export type CustomerAddressRow = typeof customerAddresses.$inferSelect;
export type CustomerLedgerEntryRow = typeof customerLedgerEntries.$inferSelect;
export type TransactionLedgerEntryRow = typeof transactionLedgerEntries.$inferSelect;
export type CategoryRow = typeof categories.$inferSelect;
export type CategoryInsert = typeof categories.$inferInsert;
export type ItemTypeRow = typeof itemTypes.$inferSelect;
export type ItemTypeInsert = typeof itemTypes.$inferInsert;
export type CompanyKraConfigRow = typeof companyKraConfigs.$inferSelect;
export type BranchKraConfigRow = typeof branchKraConfigs.$inferSelect;
export type DecisionLogRow = typeof decisionLog.$inferSelect;
export type ReasonCodeRow = typeof reasonCodes.$inferSelect;
export type NumberSeriesRow = typeof numberSeries.$inferSelect;
export type NumberSeriesLineRow = typeof numberSeriesLines.$inferSelect;
export type NumberSeriesCounterRow = typeof numberSeriesCounters.$inferSelect;
export type NumberSeriesAllocationRow = typeof numberSeriesAllocations.$inferSelect;
export type NumberSeriesBindingRow = typeof numberSeriesBindings.$inferSelect;
export type CreditNoteRow = typeof creditNotes.$inferSelect;
export type CreditNoteLineRow = typeof creditNoteLines.$inferSelect;
export type KraSigningEventRow = typeof kraSigningEvents.$inferSelect;
export type EtimsItemRow = typeof etimsItems.$inferSelect;
export type KraTransmissionRow = typeof kraTransmissions.$inferSelect;

export type TaxCategoryRow = typeof taxCategories.$inferSelect;
export type UnitOfMeasureRow = typeof unitsOfMeasure.$inferSelect;
export type ProductUnitRow = typeof productUnits.$inferSelect;
export type TaxCategoryInsert = typeof taxCategories.$inferInsert;
export type CurrencyRow = typeof currencies.$inferSelect;
export type CurrencyInsert = typeof currencies.$inferInsert;
export type ProductRow = typeof products.$inferSelect;
export type ProductInsert = typeof products.$inferInsert;
export type InventoryMovementRow = typeof inventoryMovements.$inferSelect;
export type InventoryMovementInsert = typeof inventoryMovements.$inferInsert;
export type PaymentTransactionRow = typeof paymentTransactions.$inferSelect;
export type PaymentTransactionInsert = typeof paymentTransactions.$inferInsert;
export type ReconciliationLogRow = typeof reconciliationLogs.$inferSelect;
export type ReconciliationLogInsert = typeof reconciliationLogs.$inferInsert;
export type PaymentGatewayConfigRow = typeof paymentGatewayConfigs.$inferSelect;
export type PaymentGatewayConfigInsert = typeof paymentGatewayConfigs.$inferInsert;
export type ApprovalParkedActionRow = typeof approvalParkedActions.$inferSelect;

// ─── Finance F-1: money containers, payment methods, receipts, receivables detail ────────

/**
 * Which ledger accounts a bank or cash account and the payment methods that pay into it post to. A bank account and a payment method can each be put in
 * a group (dated, in posting_group_assignments); the group's accounts then replace the ones on the record, and a method with no group of its own follows
 * the group of the bank account it pays into. An account left empty in the group changes nothing for the records in it.
 */
export const bankPostingGroups = pgTable(
  'bank_posting_groups',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id').notNull().references(() => companySettings.id, { onDelete: 'cascade' }),
    code: text('code').notNull(),
    name: text('name').notNull(),
    /** Where the money of the methods in the group posts (the cash or bank account). */
    bankGlAccountId: uuid('bank_gl_account_id').references(() => glAccounts.id, { onDelete: 'restrict' }),
    /** Where charges taken on the bank accounts in the group post. */
    feeGlAccountId: uuid('fee_gl_account_id').references(() => glAccounts.id, { onDelete: 'restrict' }),
    /** Where a count difference on the accounts in the group posts. */
    varianceGlAccountId: uuid('variance_gl_account_id').references(() => glAccounts.id, { onDelete: 'restrict' }),
    /** The account cheques wait in until the bank clears them. */
    clearingGlAccountId: uuid('clearing_gl_account_id').references(() => glAccounts.id, { onDelete: 'restrict' }),
    /** Where money received through the accounts in the group waits until the bank statement shows it; then it moves to the cash or bank account. */
    unreconciledGlAccountId: uuid('unreconciled_gl_account_id').references(() => glAccounts.id, { onDelete: 'restrict' }),
    /** Where the difference goes when money held in another currency is cleared at a different rate from the one it came in at. */
    exchangeGlAccountId: uuid('exchange_gl_account_id').references(() => glAccounts.id, { onDelete: 'restrict' }),
    isDefault: boolean('is_default').notNull().default(false),
    isActive: boolean('is_active').notNull().default(true),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('bank_posting_groups_code_uidx').on(t.companyId, t.code),
    uniqueIndex('bank_posting_groups_default_uidx').on(t.companyId).where(sql`${t.isDefault}`),
    check('bank_posting_groups_code_chk', sql`${t.code} ~ '^[A-Z0-9][A-Z0-9._-]{0,19}$'`),
  ],
);

export type BankPostingGroupRow = typeof bankPostingGroups.$inferSelect;

/** A change to the accounts of a bank group, from a date. Kept as made: only the moment it was carried out is filled in. */
export const bankPostingGroupChanges = pgTable(
  'bank_posting_group_changes',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id').notNull().references(() => companySettings.id, { onDelete: 'cascade' }),
    groupId: uuid('group_id').notNull().references(() => bankPostingGroups.id, { onDelete: 'restrict' }),
    effectiveFrom: date('effective_from', { mode: 'string' }).notNull(),
    bankGlAccountId: uuid('bank_gl_account_id').references(() => glAccounts.id, { onDelete: 'restrict' }),
    feeGlAccountId: uuid('fee_gl_account_id').references(() => glAccounts.id, { onDelete: 'restrict' }),
    varianceGlAccountId: uuid('variance_gl_account_id').references(() => glAccounts.id, { onDelete: 'restrict' }),
    clearingGlAccountId: uuid('clearing_gl_account_id').references(() => glAccounts.id, { onDelete: 'restrict' }),
    unreconciledGlAccountId: uuid('unreconciled_gl_account_id').references(() => glAccounts.id, { onDelete: 'restrict' }),
    exchangeGlAccountId: uuid('exchange_gl_account_id').references(() => glAccounts.id, { onDelete: 'restrict' }),
    appliedAt: timestamp('applied_at', { withTimezone: true }),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('bank_posting_group_changes_date_uidx').on(t.groupId, t.effectiveFrom),
    index('bank_posting_group_changes_due_idx').on(t.companyId, t.effectiveFrom).where(sql`${t.appliedAt} IS NULL`),
  ],
);

/** Where money sits: a bank account, a cash drawer, a mobile-money settlement account, a clearing account. */
export const bankAccounts = pgTable(
  'bank_accounts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    code: text('code').notNull(),
    name: text('name').notNull(),
    kind: text('kind').$type<'bank' | 'cash' | 'mobile_money' | 'clearing'>().notNull(),
    currency: text('currency').notNull(),
    /** Where fees charged on this account post (bank charges, mobile-money charges). */
    feeGlAccountId: uuid('fee_gl_account_id').references(() => glAccounts.id, {
      onDelete: 'restrict',
    }),
    /** The bank group it is in; empty is the default group. The group's fee and variance accounts replace this one's. */
    postingGroupId: uuid('posting_group_id').references((): AnyPgColumn => bankPostingGroups.id, { onDelete: 'restrict' }),
    /** The provider account that fills this one (e.g. the Daraja paybill settling here). */
    providerConfigId: uuid('provider_config_id').references(() => paymentProviderConfigs.id, {
      onDelete: 'set null',
    }),
    /** Non-secret facts: bank name, branch, account number, paybill, till number. */
    details: jsonb('details').$type<Record<string, string>>().notNull().default({}),
    statementFormat: text('statement_format'),
    blocked: boolean('blocked').notNull().default(false),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('bank_accounts_company_code_uidx').on(t.companyId, t.code)],
);

/**
 * A count of the cash in a drawer or safe against what the books say it holds. The count is notes and coins; the books'
 * figure is read at that moment; the difference (short or over) is written to the books at once, with a note, and the
 * count is kept for good. Counts are never changed or removed: a mistake is answered by counting again.
 */
export const cashCounts = pgTable(
  'cash_counts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    bankAccountId: uuid('bank_account_id')
      .notNull()
      .references(() => bankAccounts.id, { onDelete: 'restrict' }),
    number: text('number').notNull(),
    countDate: date('count_date', { mode: 'string' }).notNull(),
    currency: text('currency').notNull(),
    /** Each denomination counted: its value and how many. Empty when only a total was entered. */
    denominations: jsonb('denominations')
      .$type<{ value: string; count: number }[]>()
      .notNull()
      .default([]),
    countedAmount: numeric('counted_amount', { precision: 20, scale: 2 }).notNull(),
    /** What the books said the account held on the count date. */
    expectedAmount: numeric('expected_amount', { precision: 20, scale: 2 }).notNull(),
    /** Counted less expected: negative is short, positive is over. */
    difference: numeric('difference', { precision: 20, scale: 2 }).notNull(),
    varianceGlAccountId: uuid('variance_gl_account_id').references(() => glAccounts.id, {
      onDelete: 'restrict',
    }),
    note: text('note'),
    registerId: uuid('register_id'),
    bankEntryId: bigint('bank_entry_id', { mode: 'number' }),
    countedBy: text('counted_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('cash_counts_company_number_uidx').on(t.companyId, t.number),
    index('cash_counts_account_idx').on(t.bankAccountId, t.countDate, t.createdAt),
    check('cash_counts_counted_chk', sql`${t.countedAmount} >= 0`),
    check(
      'cash_counts_difference_chk',
      sql`${t.difference} = ${t.countedAmount} - ${t.expectedAmount}`,
    ),
  ],
);

export type CashCountRow = typeof cashCounts.$inferSelect;

export type PaymentMethodKind =
  | 'cash'
  | 'bank_transfer'
  | 'bank_deposit'
  | 'cheque'
  | 'mobile_money'
  | 'card'
  | 'gateway'
  | 'wallet'
  | 'gift_card'
  | 'offset'
  | 'other';

/** How a customer pays, and what that does to the books. Data, never code. */
export const paymentMethods = pgTable(
  'payment_methods',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    code: text('code').notNull(),
    name: text('name').notNull(),
    kind: text('kind').$type<PaymentMethodKind>().notNull(),
    /** The bank / cash / clearing account the money lands in. Always set. */
    balancingBankAccountId: uuid('balancing_bank_account_id')
      .notNull()
      .references(() => bankAccounts.id, { onDelete: 'restrict' }),
    requiresReference: boolean('requires_reference').notNull().default(false),
    requiresEvidence: boolean('requires_evidence').notNull().default(false),
    /** An approved vendor payment through this method is paid in the name of the last approver, with nothing left to press, where the provider can pay by itself. Off leaves the Pay step with a person. */
    payWhenApproved: boolean('pay_when_approved').notNull().default(true),
    /** Cheque number, bank and drawer must be given. */
    requiresCounterparty: boolean('requires_counterparty').notNull().default(false),
    /** The one provider this method goes through (the built-in "Manual" one for cash, cheques and the like). */
    providerId: uuid('provider_id')
      .notNull()
      .references(() => paymentProviderConfigs.id, { onDelete: 'restrict' }),
    /** The branch this method belongs to. Empty = every branch. */
    branchId: uuid('branch_id').references(() => branches.id, { onDelete: 'set null' }),
    /** The bank group it is in; empty follows the group of the bank account it pays into. */
    postingGroupId: uuid('posting_group_id').references((): AnyPgColumn => bankPostingGroups.id, { onDelete: 'restrict' }),
    /** The G/L account its money posts to. */
    glAccountId: uuid('gl_account_id')
      .notNull()
      .references(() => glAccounts.id, { onDelete: 'restrict' }),
    /** What the number is (paybill, till, account) and the number itself. */
    channelKind: text('channel_kind'),
    channelNumber: text('channel_number'),
    /** customer_receipt | customer_refund | vendor_payment | vendor_receipt */
    usableFor: jsonb('usable_for').$type<string[]>().notNull().default(['customer_receipt']),
    /** Where it may be offered: cash_sale | web_shop | van_sales | delivery_door | back_office (src/lib/payment-channels.ts). */
    channels: jsonb('channels')
      .$type<string[]>()
      .notNull()
      .default(['cash_sale', 'web_shop', 'van_sales', 'delivery_door', 'back_office']),
    settlementMode: text('settlement_mode')
      .$type<'immediate' | 'delayed' | 'on_statement'>()
      .notNull()
      .default('immediate'),
    settlementDays: integer('settlement_days').notNull().default(0),
    feePolicy: jsonb('fee_policy').$type<Record<string, unknown>>().notNull().default({}),
    limits: jsonb('limits').$type<{ min?: string; max?: string }>().notNull().default({}),
    /** none | manual | automatic: may a refund be paid out through this method? */
    refundDestination: text('refund_destination')
      .$type<'none' | 'manual' | 'automatic'>()
      .notNull()
      .default('none'),
    /** Old free-text provider codes (orders.payment_method) this method stands for. */
    legacyCodes: jsonb('legacy_codes').$type<string[]>().notNull().default([]),
    enabled: boolean('enabled').notNull().default(true),
    sortOrder: integer('sort_order').notNull().default(100),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('payment_methods_company_code_uidx').on(t.companyId, t.code),
    index('payment_methods_bank_idx').on(t.balancingBankAccountId),
    index('payment_methods_provider_idx').on(t.providerId),
    index('payment_methods_gl_idx').on(t.glAccountId),
  ],
);

/** Movements on a bank or cash account. Append-only; reconciliation (F-5) marks them in its own table. */
export const bankLedgerEntries = pgTable(
  'bank_ledger_entries',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    bankAccountId: uuid('bank_account_id')
      .notNull()
      .references(() => bankAccounts.id, { onDelete: 'restrict' }),
    postingDate: date('posting_date', { mode: 'string' }).notNull(),
    documentType: text('document_type').notNull(),
    documentNo: text('document_no').notNull(),
    documentId: uuid('document_id'),
    description: text('description'),
    /** The G/L account this movement posted to (from the payment method it went through). */
    glAccountId: uuid('gl_account_id')
      .notNull()
      .references(() => glAccounts.id, { onDelete: 'restrict' }),
    /** Positive = money in, negative = money out. */
    amount: numeric('amount', { precision: 20, scale: 4 }).notNull(),
    currency: text('currency').notNull(),
    registerId: uuid('register_id'),
    reversesEntryId: bigint('reverses_entry_id', { mode: 'number' }),
    createdBy: text('created_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('bank_ledger_account_date_idx').on(t.bankAccountId, t.postingDate),
    index('bank_ledger_gl_idx').on(t.glAccountId),
    index('bank_ledger_document_idx').on(t.documentId),
  ],
);

/**
 * Money received through a bank or mobile-money account that the bank statement has not shown yet. The receipt is booked to the group's unreconciled
 * receipts account; when the statement line is matched to it the amount moves to the cash or bank account, and when the match is undone it moves back.
 * The accounts are kept here as they were when the money came in, so a later change to the group does not strand it.
 */
export const unreconciledReceipts = pgTable(
  'unreconciled_receipts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id').notNull().references(() => companySettings.id, { onDelete: 'cascade' }),
    bankEntryId: bigint('bank_entry_id', { mode: 'number' }).notNull().references(() => bankLedgerEntries.id, { onDelete: 'restrict' }),
    bankAccountId: uuid('bank_account_id').notNull().references(() => bankAccounts.id, { onDelete: 'restrict' }),
    heldGlAccountId: uuid('held_gl_account_id').notNull().references(() => glAccounts.id, { onDelete: 'restrict' }),
    bankGlAccountId: uuid('bank_gl_account_id').notNull().references(() => glAccounts.id, { onDelete: 'restrict' }),
    amount: numeric('amount', { precision: 20, scale: 4 }).notNull(),
    currency: text('currency').notNull(),
    rate: numeric('rate', { precision: 20, scale: 10 }).notNull().default('1'),
    /** The document whose register the money moves are posted under, so reversing that document reverses them too. */
    sourceType: text('source_type').notNull(),
    sourceId: text('source_id').notNull(),
    postingDate: date('posting_date', { mode: 'string' }).notNull(),
    /** held: waiting for the statement. cleared: the statement showed it. voided: the receipt was reversed. */
    state: text('state').$type<'held' | 'cleared' | 'voided'>().notNull().default('held'),
    /** Counts each time it is cleared, so a clearing that was undone and made again has its own posting. */
    cycle: integer('cycle').notNull().default(1),
    /** The rate the money was cleared at, kept so that undoing the match reverses exactly what was posted. */
    clearedRate: numeric('cleared_rate', { precision: 20, scale: 10 }),
    /** The exchange differences account that took the difference then. */
    clearedExchangeGlAccountId: uuid('cleared_exchange_gl_account_id').references(() => glAccounts.id, { onDelete: 'restrict' }),
    clearedAt: timestamp('cleared_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('unreconciled_receipts_entry_uidx').on(t.bankEntryId),
    index('unreconciled_receipts_held_idx').on(t.companyId, t.bankAccountId).where(sql`${t.state} = 'held'`),
    index('unreconciled_receipts_source_idx').on(t.sourceType, t.sourceId),
    check('unreconciled_receipts_state_chk', sql`${t.state} IN ('held','cleared','voided')`),
  ],
);


export type ReceiptStatus = 'draft' | 'posted' | 'reversed' | 'cancelled';
export type ChequeStatus = 'received' | 'deposited' | 'cleared' | 'bounced';

/** A payment received from a customer. Draft until posted; never edited after. */
export const customerReceipts = pgTable(
  'customer_receipts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    number: text('number').notNull(),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => customers.id, { onDelete: 'restrict' }),
    paymentMethodId: uuid('payment_method_id')
      .notNull()
      .references(() => paymentMethods.id, { onDelete: 'restrict' }),
    /** Where the money landed (the method's account at the time). */
    bankAccountId: uuid('bank_account_id')
      .notNull()
      .references(() => bankAccounts.id, { onDelete: 'restrict' }),
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    currency: text('currency').notNull(),
    /** Rate of the receipt currency to the base currency (text, like the engine). */
    rate: text('rate').notNull().default('1'),
    paymentDate: date('payment_date', { mode: 'string' }).notNull(),
    postingDate: date('posting_date', { mode: 'string' }).notNull(),
    externalReference: text('external_reference'),
    payerName: text('payer_name'),
    /** Cheque number, drawer bank, drawer, cheque date; deposit slip number. */
    counterparty: jsonb('counterparty').$type<Record<string, string>>().notNull().default({}),
    narration: text('narration'),
    branchId: uuid('branch_id').references(() => branches.id, { onDelete: 'set null' }),
    status: text('status').$type<ReceiptStatus>().notNull().default('draft'),
    chequeStatus: text('cheque_status').$type<ChequeStatus>(),
    source: text('source')
      .$type<'manual' | 'gateway' | 'bank_statement' | 'pos' | 'portal' | 'import'>()
      .notNull()
      .default('manual'),
    sourceRef: text('source_ref'),
    orderId: text('order_id'),
    /** An advance with no invoice behind it: the whole amount goes to the wallet when posted. */
    isDeposit: boolean('is_deposit').notNull().default(false),
    idempotencyKey: text('idempotency_key'),
    ledgerEntryId: uuid('ledger_entry_id'),
    registerId: uuid('register_id'),
    postedAt: timestamp('posted_at', { withTimezone: true }),
    postedBy: text('posted_by'),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('customer_receipts_company_number_uidx').on(t.companyId, t.number),
    uniqueIndex('customer_receipts_idem_uidx')
      .on(t.companyId, t.idempotencyKey)
      .where(sql`${t.idempotencyKey} IS NOT NULL`),
    // The same outside reference on the same method cannot be recorded twice (a bank or
    // M-Pesa reference is one payment), unless the earlier one was cancelled or reversed.
    uniqueIndex('customer_receipts_reference_uidx')
      .on(t.companyId, t.paymentMethodId, t.externalReference)
      .where(sql`${t.externalReference} IS NOT NULL AND ${t.status} IN ('draft','posted')`),
    index('customer_receipts_customer_idx').on(t.customerId, t.createdAt),
    index('customer_receipts_status_idx').on(t.companyId, t.status, t.createdAt),
    check('customer_receipts_amount_chk', sql`${t.amount} > 0`),
  ],
);

/** The life of a receipt: every step, who took it, why. Append-only. */
export const receiptEvents = pgTable(
  'receipt_events',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    receiptId: uuid('receipt_id')
      .notNull()
      .references(() => customerReceipts.id, { onDelete: 'cascade' }),
    event: text('event').notNull(),
    fromStatus: text('from_status'),
    toStatus: text('to_status'),
    reasonCode: text('reason_code'),
    reasonText: text('reason_text'),
    data: jsonb('data').$type<Record<string, unknown>>().notNull().default({}),
    actorType: text('actor_type').notNull(),
    actorId: text('actor_id'),
    origin: jsonb('origin').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('receipt_events_receipt_idx').on(t.receiptId, t.id)],
);

export type CustomerDetailedEntryType =
  | 'initial'
  | 'application'
  | 'unapplication'
  | 'reversal'
  | 'write_off'
  | 'payment_discount'
  | 'rounding'
  | 'fx_gain'
  | 'fx_loss'
  | 'wallet_transfer'
  | 'refund_transfer';

/**
 * Every change to what is open on a customer ledger entry. Append-only. An entry's remaining
 * amount is the sum of its detailed entries (kept up to date in the same transaction and
 * checked by `customerBalanceDrift`).
 */
export const customerDetailedEntries = pgTable(
  'customer_detailed_entries',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => customers.id, { onDelete: 'cascade' }),
    ledgerEntryId: uuid('ledger_entry_id')
      .notNull()
      .references(() => customerLedgerEntries.id, { onDelete: 'restrict' }),
    entryType: text('entry_type').$type<CustomerDetailedEntryType>().notNull(),
    /** Signed, in the ledger entry's currency; the sum per ledger entry is what is open. */
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    /** For applications: the entry on the other side. */
    appliedToEntryId: uuid('applied_to_entry_id'),
    /** One id per apply / unapply action; both sides of it share it. */
    applicationId: uuid('application_id'),
    /** An unapplication names the application it undoes (each can be undone once). */
    unappliesApplicationId: uuid('unapplies_application_id'),
    postingDate: date('posting_date', { mode: 'string' }),
    registerId: uuid('register_id'),
    reasonCode: text('reason_code'),
    reasonText: text('reason_text'),
    createdBy: text('created_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('customer_detailed_entry_idx').on(t.ledgerEntryId),
    index('customer_detailed_customer_idx').on(t.customerId, t.id),
    index('customer_detailed_application_idx').on(t.applicationId),
    // Each row of an application can be undone once (an application to several invoices has
    // several rows on the receipt's side, one per invoice).
    uniqueIndex('customer_detailed_unapply_once_uidx')
      .on(t.unappliesApplicationId, t.ledgerEntryId, t.appliedToEntryId)
      .where(sql`${t.unappliesApplicationId} IS NOT NULL`),
  ],
);

/** A file kept as evidence for a finance document (deposit slip, screenshot, cheque image). */
export const financeAttachments = pgTable(
  'finance_attachments',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    subjectType: text('subject_type').notNull(),
    subjectId: uuid('subject_id').notNull(),
    mediaAssetId: text('media_asset_id').notNull(),
    fileName: text('file_name').notNull(),
    note: text('note'),
    uploadedBy: text('uploaded_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('finance_attachments_subject_idx').on(t.subjectType, t.subjectId)],
);

export type SalesPostingKind =
  | 'invoice'
  | 'cash_sale'
  | 'credit_payment'
  | 'rebate_credit'
  | 'wallet_use'
  | 'gift_card_issue'
  | 'gift_card_adjust'
  | 'loyalty_change'
  | 'fx_application'
  | 'fx_unapplication';
export type SalesPostingStatus = 'pending' | 'posted' | 'failed' | 'skipped';

// ─── Finance F-2: customer wallet ────────────────────────────────────────────────────────

export type WalletEntryType =
  | 'deposit'
  | 'overpayment'
  | 'utilisation'
  | 'tender'
  | 'credit_note'
  | 'cash_out'
  | 'adjustment'
  | 'expiry'
  | 'reversal';

/** A customer's credit held by the business, one per currency. A liability, never a debtor. */
export const customerWallets = pgTable(
  'customer_wallets',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => customers.id, { onDelete: 'restrict' }),
    currency: text('currency').notNull(),
    status: text('status').$type<'active' | 'frozen'>().notNull().default('active'),
    /** The sum of the wallet's entries, kept in step with them in the same transaction. */
    balance: numeric('balance', { precision: 14, scale: 2 }).notNull().default('0'),
    /** What the balance is worth in the books' currency (the same as the balance for a wallet in that currency). */
    baseValue: numeric('base_value', { precision: 18, scale: 4 }).notNull().default('0'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('customer_wallets_customer_currency_uidx').on(t.customerId, t.currency),
    index('customer_wallets_company_idx').on(t.companyId),
    index('customer_wallets_dormant_idx')
      .on(t.companyId, t.updatedAt)
      .where(sql`${t.balance} > 0`),
    check('customer_wallets_not_negative_chk', sql`${t.balance} >= 0`),
  ],
);

/** Every movement of a wallet. Append-only. */
export const walletEntries = pgTable(
  'wallet_entries',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    walletId: uuid('wallet_id')
      .notNull()
      .references(() => customerWallets.id, { onDelete: 'restrict' }),
    customerId: uuid('customer_id').notNull(),
    entryType: text('entry_type').$type<WalletEntryType>().notNull(),
    /** Signed: money into the wallet is positive. */
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    currency: text('currency').notNull(),
    /** What caused it: a receipt, an invoice, an order. */
    sourceType: text('source_type'),
    sourceId: text('source_id'),
    /** The customer-ledger entry on the other side, when there is one. */
    ledgerEntryId: uuid('ledger_entry_id'),
    reasonCode: text('reason_code'),
    reasonText: text('reason_text'),
    registerId: uuid('register_id'),
    /** The rate this movement is carried at: the receipt's for money in, the wallet's average for money out ("1" in the books' currency). */
    rate: text('rate').notNull().default('1'),
    /** Signed, like `amount`, but in the books' currency at `rate`. */
    baseAmount: numeric('base_amount', { precision: 18, scale: 4 }).notNull().default('0'),
    postingDate: date('posting_date', { mode: 'string' }).notNull(),
    actorType: text('actor_type').notNull(),
    actorId: text('actor_id'),
    origin: jsonb('origin').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('wallet_entries_wallet_idx').on(t.walletId, t.id),
    index('wallet_entries_customer_idx').on(t.customerId, t.id),
    index('wallet_entries_source_idx').on(t.sourceType, t.sourceId),
  ],
);

/**
 * The "refund or wallet" switch, effective-dated. A row with no group applies to the company; a
 * row for a customer posting group overrides it for that group. The newest row in force wins.
 */
export const customerCreditPolicies = pgTable(
  'customer_credit_policies',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    groupCode: text('group_code'),
    effectiveFrom: date('effective_from', { mode: 'string' }).notNull(),
    walletEnabled: boolean('wallet_enabled').notNull().default(false),
    allowDeposits: boolean('allow_deposits').notNull().default(true),
    /** What to do with money paid beyond what is owed: wallet | hold | ask. */
    overpaymentDefault: text('overpayment_default')
      .$type<'wallet' | 'hold' | 'ask'>()
      .notNull()
      .default('ask'),
    /** On a credit invoice: apply the wallet automatically (oldest_first) or leave it (never). */
    autoApply: text('auto_apply').$type<'never' | 'oldest_first'>().notNull().default('never'),
    /** Where the part of a credit note that the invoice cannot absorb goes: wallet, or wait for a person (ask). */
    creditNoteExcessDefault: text('credit_note_excess_default')
      .$type<'wallet' | 'ask'>()
      .notNull()
      .default('ask'),
    /** Can money be paid back out to customers at all? Off makes every excess go to the wallet. */
    refundsEnabled: boolean('refunds_enabled').notNull().default(true),
    /** May a customer's wallet be paid out in cash (a refund from the wallet)? */
    walletCashOut: boolean('wallet_cash_out').notNull().default(false),
    maxBalance: numeric('max_balance', { precision: 14, scale: 2 }),
    /** A balance nobody has touched for this many days lapses (null = never). */
    expiryDays: integer('expiry_days'),
    /** How many days before it lapses a balance is shown as about to. */
    expiryNoticeDays: integer('expiry_notice_days').notNull().default(30),
    /** What the customer sees it called: Wallet, Account credit, Store credit. */
    label: text('label').notNull().default('Wallet'),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('customer_credit_policies_scope_uidx').on(
      t.companyId,
      sql`coalesce(${t.groupCode}, '')`,
      t.effectiveFrom,
    ),
  ],
);

export type CustomerWalletRow = typeof customerWallets.$inferSelect;
export type WalletEntryRow = typeof walletEntries.$inferSelect;
export type CustomerCreditPolicyRow = typeof customerCreditPolicies.$inferSelect;

// ─── Finance F-3: credit-note accounting and restock confirmation ────────────────────────────

/** What a credit note did to the customer's account and the books. One row per credit note. */
export const creditNoteAccounting = pgTable('credit_note_accounting', {
  creditNoteId: uuid('credit_note_id')
    .primaryKey()
    .references(() => creditNotes.id, { onDelete: 'restrict' }),
  companyId: uuid('company_id')
    .notNull()
    .references(() => companySettings.id, { onDelete: 'cascade' }),
  customerId: uuid('customer_id').notNull(),
  /** The credit entry on the customer's account. */
  ledgerEntryId: uuid('ledger_entry_id').notNull(),
  registerId: uuid('register_id'),
  currency: text('currency').notNull(),
  /** What was credited (goods and their tax). */
  gross: numeric('gross', { precision: 14, scale: 2 }).notNull(),
  taxAmount: numeric('tax_amount', { precision: 14, scale: 2 }).notNull(),
  /** Taken off what the customer still owed on the original invoice. */
  applied: numeric('applied', { precision: 14, scale: 2 }).notNull(),
  /** The rest: the customer is owed it, and it waits for a decision until resolved. */
  excess: numeric('excess', { precision: 14, scale: 2 }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

/** How a credit note's excess was settled. Append-only. */
export const creditNoteResolutions = pgTable(
  'credit_note_resolutions',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    creditNoteId: uuid('credit_note_id')
      .notNull()
      .references(() => creditNotes.id, { onDelete: 'restrict' }),
    /** wallet = moved to the customer's wallet; applied = used against the customer's other invoices. */
    kind: text('kind')
      .$type<'wallet' | 'applied' | 'refund' | 'refund_undone' | 'waived'>()
      .notNull(),
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    walletEntryId: bigint('wallet_entry_id', { mode: 'number' }),
    applicationId: uuid('application_id'),
    registerId: uuid('register_id'),
    reasonCode: text('reason_code'),
    reasonText: text('reason_text'),
    actorType: text('actor_type').notNull(),
    actorId: text('actor_id'),
    origin: jsonb('origin').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('credit_note_resolutions_cn_idx').on(t.creditNoteId, t.id)],
);

export type ReturnReceiptStatus =
  'awaiting_goods' | 'partially_confirmed' | 'confirmed' | 'rejected';
export type ReturnDisposition = 'return_to_stock' | 'quarantine' | 'scrap' | 'return_to_supplier';
export type ReturnCondition = 'good' | 'damaged' | 'expired' | 'wrong_item';

/** Goods expected back because of a credit note. Stock changes only when someone confirms them. */
export const returnReceipts = pgTable(
  'return_receipts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    number: text('number').notNull(),
    /** The credit note these goods are for. Empty while a customer's return waits for its goods, when the credit follows the count. */
    creditNoteId: uuid('credit_note_id').references(() => creditNotes.id, { onDelete: 'restrict' }),
    /** The customer's return these goods belong to, when the credit is given only after they are counted in. */
    returnRequestId: uuid('return_request_id').references((): AnyPgColumn => returnRequests.id, { onDelete: 'restrict' }),
    /** The credit note reason the return will be credited under (the credit note's own, once there is one). */
    creditReason: text('credit_reason'),
    orderId: text('order_id').notNull(),
    branchId: uuid('branch_id').references(() => branches.id, { onDelete: 'set null' }),
    status: text('status').$type<ReturnReceiptStatus>().notNull().default('awaiting_goods'),
    requestedBy: text('requested_by').notNull(),
    closedBy: text('closed_by'),
    closeReasonCode: text('close_reason_code'),
    closeReasonText: text('close_reason_text'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    closedAt: timestamp('closed_at', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('return_receipts_company_number_uidx').on(t.companyId, t.number),
    uniqueIndex('return_receipts_credit_note_uidx').on(t.creditNoteId),
    uniqueIndex('return_receipts_request_uidx').on(t.returnRequestId),
    index('return_receipts_status_idx').on(t.companyId, t.status, t.createdAt),
    check('return_receipts_source_chk', sql`${t.creditNoteId} IS NOT NULL OR ${t.returnRequestId} IS NOT NULL`),
  ],
);

export const returnReceiptLines = pgTable(
  'return_receipt_lines',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    receiptId: uuid('receipt_id')
      .notNull()
      .references(() => returnReceipts.id, { onDelete: 'cascade' }),
    productId: text('product_id').notNull(),
    description: text('description').notNull(),
    expectedQty: quantity('expected_qty').notNull(),
    receivedQty: quantity('received_qty').notNull().default(0),
    /** What it cost when it was sold (kept with the sale), for the stock-value slice. */
    unitCost: numeric('unit_cost', { precision: 14, scale: 4 }),
    /**
     * The unit the goods were sold in (null when sold in the base unit, or in a mix of units): `quantity`
     * is always base units, as on the order line this came from.
     */
    unitId: uuid('unit_id').references(() => unitsOfMeasure.id, { onDelete: 'restrict' }),
    unitCode: text('unit_code'),
    /** Base units in one of that unit, as on the order when it was sold. */
    qtyPerUnit: numeric('qty_per_unit', { precision: 24, scale: 10 }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('return_receipt_lines_receipt_idx').on(t.receiptId),
    index('return_receipt_lines_unit_idx').on(t.unitId),
    check(
      'return_receipt_lines_qty_chk',
      sql`${t.receivedQty} >= 0 AND ${t.receivedQty} <= ${t.expectedQty}`,
    ),
  ],
);

/** Each act of confirming goods: how many, in what condition, and what was done with them. Append-only. */
export const returnReceiptConfirmations = pgTable(
  'return_receipt_confirmations',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    receiptId: uuid('receipt_id')
      .notNull()
      .references(() => returnReceipts.id, { onDelete: 'cascade' }),
    lineId: uuid('line_id')
      .notNull()
      .references(() => returnReceiptLines.id, { onDelete: 'cascade' }),
    quantity: quantity('quantity').notNull(),
    condition: text('condition').$type<ReturnCondition>().notNull(),
    disposition: text('disposition').$type<ReturnDisposition>().notNull(),
    /** Set when stock was added, so the movement can be traced to this act. */
    stockAdded: boolean('stock_added').notNull().default(false),
    note: text('note'),
    confirmedBy: text('confirmed_by').notNull(),
    origin: jsonb('origin').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('return_receipt_confirmations_receipt_idx').on(t.receiptId, t.id)],
);

export type CreditNoteAccountingRow = typeof creditNoteAccounting.$inferSelect;
export type CreditNoteResolutionRow = typeof creditNoteResolutions.$inferSelect;
export type ReturnReceiptRow = typeof returnReceipts.$inferSelect;
export type ReturnReceiptLineRow = typeof returnReceiptLines.$inferSelect;

// ─── Finance F-4: refunds ────────────────────────────────────────────────────────────────

export type RefundStatus =
  'draft' | 'pending_approval' | 'approved' | 'paid' | 'rejected' | 'cancelled';
export type RefundSource =
  'credit_note_excess' | 'wallet' | 'receipt_unapplied' | 'returned_payout';

/**
 * Money the business pays out to a customer because it owes them. Always made from a source
 * obligation, so it can never be for more than is owed. A refund is a document with a life, not a flag.
 */
/**
 * How fast refunds may be asked for, per company: a customer, a destination (phone or account) and a person can only be
 * refunded, or ask for refunds, so many times and for so much in a window. Past a limit a refund is refused, or held for
 * approval whatever its amount (the fraud signals refunds are known for: one phone paid many times, one person paying out
 * a lot). Off until someone sets it.
 */
export const refundLimits = pgTable(
  'refund_limits',
  {
    companyId: uuid('company_id')
      .primaryKey()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    enabled: boolean('enabled').notNull().default(false),
    windowHours: integer('window_hours').notNull().default(24),
    maxPerCustomer: integer('max_per_customer'),
    maxAmountPerCustomer: numeric('max_amount_per_customer', { precision: 14, scale: 2 }),
    maxPerDestination: integer('max_per_destination'),
    maxPerRequester: integer('max_per_requester'),
    maxAmountPerRequester: numeric('max_amount_per_requester', { precision: 14, scale: 2 }),
    /** What happens past a limit: hold the refund for approval, or refuse it. */
    mode: text('mode').$type<'review' | 'refuse'>().notNull().default('review'),
    version: integer('version').notNull().default(1),
    updatedBy: text('updated_by'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('refund_limits_window_chk', sql`${t.windowHours} BETWEEN 1 AND 720`),
    check(
      'refund_limits_counts_chk',
      sql`COALESCE(${t.maxPerCustomer}, 1) >= 1 AND COALESCE(${t.maxPerDestination}, 1) >= 1 AND COALESCE(${t.maxPerRequester}, 1) >= 1`,
    ),
    check(
      'refund_limits_amounts_chk',
      sql`COALESCE(${t.maxAmountPerCustomer}, 1) > 0 AND COALESCE(${t.maxAmountPerRequester}, 1) > 0`,
    ),
  ],
);

export type RefundLimitsRow = typeof refundLimits.$inferSelect;

export const refundRequests = pgTable(
  'refund_requests',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    number: text('number').notNull(),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => customers.id, { onDelete: 'restrict' }),
    sourceKind: text('source_kind').$type<RefundSource>().notNull(),
    /** The credit note, wallet or receipt the money is owed from. */
    sourceId: text('source_id').notNull(),
    /** The order it relates to, when there is one (for the "refunded" status). */
    orderId: text('order_id'),
    currency: text('currency').notNull(),
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    /** The rate a refund in another currency is booked at: what its source was carried at when it was approved ("1" otherwise). */
    rate: text('rate').notNull().default('1'),
    status: text('status').$type<RefundStatus>().notNull().default('draft'),
    reasonCode: text('reason_code').notNull(),
    reasonText: text('reason_text'),
    /** How it will be paid: a payment method, and the customer's details as given at the time. */
    paymentMethodId: uuid('payment_method_id')
      .notNull()
      .references(() => paymentMethods.id, { onDelete: 'restrict' }),
    payoutDetails: jsonb('payout_details').$type<Record<string, string>>().notNull().default({}),
    /** The destination differs from what is on the customer's record (a fraud signal). */
    detailsChanged: boolean('details_changed').notNull().default(false),
    /** Why this refund is held for approval whatever the amount: it went past a velocity limit. Null when it did not. */
    heldForReview: text('held_for_review'),
    branchId: uuid('branch_id').references(() => branches.id, { onDelete: 'set null' }),
    requestedBy: text('requested_by').notNull(),
    approvedBy: text('approved_by'),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    /** The credit taken out of the customer's account (or wallet) when it was approved. */
    ledgerEntryId: uuid('ledger_entry_id'),
    walletEntryId: bigint('wallet_entry_id', { mode: 'number' }),
    reserveRegisterId: uuid('reserve_register_id'),
    paidFromBankAccountId: uuid('paid_from_bank_account_id').references(() => bankAccounts.id, {
      onDelete: 'restrict',
    }),
    /** The payment method the money was paid out through (its bank account and G/L account). */
    paidFromMethodId: uuid('paid_from_method_id').references(() => paymentMethods.id, {
      onDelete: 'restrict',
    }),
    payoutReference: text('payout_reference'),
    payoutDate: date('payout_date', { mode: 'string' }),
    paidBy: text('paid_by'),
    paidAt: timestamp('paid_at', { withTimezone: true }),
    /** Seen on a bank statement (set when a statement line is matched to the payout). */
    bankMatchedAt: timestamp('bank_matched_at', { withTimezone: true }),
    payoutRegisterId: uuid('payout_register_id'),
    idempotencyKey: text('idempotency_key'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('refund_requests_company_number_uidx').on(t.companyId, t.number),
    uniqueIndex('refund_requests_idem_uidx')
      .on(t.companyId, t.idempotencyKey)
      .where(sql`${t.idempotencyKey} IS NOT NULL`),
    index('refund_requests_status_idx').on(t.companyId, t.status, t.createdAt),
    index('refund_requests_source_idx').on(t.sourceKind, t.sourceId),
    index('refund_requests_customer_idx').on(t.customerId, t.createdAt),
    index('refund_requests_requester_idx').on(t.companyId, t.requestedBy, t.createdAt),
    check('refund_requests_amount_chk', sql`${t.amount} > 0`),
  ],
);

/** Every step of a refund's life: who, what, why, from where. Append-only. */
export const refundEvents = pgTable(
  'refund_events',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    refundId: uuid('refund_id')
      .notNull()
      .references(() => refundRequests.id, { onDelete: 'cascade' }),
    event: text('event').notNull(),
    fromStatus: text('from_status'),
    toStatus: text('to_status'),
    reasonCode: text('reason_code'),
    reasonText: text('reason_text'),
    data: jsonb('data').$type<Record<string, unknown>>().notNull().default({}),
    actorType: text('actor_type').notNull(),
    actorId: text('actor_id'),
    origin: jsonb('origin').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('refund_events_refund_idx').on(t.refundId, t.id)],
);

export type RefundRequestRow = typeof refundRequests.$inferSelect;
export type RefundEventRow = typeof refundEvents.$inferSelect;

// ─── Finance: credit adjustments, returned payouts and bank payment files ───────────────────

export type CreditAdjustmentKind =
  'waive_excess' | 'wallet_increase' | 'wallet_decrease' | 'wallet_expiry';
export type CreditAdjustmentStatus =
  'requested' | 'pending_approval' | 'applied' | 'rejected' | 'cancelled';

/**
 * Changing what a customer is owed without paying them: giving up an excess, adding to or taking
 * from a wallet, or a lapsed balance. Asked for by one person, decided by another, and kept for ever.
 */
export const creditAdjustments = pgTable(
  'credit_adjustments',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    number: text('number').notNull(),
    kind: text('kind').$type<CreditAdjustmentKind>().notNull(),
    status: text('status').$type<CreditAdjustmentStatus>().notNull().default('requested'),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => customers.id, { onDelete: 'restrict' }),
    /** What is being reduced: a credit note's excess, an unapplied receipt or a wallet. */
    sourceKind: text('source_kind').$type<RefundSource>(),
    sourceId: text('source_id'),
    currency: text('currency').notNull(),
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    reasonCode: text('reason_code').notNull(),
    reasonText: text('reason_text'),
    requestedBy: text('requested_by').notNull(),
    decidedBy: text('decided_by'),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    registerId: uuid('register_id'),
    walletEntryId: bigint('wallet_entry_id', { mode: 'number' }),
    ledgerEntryId: uuid('ledger_entry_id'),
    idempotencyKey: text('idempotency_key'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('credit_adjustments_company_number_uidx').on(t.companyId, t.number),
    uniqueIndex('credit_adjustments_idem_uidx')
      .on(t.companyId, t.idempotencyKey)
      .where(sql`${t.idempotencyKey} IS NOT NULL`),
    index('credit_adjustments_status_idx').on(t.companyId, t.status, t.createdAt),
    index('credit_adjustments_source_idx').on(t.sourceKind, t.sourceId),
    index('credit_adjustments_customer_idx').on(t.customerId, t.createdAt),
    check('credit_adjustments_amount_chk', sql`${t.amount} > 0`),
  ],
);

/** Every step of a credit adjustment: who, what, why, from where. Append-only. */
export const creditAdjustmentEvents = pgTable(
  'credit_adjustment_events',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    adjustmentId: uuid('adjustment_id')
      .notNull()
      .references(() => creditAdjustments.id, { onDelete: 'cascade' }),
    event: text('event').notNull(),
    fromStatus: text('from_status'),
    toStatus: text('to_status'),
    reasonCode: text('reason_code'),
    reasonText: text('reason_text'),
    data: jsonb('data').$type<Record<string, unknown>>().notNull().default({}),
    actorType: text('actor_type').notNull(),
    actorId: text('actor_id'),
    origin: jsonb('origin').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('credit_adjustment_events_adjustment_idx').on(t.adjustmentId, t.id)],
);

export type CreditAdjustmentRow = typeof creditAdjustments.$inferSelect;
export type CreditAdjustmentEventRow = typeof creditAdjustmentEvents.$inferSelect;

/**
 * Money a bank or M-Pesa sent back after a refund was paid. The customer is owed it again, so a new
 * refund (approved, money already set aside) is made for it, to be paid to corrected details.
 */
export const refundReturns = pgTable(
  'refund_returns',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    refundId: uuid('refund_id')
      .notNull()
      .references(() => refundRequests.id, { onDelete: 'restrict' }),
    replacementRefundId: uuid('replacement_refund_id').references(() => refundRequests.id, {
      onDelete: 'restrict',
    }),
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    currency: text('currency').notNull(),
    returnedOn: date('returned_on', { mode: 'string' }).notNull(),
    reference: text('reference').notNull(),
    reasonCode: text('reason_code').notNull(),
    reasonText: text('reason_text'),
    /** The method whose bank account the money came back into. */
    receivedIntoMethodId: uuid('received_into_method_id')
      .notNull()
      .references(() => paymentMethods.id, { onDelete: 'restrict' }),
    registerId: uuid('register_id'),
    recordedBy: text('recorded_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('refund_returns_refund_idx').on(t.refundId),
    uniqueIndex('refund_returns_reference_uidx').on(
      t.companyId,
      t.receivedIntoMethodId,
      t.reference,
    ),
    check('refund_returns_amount_chk', sql`${t.amount} > 0`),
  ],
);

export type RefundFileFormat = 'csv' | 'pain001';
export type RefundFileStatus = 'generated' | 'confirmed' | 'cancelled';

/** A file of bank-transfer refunds handed to the bank in one go. The text is kept exactly as it was sent. */
export const refundPaymentFiles = pgTable(
  'refund_payment_files',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    number: text('number').notNull(),
    /** The method the money leaves through (its bank account is the debit side). */
    methodId: uuid('method_id')
      .notNull()
      .references(() => paymentMethods.id, { onDelete: 'restrict' }),
    format: text('format').$type<RefundFileFormat>().notNull(),
    currency: text('currency').notNull(),
    total: numeric('total', { precision: 14, scale: 2 }).notNull(),
    itemCount: integer('item_count').notNull(),
    status: text('status').$type<RefundFileStatus>().notNull().default('generated'),
    content: text('content').notNull(),
    contentSha256: text('content_sha256').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    downloads: integer('downloads').notNull().default(0),
    confirmedBy: text('confirmed_by'),
    confirmedAt: timestamp('confirmed_at', { withTimezone: true }),
    bankReference: text('bank_reference'),
    cancelledBy: text('cancelled_by'),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    cancelReason: text('cancel_reason'),
  },
  (t) => [
    uniqueIndex('refund_payment_files_company_number_uidx').on(t.companyId, t.number),
    index('refund_payment_files_status_idx').on(t.companyId, t.status, t.createdAt),
  ],
);

/** One refund inside a payment file. While the file stands, the refund is in no other file. */
export const refundPaymentFileItems = pgTable(
  'refund_payment_file_items',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    fileId: uuid('file_id')
      .notNull()
      .references(() => refundPaymentFiles.id, { onDelete: 'restrict' }),
    refundId: uuid('refund_id')
      .notNull()
      .references(() => refundRequests.id, { onDelete: 'restrict' }),
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    /** Where the money was told to go, as it was when the file was made. */
    beneficiary: jsonb('beneficiary').$type<Record<string, string>>().notNull(),
    endToEndId: text('end_to_end_id').notNull(),
    /** in_file while the file stands; paid when the bank confirmed it; released when the file was cancelled. */
    state: text('state').$type<'in_file' | 'paid' | 'released'>().notNull().default('in_file'),
  },
  (t) => [
    index('refund_payment_file_items_file_idx').on(t.fileId),
    uniqueIndex('refund_payment_file_items_one_live_uidx')
      .on(t.refundId)
      .where(sql`${t.state} = 'in_file'`),
  ],
);

export type RefundReturnRow = typeof refundReturns.$inferSelect;
export type RefundPaymentFileRow = typeof refundPaymentFiles.$inferSelect;
export type RefundPaymentFileItemRow = typeof refundPaymentFileItems.$inferSelect;

/**
 * Sales events waiting to reach the general ledger. A sale is saved first and posted a moment
 * later, so a set-up mistake in the accounts can never stop a customer from buying: the event
 * waits here, visible, and is retried until someone fixes the setup.
 */
export const financeSalesPostings = pgTable(
  'finance_sales_postings',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    kind: text('kind').$type<SalesPostingKind>().notNull(),
    /** The order id (invoice, cash sale) or the customer ledger entry id (credit payment, rebate credit). */
    subjectId: text('subject_id').notNull(),
    /** The date the event happened; decides whether it is on or after the go-live date. */
    eventDate: date('event_date', { mode: 'string' }).notNull(),
    status: text('status').$type<SalesPostingStatus>().notNull().default('pending'),
    attempts: integer('attempts').notNull().default(0),
    lastError: text('last_error'),
    registerId: uuid('register_id'),
    nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    postedAt: timestamp('posted_at', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('finance_sales_postings_subject_uidx').on(t.companyId, t.kind, t.subjectId),
    index('finance_sales_postings_due_idx')
      .on(t.nextAttemptAt)
      .where(sql`${t.status} IN ('pending','failed')`),
  ],
);
export type FinanceSalesPostingRow = typeof financeSalesPostings.$inferSelect;

export type BankAccountRow = typeof bankAccounts.$inferSelect;
export type PaymentMethodRow = typeof paymentMethods.$inferSelect;
export type BankLedgerEntryRow = typeof bankLedgerEntries.$inferSelect;
export type CustomerReceiptRow = typeof customerReceipts.$inferSelect;
export type ReceiptEventRow = typeof receiptEvents.$inferSelect;
export type CustomerDetailedEntryRow = typeof customerDetailedEntries.$inferSelect;
export type FinanceAttachmentRow = typeof financeAttachments.$inferSelect;

// ─── Pricing ─────────────────────────────────────────────────────────────────

/**
 * A named group of customers for pricing (Wholesale A, VIP, Government). A customer may be in
 * several; the highest-priority group is the one that prices their sales.
 */
export const customerGroups = pgTable(
  'customer_groups',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    code: text('code').notNull(),
    name: text('name').notNull(),
    description: text('description'),
    /** Higher wins when a customer is in several groups. */
    priority: integer('priority').notNull().default(0),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('customer_groups_company_code_uidx').on(t.companyId, t.code)],
);

export const customerGroupMembers = pgTable(
  'customer_group_members',
  {
    groupId: uuid('group_id')
      .notNull()
      .references(() => customerGroups.id, { onDelete: 'cascade' }),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => customers.id, { onDelete: 'cascade' }),
    addedBy: text('added_by'),
    addedAt: timestamp('added_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.groupId, t.customerId] }),
    index('customer_group_members_customer_idx').on(t.customerId),
  ],
);

/**
 * A named set of products chosen by hand (a supplier's range, a promotion line), so a price floor
 * can be set for all of them at once. A product may be in several.
 */
export const productGroups = pgTable(
  'product_groups',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    code: text('code').notNull(),
    name: text('name').notNull(),
    description: text('description'),
    isActive: boolean('is_active').notNull().default(true),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('product_groups_company_code_uidx').on(t.companyId, t.code)],
);

export const productGroupMembers = pgTable(
  'product_group_members',
  {
    groupId: uuid('group_id')
      .notNull()
      .references(() => productGroups.id, { onDelete: 'cascade' }),
    productId: text('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    addedBy: text('added_by'),
    addedAt: timestamp('added_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.groupId, t.productId] }),
    index('product_group_members_product_idx').on(t.productId),
  ],
);

/**
 * The lowest a product may be sold for: its cost plus a markup. One rule per scope; the most
 * specific rule that applies to a product wins (product, then a group or brand, then its category
 * or the nearest category above it, then the company default).
 */
export const priceFloorRules = pgTable(
  'price_floor_rules',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    scopeType: text('scope_type').$type<FloorScopeType>().notNull(),
    /** Product id, product group id, brand, or category id. Empty for the company default. */
    scopeRef: text('scope_ref').notNull().default(''),
    /** Floor = cost x (1 + markup / 100). */
    markupPercent: numeric('markup_percent', { precision: 8, scale: 3 }).notNull(),
    /** 'approval': a sale below it needs approval. 'block': it is refused. */
    enforcement: text('enforcement').$type<FloorEnforcement>().notNull().default('approval'),
    isActive: boolean('is_active').notNull().default(true),
    version: integer('version').notNull().default(1),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('price_floor_rules_scope_uidx').on(t.companyId, t.scopeType, t.scopeRef),
    check('price_floor_rules_markup_chk', sql`${t.markupPercent} >= 0`),
  ],
);

/**
 * How far below the list price a person may take a price (a typed price, a line discount) before
 * the sale needs approval. Per role; `*` is the default for roles without their own limit. Where
 * a person holds several roles the most generous limit applies. No rows means no limit.
 */
export const priceOverrideLimits = pgTable(
  'price_override_limits',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    roleKey: text('role_key').notNull(),
    maxPercent: numeric('max_percent', { precision: 6, scale: 3 }).notNull(),
    version: integer('version').notNull().default(1),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('price_override_limits_role_uidx').on(t.companyId, t.roleKey),
    check('price_override_limits_pct_chk', sql`${t.maxPercent} >= 0 and ${t.maxPercent} <= 100`),
  ],
);

/**
 * A discount rule: a reduction on a line or on a whole order, with who it is for, what it covers,
 * when it runs, what it gives, and how it combines with others. Changing one bumps `version`;
 * documents record the version they used.
 */
export const discountRules = pgTable(
  'discount_rules',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    code: text('code').notNull(),
    name: text('name').notNull(),
    description: text('description'),
    kind: text('kind').$type<DiscountKind>().notNull(),
    status: text('status').$type<DiscountStatus>().notNull().default('draft'),
    /** Set while activation waits on an approval workflow. */
    approvalStatus: text('approval_status').notNull().default('none'),
    version: integer('version').notNull().default(1),
    /** Higher wins a tie. */
    priority: integer('priority').notNull().default(0),
    stacking: text('stacking').$type<Stacking>().notNull().default('exclusive'),
    validFrom: timestamp('valid_from', { withTimezone: true }).notNull().defaultNow(),
    validTo: timestamp('valid_to', { withTimezone: true }),
    schedule: jsonb('schedule').$type<DiscountSchedule>().notNull().default({}),
    scopes: jsonb('scopes').$type<Scopes>().notNull().default({}),
    target: jsonb('target').$type<DiscountTarget>().notNull().default({}),
    conditions: jsonb('conditions').$type<DiscountConditions>().notNull().default({}),
    /** What a line or order rule gives. Empty for a mix or gift rule, which is described by `mix`. */
    reward: jsonb('reward').$type<DiscountReward>(),
    /** The deal, for a mix or gift rule. */
    mix: jsonb('mix').$type<MixConfig>(),
    requiresCoupon: boolean('requires_coupon').notNull().default(false),
    limits: jsonb('limits').$type<DiscountLimits>().notNull().default({}),
    /** Check the limits exactly (one at a time) instead of allowing a small overshoot in a burst. */
    strictLimits: boolean('strict_limits').notNull().default(false),
    appliesToContract: boolean('applies_to_contract').notNull().default(false),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('discount_rules_company_code_uidx').on(t.companyId, t.code),
    index('discount_rules_company_status_idx').on(t.companyId, t.status),
  ],
);

/** A code a customer gives to unlock a coupon rule, with its own validity and limits. */
export const discountCoupons = pgTable(
  'discount_coupons',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    ruleId: uuid('rule_id')
      .notNull()
      .references(() => discountRules.id, { onDelete: 'cascade' }),
    code: text('code').notNull(),
    validFrom: timestamp('valid_from', { withTimezone: true }).notNull().defaultNow(),
    validTo: timestamp('valid_to', { withTimezone: true }),
    maxUses: integer('max_uses'),
    maxUsesPerCustomer: integer('max_uses_per_customer'),
    status: text('status').$type<'active' | 'disabled'>().notNull().default('active'),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('discount_coupons_company_code_uidx').on(t.companyId, t.code),
    index('discount_coupons_rule_idx').on(t.ruleId),
  ],
);

/**
 * Every use of a rule by a document. Append-only: a cancelled document adds a reversal, never
 * edits or deletes. One use and one reversal per document and rule, so committing twice is safe.
 */
export const discountUsage = pgTable(
  'discount_usage',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    ruleId: uuid('rule_id')
      .notNull()
      .references(() => discountRules.id, { onDelete: 'restrict' }),
    ruleVersion: integer('rule_version').notNull(),
    couponId: uuid('coupon_id').references(() => discountCoupons.id, { onDelete: 'restrict' }),
    couponCode: text('coupon_code'),
    customerId: uuid('customer_id'),
    documentType: text('document_type').notNull(),
    documentId: text('document_id').notNull(),
    kind: text('kind').$type<'use' | 'reversal'>().notNull().default('use'),
    /** What was given (positive), or given back (negative on a reversal). */
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('discount_usage_document_uidx').on(t.ruleId, t.documentType, t.documentId, t.kind),
    index('discount_usage_customer_idx').on(t.ruleId, t.customerId),
    index('discount_usage_coupon_idx').on(t.couponId, t.customerId),
    index('discount_usage_occurred_idx').on(t.companyId, t.occurredAt),
  ],
);

/**
 * How many times each rule has been used and what it has given away, split into a few shards so
 * many orders at once do not queue on one row. The total is the sum of the shards.
 */
export const discountCounters = pgTable(
  'discount_counters',
  {
    ruleId: uuid('rule_id')
      .notNull()
      .references(() => discountRules.id, { onDelete: 'cascade' }),
    shard: integer('shard').notNull(),
    uses: integer('uses').notNull().default(0),
    amount: numeric('amount', { precision: 16, scale: 2 }).notNull().default('0'),
  },
  (t) => [primaryKey({ columns: [t.ruleId, t.shard] })],
);

/**
 * A kit or hamper: one product that is really several. Sold as one line; when the sale is saved
 * it becomes one line per component, each with its share of the price.
 */
export const productKits = pgTable(
  'product_kits',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    /** The product that is sold as the kit. Its own stock is not used: the components' is. */
    productId: text('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    allocation: text('allocation').$type<KitAllocation>().notNull().default('list_price'),
    isActive: boolean('is_active').notNull().default(true),
    version: integer('version').notNull().default(1),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('product_kits_product_uidx').on(t.productId)],
);

export const productKitComponents = pgTable(
  'product_kit_components',
  {
    kitId: uuid('kit_id')
      .notNull()
      .references(() => productKits.id, { onDelete: 'cascade' }),
    productId: text('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'restrict' }),
    quantity: quantity('quantity').notNull().default(1),
    /** For the "shares you set" method. */
    weight: numeric('weight', { precision: 12, scale: 4 }),
    sortOrder: integer('sort_order').notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.kitId, t.productId] }),
    index('product_kit_components_product_idx').on(t.productId),
    check('product_kit_components_qty_chk', sql`${t.quantity} > 0`),
  ],
);

/**
 * A configurable package: one product made of choices (docs/architecture/configurable-packages.md). Sold as one line; when a sale
 * is saved the chosen options become one line per part, as for a kit. Its own stock is not used.
 */
export const productPackages = pgTable(
  'product_packages',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    /** The product that is sold as the package. */
    productId: text('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    /** `base_plus_differences` (the base price plus a difference per option) or `summed` (each option priced on its own). */
    pricingMode: text('pricing_mode').$type<'base_plus_differences' | 'summed'>().notNull().default('base_plus_differences'),
    allocation: text('allocation').$type<KitAllocation>().notNull().default('list_price'),
    /** What the shopper sees of an option that is out of stock: hide it, show it greyed out, or suggest another. */
    shortStockMode: text('short_stock_mode').$type<'hide' | 'disable' | 'substitute'>().notNull().default('hide'),
    isActive: boolean('is_active').notNull().default(true),
    version: integer('version').notNull().default(1),
    /** Ordering rules (all empty = no rule). Servings per order, notice, closing time, days, and the most servings promised for one date. */
    minServings: integer('min_servings'),
    maxServings: integer('max_servings'),
    noticeMinutes: integer('notice_minutes'),
    closesDaysBefore: integer('closes_days_before'),
    closesAtMinute: integer('closes_at_minute'),
    /** Days of the week (0 Sunday to 6) it can be fulfilled on; empty means every day. */
    weekdays: integer('weekdays').array().notNull().default(sql`'{}'::integer[]`),
    dailyLimit: integer('daily_limit'),
    /** Who may order: anyone, signed-in shoppers, or the customer groups in `package_audiences`. */
    audience: text('audience').$type<'anyone' | 'signed_in' | 'groups'>().notNull().default('anyone'),
    /** The customer may write a short note on each serving ("no pepper"), kept with the selection and shown on the preparation sheet. */
    allowNote: boolean('allow_note').notNull().default(false),
    /** How the web shop takes an order for it: `cart`, `quote` (a quote request only) or `either`. */
    orderMode: text('order_mode').$type<'cart' | 'quote' | 'either'>().notNull().default('cart'),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('product_packages_product_uidx').on(t.productId),
    check('product_packages_order_mode_chk', sql`${t.orderMode} IN ('cart', 'quote', 'either')`),
    check('product_packages_audience_chk', sql`${t.audience} IN ('anyone', 'signed_in', 'groups')`),
    check('product_packages_rules_chk', sql`(${t.minServings} IS NULL OR ${t.minServings} >= 1) AND (${t.maxServings} IS NULL OR ${t.maxServings} >= 1) AND (${t.minServings} IS NULL OR ${t.maxServings} IS NULL OR ${t.minServings} <= ${t.maxServings}) AND (${t.noticeMinutes} IS NULL OR ${t.noticeMinutes} >= 0) AND (${t.closesDaysBefore} IS NULL OR ${t.closesDaysBefore} >= 0) AND (${t.closesAtMinute} IS NULL OR (${t.closesAtMinute} >= 0 AND ${t.closesAtMinute} < 1440)) AND (${t.dailyLimit} IS NULL OR ${t.dailyLimit} >= 1)`),
    index('product_packages_company_idx').on(t.companyId),
    check('product_packages_pricing_mode_chk', sql`${t.pricingMode} IN ('base_plus_differences', 'summed')`),
    check('product_packages_allocation_chk', sql`${t.allocation} IN ('list_price', 'cost', 'explicit')`),
    check('product_packages_short_stock_chk', sql`${t.shortStockMode} IN ('hide', 'disable', 'substitute')`),
  ],
);

/** One decision inside a package ("Fish", "Starch"). */
export const packageSlots = pgTable(
  'package_slots',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    packageId: uuid('package_id')
      .notNull()
      .references(() => productPackages.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    helpText: text('help_text').notNull().default(''),
    minPicks: integer('min_picks').notNull().default(1),
    maxPicks: integer('max_picks').notNull().default(1),
    allowRepeats: boolean('allow_repeats').notNull().default(false),
    /** Not asked: one option that is always part of a serving. */
    included: boolean('included').notNull().default(false),
    /** `list`: the options are the rows of `package_options`. `category`: every product of the category that can be sold is an option, so a new one appears by itself. */
    source: text('source').$type<'list' | 'category'>().notNull().default('list'),
    categoryId: text('category_id').references(() => categories.id, { onDelete: 'restrict' }),
    /** For a category slot: what each product adds to the base price, its own fixed price when set, and the units of it in one pick. */
    categoryDifference: numeric('category_difference', { precision: 14, scale: 2 }).notNull().default('0'),
    categoryOwnPrice: numeric('category_own_price', { precision: 14, scale: 2 }),
    categoryQuantity: quantity('category_quantity').notNull().default(1),
    sortOrder: integer('sort_order').notNull().default(0),
  },
  (t) => [
    index('package_slots_package_idx').on(t.packageId, t.sortOrder),
    index('package_slots_category_idx').on(t.categoryId),
    check('package_slots_source_chk', sql`${t.source} IN ('list', 'category') AND (${t.source} = 'list' OR ${t.categoryId} IS NOT NULL) AND ${t.categoryQuantity} > 0`),
    check('package_slots_picks_chk', sql`${t.minPicks} >= 0 AND ${t.maxPicks} >= 1 AND ${t.minPicks} <= ${t.maxPicks} AND ${t.maxPicks} <= 50`),
    check('package_slots_name_chk', sql`length(btrim(${t.name})) > 0`),
  ],
);

/** One thing a slot offers: an inventory product (normally one sold only inside packages) and how much of it. */
export const packageOptions = pgTable(
  'package_options',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    slotId: uuid('slot_id')
      .notNull()
      .references(() => packageSlots.id, { onDelete: 'cascade' }),
    productId: text('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'restrict' }),
    /** In the product's base unit, per pick. */
    quantity: quantity('quantity').notNull().default(1),
    /** Base-plus-differences mode: added to the base price per pick; may be zero or negative. */
    difference: numeric('difference', { precision: 14, scale: 2 }).notNull().default('0'),
    /** A fixed price per pick for this package; empty means the product's own selling price. */
    ownPrice: numeric('own_price', { precision: 14, scale: 2 }),
    isDefault: boolean('is_default').notNull().default(false),
    /** For the split by shares you set. */
    weight: numeric('weight', { precision: 12, scale: 4 }),
    sortOrder: integer('sort_order').notNull().default(0),
  },
  (t) => [
    uniqueIndex('package_options_slot_product_uidx').on(t.slotId, t.productId),
    index('package_options_product_idx').on(t.productId),
    check('package_options_qty_chk', sql`${t.quantity} > 0`),
    check('package_options_price_chk', sql`${t.ownPrice} IS NULL OR ${t.ownPrice} >= 0`),
  ],
);

/** The customer groups a package is limited to when its audience is `groups`. */
export const packageAudiences = pgTable(
  'package_audiences',
  {
    packageId: uuid('package_id')
      .notNull()
      .references(() => productPackages.id, { onDelete: 'cascade' }),
    customerGroupId: uuid('customer_group_id')
      .notNull()
      .references(() => customerGroups.id, { onDelete: 'cascade' }),
  },
  (t) => [primaryKey({ columns: [t.packageId, t.customerGroupId] })],
);

/**
 * One saved selection on a selling document: what was chosen, the price and the date it is for. This, not the (folded) lines, is
 * the truth for what to prepare. Kept when the package is changed or removed. Keyed by document type and id (orders now; quotes,
 * point of sale, sales orders, invoices and credit sales register themselves later).
 */
export const packageInstances = pgTable(
  'package_instances',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    documentType: text('document_type').notNull(),
    documentId: text('document_id').notNull(),
    /** Position of the selection on the document, from 1. */
    lineNo: integer('line_no').notNull(),
    /** Not a foreign key: the history stays when a package or its product goes. */
    packageProductId: text('package_product_id').notNull(),
    packageName: text('package_name').notNull(),
    packageVersion: integer('package_version').notNull(),
    servings: integer('servings').notNull(),
    servingPrice: numeric('serving_price', { precision: 14, scale: 2 }).notNull(),
    lineTotal: numeric('line_total', { precision: 14, scale: 2 }).notNull(),
    selectionKey: text('selection_key').notNull(),
    /** What the customer asked for on the serving ("no pepper"); plain text. */
    note: text('note').notNull().default(''),
    /** The date it is for (delivery or collection), where the package needs one. */
    forDate: text('for_date'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('package_instances_line_uidx').on(t.documentType, t.documentId, t.lineNo),
    index('package_instances_day_idx').on(t.companyId, t.forDate, t.packageProductId),
    check('package_instances_servings_chk', sql`${t.servings} >= 1`),
  ],
);

/** The exact parts of an instance, copied as they were (a later rename or price change cannot alter history). */
export const packageInstancePicks = pgTable(
  'package_instance_picks',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    instanceId: uuid('instance_id')
      .notNull()
      .references(() => packageInstances.id, { onDelete: 'cascade' }),
    slotName: text('slot_name').notNull(),
    productId: text('product_id').notNull(),
    productName: text('product_name').notNull(),
    /** How many of the option, and units of the product for one serving. */
    count: integer('count').notNull(),
    quantity: quantity('quantity').notNull(),
    sortOrder: integer('sort_order').notNull().default(0),
  },
  (t) => [index('package_instance_picks_instance_idx').on(t.instanceId, t.sortOrder), index('package_instance_picks_product_idx').on(t.productId)],
);

/**
 * A group order: an organiser (a signed-in customer) shares a link, each person opens it and chooses their own serving of a package,
 * and the organiser puts everyone's choices in their cart and pays once. The link's token is kept only as a hash.
 */
export const packageGroupOrders = pgTable(
  'package_group_orders',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    /** Not a foreign key: the group's history stays if the package product goes. */
    packageProductId: text('package_product_id').notNull(),
    packageName: text('package_name').notNull(),
    /** SHA-256 of the token in the link. */
    tokenHash: text('token_hash').notNull(),
    title: text('title').notNull().default(''),
    organiserCustomerId: text('organiser_customer_id').notNull(),
    organiserName: text('organiser_name').notNull(),
    /** The date it is for (`YYYY-MM-DD`), told to the people choosing. */
    forDate: text('for_date'),
    /** After this nobody can add or change a choice. */
    closesAt: timestamp('closes_at', { withTimezone: true }),
    status: text('status').$type<'open' | 'closed' | 'cancelled'>().notNull().default('open'),
    /** The link sealed under the data key, so the organiser can open the group again from their account. Null if it could not be sealed. */
    tokenSealed: jsonb('token_sealed').$type<EncryptedCredentialsBlob>(),
    /** The order the organiser placed from this group (not a foreign key: the group's history stays with the order's). */
    orderId: text('order_id'),
    orderNumber: text('order_number'),
    orderedAt: timestamp('ordered_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('package_group_orders_token_uidx').on(t.tokenHash),
    index('package_group_orders_organiser_idx').on(t.companyId, t.organiserCustomerId, t.createdAt),
    check('package_group_orders_status_chk', sql`${t.status} IN ('open', 'closed', 'cancelled')`),
  ],
);

/** One person's choice in a group order. They change or withdraw it with a secret only their own browser holds (kept as a hash). */
export const packageGroupEntries = pgTable(
  'package_group_entries',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    groupId: uuid('group_id')
      .notNull()
      .references(() => packageGroupOrders.id, { onDelete: 'cascade' }),
    personName: text('person_name').notNull(),
    /** The choices by slot name and part, so the entry is understood after the package changes. */
    picks: jsonb('picks').$type<{ slotName: string; productId: string; name: string; count: number }[]>().notNull(),
    note: text('note').notNull().default(''),
    selectionKey: text('selection_key').notNull(),
    secretHash: text('secret_hash').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('package_group_entries_group_idx').on(t.groupId, t.createdAt),
    check('package_group_entries_name_chk', sql`length(btrim(${t.personName})) BETWEEN 1 AND 60`),
  ],
);

/** How much each scope dimension counts towards a price list's specificity. Per company. */
export const priceSpecificityWeights = pgTable(
  'price_specificity_weights',
  {
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    /** A scope dimension, or 'contract'. */
    dimension: text('dimension').notNull(),
    weight: integer('weight').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.companyId, t.dimension] })],
);

/**
 * A price list header. Lines are effective-dated rows (never edited, only replaced), so a list of
 * millions of lines is changed without copying. Changing the header bumps `version`; documents
 * keep the version and line they were priced from in their trace.
 */
export const priceLists = pgTable(
  'price_lists',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    code: text('code').notNull(),
    name: text('name').notNull(),
    description: text('description'),
    kind: text('kind').$type<PriceListKind>().notNull().default('list'),
    currency: text('currency').notNull(),
    taxInclusive: boolean('tax_inclusive').notNull().default(true),
    quantityMode: text('quantity_mode').$type<QuantityMode>().notNull().default('all_units'),
    priority: integer('priority').notNull().default(0),
    validFrom: timestamp('valid_from', { withTimezone: true }).notNull().defaultNow(),
    validTo: timestamp('valid_to', { withTimezone: true }),
    scopes: jsonb('scopes').$type<Scopes>().notNull().default({}),
    status: text('status').$type<PriceListStatus>().notNull().default('draft'),
    /** Set when activation is waiting on an approval workflow. */
    approvalStatus: text('approval_status').notNull().default('none'),
    version: integer('version').notNull().default(1),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('price_lists_company_code_uidx').on(t.companyId, t.code),
    index('price_lists_company_status_idx').on(t.companyId, t.status),
  ],
);

/**
 * One price for a product in a list, in force from `valid_from` until `valid_to`. Changing a price
 * closes the open row and adds a new one; the old one stays so a past sale can be explained.
 */
export const priceListLines = pgTable(
  'price_list_lines',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    priceListId: uuid('price_list_id')
      .notNull()
      .references(() => priceLists.id, { onDelete: 'cascade' }),
    productId: text('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    price: numeric('price', { precision: 14, scale: 4 }).notNull(),
    tiers: jsonb('tiers').$type<Tier[]>().notNull().default([]),
    /** A soft floor: selling below it is flagged, and needs a decision elsewhere. */
    floorPrice: numeric('floor_price', { precision: 14, scale: 4 }),
    /** While in the future, this price cannot be replaced without an explicit override. */
    lockedUntil: timestamp('locked_until', { withTimezone: true }),
    validFrom: timestamp('valid_from', { withTimezone: true }).notNull().defaultNow(),
    validTo: timestamp('valid_to', { withTimezone: true }),
    reasonCode: text('reason_code'),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('price_list_lines_product_idx').on(t.productId, t.priceListId, t.validFrom),
    index('price_list_lines_list_product_idx').on(t.priceListId, t.productId, t.validFrom),
    // At most one open-ended price per product in a list; replaced rows are always closed.
    uniqueIndex('price_list_lines_open_uidx')
      .on(t.priceListId, t.productId)
      .where(sql`${t.validTo} is null`),
  ],
);

/**
 * The price of one carton (or any other unit of an item that is not its base unit) in a price list. Kept apart from `price_list_lines`,
 * which price the base unit, so everything that reads or changes those is untouched. `price` is for one of the unit; `tiers` count the
 * unit too (a break at 5 is at 5 cartons). Changing a price closes the open row and adds a new one, as for base lines.
 * Design: docs/architecture/unit-pricing.md.
 */
export const priceListUnitLines = pgTable(
  'price_list_unit_lines',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    priceListId: uuid('price_list_id')
      .notNull()
      .references(() => priceLists.id, { onDelete: 'cascade' }),
    productId: text('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    unitId: uuid('unit_id')
      .notNull()
      .references(() => unitsOfMeasure.id, { onDelete: 'restrict' }),
    price: numeric('price', { precision: 14, scale: 4 }).notNull(),
    tiers: jsonb('tiers').$type<Tier[]>().notNull().default([]),
    /** A soft floor for one of the unit, as for a base line. */
    floorPrice: numeric('floor_price', { precision: 14, scale: 4 }),
    validFrom: timestamp('valid_from', { withTimezone: true }).notNull().defaultNow(),
    validTo: timestamp('valid_to', { withTimezone: true }),
    reasonCode: text('reason_code'),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('price_list_unit_lines_product_idx').on(t.productId, t.unitId, t.priceListId),
    index('price_list_unit_lines_list_idx').on(t.priceListId, t.productId),
    uniqueIndex('price_list_unit_lines_open_uidx')
      .on(t.priceListId, t.productId, t.unitId)
      .where(sql`${t.validTo} is null`),
    check('price_list_unit_lines_price_chk', sql`${t.price} >= 0 AND (${t.floorPrice} IS NULL OR ${t.floorPrice} >= 0)`),
  ],
);

/**
 * A rebate programme: money given back after the fact on what a customer buys over a period, at a
 * rate that steps up with the total. Editing a programme in force is not allowed; pause it first.
 */
export const rebatePrograms = pgTable(
  'rebate_programs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    code: text('code').notNull(),
    name: text('name').notNull(),
    description: text('description'),
    status: text('status')
      .$type<'draft' | 'active' | 'paused' | 'retired'>()
      .notNull()
      .default('draft'),
    version: integer('version').notNull().default(1),
    period: text('period').$type<'month' | 'quarter' | 'year'>().notNull(),
    tierMode: text('tier_mode').$type<'all_sales' | 'incremental'>().notNull().default('all_sales'),
    tiers: jsonb('tiers').$type<RebateTier[]>().notNull().default([]),
    scopes: jsonb('scopes').$type<Scopes>().notNull().default({}),
    target: jsonb('target').$type<DiscountTarget>().notNull().default({}),
    validFrom: timestamp('valid_from', { withTimezone: true }).notNull().defaultNow(),
    validTo: timestamp('valid_to', { withTimezone: true }),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('rebate_programs_company_code_uidx').on(t.companyId, t.code),
    index('rebate_programs_company_status_idx').on(t.companyId, t.status),
  ],
);

/** What each order added to a customer's total for a programme period. Append-only. */
export const rebateAccruals = pgTable(
  'rebate_accruals',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    programId: uuid('program_id')
      .notNull()
      .references(() => rebatePrograms.id, { onDelete: 'restrict' }),
    customerId: uuid('customer_id').notNull(),
    periodKey: text('period_key').notNull(),
    sourceType: text('source_type').$type<'order' | 'order_cancel' | 'credit_note'>().notNull(),
    sourceId: text('source_id').notNull(),
    /** Net purchases counted (negative when taken back). */
    basisAmount: numeric('basis_amount', { precision: 16, scale: 2 }).notNull(),
    programVersion: integer('program_version').notNull(),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('rebate_accruals_source_uidx').on(t.programId, t.sourceType, t.sourceId),
    index('rebate_accruals_customer_idx').on(t.programId, t.customerId, t.periodKey),
  ],
);

/** The running total per programme, customer and period: the sum of the accruals, kept in step with them. */
export const rebateBalances = pgTable(
  'rebate_balances',
  {
    programId: uuid('program_id')
      .notNull()
      .references(() => rebatePrograms.id, { onDelete: 'restrict' }),
    customerId: uuid('customer_id').notNull(),
    periodKey: text('period_key').notNull(),
    basis: numeric('basis', { precision: 16, scale: 2 }).notNull().default('0'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.programId, t.customerId, t.periodKey] }),
    index('rebate_balances_period_idx').on(t.programId, t.periodKey),
  ],
);

/** A rebate paid out to a customer for a finished period, through an approval. */
export const rebateSettlements = pgTable(
  'rebate_settlements',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    programId: uuid('program_id')
      .notNull()
      .references(() => rebatePrograms.id, { onDelete: 'restrict' }),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => customers.id, { onDelete: 'restrict' }),
    periodKey: text('period_key').notNull(),
    basis: numeric('basis', { precision: 16, scale: 2 }).notNull(),
    percent: numeric('percent', { precision: 9, scale: 4 }).notNull(),
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    status: text('status')
      .$type<'pending' | 'settled' | 'rejected' | 'cancelled'>()
      .notNull()
      .default('pending'),
    approvalStatus: text('approval_status')
      .$type<'none' | 'pending' | 'approved' | 'rejected' | 'draft'>()
      .notNull()
      .default('none'),
    /** The credit posted to the customer's account. */
    creditRef: text('credit_ref'),
    requestedBy: text('requested_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    settledAt: timestamp('settled_at', { withTimezone: true }),
  },
  (t) => [
    // A programme pays a customer once for a period (a refused or cancelled one can be asked again).
    uniqueIndex('rebate_settlements_period_uidx')
      .on(t.programId, t.customerId, t.periodKey)
      .where(sql`${t.status} in ('pending', 'settled')`),
    index('rebate_settlements_company_idx').on(t.companyId, t.status),
  ],
);

/** The company's loyalty programme (one per company) and its rules. */
export const loyaltyPrograms = pgTable(
  'loyalty_programs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    name: text('name').notNull().default('Loyalty'),
    status: text('status').$type<'active' | 'paused'>().notNull().default('paused'),
    version: integer('version').notNull().default(1),
    pointsPer100: numeric('points_per_100', { precision: 9, scale: 4 }).notNull(),
    pointValue: numeric('point_value', { precision: 9, scale: 4 }).notNull(),
    minRedeemPoints: integer('min_redeem_points').notNull().default(1),
    maxRedeemPercent: numeric('max_redeem_percent', { precision: 5, scale: 2 })
      .notNull()
      .default('100'),
    expiryMonths: integer('expiry_months'),
    tiers: jsonb('tiers').$type<LoyaltyTier[]>().notNull().default([]),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('loyalty_programs_company_uidx').on(t.companyId)],
);

/** Each customer's points: the running balance and what was ever earned (for the tier). */
export const loyaltyAccounts = pgTable(
  'loyalty_accounts',
  {
    customerId: uuid('customer_id')
      .primaryKey()
      .references(() => customers.id, { onDelete: 'cascade' }),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    balance: bigint('balance', { mode: 'number' }).notNull().default(0),
    lifetimeEarned: bigint('lifetime_earned', { mode: 'number' }).notNull().default(0),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [check('loyalty_accounts_balance_chk', sql`${t.balance} >= 0`)],
);

/** Every movement of points. Append-only: a mistake is corrected by a later entry. */
export const loyaltyLedger = pgTable(
  'loyalty_ledger',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => customers.id, { onDelete: 'cascade' }),
    kind: text('kind')
      .$type<'earn' | 'redeem' | 'reverse_earn' | 'reverse_redeem' | 'adjust' | 'expire'>()
      .notNull(),
    /** Positive adds points, negative takes them away. */
    points: bigint('points', { mode: 'number' }).notNull(),
    orderId: text('order_id'),
    /** For earned points: when they lapse, if the programme says so. */
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    /** For earned points: how many are still unspent (kept on the earning row only). */
    reasonCode: text('reason_code'),
    note: text('note'),
    actor: text('actor').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('loyalty_ledger_customer_idx').on(t.customerId, t.createdAt),
    index('loyalty_ledger_order_idx').on(t.orderId),
    uniqueIndex('loyalty_ledger_order_kind_uidx')
      .on(t.orderId, t.kind, t.customerId)
      .where(sql`${t.orderId} is not null and ${t.kind} in ('earn', 'redeem', 'reverse_redeem')`),
  ],
);

/** A gift card: prepaid value that is spent as a payment, never as a price change. */
export const giftCards = pgTable(
  'gift_cards',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    code: text('code').notNull(),
    initialValue: numeric('initial_value', { precision: 14, scale: 2 }).notNull(),
    balance: numeric('balance', { precision: 14, scale: 2 }).notNull(),
    currency: text('currency').notNull(),
    /** What one unit of the card's currency was worth in the books' currency when it was issued ("1" in that currency): the card is carried at it. */
    rate: text('rate').notNull().default('1'),
    status: text('status').$type<'active' | 'blocked'>().notNull().default('active'),
    /** How the card came to exist: bought with money, handed out free, or (cards from before the books) not said. */
    fundedBy: text('funded_by')
      .$type<'sold' | 'complimentary' | 'unspecified'>()
      .notNull()
      .default('unspecified'),
    /** For a card that was sold: the payment method the money came in through. */
    fundingMethodId: uuid('funding_method_id').references(() => paymentMethods.id, {
      onDelete: 'restrict',
    }),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    customerId: uuid('customer_id').references(() => customers.id, { onDelete: 'set null' }),
    note: text('note'),
    issuedBy: text('issued_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('gift_cards_code_uidx').on(t.companyId, t.code),
    index('gift_cards_company_idx').on(t.companyId, t.createdAt),
    check('gift_cards_balance_chk', sql`${t.balance} >= 0`),
  ],
);

/** Every movement on a card. Append-only. */
export const giftCardLedger = pgTable(
  'gift_card_ledger',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    cardId: uuid('card_id')
      .notNull()
      .references(() => giftCards.id, { onDelete: 'restrict' }),
    kind: text('kind').$type<'issue' | 'redeem' | 'reverse' | 'adjust'>().notNull(),
    /** Positive adds value, negative spends it. */
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    orderId: text('order_id'),
    reasonCode: text('reason_code'),
    note: text('note'),
    actor: text('actor').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('gift_card_ledger_card_idx').on(t.cardId, t.createdAt),
    index('gift_card_ledger_order_idx').on(t.orderId),
  ],
);

/** What of an order was paid with a gift card or points. Append-only; a cancelled order reverses it elsewhere. */
export const orderTenders = pgTable(
  'order_tenders',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    orderId: text('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'restrict' }),
    kind: text('kind').$type<'gift_card' | 'loyalty_points' | 'wallet' | 'payment_method'>().notNull(),
    /** The card, or the customer whose points were spent. */
    reference: text('reference').notNull(),
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    points: bigint('points', { mode: 'number' }),
    /** What the points were worth in the books' currency when they were spent (an order in another currency). */
    baseAmount: numeric('base_amount', { precision: 18, scale: 4 }),
    /** A counter tender (`payment_method`): what kind of method it was when taken (cash, mobile money, card), the cash handed over and the change given back, and the M-Pesa code or card slip. `amount` is what the sale took, net of change. */
    methodKind: text('method_kind'),
    handedOver: numeric('handed_over', { precision: 14, scale: 2 }),
    changeDue: numeric('change_due', { precision: 14, scale: 2 }),
    externalReference: text('external_reference'),
    actor: text('actor').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('order_tenders_order_idx').on(t.orderId),
    uniqueIndex('order_tenders_counter_method_uidx').on(t.orderId, t.reference).where(sql`${t.kind} = 'payment_method'`),
    index('order_tenders_created_idx').on(t.createdAt),
  ],
);

export type RebateProgramRow = typeof rebatePrograms.$inferSelect;
export type RebateSettlementRow = typeof rebateSettlements.$inferSelect;
export type LoyaltyProgramRow = typeof loyaltyPrograms.$inferSelect;
export type LoyaltyAccountRow = typeof loyaltyAccounts.$inferSelect;
export type GiftCardRow = typeof giftCards.$inferSelect;

// ── Core Finance (F-0): chart of accounts, periods, posting setup, journals, ledgers ───────

/** One row per company: the finance basics that everything else reads. */
export type InventoryEventKind = 'movement' | 'revaluation';
export type InventoryEventStatus = 'pending' | 'posted' | 'failed' | 'skipped';

/**
 * A change in the value of stock waiting to reach the general ledger: a movement of goods at the cost they had,
 * or a change of cost on the goods in hand. Written by the database itself the moment stock moves, so no way of
 * changing stock can be missed; the books follow within a minute and retry until the setup is right.
 */
export const financeInventoryEvents = pgTable(
  'finance_inventory_events',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    kind: text('kind').$type<InventoryEventKind>().notNull(),
    /** The stock movement it came from (movements only); a movement posts once. */
    movementId: text('movement_id'),
    productId: text('product_id').notNull(),
    changeType: text('change_type').notNull(),
    /** Units gained (positive) or lost (negative); for a revaluation, the units on hand. */
    quantity: quantity('quantity').notNull(),
    /** The cost per unit the goods had when they moved; for a revaluation, the change in cost per unit. */
    unitCost: numeric('unit_cost', { precision: 14, scale: 2 }).notNull(),
    /**
     * Signed value in cents-exact money: quantity × unit cost, with the sub-cent part carried from one change of a product to the
     * next (see `finance_inventory_totals`), so a product's values always add up to its units × cost to the cent.
     */
    value: numeric('value', { precision: 20, scale: 2 }).notNull(),
    eventDate: date('event_date', { mode: 'string' }).notNull(),
    status: text('status').$type<InventoryEventStatus>().notNull().default('pending'),
    attempts: integer('attempts').notNull().default(0),
    lastError: text('last_error'),
    registerId: uuid('register_id'),
    nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    postedAt: timestamp('posted_at', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('finance_inventory_events_movement_uidx')
      .on(t.companyId, t.movementId)
      .where(sql`${t.movementId} IS NOT NULL`),
    index('finance_inventory_events_due_idx')
      .on(t.nextAttemptAt)
      .where(sql`${t.status} IN ('pending', 'failed')`),
    index('finance_inventory_events_status_idx').on(t.companyId, t.status, t.id),
  ],
);

/**
 * What each product is worth in the books, exactly. Units have three decimals and costs two, so one change is worth up to five
 * decimals; writing every change down to the cent would drift from units × cost by a little each time. Instead each change is
 * written as the difference between the rounded running totals, so the books for a product are always units × cost to the cent.
 * Kept up by the database triggers in the same transaction as the stock movement.
 */
export const financeInventoryTotals = pgTable(
  'finance_inventory_totals',
  {
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    productId: text('product_id').notNull(),
    /** Units × cost per unit since the books started for the product, with no rounding. */
    exactTotal: numeric('exact_total', { precision: 30, scale: 5 }).notNull(),
    /** What has been written down, to the cent: always the exact total rounded. */
    bookedTotal: numeric('booked_total', { precision: 20, scale: 2 }).notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.companyId, t.productId] })],
);

export type FinanceInventoryEventRow = typeof financeInventoryEvents.$inferSelect;

// ─── Bank statements: matching rules and feeds ───────────────────────────────────────────────

/**
 * How lines on a statement are matched to what we recorded. One row for the whole company (no account) and, if wanted, one
 * for a single bank account, which wins. With no row the standard rules apply.
 */
export const bankMatchRules = pgTable(
  'bank_match_rules',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    bankAccountId: uuid('bank_account_id').references(() => bankAccounts.id, {
      onDelete: 'cascade',
    }),
    rules: jsonb('rules').$type<Record<string, unknown>>().notNull(),
    updatedBy: text('updated_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('bank_match_rules_scope_uidx').on(
      t.companyId,
      sql`coalesce(${t.bankAccountId}::text, '')`,
    ),
  ],
);

/**
 * A bank (or a script, or an aggregator) that pushes statement lines to us. The address carries a secret that is kept only as
 * a fingerprint, so it is shown once, when made.
 */
export const bankFeeds = pgTable(
  'bank_feeds',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    bankAccountId: uuid('bank_account_id')
      .notNull()
      .references(() => bankAccounts.id, { onDelete: 'cascade' }),
    enabled: boolean('enabled').notNull().default(true),
    secretHash: text('secret_hash').notNull(),
    /** The last four characters of the secret, so a person can tell which one an address carries. */
    secretHint: text('secret_hint').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    rotatedAt: timestamp('rotated_at', { withTimezone: true }),
    lastReceivedAt: timestamp('last_received_at', { withTimezone: true }),
    lastLines: integer('last_lines').notNull().default(0),
    receivedCount: integer('received_count').notNull().default(0),
    lastError: text('last_error'),
  },
  (t) => [uniqueIndex('bank_feeds_account_uidx').on(t.bankAccountId)],
);

export type BankMatchRulesRow = typeof bankMatchRules.$inferSelect;
export type BankFeedRow = typeof bankFeeds.$inferSelect;

export const financeSettings = pgTable('finance_settings', {
  companyId: uuid('company_id')
    .primaryKey()
    .references(() => companySettings.id, { onDelete: 'cascade' }),
  baseCurrency: text('base_currency').notNull(),
  chartTemplate: text('chart_template'),
  chartAppliedAt: timestamp('chart_applied_at', { withTimezone: true }),
  /** Company-wide posting window (inclusive). Null = no limit on that side. */
  postingFrom: date('posting_from', { mode: 'string' }),
  postingTo: date('posting_to', { mode: 'string' }),
  /**
   * From this date, receipts (and, when released, invoices) post to the general ledger. Null
   * keeps the receivables sub-ledger and bank ledger running without touching the GL, so a
   * company can set everything up and check it before the books start (like a go-live date).
   */
  salesGlGoLive: date('sales_gl_go_live', { mode: 'string' }),
  /** The customer posting group a customer without one uses. */
  defaultCustomerGroup: text('default_customer_group').notNull().default('DOMESTIC'),
  /**
   * From this date stock movements post to the general ledger at cost (Dr/Cr inventory against cost of sales,
   * the adjustment account or the receipts clearing account). Null keeps stock out of the books.
   */
  inventoryGlGoLive: date('inventory_gl_go_live', { mode: 'string' }),
  /** The business and product groups a sale uses until customers and products carry their own. */
  defaultBusinessGroup: text('default_business_group').notNull().default('DOMESTIC'),
  defaultProductGroup: text('default_product_group').notNull().default('GOODS'),
  /** Where the tax charged on sales is owed (output VAT or sales tax). */
  outputTaxAccountId: uuid('output_tax_account_id').references((): AnyPgColumn => glAccounts.id, {
    onDelete: 'restrict',
  }),
  /** When a cheque counts toward an order being paid: 'on_clearing' (once it clears) or 'on_receipt'. */
  chequeCountsAsPaid: text('cheque_counts_as_paid').$type<'on_clearing' | 'on_receipt'>().notNull().default('on_clearing'),
  /** When a customer's return is credited: 'when_goods_counted' (once the goods are counted back in) or 'on_acceptance' (as the return is accepted). */
  returnCreditTiming: text('return_credit_timing').$type<'when_goods_counted' | 'on_acceptance'>().notNull().default('when_goods_counted'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  check('finance_settings_cheque_counts_chk', sql`${t.chequeCountsAsPaid} IN ('on_clearing','on_receipt')`),
  check('finance_settings_return_credit_chk', sql`${t.returnCreditTiming} IN ('when_goods_counted','on_acceptance')`),
]);

export const glAccounts = pgTable(
  'gl_accounts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    no: text('no').notNull(),
    name: text('name').notNull(),
    type: text('type')
      .$type<'posting' | 'heading' | 'begin_total' | 'end_total' | 'total'>()
      .notNull(),
    category: text('category').$type<
      'assets' | 'liabilities' | 'equity' | 'income' | 'cost_of_sales' | 'expense'
    >(),
    subcategory: text('subcategory'),
    normalBalance: text('normal_balance').$type<'debit' | 'credit'>().notNull(),
    directPosting: boolean('direct_posting').notNull().default(true),
    /** engine_only = a control account: only its sub-ledger may post to it. */
    postingSource: text('posting_source')
      .$type<'manual' | 'engine_only'>()
      .notNull()
      .default('manual'),
    blocked: boolean('blocked').notNull().default(false),
    /** "any", or the one currency this account may carry. */
    currencyPolicy: text('currency_policy').notNull().default('any'),
    dimensionRule: text('dimension_rule')
      .$type<'none' | 'required' | 'forbidden'>()
      .notNull()
      .default('none'),
    totaling: text('totaling'),
    indent: integer('indent').notNull().default(0),
    /** Set once the account has been posted to: number, type and currency policy freeze. */
    usedAt: timestamp('used_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('gl_accounts_company_no_uidx').on(t.companyId, t.no),
    index('gl_accounts_company_type_idx').on(t.companyId, t.type),
  ],
);

export const fiscalYears = pgTable(
  'fiscal_years',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    code: text('code').notNull(),
    startsOn: date('starts_on', { mode: 'string' }).notNull(),
    endsOn: date('ends_on', { mode: 'string' }).notNull(),
    shape: text('shape').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('fiscal_years_company_code_uidx').on(t.companyId, t.code),
    uniqueIndex('fiscal_years_company_start_uidx').on(t.companyId, t.startsOn),
    check('fiscal_years_dates_chk', sql`${t.endsOn} >= ${t.startsOn}`),
  ],
);

export const accountingPeriods = pgTable(
  'accounting_periods',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    fiscalYearId: uuid('fiscal_year_id')
      .notNull()
      .references(() => fiscalYears.id, { onDelete: 'cascade' }),
    no: integer('no').notNull(),
    name: text('name').notNull(),
    startsOn: date('starts_on', { mode: 'string' }).notNull(),
    endsOn: date('ends_on', { mode: 'string' }).notNull(),
    status: text('status')
      .$type<'open' | 'soft_closed' | 'closed' | 'locked'>()
      .notNull()
      .default('open'),
    statusChangedAt: timestamp('status_changed_at', { withTimezone: true }),
    statusChangedBy: text('status_changed_by'),
  },
  (t) => [
    uniqueIndex('accounting_periods_company_start_uidx').on(t.companyId, t.startsOn),
    uniqueIndex('accounting_periods_year_no_uidx').on(t.fiscalYearId, t.no),
    index('accounting_periods_company_dates_idx').on(t.companyId, t.startsOn, t.endsOn),
    check('accounting_periods_dates_chk', sql`${t.endsOn} >= ${t.startsOn}`),
  ],
);

export const businessPostingGroups = pgTable(
  'business_posting_groups',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    code: text('code').notNull(),
    name: text('name').notNull(),
  },
  (t) => [uniqueIndex('business_posting_groups_company_code_uidx').on(t.companyId, t.code)],
);

export const productPostingGroups = pgTable(
  'product_posting_groups',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    code: text('code').notNull(),
    name: text('name').notNull(),
  },
  (t) => [uniqueIndex('product_posting_groups_company_code_uidx').on(t.companyId, t.code)],
);

/** Business group × product group -> accounts. Effective-dated: the newest row in force wins. */
export const generalPostingSetup = pgTable(
  'general_posting_setup',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    businessGroupId: uuid('business_group_id')
      .notNull()
      .references(() => businessPostingGroups.id, { onDelete: 'restrict' }),
    productGroupId: uuid('product_group_id')
      .notNull()
      .references(() => productPostingGroups.id, { onDelete: 'restrict' }),
    effectiveFrom: date('effective_from', { mode: 'string' }).notNull(),
    effectiveTo: date('effective_to', { mode: 'string' }),
    salesAccountId: uuid('sales_account_id').references(() => glAccounts.id, {
      onDelete: 'restrict',
    }),
    salesReturnsAccountId: uuid('sales_returns_account_id').references(() => glAccounts.id, {
      onDelete: 'restrict',
    }),
    salesDiscountAccountId: uuid('sales_discount_account_id').references(() => glAccounts.id, {
      onDelete: 'restrict',
    }),
    cogsAccountId: uuid('cogs_account_id').references(() => glAccounts.id, {
      onDelete: 'restrict',
    }),
    inventoryAdjustmentAccountId: uuid('inventory_adjustment_account_id').references(
      () => glAccounts.id,
      { onDelete: 'restrict' },
    ),
    /** The stock on hand, at cost: the asset that sales draw down and receipts build up. */
    inventoryAccountId: uuid('inventory_account_id').references(() => glAccounts.id, {
      onDelete: 'restrict',
    }),
    /** Where stock received but not yet invoiced waits (the other side of a stock receipt). */
    inventoryClearingAccountId: uuid('inventory_clearing_account_id').references(
      () => glAccounts.id,
      {
        onDelete: 'restrict',
      },
    ),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('general_posting_setup_uidx').on(
      t.businessGroupId,
      t.productGroupId,
      t.effectiveFrom,
    ),
    index('general_posting_setup_company_idx').on(t.companyId),
  ],
);

export const customerPostingGroups = pgTable(
  'customer_posting_groups',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    code: text('code').notNull(),
    name: text('name').notNull(),
    receivablesAccountId: uuid('receivables_account_id').references(() => glAccounts.id, {
      onDelete: 'restrict',
    }),
    customerDepositsAccountId: uuid('customer_deposits_account_id').references(
      () => glAccounts.id,
      {
        onDelete: 'restrict',
      },
    ),
    refundsPayableAccountId: uuid('refunds_payable_account_id').references(() => glAccounts.id, {
      onDelete: 'restrict',
    }),
    paymentDiscountAccountId: uuid('payment_discount_account_id').references(() => glAccounts.id, {
      onDelete: 'restrict',
    }),
    writeOffAccountId: uuid('write_off_account_id').references(() => glAccounts.id, {
      onDelete: 'restrict',
    }),
    roundingAccountId: uuid('rounding_account_id').references(() => glAccounts.id, {
      onDelete: 'restrict',
    }),
    fxGainAccountId: uuid('fx_gain_account_id').references(() => glAccounts.id, {
      onDelete: 'restrict',
    }),
    fxLossAccountId: uuid('fx_loss_account_id').references(() => glAccounts.id, {
      onDelete: 'restrict',
    }),
    serviceChargeAccountId: uuid('service_charge_account_id').references(() => glAccounts.id, {
      onDelete: 'restrict',
    }),
    /** Cost of a rebate credited to a customer's account. */
    rebateExpenseAccountId: uuid('rebate_expense_account_id').references(() => glAccounts.id, {
      onDelete: 'restrict',
    }),
    /** What is owed to holders of gift cards, debited when a card pays for a sale. */
    giftCardLiabilityAccountId: uuid('gift_card_liability_account_id').references(
      () => glAccounts.id,
      {
        onDelete: 'restrict',
      },
    ),
    /** What is owed for loyalty points, debited when points pay for a sale. */
    loyaltyProvisionAccountId: uuid('loyalty_provision_account_id').references(
      () => glAccounts.id,
      {
        onDelete: 'restrict',
      },
    ),
    /** Income when credit a customer was owed is given up, lapses or is taken off. */
    creditForfeitAccountId: uuid('credit_forfeit_account_id').references(() => glAccounts.id, {
      onDelete: 'restrict',
    }),
    /** Cost when credit is added to a customer's wallet by hand (goodwill, correction). */
    creditAdjustmentAccountId: uuid('credit_adjustment_account_id').references(
      () => glAccounts.id,
      {
        onDelete: 'restrict',
      },
    ),
  },
  (t) => [uniqueIndex('customer_posting_groups_company_code_uidx').on(t.companyId, t.code)],
);

/** A named place to prepare journal lines. Lines are drafts until posted, then deleted. */
export const journalBatches = pgTable(
  'journal_batches',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    code: text('code').notNull(),
    name: text('name').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('journal_batches_company_code_uidx').on(t.companyId, t.code)],
);

export const journalLines = pgTable(
  'journal_lines',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    batchId: uuid('batch_id')
      .notNull()
      .references(() => journalBatches.id, { onDelete: 'cascade' }),
    lineNo: integer('line_no').notNull(),
    postingDate: date('posting_date', { mode: 'string' }).notNull(),
    documentNo: text('document_no').notNull(),
    accountId: uuid('account_id')
      .notNull()
      .references(() => glAccounts.id, { onDelete: 'restrict' }),
    description: text('description'),
    debit: numeric('debit', { precision: 20, scale: 4 }).notNull().default('0'),
    credit: numeric('credit', { precision: 20, scale: 4 }).notNull().default('0'),
    currency: text('currency').notNull(),
    rate: text('rate').notNull().default('1'),
    dimensionSetId: uuid('dimension_set_id'),
    createdBy: text('created_by').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('journal_lines_batch_idx').on(t.batchId, t.lineNo),
    check('journal_lines_one_side_chk', sql`(${t.debit} = 0) <> (${t.credit} = 0)`),
  ],
);

/** The head of one hash chain: locked while a register is appended to it. */
export const ledgerRegisterChains = pgTable(
  'ledger_register_chains',
  {
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    chainKey: text('chain_key').notNull(),
    lastSeq: bigint('last_seq', { mode: 'number' }).notNull().default(0),
    lastHash: text('last_hash').notNull(),
  },
  (t) => [primaryKey({ columns: [t.companyId, t.chainKey] })],
);

/** One row per posting run. Append-only. */
export const ledgerRegisters = pgTable(
  'ledger_registers',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    chainKey: text('chain_key').notNull(),
    seq: bigint('seq', { mode: 'number' }).notNull(),
    idempotencyKey: text('idempotency_key').notNull(),
    documentType: text('document_type').notNull(),
    documentNo: text('document_no').notNull(),
    description: text('description'),
    postingDate: date('posting_date', { mode: 'string' }).notNull(),
    documentDate: date('document_date', { mode: 'string' }).notNull(),
    periodId: uuid('period_id').notNull(),
    currency: text('currency').notNull(),
    rate: text('rate').notNull(),
    rateSource: text('rate_source').notNull(),
    totalDebit: numeric('total_debit', { precision: 20, scale: 4 }).notNull(),
    totalCredit: numeric('total_credit', { precision: 20, scale: 4 }).notNull(),
    baseTotalDebit: numeric('base_total_debit', { precision: 20, scale: 4 }).notNull(),
    baseTotalCredit: numeric('base_total_credit', { precision: 20, scale: 4 }).notNull(),
    lineCount: integer('line_count').notNull(),
    branchId: uuid('branch_id'),
    sourceType: text('source_type'),
    sourceId: text('source_id'),
    reversalOfId: uuid('reversal_of_id'),
    postedByType: text('posted_by_type').notNull(),
    postedById: text('posted_by_id'),
    reasonCode: text('reason_code'),
    reasonText: text('reason_text'),
    /** Where in the system this came from (surface, action, request, ip, session, permission). */
    origin: jsonb('origin').$type<Record<string, unknown>>().notNull(),
    previousHash: text('previous_hash').notNull(),
    hash: text('hash').notNull(),
    postedAt: timestamp('posted_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('ledger_registers_idem_uidx').on(t.companyId, t.idempotencyKey),
    uniqueIndex('ledger_registers_chain_seq_uidx').on(t.companyId, t.chainKey, t.seq),
    index('ledger_registers_company_date_idx').on(t.companyId, t.postingDate),
    index('ledger_registers_doc_idx').on(t.companyId, t.documentNo),
    check('ledger_registers_balanced_chk', sql`${t.totalDebit} = ${t.totalCredit}`),
    check('ledger_registers_base_balanced_chk', sql`${t.baseTotalDebit} = ${t.baseTotalCredit}`),
  ],
);

/** Marks a register as reversed (unique per original), since registers themselves never change. */
export const registerReversals = pgTable('register_reversals', {
  originalId: uuid('original_id')
    .primaryKey()
    .references(() => ledgerRegisters.id, { onDelete: 'restrict' }),
  reversalId: uuid('reversal_id')
    .notNull()
    .references(() => ledgerRegisters.id, { onDelete: 'restrict' }),
  reversedAt: timestamp('reversed_at', { withTimezone: true }).notNull().defaultNow(),
});

/**
 * The general ledger. Append-only and range-partitioned by posting month (the partitioning and
 * the `id` identity are declared in the migration SQL, which drizzle cannot express).
 */
export const glEntries = pgTable(
  'gl_entries',
  {
    id: bigint('id', { mode: 'number' })
      .notNull()
      .default(sql`nextval('gl_entries_id_seq')`),
    postingDate: date('posting_date', { mode: 'string' }).notNull(),
    companyId: uuid('company_id').notNull(),
    registerId: uuid('register_id').notNull(),
    lineNo: integer('line_no').notNull(),
    accountId: uuid('account_id').notNull(),
    debit: numeric('debit', { precision: 20, scale: 4 }).notNull(),
    credit: numeric('credit', { precision: 20, scale: 4 }).notNull(),
    baseDebit: numeric('base_debit', { precision: 20, scale: 4 }).notNull(),
    baseCredit: numeric('base_credit', { precision: 20, scale: 4 }).notNull(),
    currency: text('currency').notNull(),
    description: text('description'),
    dimensionSetId: uuid('dimension_set_id'),
    documentType: text('document_type').notNull(),
    documentNo: text('document_no').notNull(),
    branchId: uuid('branch_id'),
    sourceLedger: text('source_ledger'),
    sourceEntryId: text('source_entry_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.id, t.postingDate] }),
    index('gl_entries_account_date_idx').on(t.companyId, t.accountId, t.postingDate),
    index('gl_entries_register_idx').on(t.registerId),
    index('gl_entries_document_idx').on(t.companyId, t.documentNo),
  ],
);

/** Running totals per account × period × dimension set, sharded so hot accounts do not queue. */
export const glAccountBalances = pgTable(
  'gl_account_balances',
  {
    companyId: uuid('company_id').notNull(),
    accountId: uuid('account_id').notNull(),
    periodId: uuid('period_id').notNull(),
    /** The nil UUID stands for "no dimensions". */
    dimensionSetId: uuid('dimension_set_id')
      .notNull()
      .default(sql`'00000000-0000-0000-0000-000000000000'`),
    shard: smallint('shard').notNull(),
    baseDebit: numeric('base_debit', { precision: 20, scale: 4 }).notNull().default('0'),
    baseCredit: numeric('base_credit', { precision: 20, scale: 4 }).notNull().default('0'),
    entryCount: bigint('entry_count', { mode: 'number' }).notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.companyId, t.accountId, t.periodId, t.dimensionSetId, t.shard] }),
    index('gl_account_balances_period_idx').on(t.companyId, t.periodId),
  ],
);

export type GlAccountRow = typeof glAccounts.$inferSelect;
export type AccountingPeriodRow = typeof accountingPeriods.$inferSelect;
export type LedgerRegisterRow = typeof ledgerRegisters.$inferSelect;
export type GlEntryRow = typeof glEntries.$inferSelect;

// ── F-5: bank statements and reconciliation ─────────────────────────────────

export type StatementLineStatus = 'unmatched' | 'proposed' | 'matched' | 'ignored';

/** How one bank's file is read: saved per bank account so the second import is one click. */
export const bankStatementFormats = pgTable(
  'bank_statement_formats',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    bankAccountId: uuid('bank_account_id')
      .notNull()
      .references(() => bankAccounts.id, { onDelete: 'cascade' }),
    kind: text('kind').$type<'csv' | 'mt940'>().notNull(),
    mapping: jsonb('mapping').$type<Record<string, unknown>>().notNull().default({}),
    updatedBy: text('updated_by').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('bank_statement_formats_account_uidx').on(t.bankAccountId)],
);

/** One uploaded file. The same file cannot be imported twice into the same account. */
export const bankStatementImports = pgTable(
  'bank_statement_imports',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    bankAccountId: uuid('bank_account_id')
      .notNull()
      .references(() => bankAccounts.id, { onDelete: 'restrict' }),
    fileName: text('file_name').notNull(),
    fileHash: text('file_hash').notNull(),
    format: text('format').notNull(),
    lineCount: integer('line_count').notNull(),
    skippedCount: integer('skipped_count').notNull().default(0),
    totalIn: numeric('total_in', { precision: 20, scale: 4 }).notNull(),
    totalOut: numeric('total_out', { precision: 20, scale: 4 }).notNull(),
    dateFrom: date('date_from', { mode: 'string' }),
    dateTo: date('date_to', { mode: 'string' }),
    openingBalance: numeric('opening_balance', { precision: 20, scale: 4 }),
    closingBalance: numeric('closing_balance', { precision: 20, scale: 4 }),
    importedBy: text('imported_by').notNull(),
    origin: jsonb('origin').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('bank_statement_imports_file_uidx').on(t.bankAccountId, t.fileHash)],
);

/** A line the bank reported. What it says never changes; only how it was dealt with does. */
export const bankStatementLines = pgTable(
  'bank_statement_lines',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    importId: uuid('import_id')
      .notNull()
      .references(() => bankStatementImports.id, { onDelete: 'restrict' }),
    bankAccountId: uuid('bank_account_id')
      .notNull()
      .references(() => bankAccounts.id, { onDelete: 'restrict' }),
    lineNo: integer('line_no').notNull(),
    lineDate: date('line_date', { mode: 'string' }).notNull(),
    description: text('description').notNull().default(''),
    reference: text('reference'),
    counterparty: text('counterparty'),
    /** Positive = money in, negative = money out. */
    amount: numeric('amount', { precision: 20, scale: 4 }).notNull(),
    balance: numeric('balance', { precision: 20, scale: 4 }),
    lineHash: text('line_hash').notNull(),
    status: text('status').$type<StatementLineStatus>().notNull().default('unmatched'),
    /** Ledger entries suggested by a rule that is not certain enough to apply itself. */
    proposedEntryIds: jsonb('proposed_entry_ids').$type<number[]>().notNull().default([]),
    matchRule: text('match_rule'),
    ignoreReason: text('ignore_reason'),
    reconciliationId: uuid('reconciliation_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('bank_statement_lines_hash_uidx').on(t.bankAccountId, t.lineHash),
    index('bank_statement_lines_work_idx').on(t.bankAccountId, t.status, t.lineDate),
    index('bank_statement_lines_import_idx').on(t.importId, t.lineNo),
  ],
);

/** A statement line closed against a ledger entry. Undone, never deleted. */
export const bankStatementMatches = pgTable(
  'bank_statement_matches',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    lineId: bigint('line_id', { mode: 'number' })
      .notNull()
      .references(() => bankStatementLines.id, { onDelete: 'restrict' }),
    bankEntryId: bigint('bank_entry_id', { mode: 'number' })
      .notNull()
      .references(() => bankLedgerEntries.id, { onDelete: 'restrict' }),
    amount: numeric('amount', { precision: 20, scale: 4 }).notNull(),
    rule: text('rule').notNull(),
    actorType: text('actor_type').notNull(),
    actorId: text('actor_id'),
    origin: jsonb('origin').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    undoneAt: timestamp('undone_at', { withTimezone: true }),
    undoneBy: text('undone_by'),
    undoReasonCode: text('undo_reason_code'),
    undoReasonText: text('undo_reason_text'),
  },
  (t) => [
    index('bank_statement_matches_line_idx').on(t.lineId),
    // A ledger entry can be closed against one line at a time.
    uniqueIndex('bank_statement_matches_entry_open_uidx')
      .on(t.bankEntryId)
      .where(sql`${t.undoneAt} IS NULL`),
  ],
);

export type BankReconciliationStatus = 'posted' | 'reversed';

/** A reconciliation of one bank account to its statement, up to a date. Immutable once posted. */
export const bankReconciliations = pgTable(
  'bank_reconciliations',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    bankAccountId: uuid('bank_account_id')
      .notNull()
      .references(() => bankAccounts.id, { onDelete: 'restrict' }),
    number: text('number').notNull(),
    statementDate: date('statement_date', { mode: 'string' }).notNull(),
    openingBalance: numeric('opening_balance', { precision: 20, scale: 4 }).notNull(),
    statementBalance: numeric('statement_balance', { precision: 20, scale: 4 }).notNull(),
    linesTotal: numeric('lines_total', { precision: 20, scale: 4 }).notNull(),
    lineCount: integer('line_count').notNull(),
    ignoredTotal: numeric('ignored_total', { precision: 20, scale: 4 }).notNull().default('0'),
    notes: text('notes'),
    status: text('status').$type<BankReconciliationStatus>().notNull().default('posted'),
    postedBy: text('posted_by').notNull(),
    postedAt: timestamp('posted_at', { withTimezone: true }).notNull().defaultNow(),
    origin: jsonb('origin').$type<Record<string, unknown>>().notNull().default({}),
    reversedBy: text('reversed_by'),
    reversedAt: timestamp('reversed_at', { withTimezone: true }),
    reverseReasonCode: text('reverse_reason_code'),
    reverseReasonText: text('reverse_reason_text'),
  },
  (t) => [
    uniqueIndex('bank_reconciliations_number_uidx').on(t.companyId, t.number),
    index('bank_reconciliations_account_idx').on(t.bankAccountId, t.statementDate),
  ],
);

// ── F-6: payment platform engine ────────────────────────────────────────────

export type ProviderOperationStatus =
  | 'created'
  | 'pending_approval'
  | 'approved'
  | 'queued'
  | 'submitted'
  | 'accepted'
  | 'succeeded'
  | 'failed'
  | 'timed_out'
  | 'in_doubt'
  | 'cancelled'
  | 'rejected';

/**
 * One request to a payment platform (collect, pay out, query, register...), from the moment it is
 * asked for to the moment the platform's final answer has been confirmed. Never deleted.
 */
export const providerOperations = pgTable(
  'provider_operations',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    providerId: uuid('provider_id')
      .notNull()
      .references(() => paymentProviderConfigs.id, { onDelete: 'restrict' }),
    /** The payment method (shortcode, branch, bank account, G/L account) the operation runs for. */
    methodId: uuid('method_id').references(() => paymentMethods.id, { onDelete: 'restrict' }),
    operation: text('operation').notNull(),
    status: text('status').$type<ProviderOperationStatus>().notNull().default('created'),
    /** The same request asked twice is one operation. */
    idempotencyKey: text('idempotency_key').notNull(),
    /** The unique id we sent the platform (OriginatorConversationID, RequestRefID...). */
    originatorId: text('originator_id'),
    /** The platform's own id for the request (ConversationID, CheckoutRequestID...). */
    conversationId: text('conversation_id'),
    /** The transaction id the platform gave (M-Pesa receipt) once known. */
    platformReference: text('platform_reference'),
    subjectType: text('subject_type'),
    subjectId: text('subject_id'),
    amount: numeric('amount', { precision: 20, scale: 4 }),
    currency: text('currency'),
    /** What the operation was asked to do (no secrets): enough to send it again exactly as before. */
    input: jsonb('input').$type<Record<string, unknown>>().notNull().default({}),
    /** What was sent (secrets removed) and what came back. */
    request: jsonb('request').$type<Record<string, unknown>>().notNull().default({}),
    response: jsonb('response').$type<Record<string, unknown>>().notNull().default({}),
    result: jsonb('result').$type<Record<string, unknown>>().notNull().default({}),
    failureCode: text('failure_code'),
    failureReason: text('failure_reason'),
    attempts: integer('attempts').notNull().default(0),
    nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    requestedBy: text('requested_by'),
    origin: jsonb('origin').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    completedAt: timestamp('completed_at', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('provider_operations_idem_uidx').on(t.companyId, t.idempotencyKey),
    index('provider_operations_provider_idx').on(t.providerId, t.operation, t.status),
    index('provider_operations_originator_idx').on(t.originatorId),
    index('provider_operations_conversation_idx').on(t.conversationId),
    index('provider_operations_subject_idx').on(t.subjectType, t.subjectId),
    index('provider_operations_due_idx')
      .on(t.nextAttemptAt)
      .where(sql`${t.status} IN ('queued','submitted','accepted','timed_out','in_doubt')`),
  ],
);

export type ProviderEventState =
  | 'received'
  | 'rejected'
  | 'unmatched'
  | 'mismatch'
  | 'awaiting_verification'
  | 'verified'
  | 'unverified'
  | 'consumed'
  | 'ignored';

/**
 * Everything a platform sends us, exactly as it arrived, with who sent it, whether it could be
 * trusted, and what was decided. A callback is a hint: only what we confirm ourselves counts.
 */
export const providerEvents = pgTable(
  'provider_events',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    providerId: uuid('provider_id')
      .notNull()
      .references(() => paymentProviderConfigs.id, { onDelete: 'restrict' }),
    kind: text('kind').notNull(),
    sourceIp: text('source_ip'),
    headers: jsonb('headers').$type<Record<string, string>>().notNull().default({}),
    rawText: text('raw_text').notNull().default(''),
    rawBody: jsonb('raw_body').$type<unknown>(),
    bodyHash: text('body_hash').notNull(),
    /** What the callback claims, read once when it arrived (the payer only as a fingerprint). */
    claim: jsonb('claim').$type<Record<string, unknown>>(),
    operationId: uuid('operation_id').references(() => providerOperations.id, {
      onDelete: 'set null',
    }),
    attemptId: uuid('attempt_id'),
    state: text('state').$type<ProviderEventState>().notNull().default('received'),
    failureCode: text('failure_code'),
    failureReason: text('failure_reason'),
    platformReference: text('platform_reference'),
    amount: numeric('amount', { precision: 20, scale: 4 }),
    /** How many times the very same body has been seen (a replay is logged, not acted on twice). */
    duplicateOf: uuid('duplicate_of'),
    verifiedAt: timestamp('verified_at', { withTimezone: true }),
    consumedAt: timestamp('consumed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('provider_events_provider_idx').on(t.providerId, t.kind, t.state),
    index('provider_events_ref_idx').on(t.platformReference),
    index('provider_events_hash_idx').on(t.providerId, t.bodyHash),
    index('provider_events_operation_idx').on(t.operationId),
    index('provider_events_created_idx').on(t.createdAt),
  ],
);

export type ProviderTransactionState = 'claimed' | 'verified' | 'review' | 'consumed' | 'rejected';

/**
 * Money the platform says moved into our account, one row per platform transaction id. Claimed from
 * a callback, **verified by asking the platform**, and consumed exactly once.
 */
export const providerTransactions = pgTable(
  'provider_transactions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    providerId: uuid('provider_id')
      .notNull()
      .references(() => paymentProviderConfigs.id, { onDelete: 'restrict' }),
    methodId: uuid('method_id').references(() => paymentMethods.id, { onDelete: 'restrict' }),
    /** stk | c2b | bill | b2b_express | gateway */
    kind: text('kind').notNull(),
    platformReference: text('platform_reference').notNull(),
    amount: numeric('amount', { precision: 20, scale: 4 }).notNull(),
    currency: text('currency').notNull(),
    payerMasked: text('payer_masked'),
    payerHash: text('payer_hash'),
    /** The name Safaricom gave for the payer, shown to a cashier choosing which payment is the customer's. Never a phone number. */
    payerName: text('payer_name'),
    shortcode: text('shortcode'),
    accountReference: text('account_reference'),
    occurredAt: timestamp('occurred_at', { withTimezone: true }),
    state: text('state').$type<ProviderTransactionState>().notNull().default('claimed'),
    /** What confirmed it: stk_query, transaction_status, pull, status_api... and what they said. */
    verifiedBy: text('verified_by'),
    evidence: jsonb('evidence').$type<Record<string, unknown>[]>().notNull().default([]),
    verifiedAt: timestamp('verified_at', { withTimezone: true }),
    consumedType: text('consumed_type'),
    consumedId: text('consumed_id'),
    consumedAt: timestamp('consumed_at', { withTimezone: true }),
    failureCode: text('failure_code'),
    failureReason: text('failure_reason'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // A platform transaction can be counted once, whatever number of callbacks announce it.
    uniqueIndex('provider_transactions_ref_uidx').on(t.providerId, t.platformReference),
    index('provider_transactions_state_idx').on(t.companyId, t.state),
    index('provider_transactions_occurred_idx').on(t.providerId, t.occurredAt),
  ],
);

export type ProviderOperationRow = typeof providerOperations.$inferSelect;
export type ProviderEventRow = typeof providerEvents.$inferSelect;
export type ProviderTransactionRow = typeof providerTransactions.$inferSelect;

// ─── Payments: Bill Manager invoices, one by one ──────────────────────────────────────────────

export type BillInvoiceStatus =
  'requested' | 'sent' | 'failed' | 'part_paid' | 'paid' | 'cancelled';

/**
 * An invoice sent to a customer through M-Pesa Bill Manager, followed to the end: asked for, sent (or refused), paid in part
 * or in full by a payment Safaricom confirmed, acknowledged back to Bill Manager so the customer gets a receipt, or cancelled.
 */
export const billInvoices = pgTable(
  'bill_invoices',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    providerId: uuid('provider_id')
      .notNull()
      .references(() => paymentProviderConfigs.id, { onDelete: 'restrict' }),
    methodId: uuid('method_id')
      .notNull()
      .references(() => paymentMethods.id, { onDelete: 'restrict' }),
    /** Our invoice number: how Bill Manager and we both name it. */
    reference: text('reference').notNull(),
    /** What the customer pays to (the account number on the paybill). */
    accountReference: text('account_reference').notNull(),
    customerId: uuid('customer_id').references(() => customers.id, { onDelete: 'set null' }),
    billedName: text('billed_name').notNull(),
    /** Only the masked number is kept; the invoice was sent with the real one. */
    phoneMasked: text('phone_masked').notNull(),
    invoiceName: text('invoice_name').notNull(),
    period: text('period').notNull(),
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    dueDate: date('due_date', { mode: 'string' }).notNull(),
    status: text('status').$type<BillInvoiceStatus>().notNull().default('requested'),
    failureReason: text('failure_reason'),
    paidAmount: numeric('paid_amount', { precision: 14, scale: 2 }).notNull().default('0'),
    paidAt: timestamp('paid_at', { withTimezone: true }),
    lastTransactionId: uuid('last_transaction_id'),
    sendOperationId: uuid('send_operation_id').references(() => providerOperations.id, {
      onDelete: 'set null',
    }),
    cancelOperationId: uuid('cancel_operation_id').references(() => providerOperations.id, {
      onDelete: 'set null',
    }),
    acknowledgedAt: timestamp('acknowledged_at', { withTimezone: true }),
    ackError: text('ack_error'),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('bill_invoices_ref_uidx').on(t.providerId, t.reference),
    index('bill_invoices_account_idx').on(t.providerId, t.accountReference, t.status),
    index('bill_invoices_status_idx').on(t.companyId, t.status, t.createdAt),
    check('bill_invoices_amount_chk', sql`${t.amount} > 0`),
  ],
);

export type BillInvoiceRow = typeof billInvoices.$inferSelect;

/** Each confirmed payment settles an invoice once: this is the record that it did, and the guard against doing it again. */
export const billInvoicePayments = pgTable(
  'bill_invoice_payments',
  {
    transactionId: uuid('transaction_id')
      .primaryKey()
      .references(() => providerTransactions.id, { onDelete: 'restrict' }),
    invoiceId: uuid('invoice_id')
      .notNull()
      .references(() => billInvoices.id, { onDelete: 'restrict' }),
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('bill_invoice_payments_invoice_idx').on(t.invoiceId)],
);

// ─── Foreign currency: rates, and the revaluation of what is owed ───────────────────────────

/**
 * What one unit of a foreign currency is worth in the books' currency, from a date. A day's rate is set once and then
 * stands for good: sales, receipts and settlements dated on or after it are valued by it.
 */
export const exchangeRates = pgTable(
  'exchange_rates',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    currency: text('currency').notNull(),
    effectiveOn: date('effective_on', { mode: 'string' }).notNull(),
    /** Books' currency per one unit of `currency`. */
    rate: numeric('rate', { precision: 24, scale: 8 }).notNull(),
    source: text('source').notNull().default('manual'),
    note: text('note'),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('exchange_rates_day_uidx').on(t.companyId, t.currency, t.effectiveOn),
    check('exchange_rates_positive_chk', sql`${t.rate} > 0`),
  ],
);

/** A month-end (or any day's) revaluation of foreign balances owed by or to customers. Posted, then undone the next day. */
export const fxRevaluations = pgTable(
  'fx_revaluations',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    asOf: date('as_of', { mode: 'string' }).notNull(),
    /** The rates used, by currency. */
    rates: jsonb('rates').$type<Record<string, string>>().notNull(),
    /** Net gain (positive) or loss (negative) in the books' currency. */
    net: numeric('net', { precision: 20, scale: 4 }).notNull(),
    /** What was posted for each customer posting group, and the register that undid it. */
    groups: jsonb('groups')
      .$type<Record<string, { net: string; register: string; reversal: string | null }>>()
      .notNull(),
    reversedAt: timestamp('reversed_at', { withTimezone: true }),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('fx_revaluations_day_uidx').on(t.companyId, t.asOf)],
);

export type ExchangeRateRow = typeof exchangeRates.$inferSelect;
export type FxRevaluationRow = typeof fxRevaluations.$inferSelect;

// ─── Projects: work for a customer, or for the company itself ───────────────────────────────

export type ProjectStatus = 'draft' | 'open' | 'on_hold' | 'completed' | 'closed' | 'cancelled';
export type ProjectTaskStatus = 'open' | 'completed' | 'cancelled';

/**
 * A piece of work. Draft until someone opens it, then it can wait, be finished, be closed, or be
 * cancelled. Closing and cancelling are the end: the history of how it got there is kept on
 * `project_events`, which is never rewritten.
 */
export const projects = pgTable(
  'projects',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    number: text('number').notNull(),
    name: text('name').notNull(),
    description: text('description'),
    /** Null when the work is for the company itself, not for a customer. */
    customerId: uuid('customer_id').references(() => customers.id, { onDelete: 'restrict' }),
    status: text('status').$type<ProjectStatus>().notNull().default('draft'),
    /** True when this work is meant to be sold. */
    billable: boolean('billable').notNull().default(false),
    currency: text('currency').notNull(),
    budgetAmount: numeric('budget_amount', { precision: 19, scale: 4 }).notNull().default('0'),
    startOn: date('start_on', { mode: 'string' }),
    endOn: date('end_on', { mode: 'string' }),
    version: integer('version').notNull().default(1),
    createdBy: text('created_by').notNull(),
    openedAt: timestamp('opened_at', { withTimezone: true }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    closedAt: timestamp('closed_at', { withTimezone: true }),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    idempotencyKey: text('idempotency_key'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('projects_company_number_uidx').on(t.companyId, t.number),
    uniqueIndex('projects_idem_uidx')
      .on(t.companyId, t.idempotencyKey)
      .where(sql`${t.idempotencyKey} IS NOT NULL`),
    index('projects_list_idx').on(t.companyId, t.createdAt, t.id),
    index('projects_status_idx').on(t.companyId, t.status, t.createdAt),
    index('projects_customer_idx').on(t.companyId, t.customerId, t.createdAt),
    check('projects_name_chk', sql`char_length(btrim(${t.name})) BETWEEN 1 AND 120`),
    check(
      'projects_description_chk',
      sql`${t.description} IS NULL OR char_length(${t.description}) <= 2000`,
    ),
    check('projects_currency_chk', sql`char_length(${t.currency}) = 3`),
    check('projects_budget_chk', sql`${t.budgetAmount} >= 0`),
    check(
      'projects_dates_chk',
      sql`${t.endOn} IS NULL OR ${t.startOn} IS NULL OR ${t.endOn} >= ${t.startOn}`,
    ),
    check('projects_version_chk', sql`${t.version} >= 1`),
  ],
);

/** A step of a project. Its code is unique on that project. */
export const projectTasks = pgTable(
  'project_tasks',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    code: text('code').notNull(),
    name: text('name').notNull(),
    description: text('description'),
    status: text('status').$type<ProjectTaskStatus>().notNull().default('open'),
    budgetAmount: numeric('budget_amount', { precision: 19, scale: 4 }).notNull().default('0'),
    sortOrder: integer('sort_order').notNull(),
    version: integer('version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('project_tasks_project_code_uidx').on(t.projectId, t.code),
    index('project_tasks_order_idx').on(t.projectId, t.sortOrder, t.id),
    check('project_tasks_code_chk', sql`${t.code} ~ '^[A-Z0-9][A-Z0-9-]{0,19}$'`),
    check('project_tasks_name_chk', sql`char_length(btrim(${t.name})) BETWEEN 1 AND 120`),
    check(
      'project_tasks_description_chk',
      sql`${t.description} IS NULL OR char_length(${t.description}) <= 2000`,
    ),
    check('project_tasks_budget_chk', sql`${t.budgetAmount} >= 0`),
    check('project_tasks_version_chk', sql`${t.version} >= 1`),
  ],
);

/** Every step of a project's life: who, what, from where. Append-only. */
export const projectEvents = pgTable(
  'project_events',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    event: text('event').notNull(),
    fromStatus: text('from_status'),
    toStatus: text('to_status'),
    data: jsonb('data').$type<Record<string, unknown>>().notNull().default({}),
    actorType: text('actor_type').notNull(),
    actorId: text('actor_id'),
    origin: jsonb('origin').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('project_events_project_idx').on(t.projectId, t.id)],
);

export type ProjectRow = typeof projects.$inferSelect;
export type ProjectTaskRow = typeof projectTasks.$inferSelect;
export type ProjectEventRow = typeof projectEvents.$inferSelect;

// ── Vendor management and accounts payable (F-7, docs/architecture/vendor-management-module.md) ──

export type VendorStatus =
  | 'registered'
  | 'profile_in_progress'
  | 'profile_submitted'
  | 'under_review'
  | 'revision_requested'
  | 'active'
  | 'rejected'
  | 'suspended'
  | 'archived';
export type VendorBlock = 'none' | 'payment' | 'all';
export type VendorPortalRole = 'owner' | 'finance' | 'sales' | 'readonly';
export type VendorInvitationStatus = 'pending' | 'accepted' | 'revoked' | 'expired';
export type VendorInvitationDeliveryStatus = 'pending' | 'sent' | 'failed';

/** Which accounts a vendor's payables, advances, discounts, tolerance, exchange differences and withholding post to. */
export const vendorPostingGroups = pgTable(
  'vendor_posting_groups',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    code: text('code').notNull(),
    name: text('name').notNull(),
    payablesAccountId: uuid('payables_account_id').references(() => glAccounts.id, {
      onDelete: 'restrict',
    }),
    prepaymentsAccountId: uuid('prepayments_account_id').references(() => glAccounts.id, {
      onDelete: 'restrict',
    }),
    paymentDiscountAccountId: uuid('payment_discount_account_id').references(() => glAccounts.id, {
      onDelete: 'restrict',
    }),
    paymentToleranceAccountId: uuid('payment_tolerance_account_id').references(
      () => glAccounts.id,
      { onDelete: 'restrict' },
    ),
    fxGainAccountId: uuid('fx_gain_account_id').references(() => glAccounts.id, {
      onDelete: 'restrict',
    }),
    fxLossAccountId: uuid('fx_loss_account_id').references(() => glAccounts.id, {
      onDelete: 'restrict',
    }),
    withholdingPayableAccountId: uuid('withholding_payable_account_id').references(
      () => glAccounts.id,
      { onDelete: 'restrict' },
    ),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('vendor_posting_groups_company_code_uidx').on(t.companyId, t.code),
    check('vendor_posting_groups_code_chk', sql`${t.code} ~ '^[A-Z0-9][A-Z0-9._-]{0,19}$'`),
  ],
);

/** A business we buy from. The number is given when the vendor is approved, not when it registers. */
export const vendors = pgTable(
  'vendors',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    number: text('number'),
    status: text('status').$type<VendorStatus>().notNull().default('registered'),
    /** BC's Blocked field: payments refused, or every new document refused. */
    block: text('block').$type<VendorBlock>().notNull().default('none'),
    vendorType: text('vendor_type').notNull().default('company'),
    legalName: text('legal_name').notNull(),
    tradingName: text('trading_name'),
    taxId: text('tax_id'),
    vatNo: text('vat_no'),
    registrationNo: text('registration_no'),
    country: text('country'),
    email: text('email').notNull(),
    phone: text('phone'),
    /** The same business as a customer, when it is both. */
    customerId: uuid('customer_id').references(() => customers.id, { onDelete: 'set null' }),
    postingGroupId: uuid('posting_group_id').references(() => vendorPostingGroups.id, {
      onDelete: 'restrict',
    }),
    paymentTermDays: integer('payment_term_days').notNull().default(30),
    currency: text('currency'),
    /** May be invoiced without a purchase order (an approved expense vendor). */
    approvedExpenseVendor: boolean('approved_expense_vendor').notNull().default(false),
    createdByStaff: boolean('created_by_staff').notNull().default(false),
    notes: text('notes'),
    // The profile the vendor fills in itself (portal, V-1).
    yearEstablished: integer('year_established'),
    website: text('website'),
    description: text('description'),
    physicalStreet: text('physical_street'),
    physicalCity: text('physical_city'),
    physicalCounty: text('physical_county'),
    physicalPostalCode: text('physical_postal_code'),
    /** What the vendor typed when its county, town or city, or postal code, is not on the company's places lists; the list column is then left empty. */
    physicalCountyOther: text('physical_county_other'),
    physicalCityOther: text('physical_city_other'),
    physicalTown: text('physical_town'),
    physicalTownOther: text('physical_town_other'),
    physicalPostalCodeOther: text('physical_postal_code_other'),
    postalAddress: text('postal_address'),
    registrationDate: date('registration_date', { mode: 'string' }),
    employeeCount: integer('employee_count'),
    turnoverBand: text('turnover_band'),
    /** The payment terms the vendor asks for (ours are `paymentTermDays`). */
    offeredPaymentTermDays: integer('offered_payment_term_days'),
    mobileMoneyNumber: text('mobile_money_number'),
    taxExempt: boolean('tax_exempt').notNull().default(false),
    /** Tax withheld from what is paid to this vendor (a code with a rate and a base); empty when none is. */
    withholdingCodeId: uuid('withholding_code_id').references(
      (): AnyPgColumn => withholdingCodes.id,
      { onDelete: 'restrict' },
    ),
    /** Early-payment discount the vendor allows: this percent when paid within this many days of the invoice date. */
    earlyDiscountPercent: numeric('early_discount_percent', { precision: 5, scale: 2 })
      .notNull()
      .default('0'),
    earlyDiscountDays: integer('early_discount_days').notNull().default(0),
    submittedAt: timestamp('submitted_at', { withTimezone: true }),
    reviewerId: text('reviewer_id'),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('vendors_company_number_uidx')
      .on(t.companyId, t.number)
      .where(sql`${t.number} IS NOT NULL`),
    uniqueIndex('vendors_company_tax_id_uidx')
      .on(t.companyId, sql`lower(${t.taxId})`)
      .where(sql`${t.taxId} IS NOT NULL AND ${t.status} <> 'archived'`),
    index('vendors_company_status_idx').on(t.companyId, t.status, t.createdAt),
    index('vendors_company_email_idx').on(t.companyId, sql`lower(${t.email})`),
    check(
      'vendors_status_chk',
      sql`${t.status} IN ('registered','profile_in_progress','profile_submitted','under_review','revision_requested','active','rejected','suspended','archived')`,
    ),
    check('vendors_block_chk', sql`${t.block} IN ('none','payment','all')`),
    check('vendors_legal_name_chk', sql`char_length(btrim(${t.legalName})) BETWEEN 1 AND 200`),
    // A vendor in good standing always has a number.
    check('vendors_active_numbered_chk', sql`${t.status} <> 'active' OR ${t.number} IS NOT NULL`),
    check('vendors_term_chk', sql`${t.paymentTermDays} BETWEEN 0 AND 365`),
  ],
);

/** The people who can sign in to the vendor portal for one vendor business. */
export const vendorUsers = pgTable(
  'vendor_users',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    vendorId: uuid('vendor_id')
      .notNull()
      .references(() => vendors.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    portalRole: text('portal_role').$type<VendorPortalRole>().notNull().default('owner'),
    status: text('status').notNull().default('active'),
    invitedBy: text('invited_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // One portal login belongs to one vendor business.
    uniqueIndex('vendor_users_user_uidx').on(t.userId),
    index('vendor_users_vendor_idx').on(t.vendorId),
    uniqueIndex('vendor_users_one_owner_uidx')
      .on(t.vendorId)
      .where(sql`${t.portalRole} = 'owner' AND ${t.status} = 'active'`),
    check('vendor_users_role_chk', sql`${t.portalRole} IN ('owner','finance','sales','readonly')`),
    check('vendor_users_status_chk', sql`${t.status} IN ('active','removed')`),
  ],
);

/** Invitations are durable records independent of login rows; access exists only after the invitee accepts. */
export const vendorInvitations = pgTable(
  'vendor_invitations',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id').notNull().references(() => companySettings.id, { onDelete: 'cascade' }),
    vendorId: uuid('vendor_id').notNull().references(() => vendors.id, { onDelete: 'restrict' }),
    email: text('email').notNull(),
    inviteeName: text('invitee_name').notNull(),
    portalRole: text('portal_role').$type<VendorPortalRole>().notNull(),
    tokenHash: text('token_hash').notNull(),
    status: text('status').$type<VendorInvitationStatus>().notNull().default('pending'),
    deliveryStatus: text('delivery_status').$type<VendorInvitationDeliveryStatus>().notNull().default('pending'),
    deliveryError: text('delivery_error'),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdBy: text('created_by').notNull(),
    acceptedBy: uuid('accepted_by').references(() => users.id, { onDelete: 'restrict' }),
    acceptedAt: timestamp('accepted_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('vendor_invitations_token_uidx').on(t.tokenHash),
    uniqueIndex('vendor_invitations_pending_email_uidx')
      .on(t.vendorId, sql`lower(${t.email})`)
      .where(sql`${t.status} = 'pending'`),
    uniqueIndex('vendor_invitations_pending_owner_uidx')
      .on(t.vendorId)
      .where(sql`${t.status} = 'pending' AND ${t.portalRole} = 'owner'`),
    index('vendor_invitations_company_status_idx').on(t.companyId, t.status, t.createdAt),
    index('vendor_invitations_vendor_idx').on(t.vendorId, t.status, t.createdAt),
    check('vendor_invitations_email_chk', sql`${t.email} = lower(btrim(${t.email}))`),
    check('vendor_invitations_role_chk', sql`${t.portalRole} IN ('owner','finance','sales','readonly')`),
    check('vendor_invitations_status_chk', sql`${t.status} IN ('pending','accepted','revoked','expired')`),
    check('vendor_invitations_delivery_chk', sql`${t.deliveryStatus} IN ('pending','sent','failed')`),
    check('vendor_invitations_state_chk', sql`(${t.status} = 'accepted') = (${t.acceptedAt} IS NOT NULL) AND (${t.status} = 'accepted') = (${t.acceptedBy} IS NOT NULL)`),
  ],
);

export type VendorInvitationRow = typeof vendorInvitations.$inferSelect;

/** Every step of a vendor's life: who, what, why, from where. Append-only. */
export const vendorEvents = pgTable(
  'vendor_events',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    vendorId: uuid('vendor_id')
      .notNull()
      .references(() => vendors.id, { onDelete: 'cascade' }),
    event: text('event').notNull(),
    fromStatus: text('from_status'),
    toStatus: text('to_status'),
    reasonCode: text('reason_code'),
    reasonText: text('reason_text'),
    data: jsonb('data').$type<Record<string, unknown>>().notNull().default({}),
    actorType: text('actor_type').notNull(),
    actorId: text('actor_id'),
    origin: jsonb('origin').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('vendor_events_vendor_idx').on(t.vendorId, t.id)],
);

/** A rejected vendor's request to have its application looked at again, and what the buyer decided. One may be open per vendor. */
export const vendorReviewRequests = pgTable(
  'vendor_review_requests',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    vendorId: uuid('vendor_id')
      .notNull()
      .references(() => vendors.id, { onDelete: 'restrict' }),
    message: text('message').notNull(),
    /** open until the buyer decides, then reopened (the vendor may edit and send again) or upheld (the rejection stands). */
    status: text('status').$type<'open' | 'reopened' | 'upheld'>().notNull().default('open'),
    requestedBy: text('requested_by').notNull(),
    requestedAt: timestamp('requested_at', { withTimezone: true }).notNull().defaultNow(),
    decidedBy: text('decided_by'),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    decisionNote: text('decision_note'),
  },
  (t) => [
    index('vendor_review_requests_vendor_idx').on(t.vendorId, t.requestedAt),
    uniqueIndex('vendor_review_requests_one_open_uidx').on(t.vendorId).where(sql`${t.status} = 'open'`),
    check('vendor_review_requests_text_chk', sql`char_length(${t.message}) BETWEEN 10 AND 2000 AND (${t.decisionNote} IS NULL OR char_length(${t.decisionNote}) <= 1000)`),
    check('vendor_review_requests_decision_chk', sql`(${t.status} = 'open') = (${t.decidedAt} IS NULL)`),
  ],
);

/** The evidence a vendor attached to a request for a second look. */
export const vendorReviewRequestFiles = pgTable(
  'vendor_review_request_files',
  {
    requestId: uuid('request_id')
      .notNull()
      .references(() => vendorReviewRequests.id, { onDelete: 'restrict' }),
    fileId: uuid('file_id')
      .notNull()
      .references(() => vendorFiles.id, { onDelete: 'restrict' }),
  },
  (t) => [primaryKey({ columns: [t.requestId, t.fileId] })],
);

export type VendorLedgerDocumentType = 'invoice' | 'credit_memo' | 'payment' | 'advance' | 'refund';

/**
 * What the company owes each vendor, one row per posted document. Amounts are positive when the
 * company owes the vendor (invoices, advances' counterpart) and negative for payments and credits,
 * the same convention as the customer ledger turned round, so "remaining" is what is still open.
 */
export const vendorLedgerEntries = pgTable(
  'vendor_ledger_entries',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    vendorId: uuid('vendor_id')
      .notNull()
      .references(() => vendors.id, { onDelete: 'restrict' }),
    documentType: text('document_type').$type<VendorLedgerDocumentType>().notNull(),
    documentNo: text('document_no').notNull(),
    /** The vendor's own number for it (their invoice number). */
    externalDocumentNo: text('external_document_no'),
    description: text('description'),
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    remainingAmount: numeric('remaining_amount', { precision: 14, scale: 2 }).notNull(),
    currency: text('currency').notNull(),
    /** Base currency per one unit of `currency` when it was booked (1 in the books' own currency). Fixed for the life of the entry. */
    rate: numeric('rate', { precision: 24, scale: 8 }).notNull().default('1'),
    postingDate: date('posting_date', { mode: 'string' }).notNull(),
    documentDate: date('document_date', { mode: 'string' }),
    dueDate: date('due_date', { mode: 'string' }),
    /** The document behind it (posted purchase invoice, payment voucher). */
    documentId: uuid('document_id'),
    registerId: uuid('register_id'),
    idempotencyKey: text('idempotency_key'),
    createdBy: text('created_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('vendor_ledger_vendor_idx').on(t.vendorId, t.postingDate),
    index('vendor_ledger_document_idx').on(t.documentId),
    index('vendor_ledger_open_due_idx')
      .on(t.dueDate)
      .where(sql`${t.remainingAmount} <> 0`),
    uniqueIndex('vendor_ledger_idem_uidx')
      .on(t.companyId, t.idempotencyKey)
      .where(sql`${t.idempotencyKey} IS NOT NULL`),
    // The same vendor invoice number cannot be booked twice for one vendor.
    uniqueIndex('vendor_ledger_external_no_uidx')
      .on(t.vendorId, sql`lower(btrim(${t.externalDocumentNo}))`)
      .where(sql`${t.externalDocumentNo} IS NOT NULL AND ${t.documentType} = 'invoice'`),
    check(
      'vendor_ledger_type_chk',
      sql`${t.documentType} IN ('invoice','credit_memo','payment','advance','refund')`,
    ),
  ],
);

export type VendorDetailedEntryType =
  | 'initial'
  | 'application'
  | 'unapplication'
  | 'reversal'
  | 'write_off'
  | 'payment_discount'
  | 'payment_tolerance'
  | 'fx_gain'
  | 'fx_loss'
  | 'advance_application';

/** Every change to what is open on a vendor ledger entry. Append-only; the sum per entry is what is open. */
export const vendorDetailedEntries = pgTable(
  'vendor_detailed_entries',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    vendorId: uuid('vendor_id')
      .notNull()
      .references(() => vendors.id, { onDelete: 'restrict' }),
    ledgerEntryId: uuid('ledger_entry_id')
      .notNull()
      .references(() => vendorLedgerEntries.id, { onDelete: 'restrict' }),
    entryType: text('entry_type').$type<VendorDetailedEntryType>().notNull(),
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    appliedToEntryId: uuid('applied_to_entry_id'),
    applicationId: uuid('application_id'),
    unappliesApplicationId: uuid('unapplies_application_id'),
    postingDate: date('posting_date', { mode: 'string' }).notNull(),
    registerId: uuid('register_id'),
    reasonCode: text('reason_code'),
    reasonText: text('reason_text'),
    createdBy: text('created_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('vendor_detailed_entry_idx').on(t.ledgerEntryId),
    index('vendor_detailed_vendor_idx').on(t.vendorId, t.id),
    index('vendor_detailed_application_idx').on(t.applicationId),
    uniqueIndex('vendor_detailed_unapply_once_uidx')
      .on(t.unappliesApplicationId, t.ledgerEntryId, t.appliedToEntryId)
      .where(sql`${t.unappliesApplicationId} IS NOT NULL`),
  ],
);

export type VendorRow = typeof vendors.$inferSelect;
export type VendorUserRow = typeof vendorUsers.$inferSelect;
export type VendorLedgerEntryRow = typeof vendorLedgerEntries.$inferSelect;

export type VendorSection = 'profile' | 'business' | 'financial' | 'contacts' | 'attachments';
export type VendorContactRole = 'management' | 'sales' | 'finance' | 'technical';
export type VendorDocumentStatus = 'submitted' | 'valid' | 'invalid' | 'expired' | 'replaced';
export type VendorBankStatus = 'draft' | 'active' | 'pending_change' | 'retired';
export type VendorDecision = 'pending' | 'approved' | 'revision_requested' | 'rejected';

export const vendorContacts = pgTable(
  'vendor_contacts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    vendorId: uuid('vendor_id')
      .notNull()
      .references(() => vendors.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    role: text('role').$type<VendorContactRole>().notNull(),
    email: text('email').notNull(),
    phone: text('phone').notNull(),
    isPrimary: boolean('is_primary').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('vendor_contacts_vendor_idx').on(t.vendorId),
    uniqueIndex('vendor_contacts_one_primary_uidx')
      .on(t.vendorId)
      .where(sql`${t.isPrimary}`),
    check(
      'vendor_contacts_role_chk',
      sql`${t.role} IN ('management','sales','finance','technical')`,
    ),
  ],
);

/** Owners and directors. The ID number is sealed: it is shown only to the person who must verify it. */
export const vendorDirectors = pgTable(
  'vendor_directors',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    vendorId: uuid('vendor_id')
      .notNull()
      .references(() => vendors.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    idType: text('id_type').notNull(),
    idNumberSealed: jsonb('id_number_sealed').$type<EncryptedCredentialsBlob>().notNull(),
    idLast4: text('id_last4').notNull(),
    sharePercent: numeric('share_percent', { precision: 5, scale: 2 }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('vendor_directors_vendor_idx').on(t.vendorId),
    check(
      'vendor_directors_share_chk',
      sql`${t.sharePercent} IS NULL OR ${t.sharePercent} BETWEEN 0 AND 100`,
    ),
  ],
);

export const vendorReferences = pgTable(
  'vendor_references',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    vendorId: uuid('vendor_id')
      .notNull()
      .references(() => vendors.id, { onDelete: 'cascade' }),
    clientName: text('client_name').notNull(),
    workDescription: text('work_description'),
    valueAmount: numeric('value_amount', { precision: 14, scale: 2 }),
    contactName: text('contact_name'),
    contactPhone: text('contact_phone'),
    year: integer('year'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('vendor_references_vendor_idx').on(t.vendorId)],
);

/**
 * Where a vendor is paid. The number is sealed and shown masked; its hash finds the same account on two vendors. A bank
 * account is never edited: a change is a new row (`pending_change`) that replaces the old one only when approved.
 */
export const vendorBankAccounts = pgTable(
  'vendor_bank_accounts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    vendorId: uuid('vendor_id')
      .notNull()
      .references(() => vendors.id, { onDelete: 'cascade' }),
    /** What the money is sent to: a bank account, or an M-Pesa phone, paybill or till. For the last three the sealed number is that phone or shortcode. */
    kind: text('kind')
      .$type<'bank' | 'mpesa_phone' | 'mpesa_paybill' | 'mpesa_till'>()
      .notNull()
      .default('bank'),
    /** The account number a paybill or till payment quotes (what the vendor recognises it by). */
    reference: text('reference'),
    bankName: text('bank_name').notNull(),
    branch: text('branch').notNull(),
    accountName: text('account_name').notNull(),
    accountSealed: jsonb('account_sealed').$type<EncryptedCredentialsBlob>().notNull(),
    accountLast4: text('account_last4').notNull(),
    accountHash: text('account_hash').notNull(),
    swift: text('swift'),
    /** The bank's own code (the clearing or sort code), shown beside the SWIFT code. */
    bankCode: text('bank_code'),
    status: text('status').$type<VendorBankStatus>().notNull().default('draft'),
    createdBy: text('created_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    // A change to an approved vendor's bank details (design doc §17.2): proposed by the vendor, a call-back by one person,
    // approval by a different one, then a cool-off before the account is used.
    /** The account this one takes the place of when it goes live; empty when it is an additional account. */
    replacesId: uuid('replaces_id').references((): AnyPgColumn => vendorBankAccounts.id, {
      onDelete: 'set null',
    }),
    proposedBy: text('proposed_by'),
    /** The bank letter the vendor gave as evidence for this change. */
    evidenceDocumentId: uuid('evidence_document_id').references(
      (): AnyPgColumn => vendorDocuments.id,
      { onDelete: 'set null' },
    ),
    callbackBy: text('callback_by'),
    callbackAt: timestamp('callback_at', { withTimezone: true }),
    callbackNote: text('callback_note'),
    approvedBy: text('approved_by'),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    /** When the account may be used: approval plus the cool-off. */
    effectiveFrom: timestamp('effective_from', { withTimezone: true }),
    decisionNote: text('decision_note'),
  },
  (t) => [
    index('vendor_bank_vendor_idx').on(t.vendorId),
    index('vendor_bank_hash_idx').on(t.accountHash),
    uniqueIndex('vendor_bank_one_pending_uidx')
      .on(t.vendorId)
      .where(sql`${t.status} = 'pending_change'`),
    index('vendor_bank_pending_idx')
      .on(t.effectiveFrom)
      .where(sql`${t.status} = 'pending_change'`),
    check(
      'vendor_bank_kind_chk',
      sql`${t.kind} IN ('bank','mpesa_phone','mpesa_paybill','mpesa_till')`,
    ),
    check(
      'vendor_bank_status_chk',
      sql`${t.status} IN ('draft','active','pending_change','retired')`,
    ),
  ],
);

export const vendorDocumentTypes = pgTable(
  'vendor_document_types',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    code: text('code').notNull(),
    name: text('name').notNull(),
    /** Every vendor must hold a valid one before it can be approved. */
    requiredForAll: boolean('required_for_all').notNull().default(false),
    needsExpiry: boolean('needs_expiry').notNull().default(false),
    /** Days before expiry on which the vendor and the buyer are reminded. */
    reminderDays: jsonb('reminder_days').$type<number[]>().notNull().default([30, 7, 0]),
    /** An expired one suspends what it supports (qualifications, V-2) until replaced. */
    blocking: boolean('blocking').notNull().default(false),
    sortOrder: integer('sort_order').notNull().default(0),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('vendor_document_types_company_code_uidx').on(t.companyId, t.code),
    check('vendor_document_types_code_chk', sql`${t.code} ~ '^[A-Z0-9][A-Z0-9._-]{0,29}$'`),
  ],
);

/** What a vendor uploads, kept in the database behind our own authorised routes: never a public link. */
export const vendorFiles = pgTable(
  'vendor_files',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    vendorId: uuid('vendor_id')
      .notNull()
      .references(() => vendors.id, { onDelete: 'restrict' }),
    fileName: text('file_name').notNull(),
    mime: text('mime').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    sha256: text('sha256').notNull(),
    data: bytea('data').notNull(),
    createdBy: text('created_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('vendor_files_vendor_idx').on(t.vendorId),
    check(
      'vendor_files_mime_chk',
      sql`${t.mime} IN ('application/pdf','image/jpeg','image/png','image/webp')`,
    ),
    check('vendor_files_size_chk', sql`${t.sizeBytes} BETWEEN 1 AND 26214400`),
  ],
);

export const vendorDocuments = pgTable(
  'vendor_documents',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    vendorId: uuid('vendor_id')
      .notNull()
      .references(() => vendors.id, { onDelete: 'cascade' }),
    documentTypeId: uuid('document_type_id')
      .notNull()
      .references(() => vendorDocumentTypes.id, { onDelete: 'restrict' }),
    fileId: uuid('file_id')
      .notNull()
      .references(() => vendorFiles.id, { onDelete: 'restrict' }),
    issuedOn: date('issued_on', { mode: 'string' }),
    expiresOn: date('expires_on', { mode: 'string' }),
    status: text('status').$type<VendorDocumentStatus>().notNull().default('submitted'),
    /** The reminder threshold (days before expiry) last mailed for this document, so each is sent once. */
    lastReminderDay: integer('last_reminder_day'),
    verifiedBy: text('verified_by'),
    verifiedAt: timestamp('verified_at', { withTimezone: true }),
    note: text('note'),
    createdBy: text('created_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('vendor_documents_vendor_idx').on(t.vendorId, t.documentTypeId),
    index('vendor_documents_expiry_idx')
      .on(t.expiresOn)
      .where(sql`${t.status} IN ('submitted','valid')`),
    check(
      'vendor_documents_status_chk',
      sql`${t.status} IN ('submitted','valid','invalid','expired','replaced')`,
    ),
  ],
);

/** One row each time a vendor submits its profile: a frozen copy, and what the reviewer decided about it. */
export const vendorProfileVersions = pgTable(
  'vendor_profile_versions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    vendorId: uuid('vendor_id')
      .notNull()
      .references(() => vendors.id, { onDelete: 'cascade' }),
    version: integer('version').notNull(),
    snapshot: jsonb('snapshot').$type<Record<string, unknown>>().notNull(),
    submittedAt: timestamp('submitted_at', { withTimezone: true }).notNull().defaultNow(),
    submittedBy: text('submitted_by'),
    decision: text('decision').$type<VendorDecision>().notNull().default('pending'),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    decidedBy: text('decided_by'),
    reasonCode: text('reason_code'),
    comment: text('comment'),
    /** For a revision request: what to fix, section by section. */
    sectionNotes: jsonb('section_notes')
      .$type<Partial<Record<VendorSection, string>>>()
      .notNull()
      .default({}),
  },
  (t) => [
    uniqueIndex('vendor_profile_versions_uidx').on(t.vendorId, t.version),
    check(
      'vendor_profile_versions_decision_chk',
      sql`${t.decision} IN ('pending','approved','revision_requested','rejected')`,
    ),
  ],
);

export type VendorContactRow = typeof vendorContacts.$inferSelect;
export type VendorDirectorRow = typeof vendorDirectors.$inferSelect;
export type VendorBankAccountRow = typeof vendorBankAccounts.$inferSelect;
export type VendorDocumentRow = typeof vendorDocuments.$inferSelect;
export type VendorDocumentTypeRow = typeof vendorDocumentTypes.$inferSelect;
export type VendorProfileVersionRow = typeof vendorProfileVersions.$inferSelect;

// ── Prequalification (V-2, docs/architecture/vendor-management-module.md §7) ──

export type CategoryStatus = 'draft' | 'open' | 'closed' | 'archived';
export type QuestionKind = 'yes_no' | 'number' | 'text' | 'choice';
export type PrequalStatus =
  | 'draft'
  | 'submitted'
  | 'in_review'
  | 'revision_requested'
  | 'approved'
  | 'rejected'
  | 'withdrawn'
  | 'expired'
  | 'suspended'
  | 'revoked';

/** What a vendor can be qualified for. A tree; its questions and required documents are fixed once it leaves draft. */
export const procurementCategories = pgTable(
  'procurement_categories',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    parentId: uuid('parent_id').references((): AnyPgColumn => procurementCategories.id, {
      onDelete: 'restrict',
    }),
    code: text('code').notNull(),
    name: text('name').notNull(),
    description: text('description'),
    status: text('status').$type<CategoryStatus>().notNull().default('draft'),
    /** Months a qualification lasts. */
    validityMonths: integer('validity_months').notNull().default(24),
    windowFrom: date('window_from', { mode: 'string' }),
    windowTo: date('window_to', { mode: 'string' }),
    /** The score (percent of the highest possible) needed to pass; empty means pass or fail by the evaluator's decision only. */
    passMarkPercent: numeric('pass_mark_percent', { precision: 5, scale: 2 }),
    /** The person who decides cannot be one who scored. */
    fourEyes: boolean('four_eyes').notNull().default(true),
    // What the vendor may see of an evaluation (the decision and its reason are always shown).
    showTotalScore: boolean('show_total_score').notNull().default(false),
    showPassMark: boolean('show_pass_mark').notNull().default(false),
    showQuestionScores: boolean('show_question_scores').notNull().default(false),
    showEvaluatorComments: boolean('show_evaluator_comments').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('procurement_categories_company_code_uidx').on(t.companyId, t.code),
    index('procurement_categories_parent_idx').on(t.parentId),
    check('procurement_categories_code_chk', sql`${t.code} ~ '^[A-Z0-9][A-Z0-9._-]{0,29}$'`),
    check(
      'procurement_categories_status_chk',
      sql`${t.status} IN ('draft','open','closed','archived')`,
    ),
    check('procurement_categories_validity_chk', sql`${t.validityMonths} BETWEEN 1 AND 120`),
    check(
      'procurement_categories_pass_chk',
      sql`${t.passMarkPercent} IS NULL OR ${t.passMarkPercent} BETWEEN 0 AND 100`,
    ),
  ],
);

export const categoryDocuments = pgTable(
  'category_documents',
  {
    categoryId: uuid('category_id')
      .notNull()
      .references(() => procurementCategories.id, { onDelete: 'cascade' }),
    documentTypeId: uuid('document_type_id')
      .notNull()
      .references(() => vendorDocumentTypes.id, { onDelete: 'restrict' }),
  },
  (t) => [primaryKey({ columns: [t.categoryId, t.documentTypeId] })],
);

export const categoryQuestions = pgTable(
  'category_questions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    categoryId: uuid('category_id')
      .notNull()
      .references(() => procurementCategories.id, { onDelete: 'cascade' }),
    position: integer('position').notNull().default(0),
    prompt: text('prompt').notNull(),
    kind: text('kind').$type<QuestionKind>().notNull(),
    choices: jsonb('choices').$type<string[]>().notNull().default([]),
    /** The most an evaluator can give this question; 0 means it is asked but not scored. */
    weight: integer('weight').notNull().default(0),
    required: boolean('required').notNull().default(true),
  },
  (t) => [
    index('category_questions_category_idx').on(t.categoryId, t.position),
    check('category_questions_kind_chk', sql`${t.kind} IN ('yes_no','number','text','choice')`),
    check('category_questions_weight_chk', sql`${t.weight} BETWEEN 0 AND 100`),
  ],
);

/** One vendor's application for one category (a renewal is a new row pointing at the old). */
export const prequalEntries = pgTable(
  'prequal_entries',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    vendorId: uuid('vendor_id')
      .notNull()
      .references(() => vendors.id, { onDelete: 'restrict' }),
    categoryId: uuid('category_id')
      .notNull()
      .references(() => procurementCategories.id, { onDelete: 'restrict' }),
    status: text('status').$type<PrequalStatus>().notNull().default('draft'),
    previousEntryId: uuid('previous_entry_id').references((): AnyPgColumn => prequalEntries.id, {
      onDelete: 'set null',
    }),
    submittedAt: timestamp('submitted_at', { withTimezone: true }),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    decidedBy: text('decided_by'),
    reasonCode: text('reason_code'),
    decisionComment: text('decision_comment'),
    revisionDue: date('revision_due', { mode: 'string' }),
    validFrom: date('valid_from', { mode: 'string' }),
    validUntil: date('valid_until', { mode: 'string' }),
    /** A condition on what the vendor may be given: the largest order value, and a note. */
    maxOrderValue: numeric('max_order_value', { precision: 14, scale: 2 }),
    conditionsNote: text('conditions_note'),
    /** Filled in at the decision, from the scores. */
    totalScore: numeric('total_score', { precision: 7, scale: 2 }),
    maxScore: numeric('max_score', { precision: 7, scale: 2 }),
    /** Why a suspension is in force: a staff decision or an expired document. */
    suspendedBecause: text('suspended_because'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // One live application or qualification per vendor and category.
    uniqueIndex('prequal_entries_live_uidx')
      .on(t.vendorId, t.categoryId)
      .where(
        sql`${t.status} IN ('draft','submitted','in_review','revision_requested','approved','suspended')`,
      ),
    index('prequal_entries_category_idx').on(t.categoryId, t.status),
    index('prequal_entries_queue_idx').on(t.companyId, t.status, t.submittedAt),
    index('prequal_entries_valid_idx')
      .on(t.validUntil)
      .where(sql`${t.status} IN ('approved','suspended')`),
    check(
      'prequal_entries_status_chk',
      sql`${t.status} IN ('draft','submitted','in_review','revision_requested','approved','rejected','withdrawn','expired','suspended','revoked')`,
    ),
  ],
);

export const prequalAnswers = pgTable(
  'prequal_answers',
  {
    entryId: uuid('entry_id')
      .notNull()
      .references(() => prequalEntries.id, { onDelete: 'cascade' }),
    questionId: uuid('question_id')
      .notNull()
      .references(() => categoryQuestions.id, { onDelete: 'restrict' }),
    value: text('value').notNull(),
  },
  (t) => [primaryKey({ columns: [t.entryId, t.questionId] })],
);

/**
 * The people named for a category: who may evaluate its applications and who may decide them. A category with nobody named in a role
 * lets anyone holding the permission do that job; with people named, only they may, and each must also hold the permission.
 */
export const prequalCategoryPeople = pgTable(
  'prequal_category_people',
  {
    categoryId: uuid('category_id')
      .notNull()
      .references(() => procurementCategories.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: text('role').$type<'evaluator' | 'approver'>().notNull(),
    addedBy: text('added_by'),
    addedAt: timestamp('added_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.categoryId, t.userId, t.role] }),
    index('prequal_category_people_role_idx').on(t.categoryId, t.role),
    check('prequal_category_people_role_chk', sql`${t.role} IN ('evaluator', 'approver')`),
  ],
);

export const prequalEvaluators = pgTable(
  'prequal_evaluators',
  {
    entryId: uuid('entry_id')
      .notNull()
      .references(() => prequalEntries.id, { onDelete: 'cascade' }),
    userId: text('user_id').notNull(),
    assignedAt: timestamp('assigned_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.entryId, t.userId] })],
);

export const prequalScores = pgTable(
  'prequal_scores',
  {
    entryId: uuid('entry_id')
      .notNull()
      .references(() => prequalEntries.id, { onDelete: 'cascade' }),
    evaluatorId: text('evaluator_id').notNull(),
    questionId: uuid('question_id')
      .notNull()
      .references(() => categoryQuestions.id, { onDelete: 'restrict' }),
    score: integer('score').notNull(),
    comment: text('comment'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.entryId, t.evaluatorId, t.questionId] }),
    check('prequal_scores_score_chk', sql`${t.score} >= 0`),
  ],
);

export type ProcurementCategoryRow = typeof procurementCategories.$inferSelect;
export type CategoryQuestionRow = typeof categoryQuestions.$inferSelect;
export type PrequalEntryRow = typeof prequalEntries.$inferSelect;

// ── Requests for quotation (V-3, docs/architecture/vendor-management-module.md §8) ──

export type RfqStatus = 'draft' | 'issued' | 'closed' | 'awarded' | 'cancelled';
export type RfqQuoteStatus = 'draft' | 'submitted' | 'withdrawn';
export type RfqDecision = 'pending' | 'accepted' | 'rejected' | 'revision_requested';

/** One request sent to several qualified vendors, answered in confidence, compared, then awarded. */
export const rfqs = pgTable(
  'rfqs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    number: text('number'),
    status: text('status').$type<RfqStatus>().notNull().default('draft'),
    title: text('title').notNull(),
    categoryId: uuid('category_id')
      .notNull()
      .references(() => procurementCategories.id, { onDelete: 'restrict' }),
    description: text('description'),
    terms: text('terms'),
    branchId: uuid('branch_id').references(() => branches.id, { onDelete: 'set null' }),
    requiredBy: date('required_by', { mode: 'string' }),
    deadline: timestamp('deadline', { withTimezone: true }).notNull(),
    /** Days a quote must hold. */
    validityDays: integer('validity_days').notNull().default(30),
    currency: text('currency').notNull(),
    /** Staff cannot read quotes before `opensAt` when sealed. */
    sealed: boolean('sealed').notNull().default(true),
    opensAt: timestamp('opens_at', { withTimezone: true }),
    allowPartial: boolean('allow_partial').notNull().default(false),
    allowAlternatives: boolean('allow_alternatives').notNull().default(false),
    estimatedValue: numeric('estimated_value', { precision: 14, scale: 2 }),
    buyerId: text('buyer_id'),
    createdBy: text('created_by'),
    issuedAt: timestamp('issued_at', { withTimezone: true }),
    closedAt: timestamp('closed_at', { withTimezone: true }),
    closeReason: text('close_reason'),
    awardedAt: timestamp('awarded_at', { withTimezone: true }),
    awardNote: text('award_note'),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    cancelReason: text('cancel_reason'),
    /** Which deadline reminders have gone out (48 h, 4 h), reset when the deadline moves. */
    reminded48: boolean('reminded_48').notNull().default(false),
    reminded4: boolean('reminded_4').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('rfqs_company_number_uidx')
      .on(t.companyId, t.number)
      .where(sql`${t.number} IS NOT NULL`),
    index('rfqs_company_status_idx').on(t.companyId, t.status, t.createdAt),
    index('rfqs_deadline_idx')
      .on(t.deadline)
      .where(sql`${t.status} = 'issued'`),
    check('rfqs_status_chk', sql`${t.status} IN ('draft','issued','closed','awarded','cancelled')`),
    check('rfqs_validity_chk', sql`${t.validityDays} BETWEEN 1 AND 365`),
  ],
);

export const rfqLines = pgTable(
  'rfq_lines',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    rfqId: uuid('rfq_id')
      .notNull()
      .references(() => rfqs.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    productId: text('product_id').references(() => products.id, { onDelete: 'set null' }),
    description: text('description').notNull(),
    specification: text('specification'),
    quantity: numeric('quantity', { precision: 16, scale: 3 }).notNull(),
    unit: text('unit').notNull().default('each'),
    requiredDate: date('required_date', { mode: 'string' }),
  },
  (t) => [
    index('rfq_lines_rfq_idx').on(t.rfqId, t.position),
    check('rfq_lines_qty_chk', sql`${t.quantity} > 0`),
  ],
);

export const rfqInvitations = pgTable(
  'rfq_invitations',
  {
    rfqId: uuid('rfq_id')
      .notNull()
      .references(() => rfqs.id, { onDelete: 'cascade' }),
    vendorId: uuid('vendor_id')
      .notNull()
      .references(() => vendors.id, { onDelete: 'restrict' }),
    /** invited → opened by the vendor; or declined to bid. */
    status: text('status').notNull().default('invited'),
    declineReason: text('decline_reason'),
    invitedAt: timestamp('invited_at', { withTimezone: true }),
    openedAt: timestamp('opened_at', { withTimezone: true }),
    declinedAt: timestamp('declined_at', { withTimezone: true }),
    /** The buyer's decision about this vendor's quote. */
    decision: text('decision').$type<RfqDecision>().notNull().default('pending'),
    decisionReason: text('decision_reason'),
    decisionComment: text('decision_comment'),
    revisionDue: timestamp('revision_due', { withTimezone: true }),
    decidedBy: text('decided_by'),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    /** Told of the result (awarded or not) once. */
    resultSeenAt: timestamp('result_seen_at', { withTimezone: true }),
  },
  (t) => [
    primaryKey({ columns: [t.rfqId, t.vendorId] }),
    index('rfq_invitations_vendor_idx').on(t.vendorId),
    check('rfq_invitations_status_chk', sql`${t.status} IN ('invited','opened','declined')`),
    check(
      'rfq_invitations_decision_chk',
      sql`${t.decision} IN ('pending','accepted','rejected','revision_requested')`,
    ),
  ],
);

/** A numbered addendum sent to every invitee. Append-only. */
export const rfqAddenda = pgTable(
  'rfq_addenda',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    rfqId: uuid('rfq_id')
      .notNull()
      .references(() => rfqs.id, { onDelete: 'cascade' }),
    number: integer('number').notNull(),
    body: text('body').notNull(),
    deadlineBefore: timestamp('deadline_before', { withTimezone: true }),
    deadlineAfter: timestamp('deadline_after', { withTimezone: true }),
    createdBy: text('created_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('rfq_addenda_uidx').on(t.rfqId, t.number)],
);

export const rfqQuestions = pgTable(
  'rfq_questions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    rfqId: uuid('rfq_id')
      .notNull()
      .references(() => rfqs.id, { onDelete: 'cascade' }),
    vendorId: uuid('vendor_id')
      .notNull()
      .references(() => vendors.id, { onDelete: 'restrict' }),
    body: text('body').notNull(),
    answer: text('answer'),
    /** Only a published answer goes to the invitees, and then without saying who asked. */
    published: boolean('published').notNull().default(false),
    answeredBy: text('answered_by'),
    answeredAt: timestamp('answered_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('rfq_questions_rfq_idx').on(t.rfqId, t.createdAt)],
);

/** One version of a vendor's quote. Once submitted, a version never changes. */
export const rfqQuotes = pgTable(
  'rfq_quotes',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    rfqId: uuid('rfq_id')
      .notNull()
      .references(() => rfqs.id, { onDelete: 'cascade' }),
    vendorId: uuid('vendor_id')
      .notNull()
      .references(() => vendors.id, { onDelete: 'restrict' }),
    version: integer('version').notNull(),
    status: text('status').$type<RfqQuoteStatus>().notNull().default('draft'),
    paymentTerms: text('payment_terms'),
    deliveryTerms: text('delivery_terms'),
    validUntil: date('valid_until', { mode: 'string' }),
    notes: text('notes'),
    /** Worked out on the server from the lines; never taken from the browser. */
    subtotal: numeric('subtotal', { precision: 14, scale: 2 }).notNull().default('0'),
    taxTotal: numeric('tax_total', { precision: 14, scale: 2 }).notNull().default('0'),
    total: numeric('total', { precision: 14, scale: 2 }).notNull().default('0'),
    submittedAt: timestamp('submitted_at', { withTimezone: true }),
    submittedBy: text('submitted_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('rfq_quotes_version_uidx').on(t.rfqId, t.vendorId, t.version),
    // At most one version being written at a time.
    uniqueIndex('rfq_quotes_one_draft_uidx')
      .on(t.rfqId, t.vendorId)
      .where(sql`${t.status} = 'draft'`),
    index('rfq_quotes_rfq_idx').on(t.rfqId, t.status),
    check('rfq_quotes_status_chk', sql`${t.status} IN ('draft','submitted','withdrawn')`),
  ],
);

export const rfqQuoteLines = pgTable(
  'rfq_quote_lines',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    quoteId: uuid('quote_id')
      .notNull()
      .references(() => rfqQuotes.id, { onDelete: 'cascade' }),
    rfqLineId: uuid('rfq_line_id')
      .notNull()
      .references(() => rfqLines.id, { onDelete: 'restrict' }),
    noBid: boolean('no_bid').notNull().default(false),
    isAlternative: boolean('is_alternative').notNull().default(false),
    unitPrice: numeric('unit_price', { precision: 14, scale: 2 }),
    quantity: numeric('quantity', { precision: 16, scale: 3 }),
    /** The tax the vendor chose from the company's own rules; `taxRate` is read from it on the server, never typed. Empty on lines written before this existed. */
    taxCategoryId: text('tax_category_id').references(() => taxCategories.id, { onDelete: 'set null' }),
    taxRate: numeric('tax_rate', { precision: 5, scale: 2 }).notNull().default('0'),
    leadTimeDays: integer('lead_time_days'),
    brand: text('brand'),
    warranty: text('warranty'),
    note: text('note'),
  },
  (t) => [
    uniqueIndex('rfq_quote_lines_uidx').on(t.quoteId, t.rfqLineId, t.isAlternative),
    check('rfq_quote_lines_price_chk', sql`${t.unitPrice} IS NULL OR ${t.unitPrice} >= 0`),
    check(
      'rfq_quote_lines_bid_chk',
      sql`${t.noBid} OR (${t.unitPrice} IS NOT NULL AND ${t.quantity} IS NOT NULL AND ${t.quantity} > 0)`,
    ),
  ],
);

/** What was awarded to whom, line by line, with the price and quantity the quote gave. Append-only. */
export const rfqAwards = pgTable(
  'rfq_awards',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    rfqId: uuid('rfq_id')
      .notNull()
      .references(() => rfqs.id, { onDelete: 'cascade' }),
    rfqLineId: uuid('rfq_line_id')
      .notNull()
      .references(() => rfqLines.id, { onDelete: 'restrict' }),
    vendorId: uuid('vendor_id')
      .notNull()
      .references(() => vendors.id, { onDelete: 'restrict' }),
    quoteLineId: uuid('quote_line_id')
      .notNull()
      .references(() => rfqQuoteLines.id, { onDelete: 'restrict' }),
    quantity: numeric('quantity', { precision: 16, scale: 3 }).notNull(),
    unitPrice: numeric('unit_price', { precision: 14, scale: 2 }).notNull(),
    justification: text('justification'),
    awardedBy: text('awarded_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('rfq_awards_rfq_idx').on(t.rfqId),
    check('rfq_awards_qty_chk', sql`${t.quantity} > 0`),
  ],
);

/** An award waiting for an approval workflow: what was chosen, kept until it is approved (then awarded) or refused (then dropped). */
export const rfqAwardProposals = pgTable(
  'rfq_award_proposals',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    rfqId: uuid('rfq_id')
      .notNull()
      .references(() => rfqs.id, { onDelete: 'cascade' }),
    allocations: jsonb('allocations')
      .$type<{ rfqLineId: string; vendorId: string; quantity: string }[]>()
      .notNull(),
    justification: text('justification'),
    proposedBy: text('proposed_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('rfq_award_proposals_rfq_uq').on(t.rfqId)],
);

export const rfqEvents = pgTable(
  'rfq_events',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    rfqId: uuid('rfq_id')
      .notNull()
      .references(() => rfqs.id, { onDelete: 'cascade' }),
    vendorId: uuid('vendor_id'),
    event: text('event').notNull(),
    reasonText: text('reason_text'),
    data: jsonb('data').$type<Record<string, unknown>>().notNull().default({}),
    actorType: text('actor_type').notNull(),
    actorId: text('actor_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('rfq_events_rfq_idx').on(t.rfqId, t.id)],
);

export type RfqRow = typeof rfqs.$inferSelect;
export type RfqLineRow = typeof rfqLines.$inferSelect;
export type RfqQuoteRow = typeof rfqQuotes.$inferSelect;

// ── Purchase orders and advance payments (V-4, docs/architecture/vendor-management-module.md §9) ──

export type PurchaseOrderStatus =
  | 'draft'
  | 'pending_approval'
  | 'approved'
  | 'sent'
  | 'confirmed'
  | 'amendment_pending'
  | 'partially_received'
  | 'received'
  | 'partially_invoiced'
  | 'invoiced'
  | 'closed'
  | 'cancelled';
export type AdvancePaymentStatus =
  | 'draft'
  | 'pending_approval'
  | 'approved'
  | 'paid'
  | 'applied'
  | 'refunded'
  | 'written_off'
  | 'cancelled';

/** A separation of duty the company has relaxed (see `domains/controls/registry.ts`). Absent means enforced. */
export const companyControls = pgTable(
  'company_controls',
  {
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    control: text('control').notNull(),
    relaxed: boolean('relaxed').notNull().default(false),
    changedBy: text('changed_by'),
    changedAt: timestamp('changed_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.companyId, t.control] })],
);

/** An approval a workflow gave for one step of a document (post it, confirm it, decide it), once the step has been carried out with it. An approval is used once. */
export const approvalStepUses = pgTable('approval_step_uses', {
  requestId: uuid('request_id')
    .primaryKey()
    .references(() => approvalRequests.id, { onDelete: 'cascade' }),
  usedBy: text('used_by'),
  usedAt: timestamp('used_at', { withTimezone: true }).notNull().defaultNow(),
});

/** Company-wide vendor policy that is data, not code. */
export const vendorSettings = pgTable('vendor_settings', {
  companyId: uuid('company_id')
    .primaryKey()
    .references(() => companySettings.id, { onDelete: 'cascade' }),
  /** When on, whoever wrote a purchase order may also approve it (they still need the approve permission). Off: someone else must. */
  writerMayApproveOrders: boolean('writer_may_approve_orders').notNull().default(false),
  writerMayApproveVouchers: boolean('writer_may_approve_vouchers').notNull().default(false),
  writerMayApproveAdvances: boolean('writer_may_approve_advances').notNull().default(false),
  writerMayPayVouchers: boolean('writer_may_pay_vouchers').notNull().default(false),
  /** A purchase order above this value needs a request for quotation, unless someone allowed to skip it says why. Empty: never required. */
  rfqRequiredAbove: numeric('rfq_required_above', { precision: 14, scale: 2 }),
  /** An amendment that raises the value by more than this percent goes to approval again (any price change always does). */
  amendmentTolerancePercent: numeric('amendment_tolerance_percent', { precision: 5, scale: 2 })
    .notNull()
    .default('0'),
  /** How much more than ordered a delivery may bring before it is refused (percent of the line). */
  receiptTolerancePercent: numeric('receipt_tolerance_percent', { precision: 5, scale: 2 })
    .notNull()
    .default('0'),
  /** The account the tax on supplier invoices is booked to (input tax). Without it, an invoice with tax cannot be booked. */
  inputTaxAccountId: uuid('input_tax_account_id').references((): AnyPgColumn => glAccounts.id, {
    onDelete: 'restrict',
  }),
  /** An invoice price above the order's by no more than this percent, or this amount on the line, passes the match. */
  invoicePriceTolerancePercent: numeric('invoice_price_tolerance_percent', {
    precision: 5,
    scale: 2,
  })
    .notNull()
    .default('2'),
  invoicePriceToleranceAmount: numeric('invoice_price_tolerance_amount', {
    precision: 14,
    scale: 2,
  })
    .notNull()
    .default('100'),
  /** An invoice quantity above what is linked by no more than this percent passes. */
  invoiceQuantityTolerancePercent: numeric('invoice_quantity_tolerance_percent', {
    precision: 5,
    scale: 2,
  })
    .notNull()
    .default('0'),
  /** A payment voucher of at least this value needs three different people: to prepare, approve and pay it. 0 turns it off. */
  paymentThreeEyesAbove: numeric('payment_three_eyes_above', { precision: 14, scale: 2 })
    .notNull()
    .default('0'),
  /** A payment voucher of at least this value cannot be sent for approval without a supporting document. 0 turns it off. */
  paymentEvidenceAbove: numeric('payment_evidence_above', { precision: 14, scale: 2 })
    .notNull()
    .default('0'),
  /** A payment to the same payee, for the same amount and currency, within this many days of an earlier one is refused unless someone allowed overrides it. 0 turns it off. */
  paymentDuplicateDays: integer('payment_duplicate_days').notNull().default(30),
  /** The asset account that holds money paid to staff as an advance until it is recovered or retired. Needed before a staff advance can be paid. */
  staffAdvanceAccountId: uuid('staff_advance_account_id').references(() => glAccounts.id, { onDelete: 'restrict' }),
  /** The most one salary advance may be, and the most one expense advance may be. 0 turns a limit off. */
  advanceSalaryLimit: numeric('advance_salary_limit', { precision: 14, scale: 2 }).notNull().default('0'),
  advanceExpenseLimit: numeric('advance_expense_limit', { precision: 14, scale: 2 }).notNull().default('0'),
  /** How many days after it is paid an expense advance must be accounted for. */
  advanceRetireDays: integer('advance_retire_days').notNull().default(14),
  /** A new advance is refused to a person or supplier who still holds an earlier one this many days after it was paid. 0 turns it off. */
  advanceBlockDays: integer('advance_block_days').notNull().default(0),
  /** Where a paid advance for a service is held until it is expensed month by month, and where a paid advance for a capital asset is held until the asset is ready. Needed before such an advance can be paid. */
  prepaidExpenseAccountId: uuid('prepaid_expense_account_id').references(() => glAccounts.id, { onDelete: 'restrict' }),
  capitalAdvanceAccountId: uuid('capital_advance_account_id').references(() => glAccounts.id, { onDelete: 'restrict' }),
  /** How an advance is approved: 'own_and_voucher' (the advance is approved, then its payment voucher) or 'voucher_only' (the payment voucher is the only approval). */
  advanceApprovalMode: text('advance_approval_mode').$type<'own_and_voucher' | 'voucher_only'>().notNull().default('own_and_voucher'),
  /** A payment may close a leftover on an invoice of no more than this, as tolerance. 0 turns it off. */
  /** A vendor's invoice with tax on it must carry its eTIMS invoice number before it can be sent, so the input tax can be claimed. */
  requireEtimsForTax: boolean('require_etims_for_tax').notNull().default(false),
  paymentToleranceAmount: numeric('payment_tolerance_amount', { precision: 14, scale: 2 })
    .notNull()
    .default('0'),
  /** Watch list (design doc §17.4): invoices with the same vendor and total this many days apart are listed. */
  watchDuplicateWindowDays: integer('watch_duplicate_window_days').notNull().default(7),
  /** A payment of at least `watchNewVendorAmount` to a vendor added within this many days is listed, and may be held. */
  watchNewVendorDays: integer('watch_new_vendor_days').notNull().default(30),
  watchNewVendorAmount: numeric('watch_new_vendor_amount', { precision: 14, scale: 2 })
    .notNull()
    .default('100000'),
  /** A flagged payment (new vendor, or a bank account shared with another vendor) needs three different people. */
  holdFlaggedPayments: boolean('hold_flagged_payments').notNull().default(true),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const purchaseOrders = pgTable(
  'purchase_orders',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    /** Given when the order is approved, so abandoned drafts leave no gaps. */
    number: text('number'),
    version: integer('version').notNull().default(1),
    status: text('status').$type<PurchaseOrderStatus>().notNull().default('draft'),
    vendorId: uuid('vendor_id')
      .notNull()
      .references(() => vendors.id, { onDelete: 'restrict' }),
    categoryId: uuid('category_id')
      .notNull()
      .references(() => procurementCategories.id, { onDelete: 'restrict' }),
    rfqId: uuid('rfq_id').references(() => rfqs.id, { onDelete: 'restrict' }),
    quoteId: uuid('quote_id').references(() => rfqQuotes.id, { onDelete: 'restrict' }),
    /** The blanket order (contract) this order calls off, when it does. Its prices are the contract's. */
    contractId: uuid('contract_id').references((): AnyPgColumn => vendorContracts.id, {
      onDelete: 'restrict',
    }),
    orderDate: date('order_date', { mode: 'string' }).notNull(),
    expectedDate: date('expected_date', { mode: 'string' }),
    branchId: uuid('branch_id').references(() => branches.id, { onDelete: 'set null' }),
    currency: text('currency').notNull(),
    paymentTerms: text('payment_terms'),
    deliveryTerms: text('delivery_terms'),
    notesToVendor: text('notes_to_vendor'),
    internalNotes: text('internal_notes'),
    /** Only someone with the flag permission sets it; it is approved with the order. */
    requiresAdvancePayment: boolean('requires_advance_payment').notNull().default(false),
    /** How much of the order the advance is asked for: a share of the order total or a fixed amount. Blank when no rule is set. */
    advanceBasis: text('advance_basis').$type<'' | 'percent' | 'fixed'>().notNull().default(''),
    advanceValue: numeric('advance_value', { precision: 14, scale: 2 }).notNull().default('0'),
    /** Raised without a request for quotation, with the reason. */
    noRfq: boolean('no_rfq').notNull().default(false),
    noRfqReason: text('no_rfq_reason'),
    /** The vendor was not qualified in the category and someone allowed to override said why (reported). */
    qualificationOverrideReason: text('qualification_override_reason'),
    subtotal: numeric('subtotal', { precision: 14, scale: 2 }).notNull().default('0'),
    taxTotal: numeric('tax_total', { precision: 14, scale: 2 }).notNull().default('0'),
    total: numeric('total', { precision: 14, scale: 2 }).notNull().default('0'),
    buyerId: text('buyer_id'),
    createdBy: text('created_by'),
    submittedAt: timestamp('submitted_at', { withTimezone: true }),
    approvedBy: text('approved_by'),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    confirmedAt: timestamp('confirmed_at', { withTimezone: true }),
    confirmedBy: text('confirmed_by'),
    confirmationNote: text('confirmation_note'),
    cancelReason: text('cancel_reason'),
    closedAt: timestamp('closed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('purchase_orders_company_number_uidx')
      .on(t.companyId, t.number)
      .where(sql`${t.number} IS NOT NULL`),
    // One order per awarded vendor per request, unless it was cancelled.
    uniqueIndex('purchase_orders_rfq_vendor_uidx')
      .on(t.rfqId, t.vendorId)
      .where(sql`${t.rfqId} IS NOT NULL AND ${t.status} <> 'cancelled'`),
    index('purchase_orders_company_status_idx').on(t.companyId, t.status, t.createdAt),
    index('purchase_orders_vendor_idx').on(t.vendorId, t.createdAt),
    check(
      'purchase_orders_status_chk',
      sql`${t.status} IN ('draft','pending_approval','approved','sent','confirmed','amendment_pending','partially_received','received','partially_invoiced','invoiced','closed','cancelled')`,
    ),
    check('purchase_orders_no_rfq_chk', sql`NOT ${t.noRfq} OR ${t.noRfqReason} IS NOT NULL`),
    check('purchase_orders_advance_rule_chk', sql`${t.advanceBasis} IN ('','percent','fixed') AND (${t.advanceBasis} = '' OR ${t.advanceValue} > 0) AND (${t.advanceBasis} <> 'percent' OR ${t.advanceValue} <= 100)`),
    // Writer and approver being one person is guarded by the trigger purchase_orders_approver_guard (0291), which reads the company's setting.
  ],
);

export const purchaseOrderLines = pgTable(
  'purchase_order_lines',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    poId: uuid('po_id')
      .notNull()
      .references(() => purchaseOrders.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    productId: text('product_id').references(() => products.id, { onDelete: 'set null' }),
    description: text('description').notNull(),
    specification: text('specification'),
    quantity: numeric('quantity', { precision: 16, scale: 3 }).notNull(),
    unit: text('unit').notNull().default('each'),
    /** How many of the item's own unit one of this line's unit holds (1 when the line is in the item's own unit, or is not a stock item). Fixed when the line is saved, from the item's units. */
    unitSize: numeric('unit_size', { precision: 24, scale: 10 }).notNull().default('1'),
    unitPrice: numeric('unit_price', { precision: 14, scale: 2 }).notNull(),
    discountPercent: numeric('discount_percent', { precision: 8, scale: 4 }).notNull().default('0'),
    /** The discount as an amount off the line, when that is how it was entered; the percent is then worked out from it. */
    discountAmount: numeric('discount_amount', { precision: 14, scale: 2 }),
    taxRate: numeric('tax_rate', { precision: 5, scale: 2 }).notNull().default('0'),
    /** The tax chosen from the company's tax rules; its rate is copied to `taxRate` when the line is saved. Empty on older lines. */
    taxCategoryId: text('tax_category_id').references(() => taxCategories.id, { onDelete: 'set null' }),
    /** Worked out on the server. */
    lineTotal: numeric('line_total', { precision: 14, scale: 2 }).notNull().default('0'),
    expectedDate: date('expected_date', { mode: 'string' }),
    awardId: uuid('award_id').references(() => rfqAwards.id, { onDelete: 'restrict' }),
    contractLineId: uuid('contract_line_id').references((): AnyPgColumn => vendorContractLines.id, {
      onDelete: 'restrict',
    }),
    // Kept by receiving and invoicing (later slices), never edited by hand.
    receivedQuantity: numeric('received_quantity', { precision: 16, scale: 3 })
      .notNull()
      .default('0'),
    invoicedQuantity: numeric('invoiced_quantity', { precision: 16, scale: 3 })
      .notNull()
      .default('0'),
    cancelledQuantity: numeric('cancelled_quantity', { precision: 16, scale: 3 })
      .notNull()
      .default('0'),
  },
  (t) => [
    index('purchase_order_lines_po_idx').on(t.poId, t.position),
    // An approver reads a document's lines largest first, a page at a time, however many there are.
    index('purchase_order_lines_value_idx').on(t.poId, t.lineTotal.desc(), t.id),
    index('purchase_order_lines_product_idx').on(t.productId),
    check('purchase_order_lines_qty_chk', sql`${t.quantity} > 0 AND ${t.unitPrice} >= 0`),
    check('purchase_order_lines_discount_chk', sql`${t.discountPercent} BETWEEN 0 AND 100`),
    check('purchase_order_lines_unit_size_chk', sql`${t.unitSize} > 0`),
    check('purchase_order_lines_discount_amount_chk', sql`${t.discountAmount} IS NULL OR ${t.discountAmount} >= 0`),
  ],
);

/** Every version that was ever released, as it was. Append-only. */
export const purchaseOrderVersions = pgTable(
  'purchase_order_versions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    poId: uuid('po_id')
      .notNull()
      .references(() => purchaseOrders.id, { onDelete: 'cascade' }),
    version: integer('version').notNull(),
    snapshot: jsonb('snapshot').$type<Record<string, unknown>>().notNull(),
    reason: text('reason'),
    createdBy: text('created_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('purchase_order_versions_uidx').on(t.poId, t.version)],
);

/** A change to an order after it was released: proposed, approved when it needs to be, then applied as the next version. */
export const purchaseOrderAmendments = pgTable(
  'purchase_order_amendments',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    poId: uuid('po_id')
      .notNull()
      .references(() => purchaseOrders.id, { onDelete: 'cascade' }),
    status: text('status').notNull().default('pending_approval'),
    reason: text('reason').notNull(),
    proposed: jsonb('proposed').$type<Record<string, unknown>>().notNull(),
    needsApproval: boolean('needs_approval').notNull(),
    proposedBy: text('proposed_by'),
    decidedBy: text('decided_by'),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    decisionNote: text('decision_note'),
    appliedVersion: integer('applied_version'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('purchase_order_amendments_open_uidx')
      .on(t.poId)
      .where(sql`${t.status} = 'pending_approval'`),
    check(
      'purchase_order_amendments_status_chk',
      sql`${t.status} IN ('pending_approval','applied','rejected','withdrawn')`,
    ),
  ],
);

export const purchaseOrderEvents = pgTable(
  'purchase_order_events',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    poId: uuid('po_id')
      .notNull()
      .references(() => purchaseOrders.id, { onDelete: 'cascade' }),
    event: text('event').notNull(),
    fromStatus: text('from_status'),
    toStatus: text('to_status'),
    reasonText: text('reason_text'),
    data: jsonb('data').$type<Record<string, unknown>>().notNull().default({}),
    actorType: text('actor_type').notNull(),
    actorId: text('actor_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('purchase_order_events_po_idx').on(t.poId, t.id)],
);

/** What an advance is for: it decides who is paid and how it is cleared. */
export type AdvanceKind = 'supplier' | 'salary' | 'expense';
/** How a part of a staff advance was cleared. */
export type AdvanceRecoveryKind = 'instalment' | 'receipt' | 'cash' | 'write_off';

/**
 * An advance payment: money paid out before the thing it pays for has happened. A Finance document with its own number. A supplier
 * advance is tied to an order and is paid and applied through the supplier modules; a salary or expense advance is paid to a member of
 * staff through a payment voucher and cleared by recoveries.
 */
export const vendorAdvancePayments = pgTable(
  'vendor_advance_payments',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    number: text('number'),
    kind: text('kind').$type<AdvanceKind>().notNull().default('supplier'),
    poId: uuid('po_id').references(() => purchaseOrders.id, { onDelete: 'restrict' }),
    vendorId: uuid('vendor_id').references(() => vendors.id, { onDelete: 'restrict' }),
    /** What a supplier advance is for: goods on an order, a service that is used up month by month, or a capital asset. */
    purpose: text('purpose').$type<'goods' | 'service' | 'capital'>().notNull().default('goods'),
    /** A service advance: how many months it is spread over, from which day, and the expense account each month is charged to. */
    serviceMonths: integer('service_months'),
    serviceStartsOn: date('service_starts_on', { mode: 'string' }),
    expenseAccountId: uuid('expense_account_id').references(() => glAccounts.id, { onDelete: 'restrict' }),
    /** For a salary or expense advance, the member of staff paid. */
    payeeType: text('payee_type').notNull().default('vendor'),
    payeeRef: text('payee_ref'),
    payeeName: text('payee_name'),
    /** What the advance was started from, when it was started from something: an order, a bill, a pay run, a claim. */
    sourceType: text('source_type'),
    sourceId: text('source_id'),
    status: text('status').$type<AdvancePaymentStatus>().notNull().default('draft'),
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    /** How much has been recovered or accounted for so far. */
    recovered: numeric('recovered', { precision: 14, scale: 2 }).notNull().default('0'),
    /** A salary advance: how many pay periods it is taken back over. */
    instalments: integer('instalments'),
    /** An expense advance: the day by which it must be accounted for, set when it is paid. */
    deadline: date('deadline', { mode: 'string' }),
    currency: text('currency').notNull(),
    dueDate: date('due_date', { mode: 'string' }),
    reason: text('reason').notNull(),
    /** The account it will be paid into, fixed when the document is approved. */
    bankAccountId: uuid('bank_account_id').references(() => vendorBankAccounts.id, {
      onDelete: 'restrict',
    }),
    createdBy: text('created_by'),
    approvedBy: text('approved_by'),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    decisionNote: text('decision_note'),
    /** The payment voucher that paid it (V-7). */
    voucherId: uuid('voucher_id'),
    paidAt: timestamp('paid_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // One live advance document per order, unless the company allows stage payments (then the service enforces the order total).
    uniqueIndex('vendor_advance_payments_live_uidx')
      .on(t.poId)
      .where(sql`${t.status} IN ('draft','pending_approval','approved','paid') AND ${t.kind} = 'supplier'`),
    uniqueIndex('vendor_advance_payments_number_uidx').on(t.companyId, t.number),
    index('vendor_advance_payments_company_idx').on(t.companyId, t.status),
    index('vendor_advance_payments_created_idx').on(t.companyId, t.createdAt, t.id),
    index('vendor_advance_payments_payee_idx').on(t.companyId, t.payeeRef),
    check(
      'vendor_advance_payments_status_chk',
      sql`${t.status} IN ('draft','pending_approval','approved','paid','applied','refunded','written_off','cancelled')`,
    ),
    check('vendor_advance_payments_kind_chk', sql`${t.kind} IN ('supplier','salary','expense')`),
    check(
      'vendor_advance_payments_payee_chk',
      sql`(${t.kind} = 'supplier' AND ${t.poId} IS NOT NULL AND ${t.vendorId} IS NOT NULL AND ${t.payeeType} = 'vendor') OR (${t.kind} <> 'supplier' AND ${t.poId} IS NULL AND ${t.vendorId} IS NULL AND ${t.payeeType} = 'employee' AND ${t.payeeRef} IS NOT NULL AND ${t.payeeName} IS NOT NULL)`,
    ),
    check(
      'vendor_advance_payments_purpose_chk',
      sql`${t.purpose} IN ('goods','service','capital') AND (${t.purpose} = 'goods' OR ${t.kind} = 'supplier') AND ((${t.purpose} = 'service' AND ${t.serviceMonths} BETWEEN 1 AND 120 AND ${t.serviceStartsOn} IS NOT NULL AND ${t.expenseAccountId} IS NOT NULL) OR (${t.purpose} <> 'service' AND ${t.serviceMonths} IS NULL AND ${t.serviceStartsOn} IS NULL AND ${t.expenseAccountId} IS NULL))`,
    ),
    check('vendor_advance_payments_amount_chk', sql`${t.amount} > 0`),
    check('vendor_advance_payments_recovered_chk', sql`${t.recovered} >= 0 AND ${t.recovered} <= ${t.amount}`),
  ],
);

/** One step in clearing a staff advance: pay taken from salary, a receipt, cash handed back, or a write-off. Append-only. */
export const advanceRecoveries = pgTable(
  'advance_recoveries',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    advanceId: uuid('advance_id')
      .notNull()
      .references(() => vendorAdvancePayments.id, { onDelete: 'restrict' }),
    kind: text('kind').$type<AdvanceRecoveryKind>().notNull(),
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    postingDate: date('posting_date', { mode: 'string' }).notNull(),
    description: text('description').notNull(),
    /** The account debited: an expense for a receipt or a write-off, salaries payable for an instalment, a bank or cash account for cash. */
    glAccountId: uuid('gl_account_id')
      .notNull()
      .references(() => glAccounts.id, { onDelete: 'restrict' }),
    bankAccountId: uuid('bank_account_id').references(() => bankAccounts.id, { onDelete: 'restrict' }),
    reference: text('reference'),
    registerId: uuid('register_id').notNull(),
    createdBy: text('created_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('advance_recoveries_advance_idx').on(t.advanceId, t.createdAt),
    check('advance_recoveries_amount_chk', sql`${t.amount} > 0`),
    check('advance_recoveries_kind_chk', sql`${t.kind} IN ('instalment','receipt','cash','write_off')`),
  ],
);

export type AdvanceRecoveryRow = typeof advanceRecoveries.$inferSelect;

/** One month of a service advance charged to its expense account. Rows are made when the advance is paid; each is posted once, on or after its day. */
export const advanceAmortisations = pgTable(
  'advance_amortisations',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    advanceId: uuid('advance_id')
      .notNull()
      .references(() => vendorAdvancePayments.id, { onDelete: 'restrict' }),
    dueOn: date('due_on', { mode: 'string' }).notNull(),
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    status: text('status').$type<'pending' | 'posted' | 'cancelled'>().notNull().default('pending'),
    registerId: uuid('register_id'),
    postedAt: timestamp('posted_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('advance_amortisations_day_uidx').on(t.advanceId, t.dueOn),
    index('advance_amortisations_due_idx').on(t.status, t.dueOn),
    check('advance_amortisations_status_chk', sql`${t.status} IN ('pending','posted','cancelled')`),
    check('advance_amortisations_amount_chk', sql`${t.amount} > 0`),
    check('advance_amortisations_posted_chk', sql`(${t.status} = 'posted') = (${t.registerId} IS NOT NULL)`),
  ],
);

export type PurchaseOrderRow = typeof purchaseOrders.$inferSelect;
export type PurchaseOrderLineRow = typeof purchaseOrderLines.$inferSelect;
export type VendorAdvancePaymentRow = typeof vendorAdvancePayments.$inferSelect;

// ── Received goods notes (V-5, docs/architecture/vendor-management-module.md §10) ──

export type RgnStatus = 'draft' | 'awaiting_approval' | 'posted' | 'reversed' | 'cancelled';

/** What arrived against one purchase order. A posted note never changes; a mistake is reversed. */
export const rgns = pgTable(
  'rgns',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    /** Given when the note is posted. */
    number: text('number'),
    status: text('status').$type<RgnStatus>().notNull().default('draft'),
    poId: uuid('po_id')
      .notNull()
      .references(() => purchaseOrders.id, { onDelete: 'restrict' }),
    vendorId: uuid('vendor_id')
      .notNull()
      .references(() => vendors.id, { onDelete: 'restrict' }),
    receivedDate: date('received_date', { mode: 'string' }).notNull(),
    /** The number printed on the vendor's own delivery note. */
    deliveryNoteNo: text('delivery_note_no').notNull(),
    vehicle: text('vehicle'),
    notes: text('notes'),
    /** Where the accepted goods went. Empty means the company's default receiving place. */
    locationId: uuid('location_id').references(() => stockLocations.id, { onDelete: 'restrict' }),
    /** Notes of one vendor delivery that carried goods for several orders share a group. */
    groupId: uuid('group_id'),
    /** `walk_in`: goods that came without an order; the order was made at the dock and is marked so. */
    source: text('source').notNull().default('order'),
    /** Who handed the note in for approval, who agreed, and what made it need a second person. */
    submittedBy: text('submitted_by'),
    approvedBy: text('approved_by'),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    approvalReasons: text('approval_reasons'),
    /** Chilled or frozen goods: the temperature measured on arrival, and the number on the seal of the vehicle or container. */
    temperatureC: numeric('temperature_c', { precision: 5, scale: 1 }),
    sealNo: text('seal_no'),
    receivedBy: text('received_by'),
    createdBy: text('created_by'),
    postedAt: timestamp('posted_at', { withTimezone: true }),
    postedBy: text('posted_by'),
    reversedAt: timestamp('reversed_at', { withTimezone: true }),
    reversedBy: text('reversed_by'),
    reverseReason: text('reverse_reason'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('rgns_company_number_uidx')
      .on(t.companyId, t.number)
      .where(sql`${t.number} IS NOT NULL`),
    // A vendor's delivery note is received once: the same note number cannot be posted twice.
    // One delivery note may carry goods for several orders, so it is received once for each order.
    uniqueIndex('rgns_delivery_note_uidx')
      .on(t.vendorId, sql`lower(${t.deliveryNoteNo})`, t.poId)
      .where(sql`${t.status} = 'posted'`),
    index('rgns_group_idx').on(t.groupId),
    check('rgns_source_chk', sql`${t.source} IN ('order','walk_in')`),
    index('rgns_po_idx').on(t.poId),
    index('rgns_company_status_idx').on(t.companyId, t.status, t.createdAt),
    check('rgns_status_chk', sql`${t.status} IN ('draft','awaiting_approval','posted','reversed','cancelled')`),
  ],
);

export const rgnLines = pgTable(
  'rgn_lines',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    rgnId: uuid('rgn_id')
      .notNull()
      .references(() => rgns.id, { onDelete: 'cascade' }),
    poLineId: uuid('po_line_id')
      .notNull()
      .references(() => purchaseOrderLines.id, { onDelete: 'restrict' }),
    delivered: numeric('delivered', { precision: 16, scale: 3 }).notNull(),
    accepted: numeric('accepted', { precision: 16, scale: 3 }).notNull(),
    rejected: numeric('rejected', { precision: 16, scale: 3 }).notNull().default('0'),
    rejectReason: text('reject_reason'),
    /** What the accepted goods cost per unit, fixed when the note is posted. */
    unitCost: numeric('unit_cost', { precision: 14, scale: 4 }),
    /** The batch the accepted goods belong to, for a product followed by batch that goes into a location with bins. */
    lotCode: text('lot_code'),
    lotMadeOn: date('lot_made_on'),
    lotExpiresOn: date('lot_expires_on'),
    /** The vendor's own batch number, when it differs from the one we use. */
    supplierLot: text('supplier_lot'),
    /** The unit the goods were counted in at the dock, and how many of the item's own unit it holds. Empty means the item's own unit. */
    unitId: uuid('unit_id').references(() => unitsOfMeasure.id, { onDelete: 'restrict' }),
    unitSize: numeric('unit_size', { precision: 24, scale: 10 }),
    /** The bin the accepted goods were put into, for a place that uses bins. */
    binId: uuid('bin_id').references(() => stockBins.id, { onDelete: 'restrict' }),
    /** What happens to refused goods, copied from the reason when the note was written: `return` (the vendor takes them back) or `dispose` (we destroy them and claim). */
    disposition: text('disposition'),
    /** Part of the accepted goods held for inspection: put into the quarantine place, owned but not for sale. */
    heldQuantity: numeric('held_quantity', { precision: 16, scale: 3 }).notNull().default('0'),
    heldLocationId: uuid('held_location_id').references(() => stockLocations.id, { onDelete: 'restrict' }),
    /** Received under duty suspension: the shelf part went to the bonded place, not the usual one. */
    inBond: boolean('in_bond').notNull().default(false),
    bondedLocationId: uuid('bonded_location_id').references(() => stockLocations.id, { onDelete: 'restrict' }),
    // Kept by supplier invoices (V-6): how much of the accepted quantity has been invoiced.
    invoicedQuantity: numeric('invoiced_quantity', { precision: 16, scale: 3 })
      .notNull()
      .default('0'),
    // Kept by purchase returns: how much of the accepted quantity has gone back to the vendor.
    returnedQuantity: numeric('returned_quantity', { precision: 16, scale: 3 })
      .notNull()
      .default('0'),
  },
  (t) => [
    check(
      'rgn_lines_returned_chk',
      sql`${t.returnedQuantity} >= 0 AND ${t.returnedQuantity} + ${t.invoicedQuantity} <= ${t.accepted}`,
    ),
    index('rgn_lines_rgn_idx').on(t.rgnId),
    index('rgn_lines_po_line_idx').on(t.poLineId),
    uniqueIndex('rgn_lines_uidx').on(t.rgnId, t.poLineId),
    check(
      'rgn_lines_qty_chk',
      sql`${t.delivered} > 0 AND ${t.accepted} >= 0 AND ${t.rejected} >= 0 AND ${t.accepted} + ${t.rejected} = ${t.delivered}`,
    ),
    check('rgn_lines_reason_chk', sql`${t.rejected} = 0 OR ${t.rejectReason} IS NOT NULL`),
    check('rgn_lines_bond_chk', sql`NOT ${t.inBond} OR ${t.bondedLocationId} IS NOT NULL`),
    check('rgn_lines_held_chk', sql`${t.heldQuantity} >= 0 AND ${t.heldQuantity} <= ${t.accepted}`),
    check('rgn_lines_disposition_chk', sql`${t.disposition} IS NULL OR ${t.disposition} IN ('return','dispose')`),
    check('rgn_lines_unit_chk', sql`(${t.unitId} IS NULL) = (${t.unitSize} IS NULL) AND (${t.unitSize} IS NULL OR ${t.unitSize} > 0)`),
  ],
);

/** Charges listed on a note while goods are received (freight, duty, excise). They become landed cost drafts when the note is posted. */
export const rgnCharges = pgTable(
  'rgn_charges',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    rgnId: uuid('rgn_id').notNull().references(() => rgns.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    description: text('description').notNull(),
    reference: text('reference').notNull(),
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    method: text('method').notNull().default('value'),
    position: integer('position').notNull().default(0),
  },
  (t) => [
    index('rgn_charges_rgn_idx').on(t.rgnId),
    check('rgn_charges_amount_chk', sql`${t.amount} > 0`),
    check('rgn_charges_method_chk', sql`${t.method} IN ('value','quantity','weight','volume')`),
  ],
);

/** Excise or duty stamps received on a delivery, as a range of serial numbers. Used and destroyed stamps are counted off the range. */
export const exciseStampRanges = pgTable(
  'excise_stamp_ranges',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id').notNull().references(() => companySettings.id, { onDelete: 'cascade' }),
    rgnLineId: uuid('rgn_line_id').notNull().references(() => rgnLines.id, { onDelete: 'cascade' }),
    prefix: text('prefix').notNull().default(''),
    fromSerial: bigint('from_serial', { mode: 'number' }).notNull(),
    toSerial: bigint('to_serial', { mode: 'number' }).notNull(),
    usedCount: integer('used_count').notNull().default(0),
    destroyedCount: integer('destroyed_count').notNull().default(0),
    lastNote: text('last_note'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('excise_stamp_ranges_serial_idx').on(t.companyId, t.prefix, t.fromSerial),
    index('excise_stamp_ranges_line_idx').on(t.rgnLineId),
    check('excise_stamp_ranges_order_chk', sql`${t.fromSerial} >= 0 AND ${t.toSerial} >= ${t.fromSerial}`),
    check('excise_stamp_ranges_counts_chk', sql`${t.usedCount} >= 0 AND ${t.destroyedCount} >= 0 AND ${t.usedCount} + ${t.destroyedCount} <= ${t.toSerial} - ${t.fromSerial} + 1`),
  ],
);

/** Photographs and papers kept with a note: the vendor's delivery note, damaged goods, the temperature reading. */
export const rgnAttachments = pgTable(
  'rgn_attachments',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id').notNull().references(() => companySettings.id, { onDelete: 'cascade' }),
    rgnId: uuid('rgn_id').notNull().references(() => rgns.id, { onDelete: 'cascade' }),
    fileId: uuid('file_id').notNull().references(() => vendorFiles.id, { onDelete: 'restrict' }),
    kind: text('kind').notNull().default('other'),
    note: text('note'),
    createdBy: text('created_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('rgn_attachments_rgn_idx').on(t.rgnId), check('rgn_attachments_kind_chk', sql`${t.kind} IN ('delivery_note','damage','temperature','other')`)],
);

/** What a vendor says is on its way against an order, before it arrives: the delivery note number, the vehicle, and how much of each line. */
export const poAsns = pgTable(
  'po_asns',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id').notNull().references(() => companySettings.id, { onDelete: 'cascade' }),
    poId: uuid('po_id').notNull().references(() => purchaseOrders.id, { onDelete: 'restrict' }),
    vendorId: uuid('vendor_id').notNull().references(() => vendors.id, { onDelete: 'restrict' }),
    status: text('status').notNull().default('open'),
    deliveryNoteNo: text('delivery_note_no').notNull(),
    shipsOn: date('ships_on', { mode: 'string' }),
    expectedOn: date('expected_on', { mode: 'string' }),
    vehicle: text('vehicle'),
    notes: text('notes'),
    createdBy: text('created_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('po_asns_po_idx').on(t.poId, t.status),
    uniqueIndex('po_asns_open_uidx').on(t.vendorId, sql`lower(${t.deliveryNoteNo})`, t.poId).where(sql`${t.status} = 'open'`),
    check('po_asns_status_chk', sql`${t.status} IN ('open','received','cancelled')`),
  ],
);

export const poAsnLines = pgTable(
  'po_asn_lines',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    asnId: uuid('asn_id').notNull().references(() => poAsns.id, { onDelete: 'cascade' }),
    poLineId: uuid('po_line_id').notNull().references(() => purchaseOrderLines.id, { onDelete: 'restrict' }),
    quantity: numeric('quantity', { precision: 16, scale: 3 }).notNull(),
    lotCode: text('lot_code'),
    expiresOn: date('expires_on', { mode: 'string' }),
  },
  (t) => [index('po_asn_lines_asn_idx').on(t.asnId), uniqueIndex('po_asn_lines_uidx').on(t.asnId, t.poLineId), check('po_asn_lines_qty_chk', sql`${t.quantity} > 0`)],
);

export type RgnRow = typeof rgns.$inferSelect;
export type RgnLineRow = typeof rgnLines.$inferSelect;

// ── Supplier invoices (V-6) ──

export type SupplierInvoiceState =
  | 'draft'
  | 'submitted'
  | 'received'
  | 'rgn_linked'
  | 'matched'
  | 'pending_approval'
  | 'approved'
  | 'posted'
  | 'returned'
  | 'rejected'
  | 'closed';

/**
 * The vendor's invoice, made in the portal and processed by staff until it is booked. Two numbers: the vendor's own
 * (`vendorInvoiceNo`, printed on their paper) and ours (`number`, given at the first submission).
 */
export const supplierInvoices = pgTable(
  'supplier_invoices',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    number: text('number'),
    vendorId: uuid('vendor_id')
      .notNull()
      .references(() => vendors.id, { onDelete: 'restrict' }),
    poId: uuid('po_id')
      .notNull()
      .references(() => purchaseOrders.id, { onDelete: 'restrict' }),
    vendorInvoiceNo: text('vendor_invoice_no').notNull(),
    /** The number KRA's eTIMS gave the vendor's invoice (the control unit invoice number printed on it), and where it can be verified. */
    etimsInvoiceNo: text('etims_invoice_no'),
    etimsVerificationUrl: text('etims_verification_url'),
    state: text('state').$type<SupplierInvoiceState>().notNull().default('draft'),
    revision: integer('revision').notNull().default(1),
    currency: text('currency').notNull(),
    invoiceDate: date('invoice_date', { mode: 'string' }).notNull(),
    dueDate: date('due_date', { mode: 'string' }),
    notes: text('notes'),
    declaration: boolean('declaration').notNull().default(false),
    /** The vendor's own paper or PDF invoice, required to submit. */
    invoiceFileId: uuid('invoice_file_id').references(() => vendorFiles.id, {
      onDelete: 'restrict',
    }),
    subtotal: numeric('subtotal', { precision: 14, scale: 2 }).notNull().default('0'),
    taxTotal: numeric('tax_total', { precision: 14, scale: 2 }).notNull().default('0'),
    total: numeric('total', { precision: 14, scale: 2 }).notNull().default('0'),
    /** True when it was accepted without a delivery note because the order has an approved advance. */
    advanceBasis: boolean('advance_basis').notNull().default(false),
    createdByPortalUser: text('created_by_portal_user'),
    /** The staff member who recorded this invoice for the vendor from the paper or file the vendor sent; null when the vendor wrote it. */
    enteredBy: text('entered_by'),
    enteredAt: timestamp('entered_at', { withTimezone: true }),
    submittedAt: timestamp('submitted_at', { withTimezone: true }),
    assignedTo: text('assigned_to'),
    /** Empty until a member of staff first acts. A recall is possible only while it is empty. */
    firstActionAt: timestamp('first_action_at', { withTimezone: true }),
    linkedBy: text('linked_by'),
    linkedAt: timestamp('linked_at', { withTimezone: true }),
    matchedBy: text('matched_by'),
    matchedAt: timestamp('matched_at', { withTimezone: true }),
    matchOverrideReason: text('match_override_reason'),
    sentForApprovalBy: text('sent_for_approval_by'),
    sentForApprovalAt: timestamp('sent_for_approval_at', { withTimezone: true }),
    approvedBy: text('approved_by'),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    returnReasonCode: text('return_reason_code'),
    returnNote: text('return_note'),
    rejectReasonCode: text('reject_reason_code'),
    rejectNote: text('reject_note'),
    closeReason: text('close_reason'),
    postedAt: timestamp('posted_at', { withTimezone: true }),
    postedBy: text('posted_by'),
    purchaseInvoiceId: uuid('purchase_invoice_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('supplier_invoices_number_uidx')
      .on(t.companyId, t.number)
      .where(sql`${t.number} IS NOT NULL`),
    // The duplicate guard: one live invoice per vendor and number, whatever the spaces and case. A closed or refused one frees the number.
    uniqueIndex('supplier_invoices_vendor_no_uidx')
      .on(t.vendorId, sql`regexp_replace(lower(${t.vendorInvoiceNo}), '[[:space:]]+', '', 'g')`)
      .where(sql`${t.state} NOT IN ('closed','rejected')`),
    index('supplier_invoices_queue_idx').on(t.companyId, t.state, t.submittedAt),
    index('supplier_invoices_vendor_idx').on(t.vendorId, t.createdAt),
    index('supplier_invoices_po_idx').on(t.poId),
    check(
      'supplier_invoices_state_chk',
      sql`${t.state} IN ('draft','submitted','received','rgn_linked','matched','pending_approval','approved','posted','returned','rejected','closed')`,
    ),
    check(
      'supplier_invoices_total_chk',
      sql`${t.subtotal} >= 0 AND ${t.taxTotal} >= 0 AND ${t.total} = ${t.subtotal} + ${t.taxTotal}`,
    ),
    check(
      'supplier_invoices_posted_chk',
      sql`${t.state} <> 'posted' OR ${t.purchaseInvoiceId} IS NOT NULL`,
    ),
    // Whoever linked or checked an invoice cannot approve it.
  ],
);

export const supplierInvoiceLines = pgTable(
  'supplier_invoice_lines',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    invoiceId: uuid('invoice_id')
      .notNull()
      .references(() => supplierInvoices.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    poLineId: uuid('po_line_id')
      .notNull()
      .references(() => purchaseOrderLines.id, { onDelete: 'restrict' }),
    description: text('description').notNull(),
    unit: text('unit').notNull(),
    quantity: numeric('quantity', { precision: 16, scale: 3 }).notNull(),
    unitPrice: numeric('unit_price', { precision: 14, scale: 2 }).notNull(),
    taxRate: numeric('tax_rate', { precision: 5, scale: 2 }).notNull().default('0'),
    netAmount: numeric('net_amount', { precision: 14, scale: 2 }).notNull(),
    taxAmount: numeric('tax_amount', { precision: 14, scale: 2 }).notNull(),
    /** For a line with no stock behind it: the account it is booked to, chosen by staff. */
    glAccountId: uuid('gl_account_id').references(() => glAccounts.id, { onDelete: 'restrict' }),
  },
  (t) => [
    uniqueIndex('supplier_invoice_lines_pos_uidx').on(t.invoiceId, t.position),
    index('supplier_invoice_lines_po_line_idx').on(t.poLineId),
    check(
      'supplier_invoice_lines_amounts_chk',
      sql`${t.quantity} > 0 AND ${t.unitPrice} >= 0 AND ${t.netAmount} >= 0 AND ${t.taxAmount} >= 0`,
    ),
  ],
);

/** Stage 1: which received goods an invoice line is for, and how much of them. */
export const supplierInvoiceLineRgn = pgTable(
  'supplier_invoice_line_rgn',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    invoiceLineId: uuid('invoice_line_id')
      .notNull()
      .references(() => supplierInvoiceLines.id, { onDelete: 'cascade' }),
    rgnLineId: uuid('rgn_line_id')
      .notNull()
      .references(() => rgnLines.id, { onDelete: 'restrict' }),
    quantity: numeric('quantity', { precision: 16, scale: 3 }).notNull(),
  },
  (t) => [
    uniqueIndex('supplier_invoice_line_rgn_uidx').on(t.invoiceLineId, t.rgnLineId),
    index('supplier_invoice_line_rgn_rgn_idx').on(t.rgnLineId),
    check('supplier_invoice_line_rgn_qty_chk', sql`${t.quantity} > 0`),
  ],
);

/** The vendor's own delivery notes that the invoice claims payment for. Stage 1 matches each to a received goods note. */
export const supplierInvoiceDeliveryNotes = pgTable(
  'supplier_invoice_delivery_notes',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    invoiceId: uuid('invoice_id')
      .notNull()
      .references(() => supplierInvoices.id, { onDelete: 'cascade' }),
    noteNo: text('note_no').notNull(),
    noteDate: date('note_date', { mode: 'string' }).notNull(),
    fileId: uuid('file_id')
      .notNull()
      .references(() => vendorFiles.id, { onDelete: 'restrict' }),
    matchedRgnId: uuid('matched_rgn_id').references(() => rgns.id, { onDelete: 'restrict' }),
  },
  (t) => [uniqueIndex('supplier_invoice_dn_uidx').on(t.invoiceId, sql`lower(btrim(${t.noteNo}))`)],
);

/** The outcome of the last match, line by line. Replaced each time the match is run. */
export const supplierInvoiceMatches = pgTable(
  'supplier_invoice_matches',
  {
    invoiceLineId: uuid('invoice_line_id')
      .primaryKey()
      .references(() => supplierInvoiceLines.id, { onDelete: 'cascade' }),
    status: text('status').$type<'ok' | 'exception'>().notNull(),
    problems: jsonb('problems').$type<string[]>().notNull().default([]),
    priceDifference: numeric('price_difference', { precision: 14, scale: 2 })
      .notNull()
      .default('0'),
    quantityDifference: numeric('quantity_difference', { precision: 16, scale: 3 })
      .notNull()
      .default('0'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [check('supplier_invoice_matches_status_chk', sql`${t.status} IN ('ok','exception')`)],
);

export const supplierInvoiceEvents = pgTable(
  'supplier_invoice_events',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    invoiceId: uuid('invoice_id')
      .notNull()
      .references(() => supplierInvoices.id, { onDelete: 'cascade' }),
    event: text('event').notNull(),
    fromState: text('from_state'),
    toState: text('to_state'),
    reasonText: text('reason_text'),
    data: jsonb('data').$type<Record<string, unknown>>().notNull().default({}),
    actorType: text('actor_type').notNull(),
    actorId: text('actor_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('supplier_invoice_events_idx').on(t.invoiceId, t.id)],
);

/** The booked invoice. Never changes; a correction is a credit memo and a new invoice. */
export const purchaseInvoices = pgTable(
  'purchase_invoices',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    number: text('number').notNull(),
    supplierInvoiceId: uuid('supplier_invoice_id')
      .notNull()
      .references(() => supplierInvoices.id, { onDelete: 'restrict' }),
    vendorId: uuid('vendor_id')
      .notNull()
      .references(() => vendors.id, { onDelete: 'restrict' }),
    vendorInvoiceNo: text('vendor_invoice_no').notNull(),
    currency: text('currency').notNull(),
    invoiceDate: date('invoice_date', { mode: 'string' }).notNull(),
    dueDate: date('due_date', { mode: 'string' }),
    postingDate: date('posting_date', { mode: 'string' }).notNull(),
    subtotal: numeric('subtotal', { precision: 14, scale: 2 }).notNull(),
    taxTotal: numeric('tax_total', { precision: 14, scale: 2 }).notNull(),
    total: numeric('total', { precision: 14, scale: 2 }).notNull(),
    registerId: uuid('register_id').notNull(),
    ledgerEntryId: uuid('ledger_entry_id').notNull(),
    postedBy: text('posted_by'),
    postedAt: timestamp('posted_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('purchase_invoices_number_uidx').on(t.companyId, t.number),
    uniqueIndex('purchase_invoices_supplier_invoice_uidx').on(t.supplierInvoiceId),
    index('purchase_invoices_vendor_idx').on(t.vendorId, t.postedAt),
  ],
);

export type SupplierInvoiceRow = typeof supplierInvoices.$inferSelect;
export type SupplierInvoiceLineRow = typeof supplierInvoiceLines.$inferSelect;
export type PurchaseInvoiceRow = typeof purchaseInvoices.$inferSelect;

// ── Vendor payments (V-7) ──

export type VendorVoucherStatus =
  'draft' | 'pending_approval' | 'approved' | 'paid' | 'reversed' | 'cancelled';

/** The document that authorises one payment to one vendor: of invoices, or an advance. */
export const vendorPaymentVouchers = pgTable(
  'vendor_payment_vouchers',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    /** Given when it is approved, so abandoned drafts leave no gaps. */
    number: text('number'),
    /** What is paid. `source` is a payment to a payee that is not a supplier, made up of lines that each name the module they come from. */
    kind: text('kind').$type<'invoices' | 'advance' | 'on_account' | 'source'>().notNull(),
    status: text('status').$type<VendorVoucherStatus>().notNull().default('draft'),
    /** Who is paid. A supplier is the vendor; any other payee is named here and has no vendor. */
    payeeType: text('payee_type').$type<PayeeType>().notNull().default('vendor'),
    /** The payee's own record in the module it belongs to (an employee, a float), when it has one. */
    payeeRef: text('payee_ref'),
    payeeName: text('payee_name'),
    vendorId: uuid('vendor_id').references(() => vendors.id, { onDelete: 'restrict' }),
    currency: text('currency').notNull(),
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    methodId: uuid('method_id')
      .notNull()
      .references(() => paymentMethods.id, { onDelete: 'restrict' }),
    advanceId: uuid('advance_id').references(() => vendorAdvancePayments.id, {
      onDelete: 'restrict',
    }),
    narration: text('narration'),
    /** The vendor's bank account the money goes to, fixed when the voucher is approved; and how to recognise it. */
    vendorBankAccountId: uuid('vendor_bank_account_id').references(() => vendorBankAccounts.id, {
      onDelete: 'restrict',
    }),
    destination: text('destination'),
    createdBy: text('created_by'),
    submittedAt: timestamp('submitted_at', { withTimezone: true }),
    approvedBy: text('approved_by'),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    /** Decided at approval from the value: a third person must pay it. */
    needsThree: boolean('needs_three').notNull().default(false),
    sendBackReason: text('send_back_reason'),
    cancelReason: text('cancel_reason'),
    paidBy: text('paid_by'),
    paidAt: timestamp('paid_at', { withTimezone: true }),
    paidOn: date('paid_on', { mode: 'string' }),
    paymentReference: text('payment_reference'),
    registerId: uuid('register_id'),
    ledgerEntryId: uuid('ledger_entry_id'),
    reversedBy: text('reversed_by'),
    reversedAt: timestamp('reversed_at', { withTimezone: true }),
    reverseReason: text('reverse_reason'),
    reversalRegisterId: uuid('reversal_register_id'),
    /** How the payment settles: tax withheld, early-payment discount taken, a leftover closed as tolerance, and the cash that goes out. Fixed at approval. */
    withholdingAmount: numeric('withholding_amount', { precision: 14, scale: 2 })
      .notNull()
      .default('0'),
    discountAmount: numeric('discount_amount', { precision: 14, scale: 2 }).notNull().default('0'),
    toleranceAmount: numeric('tolerance_amount', { precision: 14, scale: 2 })
      .notNull()
      .default('0'),
    cashAmount: numeric('cash_amount', { precision: 14, scale: 2 }).notNull().default('0'),
    /** The run this voucher is paid in, when it is paid with others. */
    batchId: uuid('batch_id').references((): AnyPgColumn => vendorPaymentBatches.id, {
      onDelete: 'set null',
    }),
    /** The cheque number written for it, when the run is a cheque run. */
    chequeNo: text('cheque_no'),
    /** The bank statement line this payment was made from: the money had already left the bank, and the line is matched when the payment is recorded. */
    /** Base currency per one unit of the voucher's currency on the day it was paid. */
    rate: numeric('rate', { precision: 24, scale: 8 }).notNull().default('1'),
    /** The journal that books the exchange difference between the invoices' rates and this payment's rate, in the books' currency. */
    fxRegisterId: uuid('fx_register_id'),
    /** What the business gained (positive) or lost (negative) on the exchange between the rates, in the books' currency. */
    fxDifference: numeric('fx_difference', { precision: 14, scale: 2 }).notNull().default('0'),
    statementLineId: bigint('statement_line_id', { mode: 'number' }).references(
      () => bankStatementLines.id,
      { onDelete: 'restrict' },
    ),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('vendor_payment_vouchers_statement_line_uidx')
      .on(t.statementLineId)
      .where(sql`${t.statementLineId} IS NOT NULL AND ${t.status} <> 'cancelled'`),
    index('vendor_payment_vouchers_batch_idx')
      .on(t.batchId)
      .where(sql`${t.batchId} IS NOT NULL`),
    // One cheque number is written once on one way of paying (one cheque book), while the voucher is alive.
    uniqueIndex('vendor_payment_vouchers_cheque_uidx')
      .on(t.methodId, t.chequeNo)
      .where(sql`${t.chequeNo} IS NOT NULL AND ${t.status} IN ('approved','paid')`),
    uniqueIndex('vendor_payment_vouchers_number_uidx')
      .on(t.companyId, t.number)
      .where(sql`${t.number} IS NOT NULL`),
    // An advance document is paid by one voucher at a time.
    uniqueIndex('vendor_payment_vouchers_advance_uidx')
      .on(t.advanceId)
      .where(
        sql`${t.advanceId} IS NOT NULL AND ${t.status} IN ('draft','pending_approval','approved','paid')`,
      ),
    index('vendor_payment_vouchers_company_idx').on(t.companyId, t.status, t.createdAt),
    index('vendor_payment_vouchers_vendor_idx').on(t.vendorId, t.createdAt),
    check(
      'vendor_payment_vouchers_status_chk',
      sql`${t.status} IN ('draft','pending_approval','approved','paid','reversed','cancelled')`,
    ),
    check('vendor_payment_vouchers_amount_chk', sql`${t.amount} > 0`),
    check(
      'vendor_payment_vouchers_settle_chk',
      sql`${t.withholdingAmount} >= 0 AND ${t.discountAmount} >= 0 AND ${t.toleranceAmount} >= 0 AND ${t.cashAmount} >= 0 AND ${t.cashAmount} = ${t.amount} - ${t.discountAmount} - ${t.withholdingAmount}`,
    ),
    check(
      'vendor_payment_vouchers_payee_chk',
      sql`(${t.payeeType} = 'vendor' AND ${t.vendorId} IS NOT NULL) OR (${t.payeeType} IN ('employee','authority','custodian','other') AND ${t.vendorId} IS NULL AND ${t.payeeName} IS NOT NULL AND ${t.kind} = 'source')`,
    ),
    check(
      'vendor_payment_vouchers_advance_chk',
      sql`(${t.kind} = 'advance') = (${t.advanceId} IS NOT NULL)`,
    ),
    check(
      'vendor_payment_vouchers_payer_chk',
      sql`NOT ${t.needsThree} OR ${t.paidBy} IS NULL OR (${t.paidBy} IS DISTINCT FROM ${t.createdBy} AND ${t.paidBy} IS DISTINCT FROM ${t.approvedBy})`,
    ),
    check(
      'vendor_payment_vouchers_paid_chk',
      sql`${t.status} NOT IN ('paid','reversed') OR (${t.registerId} IS NOT NULL AND (${t.ledgerEntryId} IS NOT NULL OR ${t.payeeType} <> 'vendor') AND ${t.paidBy} IS NOT NULL AND ${t.paymentReference} IS NOT NULL)`,
    ),
  ],
);

/** Which booked invoices a voucher pays, and how much of each. */
export const vendorPaymentVoucherLines = pgTable(
  'vendor_payment_voucher_lines',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    voucherId: uuid('voucher_id')
      .notNull()
      .references(() => vendorPaymentVouchers.id, { onDelete: 'cascade' }),
    purchaseInvoiceId: uuid('purchase_invoice_id')
      .notNull()
      .references(() => purchaseInvoices.id, { onDelete: 'restrict' }),
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    /** Close what is left on the invoice after this payment as tolerance. */
    closeRemainder: boolean('close_remainder').notNull().default(false),
    discount: numeric('discount', { precision: 14, scale: 2 }).notNull().default('0'),
    tolerance: numeric('tolerance', { precision: 14, scale: 2 }).notNull().default('0'),
    withholdingBase: numeric('withholding_base', { precision: 14, scale: 2 })
      .notNull()
      .default('0'),
    withholding: numeric('withholding', { precision: 14, scale: 2 }).notNull().default('0'),
  },
  (t) => [
    uniqueIndex('vendor_payment_voucher_lines_uidx').on(t.voucherId, t.purchaseInvoiceId),
    index('vendor_payment_voucher_lines_invoice_idx').on(t.purchaseInvoiceId),
    check('vendor_payment_voucher_lines_amount_chk', sql`${t.amount} > 0`),
  ],
);

export const vendorPaymentEvents = pgTable(
  'vendor_payment_events',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    voucherId: uuid('voucher_id')
      .notNull()
      .references(() => vendorPaymentVouchers.id, { onDelete: 'cascade' }),
    event: text('event').notNull(),
    fromStatus: text('from_status'),
    toStatus: text('to_status'),
    reasonText: text('reason_text'),
    data: jsonb('data').$type<Record<string, unknown>>().notNull().default({}),
    actorType: text('actor_type').notNull(),
    actorId: text('actor_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('vendor_payment_events_idx').on(t.voucherId, t.id)],
);

export type PayeeType = 'vendor' | 'employee' | 'authority' | 'custodian' | 'other';

/**
 * The lines of a payment to a payee that is not a supplier. Each says which module the thing being paid comes from (`source_type`,
 * `source_id`), what it is, how much of it is paid and the account debited when it is paid.
 */
export const paymentVoucherLines = pgTable(
  'payment_voucher_lines',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    voucherId: uuid('voucher_id')
      .notNull()
      .references(() => vendorPaymentVouchers.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    sourceType: text('source_type').notNull(),
    sourceId: text('source_id'),
    description: text('description').notNull(),
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    glAccountId: uuid('gl_account_id')
      .notNull()
      .references(() => glAccounts.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('payment_voucher_lines_position_uidx').on(t.voucherId, t.position),
    index('payment_voucher_lines_source_idx').on(t.sourceType, t.sourceId),
    check('payment_voucher_lines_amount_chk', sql`${t.amount} > 0`),
  ],
);

export type VendorPaymentVoucherRow = typeof vendorPaymentVouchers.$inferSelect;

export type VendorBatchStatus =
  'draft' | 'pending_approval' | 'approved' | 'released' | 'confirmed' | 'cancelled';

/** Vouchers paid together: suggested from what is due, approved as one, released as a bank file or a cheque run, confirmed when paid. */
export const vendorPaymentBatches = pgTable(
  'vendor_payment_batches',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    number: text('number'),
    status: text('status').$type<VendorBatchStatus>().notNull().default('draft'),
    methodId: uuid('method_id')
      .notNull()
      .references(() => paymentMethods.id, { onDelete: 'restrict' }),
    currency: text('currency').notNull(),
    /** The day the bank should pay (or the cheques are dated). */
    executionDate: date('execution_date', { mode: 'string' }).notNull(),
    total: numeric('total', { precision: 14, scale: 2 }).notNull().default('0'),
    itemCount: integer('item_count').notNull().default(0),
    /** csv | pain001 (bank transfer), cheque (cheque run), none (paid another way). */
    format: text('format').$type<'csv' | 'pain001' | 'cheque' | 'none'>(),
    /** The file is not kept (it carries account numbers): this fingerprint proves a rebuilt file is the one that was made. */
    contentSha256: text('content_sha256'),
    fileCreatedAt: timestamp('file_created_at', { withTimezone: true }),
    downloads: integer('downloads').notNull().default(0),
    firstChequeNo: text('first_cheque_no'),
    note: text('note'),
    createdBy: text('created_by'),
    submittedAt: timestamp('submitted_at', { withTimezone: true }),
    approvedBy: text('approved_by'),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    releasedBy: text('released_by'),
    releasedAt: timestamp('released_at', { withTimezone: true }),
    confirmedBy: text('confirmed_by'),
    confirmedAt: timestamp('confirmed_at', { withTimezone: true }),
    bankReference: text('bank_reference'),
    cancelReason: text('cancel_reason'),
    cancelledBy: text('cancelled_by'),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('vendor_payment_batches_number_uidx')
      .on(t.companyId, t.number)
      .where(sql`${t.number} IS NOT NULL`),
    index('vendor_payment_batches_company_idx').on(t.companyId, t.status, t.createdAt),
    check(
      'vendor_payment_batches_status_chk',
      sql`${t.status} IN ('draft','pending_approval','approved','released','confirmed','cancelled')`,
    ),
    // Whoever released the run cannot be the one who confirms the bank paid it.
    check(
      'vendor_payment_batches_confirmer_chk',
      sql`${t.confirmedBy} IS NULL OR ${t.confirmedBy} IS DISTINCT FROM ${t.releasedBy}`,
    ),
  ],
);

export const vendorPaymentBatchEvents = pgTable(
  'vendor_payment_batch_events',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    batchId: uuid('batch_id')
      .notNull()
      .references(() => vendorPaymentBatches.id, { onDelete: 'cascade' }),
    event: text('event').notNull(),
    fromStatus: text('from_status'),
    toStatus: text('to_status'),
    reasonText: text('reason_text'),
    data: jsonb('data').$type<Record<string, unknown>>().notNull().default({}),
    actorType: text('actor_type').notNull(),
    actorId: text('actor_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('vendor_payment_batch_events_idx').on(t.batchId, t.id)],
);

export type VendorPaymentBatchRow = typeof vendorPaymentBatches.$inferSelect;

// ── Withholding tax (V-7) ──

/** A kind of tax withheld from vendors: its rate and what it is taken on. Data, never code. */
export const withholdingCodes = pgTable(
  'withholding_codes',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    code: text('code').notNull(),
    name: text('name').notNull(),
    ratePercent: numeric('rate_percent', { precision: 5, scale: 2 }).notNull(),
    /** net: the part of what is paid that is the invoice before tax. gross: all of what is paid. */
    base: text('base').$type<'net' | 'gross'>().notNull().default('net'),
    active: boolean('active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('withholding_codes_company_code_uidx').on(t.companyId, sql`lower(${t.code})`),
    check('withholding_codes_rate_chk', sql`${t.ratePercent} > 0 AND ${t.ratePercent} <= 100`),
    check('withholding_codes_base_chk', sql`${t.base} IN ('net','gross')`),
  ],
);

/** What the vendor is given as proof of the tax withheld from a payment. Never edited; a reversed payment cancels it. */
export const withholdingCertificates = pgTable(
  'withholding_certificates',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    number: text('number').notNull(),
    vendorId: uuid('vendor_id')
      .notNull()
      .references(() => vendors.id, { onDelete: 'restrict' }),
    voucherId: uuid('voucher_id')
      .notNull()
      .references(() => vendorPaymentVouchers.id, { onDelete: 'restrict' }),
    status: text('status').$type<'issued' | 'cancelled'>().notNull().default('issued'),
    paidOn: date('paid_on', { mode: 'string' }).notNull(),
    /** The month the tax was withheld in (YYYY-MM): what the tax return is made from. */
    period: text('period').notNull(),
    codeName: text('code_name').notNull(),
    ratePercent: numeric('rate_percent', { precision: 5, scale: 2 }).notNull(),
    baseAmount: numeric('base_amount', { precision: 14, scale: 2 }).notNull(),
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    currency: text('currency').notNull(),
    cancelReason: text('cancel_reason'),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    createdBy: text('created_by'),
    issuedAt: timestamp('issued_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('withholding_certificates_number_uidx').on(t.companyId, t.number),
    uniqueIndex('withholding_certificates_voucher_uidx').on(t.voucherId),
    index('withholding_certificates_vendor_idx').on(t.vendorId, t.issuedAt),
    index('withholding_certificates_period_idx').on(t.companyId, t.period),
    check('withholding_certificates_status_chk', sql`${t.status} IN ('issued','cancelled')`),
    check('withholding_certificates_amount_chk', sql`${t.amount} > 0 AND ${t.baseAmount} > 0`),
  ],
);

export type WithholdingCodeRow = typeof withholdingCodes.$inferSelect;
export type WithholdingCertificateRow = typeof withholdingCertificates.$inferSelect;

/** The result of comparing the vendor ledger with the general ledger's payables and prepayments accounts, kept each time it is run. */
export const payablesChecks = pgTable(
  'payables_checks',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    ranAt: timestamp('ran_at', { withTimezone: true }).notNull().defaultNow(),
    /** A person's id, or 'system' for the nightly run. */
    ranBy: text('ran_by').notNull(),
    ok: boolean('ok').notNull(),
    differences: integer('differences').notNull().default(0),
    rows: jsonb('rows')
      .$type<
        {
          accountId: string;
          accountNo: string;
          accountName: string;
          purpose: 'payables' | 'prepayments';
          ledgerCents: number;
          glCents: number;
          diffCents: number;
        }[]
      >()
      .notNull()
      .default([]),
    drift: jsonb('drift')
      .$type<{ id: string; documentNo: string; remaining: string; detailed: string }[]>()
      .notNull()
      .default([]),
  },
  (t) => [index('payables_checks_company_idx').on(t.companyId, t.ranAt)],
);

// ── Credit memos from vendors (V-7) ──

export type VendorCreditMemoState =
  'draft' | 'submitted' | 'received' | 'approved' | 'posted' | 'returned' | 'rejected' | 'closed';

/**
 * A credit note the vendor sends for a booked invoice (over-billing, a price correction, a quantity billed that was not delivered).
 * The vendor makes it in the portal, staff review and approve it, and booking it reduces what is owed.
 */
export const vendorCreditMemos = pgTable(
  'vendor_credit_memos',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    /** Given at the first submission. */
    number: text('number'),
    vendorId: uuid('vendor_id')
      .notNull()
      .references(() => vendors.id, { onDelete: 'restrict' }),
    invoiceId: uuid('invoice_id')
      .notNull()
      .references(() => purchaseInvoices.id, { onDelete: 'restrict' }),
    vendorCreditNo: text('vendor_credit_no').notNull(),
    state: text('state').$type<VendorCreditMemoState>().notNull().default('draft'),
    revision: integer('revision').notNull().default(1),
    currency: text('currency').notNull(),
    creditDate: date('credit_date', { mode: 'string' }).notNull(),
    reason: text('reason').notNull().default(''),
    notes: text('notes'),
    /** The vendor's own credit note, required to submit. */
    fileId: uuid('file_id').references(() => vendorFiles.id, { onDelete: 'restrict' }),
    subtotal: numeric('subtotal', { precision: 14, scale: 2 }).notNull().default('0'),
    taxTotal: numeric('tax_total', { precision: 14, scale: 2 }).notNull().default('0'),
    total: numeric('total', { precision: 14, scale: 2 }).notNull().default('0'),
    createdByPortalUser: text('created_by_portal_user'),
    submittedAt: timestamp('submitted_at', { withTimezone: true }),
    assignedTo: text('assigned_to'),
    firstActionAt: timestamp('first_action_at', { withTimezone: true }),
    approvedBy: text('approved_by'),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    returnReasonCode: text('return_reason_code'),
    returnNote: text('return_note'),
    rejectReasonCode: text('reject_reason_code'),
    rejectNote: text('reject_note'),
    closeReason: text('close_reason'),
    postedAt: timestamp('posted_at', { withTimezone: true }),
    postedBy: text('posted_by'),
    registerId: uuid('register_id'),
    ledgerEntryId: uuid('ledger_entry_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('vendor_credit_memos_number_uidx')
      .on(t.companyId, t.number)
      .where(sql`${t.number} IS NOT NULL`),
    uniqueIndex('vendor_credit_memos_vendor_no_uidx')
      .on(t.vendorId, sql`regexp_replace(lower(${t.vendorCreditNo}), '[[:space:]]+', '', 'g')`)
      .where(sql`${t.state} NOT IN ('closed','rejected')`),
    index('vendor_credit_memos_queue_idx').on(t.companyId, t.state, t.submittedAt),
    index('vendor_credit_memos_invoice_idx').on(t.invoiceId),
    index('vendor_credit_memos_vendor_idx').on(t.vendorId, t.createdAt),
    check(
      'vendor_credit_memos_state_chk',
      sql`${t.state} IN ('draft','submitted','received','approved','posted','returned','rejected','closed')`,
    ),
    check(
      'vendor_credit_memos_total_chk',
      sql`${t.subtotal} >= 0 AND ${t.taxTotal} >= 0 AND ${t.total} = ${t.subtotal} + ${t.taxTotal}`,
    ),
    check(
      'vendor_credit_memos_posted_chk',
      sql`${t.state} <> 'posted' OR (${t.registerId} IS NOT NULL AND ${t.ledgerEntryId} IS NOT NULL)`,
    ),
    // Whoever took a credit memo cannot approve it.
  ],
);

export const vendorCreditMemoLines = pgTable(
  'vendor_credit_memo_lines',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    memoId: uuid('memo_id')
      .notNull()
      .references(() => vendorCreditMemos.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    invoiceLineId: uuid('invoice_line_id')
      .notNull()
      .references(() => supplierInvoiceLines.id, { onDelete: 'restrict' }),
    description: text('description').notNull(),
    unit: text('unit').notNull(),
    /** quantity: some of what was billed is credited, at the price billed. price: all of it was billed too dear, by this much a unit. */
    mode: text('mode').$type<'quantity' | 'price'>().notNull(),
    quantity: numeric('quantity', { precision: 16, scale: 3 }).notNull(),
    unitPrice: numeric('unit_price', { precision: 14, scale: 2 }).notNull(),
    taxRate: numeric('tax_rate', { precision: 5, scale: 2 }).notNull().default('0'),
    netAmount: numeric('net_amount', { precision: 14, scale: 2 }).notNull(),
    taxAmount: numeric('tax_amount', { precision: 14, scale: 2 }).notNull(),
  },
  (t) => [
    uniqueIndex('vendor_credit_memo_lines_pos_uidx').on(t.memoId, t.position),
    uniqueIndex('vendor_credit_memo_lines_line_uidx').on(t.memoId, t.invoiceLineId),
    index('vendor_credit_memo_lines_invoice_line_idx').on(t.invoiceLineId),
    check(
      'vendor_credit_memo_lines_chk',
      sql`${t.mode} IN ('quantity','price') AND ${t.quantity} > 0 AND ${t.unitPrice} > 0 AND ${t.netAmount} > 0 AND ${t.taxAmount} >= 0`,
    ),
  ],
);

export const vendorCreditMemoEvents = pgTable(
  'vendor_credit_memo_events',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    memoId: uuid('memo_id')
      .notNull()
      .references(() => vendorCreditMemos.id, { onDelete: 'cascade' }),
    event: text('event').notNull(),
    fromState: text('from_state'),
    toState: text('to_state'),
    reasonText: text('reason_text'),
    data: jsonb('data').$type<Record<string, unknown>>().notNull().default({}),
    actorType: text('actor_type').notNull(),
    actorId: text('actor_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('vendor_credit_memo_events_idx').on(t.memoId, t.id)],
);

export type VendorCreditMemoRow = typeof vendorCreditMemos.$inferSelect;
export type VendorCreditMemoLineRow = typeof vendorCreditMemoLines.$inferSelect;

// ── Petty cash (V-7) ──

/** A cash float kept by one custodian for small payments: its own cash account, limits, and a level it is topped back up to. */
export const pettyCashFloats = pgTable(
  'petty_cash_floats',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    code: text('code').notNull(),
    name: text('name').notNull(),
    /** The cash account of its own whose ledger is the float's balance. */
    bankAccountId: uuid('bank_account_id')
      .notNull()
      .references(() => bankAccounts.id, { onDelete: 'restrict' }),
    glAccountId: uuid('gl_account_id')
      .notNull()
      .references(() => glAccounts.id, { onDelete: 'restrict' }),
    custodianId: text('custodian_id').notNull(),
    currency: text('currency').notNull(),
    floatAmount: numeric('float_amount', { precision: 14, scale: 2 }).notNull(),
    perVoucherLimit: numeric('per_voucher_limit', { precision: 14, scale: 2 }).notNull(),
    dailyLimit: numeric('daily_limit', { precision: 14, scale: 2 }).notNull(),
    /** Below this balance no new voucher can be written until the float is topped up. */
    minimumBalance: numeric('minimum_balance', { precision: 14, scale: 2 }).notNull().default('0'),
    active: boolean('active').notNull().default(true),
    createdBy: text('created_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('petty_cash_floats_code_uidx').on(t.companyId, sql`lower(${t.code})`),
    uniqueIndex('petty_cash_floats_bank_uidx').on(t.bankAccountId),
    check(
      'petty_cash_floats_limits_chk',
      sql`${t.floatAmount} > 0 AND ${t.perVoucherLimit} > 0 AND ${t.dailyLimit} >= ${t.perVoucherLimit} AND ${t.minimumBalance} >= 0 AND ${t.minimumBalance} <= ${t.floatAmount}`,
    ),
  ],
);

export type PettyVoucherStatus =
  'draft' | 'pending_approval' | 'approved' | 'paid' | 'cancelled' | 'reversed';

/** A small payment out of a float: an expense with no vendor, or a small vendor invoice. */
export const pettyCashVouchers = pgTable(
  'petty_cash_vouchers',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    floatId: uuid('float_id')
      .notNull()
      .references(() => pettyCashFloats.id, { onDelete: 'restrict' }),
    /** Given when it is approved. */
    number: text('number'),
    status: text('status').$type<PettyVoucherStatus>().notNull().default('draft'),
    kind: text('kind').$type<'expense' | 'vendor_invoice'>().notNull(),
    payeeName: text('payee_name').notNull(),
    vendorId: uuid('vendor_id').references(() => vendors.id, { onDelete: 'restrict' }),
    purchaseInvoiceId: uuid('purchase_invoice_id').references(() => purchaseInvoices.id, {
      onDelete: 'restrict',
    }),
    expenseAccountId: uuid('expense_account_id').references(() => glAccounts.id, {
      onDelete: 'restrict',
    }),
    description: text('description').notNull(),
    /** The number on the receipt the payee gave. */
    receiptRef: text('receipt_ref').notNull(),
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    currency: text('currency').notNull(),
    createdBy: text('created_by'),
    submittedAt: timestamp('submitted_at', { withTimezone: true }),
    approvedBy: text('approved_by'),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    sendBackReason: text('send_back_reason'),
    paidBy: text('paid_by'),
    paidAt: timestamp('paid_at', { withTimezone: true }),
    paidOn: date('paid_on', { mode: 'string' }),
    registerId: uuid('register_id'),
    bankLedgerEntryId: bigint('bank_ledger_entry_id', { mode: 'number' }),
    ledgerEntryId: uuid('ledger_entry_id'),
    /** The top-up that put back the cash this voucher paid out. */
    replenishmentId: uuid('replenishment_id'),
    cancelReason: text('cancel_reason'),
    reversedBy: text('reversed_by'),
    reversedAt: timestamp('reversed_at', { withTimezone: true }),
    reverseReason: text('reverse_reason'),
    reversalRegisterId: uuid('reversal_register_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('petty_cash_vouchers_number_uidx')
      .on(t.companyId, t.number)
      .where(sql`${t.number} IS NOT NULL`),
    index('petty_cash_vouchers_float_idx').on(t.floatId, t.status, t.createdAt),
    index('petty_cash_vouchers_paid_idx')
      .on(t.floatId, t.paidOn)
      .where(sql`${t.status} = 'paid'`),
    index('petty_cash_vouchers_invoice_idx')
      .on(t.purchaseInvoiceId)
      .where(sql`${t.purchaseInvoiceId} IS NOT NULL`),
    check(
      'petty_cash_vouchers_status_chk',
      sql`${t.status} IN ('draft','pending_approval','approved','paid','cancelled','reversed')`,
    ),
    check('petty_cash_vouchers_amount_chk', sql`${t.amount} > 0`),
    check(
      'petty_cash_vouchers_kind_chk',
      sql`(${t.kind} = 'vendor_invoice') = (${t.purchaseInvoiceId} IS NOT NULL) AND (${t.kind} = 'vendor_invoice' OR ${t.expenseAccountId} IS NOT NULL)`,
    ),
    // The person who wrote a voucher cannot approve it (so a custodian never approves their own).
    check(
      'petty_cash_vouchers_paid_chk',
      sql`${t.status} NOT IN ('paid','reversed') OR (${t.registerId} IS NOT NULL AND ${t.paidBy} IS NOT NULL AND ${t.paidOn} IS NOT NULL)`,
    ),
  ],
);

export type PettyReplenishmentStatus = 'pending_approval' | 'approved' | 'paid' | 'cancelled';

/** Topping the float back up to its amount: money from a bank account to the float, listing the vouchers it covers. */
export const pettyCashReplenishments = pgTable(
  'petty_cash_replenishments',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    floatId: uuid('float_id')
      .notNull()
      .references(() => pettyCashFloats.id, { onDelete: 'restrict' }),
    number: text('number').notNull(),
    status: text('status').$type<PettyReplenishmentStatus>().notNull().default('pending_approval'),
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    fromMethodId: uuid('from_method_id')
      .notNull()
      .references(() => paymentMethods.id, { onDelete: 'restrict' }),
    /** What the custodian's count of the cash showed against the books, in words (the cash count itself is in Finance). */
    countNote: text('count_note'),
    /** The payment voucher that pays this top-up. Finance approves and pays it there, like any payment. */
    voucherId: uuid('voucher_id').references((): AnyPgColumn => vendorPaymentVouchers.id, { onDelete: 'restrict' }),
    createdBy: text('created_by'),
    approvedBy: text('approved_by'),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    paidBy: text('paid_by'),
    paidAt: timestamp('paid_at', { withTimezone: true }),
    paidOn: date('paid_on', { mode: 'string' }),
    reference: text('reference'),
    registerId: uuid('register_id'),
    cancelReason: text('cancel_reason'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('petty_cash_replenishments_number_uidx').on(t.companyId, t.number),
    index('petty_cash_replenishments_float_idx').on(t.floatId, t.status),
    check(
      'petty_cash_replenishments_status_chk',
      sql`${t.status} IN ('pending_approval','approved','paid','cancelled')`,
    ),
    check('petty_cash_replenishments_amount_chk', sql`${t.amount} > 0`),
    check(
      'petty_cash_replenishments_paid_chk',
      sql`${t.status} <> 'paid' OR (${t.registerId} IS NOT NULL AND ${t.paidBy} IS NOT NULL AND ${t.reference} IS NOT NULL)`,
    ),
  ],
);

export const pettyCashEvents = pgTable(
  'petty_cash_events',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    subjectType: text('subject_type').$type<'float' | 'voucher' | 'replenishment'>().notNull(),
    subjectId: uuid('subject_id').notNull(),
    event: text('event').notNull(),
    reasonText: text('reason_text'),
    data: jsonb('data').$type<Record<string, unknown>>().notNull().default({}),
    actorType: text('actor_type').notNull(),
    actorId: text('actor_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('petty_cash_events_idx').on(t.subjectType, t.subjectId, t.id)],
);

export type PettyCashFloatRow = typeof pettyCashFloats.$inferSelect;
export type PettyCashVoucherRow = typeof pettyCashVouchers.$inferSelect;
export type PettyCashReplenishmentRow = typeof pettyCashReplenishments.$inferSelect;

// ── Request limits ──

/** One row per key and window; the count rises by one per try. Old windows are removed when a new one starts. */
export const rateLimitHits = pgTable(
  'rate_limit_hits',
  {
    key: text('key').notNull(),
    windowStart: timestamp('window_start', { withTimezone: true }).notNull(),
    hits: integer('hits').notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.key, t.windowStart] }),
    index('rate_limit_hits_window_idx').on(t.windowStart),
    check('rate_limit_hits_hits_chk', sql`${t.hits} >= 0`),
  ],
);

// ── Refunds received from vendors (V-7 deferred item) ──

export type VendorRefundStatus = 'pending' | 'posted' | 'cancelled' | 'reversed';

/**
 * Money a vendor pays back to us: an overpayment, a payment on account, an advance or a credit memo that will not be used against
 * an invoice. It is set against that credit in the vendor ledger and books Dr bank / Cr payables (or prepayments).
 */
export const vendorRefunds = pgTable(
  'vendor_refunds',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    /** Given when the refund is posted. */
    number: text('number'),
    status: text('status').$type<VendorRefundStatus>().notNull().default('pending'),
    vendorId: uuid('vendor_id')
      .notNull()
      .references(() => vendors.id, { onDelete: 'restrict' }),
    /** The credit the refund is set against: a vendor ledger entry of a payment, an advance or a credit memo. */
    creditEntryId: uuid('credit_entry_id')
      .notNull()
      .references(() => vendorLedgerEntries.id, { onDelete: 'restrict' }),
    creditKind: text('credit_kind').$type<'payment' | 'advance' | 'credit_memo'>().notNull(),
    creditNo: text('credit_no').notNull(),
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    currency: text('currency').notNull(),
    /** The way of paying (and so the bank account) the money came in through. */
    methodId: uuid('method_id')
      .notNull()
      .references(() => paymentMethods.id, { onDelete: 'restrict' }),
    note: text('note'),
    reference: text('reference'),
    receivedOn: date('received_on', { mode: 'string' }),
    createdBy: text('created_by'),
    postedBy: text('posted_by'),
    postedAt: timestamp('posted_at', { withTimezone: true }),
    registerId: uuid('register_id'),
    ledgerEntryId: uuid('ledger_entry_id'),
    bankLedgerEntryId: bigint('bank_ledger_entry_id', { mode: 'number' }),
    cancelReason: text('cancel_reason'),
    reversedBy: text('reversed_by'),
    reversedAt: timestamp('reversed_at', { withTimezone: true }),
    reverseReason: text('reverse_reason'),
    reversalRegisterId: uuid('reversal_register_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('vendor_refunds_company_number_uidx')
      .on(t.companyId, t.number)
      .where(sql`${t.number} IS NOT NULL`),
    index('vendor_refunds_vendor_idx').on(t.vendorId, t.createdAt),
    index('vendor_refunds_credit_idx')
      .on(t.creditEntryId)
      .where(sql`${t.status} IN ('pending','posted')`),
    check(
      'vendor_refunds_status_chk',
      sql`${t.status} IN ('pending','posted','cancelled','reversed')`,
    ),
    check('vendor_refunds_kind_chk', sql`${t.creditKind} IN ('payment','advance','credit_memo')`),
    check('vendor_refunds_amount_chk', sql`${t.amount} > 0`),
    check(
      'vendor_refunds_poster_chk',
      sql`${t.postedBy} IS NULL OR ${t.postedBy} IS DISTINCT FROM ${t.createdBy}`,
    ),
    check(
      'vendor_refunds_posted_chk',
      sql`${t.status} NOT IN ('posted','reversed') OR (${t.number} IS NOT NULL AND ${t.reference} IS NOT NULL AND ${t.receivedOn} IS NOT NULL AND ${t.registerId} IS NOT NULL)`,
    ),
  ],
);

export const vendorRefundEvents = pgTable(
  'vendor_refund_events',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    refundId: uuid('refund_id')
      .notNull()
      .references(() => vendorRefunds.id, { onDelete: 'cascade' }),
    event: text('event').notNull(),
    reasonText: text('reason_text'),
    data: jsonb('data').$type<Record<string, unknown>>().notNull().default({}),
    actorType: text('actor_type').notNull(),
    actorId: text('actor_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('vendor_refund_events_idx').on(t.refundId, t.id)],
);

export type VendorRefundRow = typeof vendorRefunds.$inferSelect;

// ── Purchase returns (V-7 deferred item) ──

export type PurchaseReturnStatus = 'draft' | 'posted' | 'cancelled';

/** Goods sent back to the vendor after they were received: the stock goes out at cost, and the vendor's credit memo is expected. */
export const purchaseReturns = pgTable(
  'purchase_returns',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    /** Given when the return is posted. */
    number: text('number'),
    status: text('status').$type<PurchaseReturnStatus>().notNull().default('draft'),
    rgnId: uuid('rgn_id')
      .notNull()
      .references(() => rgns.id, { onDelete: 'restrict' }),
    poId: uuid('po_id')
      .notNull()
      .references(() => purchaseOrders.id, { onDelete: 'restrict' }),
    vendorId: uuid('vendor_id')
      .notNull()
      .references(() => vendors.id, { onDelete: 'restrict' }),
    returnDate: date('return_date', { mode: 'string' }).notNull(),
    reason: text('reason').notNull(),
    notes: text('notes'),
    /** The vendor's own reference for the return (a return authorisation, or the credit note it sends). */
    vendorReference: text('vendor_reference'),
    createdBy: text('created_by'),
    postedBy: text('posted_by'),
    postedAt: timestamp('posted_at', { withTimezone: true }),
    cancelReason: text('cancel_reason'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('purchase_returns_company_number_uidx')
      .on(t.companyId, t.number)
      .where(sql`${t.number} IS NOT NULL`),
    index('purchase_returns_rgn_idx').on(t.rgnId),
    index('purchase_returns_vendor_idx').on(t.vendorId, t.createdAt),
    check('purchase_returns_status_chk', sql`${t.status} IN ('draft','posted','cancelled')`),
    check(
      'purchase_returns_poster_chk',
      sql`${t.postedBy} IS NULL OR ${t.postedBy} IS DISTINCT FROM ${t.createdBy}`,
    ),
    check(
      'purchase_returns_posted_chk',
      sql`${t.status} <> 'posted' OR (${t.number} IS NOT NULL AND ${t.postedAt} IS NOT NULL)`,
    ),
  ],
);

export const purchaseReturnLines = pgTable(
  'purchase_return_lines',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    returnId: uuid('return_id')
      .notNull()
      .references(() => purchaseReturns.id, { onDelete: 'cascade' }),
    rgnLineId: uuid('rgn_line_id')
      .notNull()
      .references(() => rgnLines.id, { onDelete: 'restrict' }),
    poLineId: uuid('po_line_id')
      .notNull()
      .references(() => purchaseOrderLines.id, { onDelete: 'restrict' }),
    quantity: numeric('quantity', { precision: 16, scale: 3 }).notNull(),
    /** What the goods cost per unit, taken from the note when the return is posted. */
    unitCost: numeric('unit_cost', { precision: 14, scale: 4 }),
  },
  (t) => [
    uniqueIndex('purchase_return_lines_uidx').on(t.returnId, t.rgnLineId),
    index('purchase_return_lines_rgn_line_idx').on(t.rgnLineId),
    check('purchase_return_lines_qty_chk', sql`${t.quantity} > 0`),
  ],
);

/**
 * Stock sent back to a vendor that was not received on a goods note here (opening stock, stock found at a count, goods taken in before the
 * system). Posting takes the stock out and leaves the vendor's credit note to settle the money. Another person than the writer posts it.
 */
export const vendorStockReturns = pgTable(
  'vendor_stock_returns',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    /** Given when the return is posted, from the same series as the returns against a goods note. */
    number: text('number'),
    status: text('status').$type<PurchaseReturnStatus>().notNull().default('draft'),
    vendorId: uuid('vendor_id')
      .notNull()
      .references(() => vendors.id, { onDelete: 'restrict' }),
    returnDate: date('return_date', { mode: 'string' }).notNull(),
    reason: text('reason').notNull(),
    notes: text('notes'),
    vendorReference: text('vendor_reference'),
    createdBy: text('created_by'),
    postedBy: text('posted_by'),
    postedAt: timestamp('posted_at', { withTimezone: true }),
    cancelReason: text('cancel_reason'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('vendor_stock_returns_company_number_uidx')
      .on(t.companyId, t.number)
      .where(sql`${t.number} IS NOT NULL`),
    index('vendor_stock_returns_vendor_idx').on(t.vendorId, t.createdAt),
    index('vendor_stock_returns_company_idx').on(t.companyId, t.createdAt),
    check('vendor_stock_returns_status_chk', sql`${t.status} IN ('draft','posted','cancelled')`),
    check('vendor_stock_returns_poster_chk', sql`${t.postedBy} IS NULL OR ${t.postedBy} IS DISTINCT FROM ${t.createdBy}`),
    check('vendor_stock_returns_posted_chk', sql`${t.status} <> 'posted' OR (${t.number} IS NOT NULL AND ${t.postedAt} IS NOT NULL)`),
  ],
);

export const vendorStockReturnLines = pgTable(
  'vendor_stock_return_lines',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    returnId: uuid('return_id')
      .notNull()
      .references(() => vendorStockReturns.id, { onDelete: 'cascade' }),
    productId: text('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'restrict' }),
    quantity: numeric('quantity', { precision: 16, scale: 3 }).notNull(),
    /** What the goods cost per unit: typed by the writer, starting from the product's cost. */
    unitCost: numeric('unit_cost', { precision: 14, scale: 4 }).notNull(),
    /** For a product followed by batch: the batch the goods are taken from. Empty means the batch the rules choose. */
    lotCode: text('lot_code'),
  },
  (t) => [
    uniqueIndex('vendor_stock_return_lines_uidx').on(t.returnId, t.productId, sql`coalesce(lower(${t.lotCode}), '')`),
    index('vendor_stock_return_lines_product_idx').on(t.productId),
    check('vendor_stock_return_lines_qty_chk', sql`${t.quantity} > 0`),
    check('vendor_stock_return_lines_cost_chk', sql`${t.unitCost} >= 0`),
  ],
);

/**
 * A customer's request to send goods back, made from their own order page. The shop accepts it (which issues the credit note, with the goods
 * expected back) or declines it with a reason; the customer can withdraw it while it waits. One request waits per order at a time.
 */
export const returnRequests = pgTable(
  'return_requests',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    orderId: text('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'restrict' }),
    /** The signed-in customer's own id, set from the session. */
    requestedBy: text('requested_by').notNull(),
    lines: jsonb('lines').$type<{ productId: string; quantity: number }[]>().notNull(),
    reasonCode: text('reason_code').notNull(),
    note: text('note'),
    status: text('status').$type<'requested' | 'awaiting_goods' | 'awaiting_approval' | 'approved' | 'declined' | 'cancelled'>().notNull().default('requested'),
    /** Who started it: the customer from their own order, or staff for the customer. */
    origin: text('origin').$type<'customer' | 'staff'>().notNull().default('customer'),
    decidedBy: text('decided_by'),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    decisionNote: text('decision_note'),
    creditNoteId: uuid('credit_note_id').references(() => creditNotes.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('return_requests_one_waiting_uidx').on(t.orderId).where(sql`${t.status} IN ('requested','awaiting_goods','awaiting_approval')`),
    index('return_requests_company_status_idx').on(t.companyId, t.status, t.createdAt),
    index('return_requests_order_idx').on(t.orderId),
    check('return_requests_status_chk', sql`${t.status} IN ('requested','awaiting_goods','awaiting_approval','approved','declined','cancelled')`),
    check('return_requests_origin_chk', sql`${t.origin} IN ('customer','staff')`),
    check('return_requests_decided_chk', sql`${t.status} NOT IN ('approved','declined') OR (${t.decidedBy} IS NOT NULL AND ${t.decidedAt} IS NOT NULL)`),
    check('return_requests_declined_chk', sql`${t.status} <> 'declined' OR (${t.decisionNote} IS NOT NULL AND ${t.decisionNote} <> '')`),
  ],
);

export const purchaseReturnEvents = pgTable(
  'purchase_return_events',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    returnId: uuid('return_id')
      .notNull()
      .references(() => purchaseReturns.id, { onDelete: 'cascade' }),
    event: text('event').notNull(),
    reasonText: text('reason_text'),
    data: jsonb('data').$type<Record<string, unknown>>().notNull().default({}),
    actorType: text('actor_type').notNull(),
    actorId: text('actor_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('purchase_return_events_idx').on(t.returnId, t.id)],
);

export type PurchaseReturnRow = typeof purchaseReturns.$inferSelect;

// ── Purchase requisitions (design doc §23, now built) ──

export type RequisitionStatus =
  'draft' | 'submitted' | 'approved' | 'rejected' | 'converted' | 'cancelled';

/** An internal request to buy something: approved by another person, then turned into a request for quotation or an order. */
export const purchaseRequisitions = pgTable(
  'purchase_requisitions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    /** Given when it is first submitted, so abandoned drafts leave no gaps. */
    number: text('number'),
    status: text('status').$type<RequisitionStatus>().notNull().default('draft'),
    title: text('title').notNull(),
    purpose: text('purpose').notNull().default(''),
    categoryId: uuid('category_id')
      .notNull()
      .references(() => procurementCategories.id, { onDelete: 'restrict' }),
    branchId: uuid('branch_id').references(() => branches.id, { onDelete: 'set null' }),
    neededBy: date('needed_by', { mode: 'string' }),
    currency: text('currency').notNull(),
    estimatedTotal: numeric('estimated_total', { precision: 14, scale: 2 }).notNull().default('0'),
    requesterId: text('requester_id'),
    submittedAt: timestamp('submitted_at', { withTimezone: true }),
    decidedBy: text('decided_by'),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    rejectReason: text('reject_reason'),
    cancelReason: text('cancel_reason'),
    /** What it became: a request for quotation or an order. */
    convertedType: text('converted_type').$type<'rfq' | 'purchase_order'>(),
    convertedId: uuid('converted_id'),
    convertedAt: timestamp('converted_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('purchase_requisitions_company_number_uidx')
      .on(t.companyId, t.number)
      .where(sql`${t.number} IS NOT NULL`),
    index('purchase_requisitions_company_status_idx').on(t.companyId, t.status, t.createdAt),
    index('purchase_requisitions_requester_idx').on(t.requesterId, t.createdAt),
    check(
      'purchase_requisitions_status_chk',
      sql`${t.status} IN ('draft','submitted','approved','rejected','converted','cancelled')`,
    ),
    check(
      'purchase_requisitions_decider_chk',
      sql`${t.decidedBy} IS NULL OR ${t.decidedBy} IS DISTINCT FROM ${t.requesterId}`,
    ),
    check(
      'purchase_requisitions_converted_chk',
      sql`${t.status} <> 'converted' OR (${t.convertedType} IS NOT NULL AND ${t.convertedId} IS NOT NULL)`,
    ),
  ],
);

export const purchaseRequisitionLines = pgTable(
  'purchase_requisition_lines',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    requisitionId: uuid('requisition_id')
      .notNull()
      .references(() => purchaseRequisitions.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    productId: text('product_id').references(() => products.id, { onDelete: 'set null' }),
    description: text('description').notNull(),
    specification: text('specification'),
    quantity: numeric('quantity', { precision: 16, scale: 3 }).notNull(),
    unit: text('unit').notNull().default('each'),
    estimatedUnitPrice: numeric('estimated_unit_price', { precision: 14, scale: 2 })
      .notNull()
      .default('0'),
  },
  (t) => [
    index('purchase_requisition_lines_idx').on(t.requisitionId, t.position),
    // An approver reads a document's lines largest first, a page at a time, however many there are.
    index('purchase_requisition_lines_value_idx').on(t.requisitionId, sql`(${t.quantity} * ${t.estimatedUnitPrice}) desc`, t.id),
    check(
      'purchase_requisition_lines_qty_chk',
      sql`${t.quantity} > 0 AND ${t.estimatedUnitPrice} >= 0`,
    ),
  ],
);

export const purchaseRequisitionEvents = pgTable(
  'purchase_requisition_events',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    requisitionId: uuid('requisition_id')
      .notNull()
      .references(() => purchaseRequisitions.id, { onDelete: 'cascade' }),
    event: text('event').notNull(),
    reasonText: text('reason_text'),
    data: jsonb('data').$type<Record<string, unknown>>().notNull().default({}),
    actorType: text('actor_type').notNull(),
    actorId: text('actor_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('purchase_requisition_events_idx').on(t.requisitionId, t.id)],
);

export type PurchaseRequisitionRow = typeof purchaseRequisitions.$inferSelect;

// ── Blanket orders / contracts (design doc §23, now built) ──

export type ContractStatus = 'draft' | 'pending_approval' | 'active' | 'closed' | 'cancelled';

/**
 * An agreement with a vendor for a period: agreed prices, and optionally the most that may be bought (in quantity per line, and in
 * value overall). Orders are called off against it; what has been called off is counted from those orders, never kept as a second figure.
 */
export const vendorContracts = pgTable(
  'vendor_contracts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    /** Given when it is approved. */
    number: text('number'),
    status: text('status').$type<ContractStatus>().notNull().default('draft'),
    vendorId: uuid('vendor_id')
      .notNull()
      .references(() => vendors.id, { onDelete: 'restrict' }),
    categoryId: uuid('category_id')
      .notNull()
      .references(() => procurementCategories.id, { onDelete: 'restrict' }),
    title: text('title').notNull(),
    currency: text('currency').notNull(),
    validFrom: date('valid_from', { mode: 'string' }).notNull(),
    validTo: date('valid_to', { mode: 'string' }).notNull(),
    /** The most all orders called off may come to, with tax. Empty means no ceiling. */
    maxValue: numeric('max_value', { precision: 14, scale: 2 }),
    terms: text('terms'),
    createdBy: text('created_by'),
    submittedAt: timestamp('submitted_at', { withTimezone: true }),
    approvedBy: text('approved_by'),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    rejectReason: text('reject_reason'),
    closeReason: text('close_reason'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('vendor_contracts_company_number_uidx')
      .on(t.companyId, t.number)
      .where(sql`${t.number} IS NOT NULL`),
    index('vendor_contracts_vendor_idx').on(t.vendorId, t.status),
    index('vendor_contracts_company_status_idx').on(t.companyId, t.status, t.validTo),
    check(
      'vendor_contracts_status_chk',
      sql`${t.status} IN ('draft','pending_approval','active','closed','cancelled')`,
    ),
    check('vendor_contracts_period_chk', sql`${t.validFrom} <= ${t.validTo}`),
    check('vendor_contracts_max_chk', sql`${t.maxValue} IS NULL OR ${t.maxValue} > 0`),
    check(
      'vendor_contracts_active_chk',
      sql`${t.status} NOT IN ('active','closed') OR ${t.number} IS NOT NULL`,
    ),
  ],
);

export const vendorContractLines = pgTable(
  'vendor_contract_lines',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    contractId: uuid('contract_id')
      .notNull()
      .references(() => vendorContracts.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    productId: text('product_id').references(() => products.id, { onDelete: 'set null' }),
    description: text('description').notNull(),
    specification: text('specification'),
    unit: text('unit').notNull(),
    unitPrice: numeric('unit_price', { precision: 14, scale: 2 }).notNull(),
    discountPercent: numeric('discount_percent', { precision: 5, scale: 2 }).notNull().default('0'),
    taxRate: numeric('tax_rate', { precision: 5, scale: 2 }).notNull().default('0'),
    /** The most that may be ordered on this line over the whole contract. Empty means no limit on the line. */
    maxQuantity: numeric('max_quantity', { precision: 16, scale: 3 }),
  },
  (t) => [
    index('vendor_contract_lines_idx').on(t.contractId, t.position),
    check(
      'vendor_contract_lines_chk',
      sql`${t.unitPrice} >= 0 AND ${t.discountPercent} BETWEEN 0 AND 100 AND (${t.maxQuantity} IS NULL OR ${t.maxQuantity} > 0)`,
    ),
  ],
);

export const vendorContractEvents = pgTable(
  'vendor_contract_events',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    contractId: uuid('contract_id')
      .notNull()
      .references(() => vendorContracts.id, { onDelete: 'cascade' }),
    event: text('event').notNull(),
    reasonText: text('reason_text'),
    data: jsonb('data').$type<Record<string, unknown>>().notNull().default({}),
    actorType: text('actor_type').notNull(),
    actorId: text('actor_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('vendor_contract_events_idx').on(t.contractId, t.id)],
);

export type VendorContractRow = typeof vendorContracts.$inferSelect;
export type VendorContractLineRow = typeof vendorContractLines.$inferSelect;

// ── Landed costs (design doc §23, now built) ──

export type LandedCostStatus = 'draft' | 'posted' | 'cancelled';

/**
 * A charge on top of what goods cost (freight, duty, insurance), spread over the lines of one received goods note and added to
 * what the goods in stock cost. Posting changes the products' cost, which the books follow through the existing stock revaluation.
 */
export const landedCosts = pgTable(
  'landed_costs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    /** Given when it is posted. */
    number: text('number'),
    status: text('status').$type<LandedCostStatus>().notNull().default('draft'),
    rgnId: uuid('rgn_id')
      .notNull()
      .references(() => rgns.id, { onDelete: 'restrict' }),
    vendorId: uuid('vendor_id')
      .notNull()
      .references(() => vendors.id, { onDelete: 'restrict' }),
    kind: text('kind').notNull(),
    description: text('description').notNull(),
    /** The invoice or document the charge came on. */
    reference: text('reference').notNull(),
    /** In the books' own currency. */
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    /** How it is spread: by the value of the goods, or by their quantity. */
    method: text('method').$type<'value' | 'quantity' | 'weight' | 'volume'>().notNull().default('value'),
    createdBy: text('created_by'),
    postedBy: text('posted_by'),
    postedAt: timestamp('posted_at', { withTimezone: true }),
    cancelReason: text('cancel_reason'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('landed_costs_company_number_uidx')
      .on(t.companyId, t.number)
      .where(sql`${t.number} IS NOT NULL`),
    // One charge document is added once: the same reference on the same note and kind cannot be posted twice.
    uniqueIndex('landed_costs_reference_uidx')
      .on(t.rgnId, t.kind, sql`lower(${t.reference})`)
      .where(sql`${t.status} <> 'cancelled'`),
    index('landed_costs_rgn_idx').on(t.rgnId),
    check('landed_costs_status_chk', sql`${t.status} IN ('draft','posted','cancelled')`),
    check('landed_costs_method_chk', sql`${t.method} IN ('value','quantity','weight','volume')`),
    check('landed_costs_amount_chk', sql`${t.amount} > 0`),
    check(
      'landed_costs_poster_chk',
      sql`${t.postedBy} IS NULL OR ${t.postedBy} IS DISTINCT FROM ${t.createdBy}`,
    ),
    check(
      'landed_costs_posted_chk',
      sql`${t.status} <> 'posted' OR (${t.number} IS NOT NULL AND ${t.postedAt} IS NOT NULL)`,
    ),
  ],
);

/** What the charge added to each product, fixed when it is posted. */
export const landedCostLines = pgTable(
  'landed_cost_lines',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    landedCostId: uuid('landed_cost_id')
      .notNull()
      .references(() => landedCosts.id, { onDelete: 'cascade' }),
    rgnLineId: uuid('rgn_line_id')
      .notNull()
      .references(() => rgnLines.id, { onDelete: 'restrict' }),
    productId: text('product_id').notNull(),
    quantity: numeric('quantity', { precision: 16, scale: 3 }).notNull(),
    share: numeric('share', { precision: 14, scale: 2 }).notNull(),
    costBefore: numeric('cost_before', { precision: 14, scale: 2 }),
    costAfter: numeric('cost_after', { precision: 14, scale: 2 }),
    /** What reached the stock value: units in stock times the change in cost (the cost is kept to the cent, so this can differ from the share by a few cents). */
    capitalised: numeric('capitalised', { precision: 14, scale: 2 }),
  },
  (t) => [
    uniqueIndex('landed_cost_lines_uidx').on(t.landedCostId, t.rgnLineId),
    index('landed_cost_lines_rgn_line_idx').on(t.rgnLineId),
  ],
);

export const landedCostEvents = pgTable(
  'landed_cost_events',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    landedCostId: uuid('landed_cost_id')
      .notNull()
      .references(() => landedCosts.id, { onDelete: 'cascade' }),
    event: text('event').notNull(),
    reasonText: text('reason_text'),
    data: jsonb('data').$type<Record<string, unknown>>().notNull().default({}),
    actorType: text('actor_type').notNull(),
    actorId: text('actor_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('landed_cost_events_idx').on(t.landedCostId, t.id)],
);

export type LandedCostRow = typeof landedCosts.$inferSelect;

// ── Vendor scorecards (design doc §23, now built) ──

/** What a scorecard is made of: a measure taken from documents, or a rating a person gives. Weights are the company's. */
export const scorecardCriteria = pgTable(
  'scorecard_criteria',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    code: text('code').notNull(),
    name: text('name').notNull(),
    /** on_time, accepted, invoice_accuracy and rfq_response are measured; rating is given by a person. */
    source: text('source')
      .$type<'on_time' | 'accepted' | 'invoice_accuracy' | 'rfq_response' | 'rating'>()
      .notNull(),
    weight: integer('weight').notNull(),
    active: boolean('active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('scorecard_criteria_code_uidx').on(t.companyId, sql`lower(${t.code})`),
    check(
      'scorecard_criteria_source_chk',
      sql`${t.source} IN ('on_time','accepted','invoice_accuracy','rfq_response','rating')`,
    ),
    check('scorecard_criteria_weight_chk', sql`${t.weight} BETWEEN 1 AND 100`),
  ],
);

/** One person's rating of a vendor on the day: kept, never changed. */
export const vendorReviews = pgTable(
  'vendor_reviews',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    vendorId: uuid('vendor_id')
      .notNull()
      .references(() => vendors.id, { onDelete: 'restrict' }),
    reviewerId: text('reviewer_id'),
    comment: text('comment'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('vendor_reviews_vendor_idx').on(t.vendorId, t.createdAt)],
);

export const vendorReviewRatings = pgTable(
  'vendor_review_ratings',
  {
    reviewId: uuid('review_id')
      .notNull()
      .references(() => vendorReviews.id, { onDelete: 'cascade' }),
    criterionId: uuid('criterion_id')
      .notNull()
      .references(() => scorecardCriteria.id, { onDelete: 'restrict' }),
    rating: integer('rating').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.reviewId, t.criterionId] }),
    index('vendor_review_ratings_criterion_idx').on(t.criterionId),
    check('vendor_review_ratings_chk', sql`${t.rating} BETWEEN 1 AND 5`),
  ],
);

export type ScorecardCriterionRow = typeof scorecardCriteria.$inferSelect;

// ── Foreign currency on the payables side ──

/** What open foreign-currency payables were worth at a day's rate against what the books carry them at; undone the next day. */
export const payablesRevaluations = pgTable(
  'payables_revaluations',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    asOf: date('as_of', { mode: 'string' }).notNull(),
    rates: jsonb('rates').$type<Record<string, string>>().notNull(),
    /** What it added to what is owed, in the books' currency (a loss is positive). */
    net: numeric('net', { precision: 14, scale: 2 }).notNull(),
    groups: jsonb('groups')
      .$type<Record<string, { net: string; register: string; reversal: string | null }>>()
      .notNull(),
    reversedAt: timestamp('reversed_at', { withTimezone: true }),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('payables_revaluations_day_uidx').on(t.companyId, t.asOf),
    index('payables_revaluations_open_idx')
      .on(t.companyId)
      .where(sql`${t.reversedAt} IS NULL`),
  ],
);

export type PayablesRevaluationRow = typeof payablesRevaluations.$inferSelect;

/**
 * A shopper's review of a product. Shown only once a person at the company has approved it (`status = 'approved'`).
 * One review per person per product (a change goes back to `pending`). The product's `rating` and `review_count` are
 * kept in step with the approved reviews in the same transaction that approves, rejects, changes or deletes one.
 */
export const productReviews = pgTable(
  'product_reviews',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    productId: text('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    /** The signed-in account that wrote it (taken from the session, never from the browser). */
    reviewerKey: text('reviewer_key').notNull(),
    /** How the reviewer is shown: a first name and an initial, never an email address. */
    reviewerName: text('reviewer_name').notNull(),
    rating: smallint('rating').notNull(),
    title: text('title').notNull().default(''),
    body: text('body').notNull(),
    status: text('status')
      .$type<'pending' | 'approved' | 'rejected'>()
      .notNull()
      .default('pending'),
    /** Written by someone whose delivered or completed order contains this product. */
    verifiedPurchase: boolean('verified_purchase').notNull().default(false),
    orderId: text('order_id'),
    /** Why it was turned down, shown to the reviewer. */
    moderationNote: text('moderation_note').notNull().default(''),
    moderatedBy: text('moderated_by'),
    moderatedAt: timestamp('moderated_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('product_reviews_one_per_person_uidx').on(t.productId, t.reviewerKey),
    // The public list: approved reviews of one product, newest first.
    index('product_reviews_public_idx')
      .on(t.productId, t.createdAt, t.id)
      .where(sql`${t.status} = 'approved'`),
    // The moderation queue, oldest waiting first.
    index('product_reviews_queue_idx').on(t.status, t.createdAt, t.id),
    index('product_reviews_reviewer_idx').on(t.reviewerKey),
    check('product_reviews_rating_chk', sql`${t.rating} BETWEEN 1 AND 5`),
    check('product_reviews_status_chk', sql`${t.status} IN ('pending', 'approved', 'rejected')`),
    check('product_reviews_body_chk', sql`char_length(btrim(${t.body})) BETWEEN 10 AND 2000`),
    check('product_reviews_title_chk', sql`char_length(${t.title}) <= 100`),
  ],
);

/** Products a signed-in shopper has saved for later. Guests keep theirs in the browser. */
export const wishlistItems = pgTable(
  'wishlist_items',
  {
    userId: text('user_id').notNull(),
    productId: text('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.productId] }),
    index('wishlist_items_user_idx').on(t.userId, t.createdAt),
  ],
);

/**
 * A signed-in shopper's cart, kept on the server so it follows them to another phone or computer and so the shop can remind them
 * of what they left. One row per shopper: product ids and quantities only (prices and stock are read fresh whenever it is
 * shown). `lines` is replaced whole on every save; an empty cart is an empty list, the row stays so the choice to stop
 * reminders is not forgotten. `reminded_at` is when the one reminder for the cart as it stood was sent.
 */
export const shopCarts = pgTable(
  'shop_carts',
  {
    userId: uuid('user_id')
      .primaryKey()
      .references(() => users.id, { onDelete: 'cascade' }),
    lines: jsonb('lines').notNull().default(sql`'[]'::jsonb`),
    /** When the shopper last changed the cart (set by the server, never by the browser). */
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    remindedAt: timestamp('reminded_at', { withTimezone: true }),
    remindersOff: boolean('reminders_off').notNull().default(false),
    /** Opaque, in the stop-reminders link of every reminder. */
    optoutToken: text('optout_token').notNull(),
  },
  (t) => [
    uniqueIndex('shop_carts_optout_token_uidx').on(t.optoutToken),
    // The reminder sweep: carts with something in them, oldest change first.
    index('shop_carts_sweep_idx')
      .on(t.updatedAt)
      .where(sql`${t.remindersOff} = false AND ${t.lines} <> '[]'::jsonb`),
    check('shop_carts_lines_chk', sql`jsonb_typeof(${t.lines}) = 'array' AND jsonb_array_length(${t.lines}) <= 100`),
  ],
);

/**
 * People who asked for the shop's news. Double opt-in: a row is `pending` until its link is followed, so nobody can be
 * signed up by someone else. Every message carries the `token` for a one-click unsubscribe.
 */
export const newsletterSubscribers = pgTable(
  'newsletter_subscribers',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    email: text('email').notNull(),
    status: text('status')
      .$type<'pending' | 'subscribed' | 'unsubscribed'>()
      .notNull()
      .default('pending'),
    token: text('token').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    confirmedAt: timestamp('confirmed_at', { withTimezone: true }),
    unsubscribedAt: timestamp('unsubscribed_at', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('newsletter_subscribers_email_uidx').on(t.email),
    uniqueIndex('newsletter_subscribers_token_uidx').on(t.token),
    index('newsletter_subscribers_status_idx').on(t.status, t.createdAt),
    check(
      'newsletter_subscribers_status_chk',
      sql`${t.status} IN ('pending', 'subscribed', 'unsubscribed')`,
    ),
    check(
      'newsletter_subscribers_email_chk',
      sql`${t.email} = lower(btrim(${t.email})) AND char_length(${t.email}) BETWEEN 3 AND 254`,
    ),
  ],
);

/**
 * A browser a person has agreed to be sent alerts on (web push). One row per browser (the push service's address is unique); the keys
 * are what that browser gave to receive messages, not secrets of ours. A browser that has stopped listening is removed when the push
 * service says so.
 */
export const pushSubscriptions = pgTable(
  'push_subscriptions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    endpoint: text('endpoint').notNull(),
    p256dh: text('p256dh').notNull(),
    auth: text('auth').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    lastSentAt: timestamp('last_sent_at', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('push_subscriptions_endpoint_uidx').on(t.endpoint),
    index('push_subscriptions_user_idx').on(t.companyId, t.userId),
    check('push_subscriptions_endpoint_chk', sql`char_length(${t.endpoint}) BETWEEN 10 AND 2048 AND ${t.endpoint} LIKE 'https://%'`),
  ],
);

/** The alert a delivery's lateness causes for one subscribed browser, queued in the step that raises the lateness and sent with retries, like the mails. */
export const deliverySlaPushes = pgTable(
  'delivery_sla_pushes',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    eventId: uuid('event_id')
      .notNull()
      .references(() => deliverySlaEvents.id, { onDelete: 'restrict' }),
    subscriptionId: uuid('subscription_id')
      .notNull()
      .references(() => pushSubscriptions.id, { onDelete: 'cascade' }),
    /** Who it is for, which decides where the alert opens: the staff Late deliveries screen, or the rider's own app. */
    audience: text('audience').$type<'staff' | 'rider'>().notNull(),
    status: text('status').$type<'queued' | 'sent' | 'failed'>().notNull().default('queued'),
    attempts: integer('attempts').notNull().default(0),
    lastError: text('last_error'),
    nextTryAt: timestamp('next_try_at', { withTimezone: true }).notNull().defaultNow(),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('delivery_sla_pushes_once_uidx').on(t.eventId, t.subscriptionId),
    index('delivery_sla_pushes_due_idx').on(t.status, t.nextTryAt),
    check('delivery_sla_pushes_audience_chk', sql`${t.audience} IN ('staff','rider')`),
    check('delivery_sla_pushes_status_chk', sql`${t.status} IN ('queued','sent','failed')`),
    check('delivery_sla_pushes_attempts_chk', sql`${t.attempts} >= 0`),
  ],
);

/**
 * An SMS provider a company has connected. Each client has its own, so the provider is a kind (`adapter`) with its own settings; keys and
 * tokens are sealed in `secrets_sealed` and opened only where a message is sent. At most one account is the default (the one used for
 * sending); a stopped account is never the default. Accounts are stopped, not deleted, so what was sent through them stays explainable.
 */
export const smsProviderAccounts = pgTable(
  'sms_provider_accounts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    adapter: text('adapter').$type<'africastalking' | 'twilio' | 'log'>().notNull(),
    /** What is not secret: the username, the sender name, the account SID, the number it sends from. */
    settings: jsonb('settings').$type<Record<string, string>>().notNull().default({}),
    secretsSealed: jsonb('secrets_sealed').$type<EncryptedCredentialsBlob>(),
    isDefault: boolean('is_default').notNull().default(false),
    isActive: boolean('is_active').notNull().default(true),
    /** The last test message: when, whether it went, and the words for why not. The number it went to is not kept. */
    lastTestAt: timestamp('last_test_at', { withTimezone: true }),
    lastTestOk: boolean('last_test_ok'),
    lastTestError: text('last_test_error'),
    version: integer('version').notNull().default(1),
    createdBy: text('created_by').notNull(),
    updatedBy: text('updated_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('sms_provider_accounts_name_uidx').on(t.companyId, sql`lower(${t.name})`),
    uniqueIndex('sms_provider_accounts_default_uidx').on(t.companyId).where(sql`${t.isDefault}`),
    check('sms_provider_accounts_adapter_chk', sql`${t.adapter} IN ('africastalking','twilio','log')`),
    check('sms_provider_accounts_default_chk', sql`NOT ${t.isDefault} OR ${t.isActive}`),
    check('sms_provider_accounts_test_chk', sql`(${t.lastTestAt} IS NULL) = (${t.lastTestOk} IS NULL)`),
  ],
);
export type SmsProviderAccountRow = typeof smsProviderAccounts.$inferSelect;

/**
 * Whether customers are also told about their delivery by text message, and which of the messages. Off until a company turns it on (a text
 * costs money at their SMS provider). One row for a company; changes use a version and go to the decision log.
 */
export const deliveryTextSettings = pgTable(
  'delivery_text_settings',
  {
    companyId: uuid('company_id')
      .primaryKey()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    enabled: boolean('enabled').notNull().default(false),
    kinds: text('kinds').array().notNull().default(sql`'{out_for_delivery,delivered,attempt_failed,ready_for_collection,collection_reminder}'::text[]`),
    /** Minutes after midnight (business time) between which texts are held for the morning; both empty means texts go at any hour. */
    quietFromMinute: integer('quiet_from_minute'),
    quietUntilMinute: integer('quiet_until_minute'),
    /** Reminders for an order left at the counter after it was marked ready: whether, the day of the first, and the day of the second (empty: no second). Mail goes whatever the texting setting is. */
    collectionRemindersOn: boolean('collection_reminders_on').notNull().default(true),
    collectionReminderFirstDays: integer('collection_reminder_first_days').notNull().default(3),
    collectionReminderSecondDays: integer('collection_reminder_second_days').default(6),
    version: integer('version').notNull().default(1),
    updatedBy: text('updated_by'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [check('delivery_text_settings_kinds_chk', sql`${t.kinds} <@ ARRAY['out_for_delivery','delivered','part_delivered','attempt_failed','returned','slot_not_kept','ready_for_collection','collection_reminder','visit_booked','visit_moved','visit_cancelled']::text[]`),
    check('delivery_text_settings_reminder_days_chk', sql`${t.collectionReminderFirstDays} between 1 and 30 and (${t.collectionReminderSecondDays} is null or (${t.collectionReminderSecondDays} > ${t.collectionReminderFirstDays} and ${t.collectionReminderSecondDays} <= 60))`),
    check('delivery_text_settings_quiet_chk', sql`(${t.quietFromMinute} is null and ${t.quietUntilMinute} is null) or (${t.quietFromMinute} between 0 and 1439 and ${t.quietUntilMinute} between 0 and 1439 and ${t.quietFromMinute} <> ${t.quietUntilMinute})`),
],
);

/**
 * Who ran or downloaded a sensitive report, and when. Written by the report runner (sensitive reports) and the export
 * service (every download). Append-only: a row is never changed or removed, so the answer to "who took this file" cannot be
 * edited away. Parameters hold only the typed values a report accepts (days, ids, choices), never personal data.
 */
export const reportAudit = pgTable(
  'report_audit',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'restrict' }),
    userId: text('user_id').notNull(),
    reportCode: text('report_code').notNull(),
    action: text('action').$type<'run' | 'export'>().notNull(),
    params: jsonb('params').$type<Record<string, unknown>>().notNull().default({}),
    /** csv, xlsx or pdf for a download; empty for a run. */
    format: text('format'),
    rowCount: integer('row_count'),
    truncated: boolean('truncated').notNull().default(false),
    /** SHA-256 of the file handed over, so a file found later can be matched to the download that made it. */
    contentHash: text('content_hash'),
    definitionsVersion: text('definitions_version').notNull(),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('report_audit_company_time_idx').on(t.companyId, t.occurredAt),
    index('report_audit_report_time_idx').on(t.companyId, t.reportCode, t.occurredAt),
    index('report_audit_user_time_idx').on(t.companyId, t.userId, t.occurredAt),
    check('report_audit_action_chk', sql`${t.action} in ('run', 'export')`),
    check('report_audit_format_chk', sql`${t.format} is null or ${t.format} in ('csv', 'xlsx', 'pdf')`),
    check('report_audit_export_chk', sql`${t.action} <> 'export' or (${t.format} is not null and ${t.contentHash} is not null)`),
  ],
);
export type ReportAuditRow = typeof reportAudit.$inferSelect;

/**
 * Every printout of a document, one row each, never changed or removed. The copy number counts printouts of the same document:
 * 1 is the original, 2 and up are copies. The pair (document, copy number) is unique, so two people printing at once cannot both
 * be the original.
 */
export const documentPrintEvents = pgTable(
  'document_print_events',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    companyId: uuid('company_id').notNull().references(() => companySettings.id, { onDelete: 'cascade' }),
    documentKind: text('document_kind').notNull(),
    /** The id of the invoice's order, the receipt, the credit note or the delivery. */
    documentId: text('document_id').notNull(),
    documentNumber: text('document_number').notNull(),
    copyNo: integer('copy_no').notNull(),
    /** Printouts asked for together share this, so a batch of three reads as one act. */
    batchId: uuid('batch_id').notNull(),
    /** "print" (the browser's print dialog), "download" (a file) or "email" (sent to the customer): each leaves a printout behind. */
    channel: text('channel').notNull(),
    printerType: text('printer_type').notNull(),
    printerName: text('printer_name').notNull().default(''),
    paperLabel: text('paper_label').notNull(),
    printedBy: text('printed_by').notNull(),
    printedAt: timestamp('printed_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('document_print_events_doc_copy_uidx').on(t.companyId, t.documentKind, t.documentId, t.copyNo),
    index('document_print_events_company_time_idx').on(t.companyId, t.printedAt, t.id),
    index('document_print_events_user_idx').on(t.companyId, t.printedBy, t.printedAt),
    check('document_print_events_copy_chk', sql`${t.copyNo} >= 1`),
    check('document_print_events_channel_chk', sql`${t.channel} IN ('print','download','email')`),
  ],
);
export type DocumentPrintEventRow = typeof documentPrintEvents.$inferSelect;

/**
 * The words a company has chosen for one email, over what the system says by default (see `src/lib/email-templates`). A template with no row
 * here says its default. `content` holds only the parts that were changed.
 */
export const emailTemplates = pgTable(
  'email_templates',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id').notNull().references(() => companySettings.id, { onDelete: 'cascade' }),
    templateKey: text('template_key').notNull(),
    content: jsonb('content').$type<Record<string, string>>().notNull().default({}),
    /** Rises with every save, so two people editing the same template are told rather than overwritten. */
    version: integer('version').notNull().default(1),
    updatedBy: text('updated_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('email_templates_company_key_uidx').on(t.companyId, t.templateKey)],
);

/** Every save and every return to the original, kept as it was and never changed (a trigger refuses). */
export const emailTemplateRevisions = pgTable(
  'email_template_revisions',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    companyId: uuid('company_id').notNull().references(() => companySettings.id, { onDelete: 'cascade' }),
    templateKey: text('template_key').notNull(),
    version: integer('version').notNull(),
    /** What the template said from then on; empty when it went back to the original. */
    content: jsonb('content').$type<Record<string, string>>().notNull().default({}),
    kind: text('kind').notNull(),
    changedBy: text('changed_by').notNull(),
    changedAt: timestamp('changed_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('email_template_revisions_key_idx').on(t.companyId, t.templateKey, t.id),
    check('email_template_revisions_kind_chk', sql`${t.kind} IN ('edit','restore')`),
  ],
);
export type EmailTemplateRow = typeof emailTemplates.$inferSelect;

/**
 * A pallet, case or cage: a scannable container with a code of its own that sits in one bin and holds named amounts of products and
 * batches. The stock itself is always the bin's (`stock_bin_balances`); a handling unit says which part of a bin's stock travels
 * together, so a whole pallet moves in one scan. Lines never claim more than the bin holds. Design: B-8.
 */
export const stockHandlingUnits = pgTable(
  'stock_handling_units',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companySettings.id, { onDelete: 'cascade' }),
    locationId: uuid('location_id')
      .notNull()
      .references(() => stockLocations.id, { onDelete: 'restrict' }),
    /** What the label prints and a scan reads, for example `HU-0000123`. Never reused. */
    code: text('code').notNull(),
    kind: text('kind').notNull().default('pallet'),
    /** The bin it sits in. Empty once it has been taken apart. */
    binId: uuid('bin_id').references(() => stockBins.id, { onDelete: 'restrict' }),
    state: text('state').notNull().default('active'),
    note: text('note').notNull().default(''),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    dissolvedAt: timestamp('dissolved_at', { withTimezone: true }),
    version: integer('version').notNull().default(1),
  },
  (t) => [
    uniqueIndex('stock_handling_units_code_uidx').on(t.companyId, sql`lower(${t.code})`),
    index('stock_handling_units_bin_idx').on(t.binId).where(sql`${t.state} = 'active'`),
    index('stock_handling_units_place_idx').on(t.companyId, t.locationId, t.state),
    check('stock_handling_units_kind_chk', sql`${t.kind} IN ('pallet','case','cage')`),
    check('stock_handling_units_state_chk', sql`${t.state} IN ('active','dissolved')`),
    check('stock_handling_units_bin_chk', sql`${t.state} <> 'active' OR ${t.binId} IS NOT NULL`),
  ],
);

export const stockHandlingUnitLines = pgTable(
  'stock_handling_unit_lines',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    unitId: uuid('unit_id')
      .notNull()
      .references(() => stockHandlingUnits.id, { onDelete: 'cascade' }),
    productId: text('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'restrict' }),
    lotId: uuid('lot_id').references(() => stockLots.id, { onDelete: 'restrict' }),
    quantity: quantity('quantity').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('stock_handling_unit_lines_key_uidx').on(
      t.unitId,
      t.productId,
      sql`coalesce(${t.lotId}, '00000000-0000-0000-0000-000000000000'::uuid)`,
    ),
    index('stock_handling_unit_lines_product_idx').on(t.productId, t.lotId),
    check('stock_handling_unit_lines_qty_chk', sql`${t.quantity} > 0`),
  ],
);

/** Grants that were added to the built-in roles after they were first made, each applied once so a later change by an admin is kept. */
export const accessGrantSteps = pgTable('access_grant_steps', {
  stepKey: text('step_key').primaryKey(),
  appliedAt: timestamp('applied_at', { withTimezone: true }).notNull().defaultNow(),
});

/** How the company runs CRM (docs/architecture/crm-module.md). A company that never saves it works with the defaults: people see their own records and no quiet hours. */
export const crmSettings = pgTable(
  'crm_settings',
  {
    companyId: uuid('company_id').primaryKey().references(() => companySettings.id, { onDelete: 'cascade' }),
    /** own | team | all: whose leads, cases and conversations a person sees without a wider permission. */
    recordScope: text('record_scope').notNull().default('own'),
    /** Messages are not sent to customers between these times of day in the business time zone (HH:MM). Both empty means no quiet hours. */
    quietFrom: text('quiet_from'),
    quietTo: text('quiet_to'),
    /** A deal with no change for this many days is flagged. Empty means deals are never flagged. */
    idleDealDays: integer('idle_deal_days'),
    /** Whether a case's service clock stops while the case waits for the customer, waits for us, or is on hold. */
    slaPauseCustomer: boolean('sla_pause_customer').notNull().default(true),
    slaPauseHold: boolean('sla_pause_hold').notNull().default(true),
    slaPauseInternal: boolean('sla_pause_internal').notNull().default(false),
    /** Whether the shop shows a chat box to visitors. Off until the company turns it on. */
    webChatEnabled: boolean('web_chat_enabled').notNull().default(false),
    /** The words a visitor sees above the box. Empty means no greeting. */
    webChatGreeting: text('web_chat_greeting'),
    /** How many campaign messages are sent in one minute. Empty means the shipped default. */
    broadcastPerMinute: integer('broadcast_per_minute'),
    /** A customer with no contact or order for this many days is shown as quiet on their card. Empty: not used. */
    quietCustomerDays: integer('quiet_customer_days'),
    version: integer('version').notNull().default(1),
    updatedBy: text('updated_by').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('crm_settings_scope_chk', sql`${t.recordScope} IN ('own', 'team', 'all')`),
    check('crm_settings_quiet_chk', sql`(${t.quietFrom} IS NULL) = (${t.quietTo} IS NULL)`),
    check('crm_settings_quiet_days_chk', sql`${t.quietCustomerDays} IS NULL OR ${t.quietCustomerDays} BETWEEN 1 AND 3650`),
    check('crm_settings_broadcast_chk', sql`${t.broadcastPerMinute} IS NULL OR ${t.broadcastPerMinute} BETWEEN 1 AND 5000`),
    check('crm_settings_idle_chk', sql`${t.idleDealDays} IS NULL OR ${t.idleDealDays} BETWEEN 1 AND 365`),
  ],
);

/**
 * A person at a customer. The customer is found by id; the contact's email and phone are only for reaching them, never for finding the
 * customer (rule 30). A customer has at most one main contact.
 */
export const crmContacts = pgTable(
  'crm_contacts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id').notNull().references(() => companySettings.id, { onDelete: 'cascade' }),
    customerId: uuid('customer_id').notNull().references(() => customers.id, { onDelete: 'restrict' }),
    name: text('name').notNull(),
    jobTitle: text('job_title'),
    email: text('email'),
    phone: text('phone'),
    /** The channel to try first: whatsapp | sms | email | phone, or none. */
    preferredChannel: text('preferred_channel'),
    isMain: boolean('is_main').notNull().default(false),
    isActive: boolean('is_active').notNull().default(true),
    notes: text('notes'),
    version: integer('version').notNull().default(1),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('crm_contacts_customer_idx').on(t.companyId, t.customerId),
    index('crm_contacts_newest_idx').on(t.companyId, t.createdAt.desc(), t.id.desc()),
    uniqueIndex('crm_contacts_one_main_uidx').on(t.customerId).where(sql`${t.isMain} AND ${t.isActive}`),
    check('crm_contacts_name_chk', sql`length(btrim(${t.name})) > 0`),
    check('crm_contacts_channel_chk', sql`${t.preferredChannel} IS NULL OR ${t.preferredChannel} IN ('whatsapp', 'sms', 'email', 'phone')`),
    check('crm_contacts_main_active_chk', sql`NOT ${t.isMain} OR ${t.isActive}`),
  ],
);

/**
 * What a customer (or one of their contacts) has allowed on a channel, kept as a history that is only added to. The latest row for a
 * customer, contact and channel is the current answer; a withdrawal is a row, never an edit or a delete.
 */
export const crmConsents = pgTable(
  'crm_consents',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id').notNull().references(() => companySettings.id, { onDelete: 'cascade' }),
    customerId: uuid('customer_id').notNull().references(() => customers.id, { onDelete: 'restrict' }),
    contactId: uuid('contact_id').references(() => crmContacts.id, { onDelete: 'restrict' }),
    /** whatsapp | sms | email | phone */
    channel: text('channel').notNull(),
    /** granted | withdrawn */
    status: text('status').notNull(),
    /** How it was given: in_person | form | message | phone_call | import | customer_reply */
    source: text('source').notNull(),
    /** What the person said or where it is written, in words. */
    evidence: text('evidence'),
    recordedBy: text('recorded_by').notNull(),
    recordedAt: timestamp('recorded_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('crm_consents_current_idx').on(t.companyId, t.customerId, t.channel, t.recordedAt.desc()),
    check('crm_consents_channel_chk', sql`${t.channel} IN ('whatsapp', 'sms', 'email', 'phone')`),
    check('crm_consents_status_chk', sql`${t.status} IN ('granted', 'withdrawn')`),
    check('crm_consents_source_chk', sql`${t.source} IN ('in_person', 'form', 'message', 'phone_call', 'import', 'customer_reply')`),
  ],
);

/**
 * Everything that happens to a CRM record or a customer's relationship, in the order it happened (server time, then the sequence). It is only
 * added to. A lead has no customer yet, so `customer_id` may be empty until it is converted; the subject is always named.
 * Range-partitioned by month of `occurred_at` (declared in the migration SQL, which drizzle cannot express), so a company with billions of
 * events keeps small, droppable, archivable pieces; the sequence is its own and the key carries the month, as `gl_entries` does.
 */
export const crmTimelineEvents = pgTable(
  'crm_timeline_events',
  {
    seq: bigint('seq', { mode: 'number' }).notNull().default(sql`nextval('crm_timeline_events_seq_seq')`),
    companyId: uuid('company_id').notNull().references(() => companySettings.id, { onDelete: 'cascade' }),
    customerId: uuid('customer_id').references(() => customers.id, { onDelete: 'restrict' }),
    subjectType: text('subject_type').notNull(),
    subjectId: text('subject_id').notNull(),
    kind: text('kind').notNull(),
    summary: text('summary').notNull(),
    actorId: text('actor_id').notNull(),
    /** Where it came from: staff, customer, system or a channel name. */
    source: text('source').notNull(),
    reason: text('reason'),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.seq, t.occurredAt] }),
    index('crm_timeline_subject_idx').on(t.companyId, t.subjectType, t.subjectId, t.seq.desc()),
    index('crm_timeline_customer_idx').on(t.companyId, t.customerId, t.seq.desc()),
    check('crm_timeline_summary_chk', sql`length(btrim(${t.summary})) > 0`),
  ],
);

/** Where leads come from (web shop, phone, referral, ...). The company's own list; a starting list is made the first time it is read. */
export const crmLeadSources = pgTable(
  'crm_lead_sources',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id').notNull().references(() => companySettings.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('crm_lead_sources_name_uidx').on(t.companyId, sql`lower(${t.name})`), check('crm_lead_sources_name_chk', sql`length(btrim(${t.name})) > 0`)],
);

/** One way a lead earns points. `kind` is what is looked at; `source_id` is used by the `source` kind only. A company with no rules scores every lead 0. */
export const crmLeadScoreRules = pgTable(
  'crm_lead_score_rules',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id').notNull().references(() => companySettings.id, { onDelete: 'cascade' }),
    /** has_phone | has_email | has_interest | has_business | source */
    kind: text('kind').notNull(),
    sourceId: uuid('source_id').references(() => crmLeadSources.id, { onDelete: 'cascade' }),
    points: integer('points').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('crm_lead_score_rules_company_idx').on(t.companyId),
    check('crm_lead_score_rules_kind_chk', sql`${t.kind} IN ('has_phone', 'has_email', 'has_interest', 'has_business', 'source')`),
    check('crm_lead_score_rules_source_chk', sql`(${t.kind} = 'source') = (${t.sourceId} IS NOT NULL)`),
    check('crm_lead_score_rules_points_chk', sql`${t.points} BETWEEN -100 AND 100 AND ${t.points} <> 0`),
  ],
);

/**
 * Someone who may buy but is not a customer yet. Converting makes (or links) the customer card first and the lead then names that card by id;
 * email and phone here are only for reaching the person and for the duplicate check when the lead is taken in.
 */
export const crmLeads = pgTable(
  'crm_leads',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id').notNull().references(() => companySettings.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    businessName: text('business_name'),
    phone: text('phone'),
    email: text('email'),
    sourceId: uuid('source_id').references(() => crmLeadSources.id, { onDelete: 'restrict' }),
    /** new | contacted | qualified | disqualified | converted */
    status: text('status').notNull().default('new'),
    disqualifiedReason: text('disqualified_reason'),
    /** The staff member who owns it (a user id); empty until someone takes it. */
    ownerId: text('owner_id'),
    interest: text('interest'),
    notes: text('notes'),
    score: integer('score').notNull().default(0),
    /** What gave the score, in words, so a number is never a mystery. */
    scoreReasons: jsonb('score_reasons').$type<string[]>().notNull().default([]),
    customerId: uuid('customer_id').references(() => customers.id, { onDelete: 'restrict' }),
    convertedAt: timestamp('converted_at', { withTimezone: true }),
    version: integer('version').notNull().default(1),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('crm_leads_newest_idx').on(t.companyId, t.createdAt.desc(), t.id.desc()),
    index('crm_leads_status_idx').on(t.companyId, t.status, t.createdAt.desc()),
    index('crm_leads_owner_idx').on(t.companyId, t.ownerId, t.createdAt.desc()),
    index('crm_leads_email_idx').on(t.companyId, t.email),
    index('crm_leads_phone_idx').on(t.companyId, t.phone),
    check('crm_leads_name_chk', sql`length(btrim(${t.name})) > 0`),
    check('crm_leads_status_chk', sql`${t.status} IN ('new', 'contacted', 'qualified', 'disqualified', 'converted')`),
    check('crm_leads_reach_chk', sql`${t.phone} IS NOT NULL OR ${t.email} IS NOT NULL`),
    check('crm_leads_converted_chk', sql`(${t.status} = 'converted') = (${t.customerId} IS NOT NULL)`),
    check('crm_leads_disqualified_chk', sql`${t.status} <> 'disqualified' OR ${t.disqualifiedReason} IS NOT NULL`),
  ],
);

/** A way of selling with its own stages (retail, wholesale, tenders). A starting pipeline is made the first time they are read. */
export const crmPipelines = pgTable(
  'crm_pipelines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id').notNull().references(() => companySettings.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    isDefault: boolean('is_default').notNull().default(false),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('crm_pipelines_name_uidx').on(t.companyId, sql`lower(${t.name})`),
    uniqueIndex('crm_pipelines_one_default_uidx').on(t.companyId).where(sql`${t.isDefault}`),
    check('crm_pipelines_name_chk', sql`length(btrim(${t.name})) > 0`),
    check('crm_pipelines_default_active_chk', sql`NOT ${t.isDefault} OR ${t.isActive}`),
  ],
);

/**
 * A step of a pipeline. `kind` says what the step means: still open, won or lost. A pipeline has at most one won and one lost step. Only an open
 * step has a probability (a company's own estimate, empty until entered); a won deal counts 100 and a lost deal 0 in the forecast.
 */
export const crmStages = pgTable(
  'crm_stages',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id').notNull().references(() => companySettings.id, { onDelete: 'cascade' }),
    pipelineId: uuid('pipeline_id').notNull().references(() => crmPipelines.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    position: integer('position').notNull(),
    probability: integer('probability'),
    kind: text('kind').notNull().default('open'),
  },
  (t) => [
    uniqueIndex('crm_stages_name_uidx').on(t.pipelineId, sql`lower(${t.name})`),
    uniqueIndex('crm_stages_closing_uidx').on(t.pipelineId, t.kind).where(sql`${t.kind} <> 'open'`),
    index('crm_stages_pipeline_idx').on(t.pipelineId, t.position),
    check('crm_stages_kind_chk', sql`${t.kind} IN ('open', 'won', 'lost')`),
    check('crm_stages_probability_chk', sql`${t.probability} IS NULL OR (${t.kind} = 'open' AND ${t.probability} BETWEEN 0 AND 100)`),
    check('crm_stages_name_chk', sql`length(btrim(${t.name})) > 0`),
  ],
);

/** Why a deal was lost; the company's own list. */
export const crmLossReasons = pgTable(
  'crm_loss_reasons',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id').notNull().references(() => companySettings.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    isActive: boolean('is_active').notNull().default(true),
  },
  (t) => [uniqueIndex('crm_loss_reasons_name_uidx').on(t.companyId, sql`lower(${t.name})`), check('crm_loss_reasons_name_chk', sql`length(btrim(${t.name})) > 0`)],
);

/**
 * A deal with a customer. It always names the customer card by id. It is won only when an order exists (the order is named by id), and lost
 * only with a reason. Quotes and orders are the selling documents that already exist; the deal points to them and never copies them.
 */
export const crmOpportunities = pgTable(
  'crm_opportunities',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id').notNull().references(() => companySettings.id, { onDelete: 'cascade' }),
    customerId: uuid('customer_id').notNull().references(() => customers.id, { onDelete: 'restrict' }),
    contactId: uuid('contact_id').references(() => crmContacts.id, { onDelete: 'restrict' }),
    leadId: uuid('lead_id').references(() => crmLeads.id, { onDelete: 'restrict' }),
    name: text('name').notNull(),
    pipelineId: uuid('pipeline_id').notNull().references(() => crmPipelines.id, { onDelete: 'restrict' }),
    stageId: uuid('stage_id').notNull().references(() => crmStages.id, { onDelete: 'restrict' }),
    /** open | won | lost */
    status: text('status').notNull().default('open'),
    ownerId: text('owner_id'),
    expectedValue: numeric('expected_value', { precision: 14, scale: 2 }),
    expectedClose: date('expected_close'),
    sourceId: uuid('source_id').references(() => crmLeadSources.id, { onDelete: 'restrict' }),
    competitor: text('competitor'),
    notes: text('notes'),
    lossReasonId: uuid('loss_reason_id').references(() => crmLossReasons.id, { onDelete: 'restrict' }),
    lostNote: text('lost_note'),
    quoteId: uuid('quote_id').references(() => salesQuotes.id, { onDelete: 'restrict' }),
    orderId: text('order_id').references(() => orders.id, { onDelete: 'restrict' }),
    closedAt: timestamp('closed_at', { withTimezone: true }),
    version: integer('version').notNull().default(1),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('crm_opps_newest_idx').on(t.companyId, t.createdAt.desc(), t.id.desc()),
    index('crm_opps_stage_idx').on(t.companyId, t.pipelineId, t.stageId, t.status),
    index('crm_opps_customer_idx').on(t.companyId, t.customerId),
    index('crm_opps_owner_idx').on(t.companyId, t.ownerId, t.createdAt.desc()),
    index('crm_opps_close_idx').on(t.companyId, t.status, t.expectedClose),
    check('crm_opps_status_chk', sql`${t.status} IN ('open', 'won', 'lost')`),
    check('crm_opps_name_chk', sql`length(btrim(${t.name})) > 0`),
    check('crm_opps_lost_chk', sql`(${t.status} = 'lost') = (${t.lossReasonId} IS NOT NULL)`),
    check('crm_opps_won_chk', sql`${t.status} <> 'won' OR ${t.orderId} IS NOT NULL`),
    check('crm_opps_closed_chk', sql`(${t.status} = 'open') = (${t.closedAt} IS NULL)`),
    check('crm_opps_value_chk', sql`${t.expectedValue} IS NULL OR ${t.expectedValue} >= 0`),
  ],
);

/** What a deal is about: products and how many, in the unit the customer talks in. */
export const crmOpportunityLines = pgTable(
  'crm_opportunity_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    opportunityId: uuid('opportunity_id').notNull().references(() => crmOpportunities.id, { onDelete: 'cascade' }),
    productId: text('product_id').notNull().references(() => products.id, { onDelete: 'restrict' }),
    unitId: uuid('unit_id').references(() => unitsOfMeasure.id, { onDelete: 'restrict' }),
    quantity: numeric('quantity', { precision: 14, scale: 3 }).notNull(),
    position: integer('position').notNull().default(0),
  },
  (t) => [uniqueIndex('crm_opp_lines_product_uidx').on(t.opportunityId, t.productId), check('crm_opp_lines_qty_chk', sql`${t.quantity} > 0`)],
);

/** What a case is about (question, complaint, damaged goods, ...). The company's own list; a starting list is made the first time it is read. */
export const crmCaseTypes = pgTable(
  'crm_case_types',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id').notNull().references(() => companySettings.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    isActive: boolean('is_active').notNull().default(true),
  },
  (t) => [uniqueIndex('crm_case_types_name_uidx').on(t.companyId, sql`lower(${t.name})`), check('crm_case_types_name_chk', sql`length(btrim(${t.name})) > 0`)],
);

/** How urgent a case is. `rank` orders them (a bigger rank is more urgent); one is the default for a new case. */
export const crmCasePriorities = pgTable(
  'crm_case_priorities',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id').notNull().references(() => companySettings.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    rank: integer('rank').notNull(),
    isDefault: boolean('is_default').notNull().default(false),
    isActive: boolean('is_active').notNull().default(true),
  },
  (t) => [
    uniqueIndex('crm_case_priorities_name_uidx').on(t.companyId, sql`lower(${t.name})`),
    uniqueIndex('crm_case_priorities_one_default_uidx').on(t.companyId).where(sql`${t.isDefault}`),
    check('crm_case_priorities_default_chk', sql`NOT ${t.isDefault} OR ${t.isActive}`),
    check('crm_case_priorities_rank_chk', sql`${t.rank} BETWEEN 1 AND 99`),
  ],
);

/** How a closed case ended (answered, fixed, refunded, ...). A case cannot be resolved without one. */
export const crmResolutionCodes = pgTable(
  'crm_resolution_codes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id').notNull().references(() => companySettings.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    isActive: boolean('is_active').notNull().default(true),
  },
  (t) => [uniqueIndex('crm_resolution_codes_name_uidx').on(t.companyId, sql`lower(${t.name})`), check('crm_resolution_codes_name_chk', sql`length(btrim(${t.name})) > 0`)],
);

/** A line of work with the people who answer it (general, deliveries, accounts). Cases wait in a queue until someone takes them. */
export const crmQueues = pgTable(
  'crm_queues',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id').notNull().references(() => companySettings.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    isDefault: boolean('is_default').notNull().default(false),
    isActive: boolean('is_active').notNull().default(true),
  },
  (t) => [
    uniqueIndex('crm_queues_name_uidx').on(t.companyId, sql`lower(${t.name})`),
    uniqueIndex('crm_queues_one_default_uidx').on(t.companyId).where(sql`${t.isDefault}`),
    check('crm_queues_default_chk', sql`NOT ${t.isDefault} OR ${t.isActive}`),
  ],
);

/** A person who works a queue (a user id). A queue with members is one only they can take cases from. */
export const crmQueueMembers = pgTable(
  'crm_queue_members',
  {
    queueId: uuid('queue_id').notNull().references(() => crmQueues.id, { onDelete: 'cascade' }),
    userId: text('user_id').notNull(),
    addedAt: timestamp('added_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('crm_queue_members_uidx').on(t.queueId, t.userId), index('crm_queue_members_user_idx').on(t.userId)],
);

/**
 * An issue a customer raised. It always names the customer by id and may name the order, product and contact it is about. Resolving it
 * needs a resolution code; waiting on something needs the reason. Money and goods are settled by the return and credit flows, which are
 * linked to the case (`crm_case_links`), never by a note.
 */
export const crmCases = pgTable(
  'crm_cases',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id').notNull().references(() => companySettings.id, { onDelete: 'cascade' }),
    number: text('number').notNull(),
    customerId: uuid('customer_id').notNull().references(() => customers.id, { onDelete: 'restrict' }),
    contactId: uuid('contact_id').references(() => crmContacts.id, { onDelete: 'restrict' }),
    subject: text('subject').notNull(),
    description: text('description'),
    typeId: uuid('type_id').notNull().references(() => crmCaseTypes.id, { onDelete: 'restrict' }),
    priorityId: uuid('priority_id').notNull().references(() => crmCasePriorities.id, { onDelete: 'restrict' }),
    queueId: uuid('queue_id').notNull().references(() => crmQueues.id, { onDelete: 'restrict' }),
    ownerId: text('owner_id'),
    /** phone | whatsapp | sms | email | web | walk_in | staff | system */
    channel: text('channel').notNull().default('staff'),
    /** new | open | waiting_customer | waiting_internal | on_hold | resolved | closed */
    status: text('status').notNull().default('new'),
    holdReason: text('hold_reason'),
    orderId: text('order_id').references(() => orders.id, { onDelete: 'restrict' }),
    productId: text('product_id').references(() => products.id, { onDelete: 'restrict' }),
    resolutionCodeId: uuid('resolution_code_id').references(() => crmResolutionCodes.id, { onDelete: 'restrict' }),
    resolutionNote: text('resolution_note'),
    reopenedCount: integer('reopened_count').notNull().default(0),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    closedAt: timestamp('closed_at', { withTimezone: true }),
    version: integer('version').notNull().default(1),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('crm_cases_number_uidx').on(t.companyId, t.number),
    index('crm_cases_newest_idx').on(t.companyId, t.createdAt.desc(), t.id.desc()),
    index('crm_cases_queue_idx').on(t.companyId, t.queueId, t.status, t.createdAt.desc()),
    index('crm_cases_owner_idx').on(t.companyId, t.ownerId, t.status),
    index('crm_cases_customer_idx').on(t.companyId, t.customerId, t.createdAt.desc()),
    index('crm_cases_order_idx').on(t.orderId),
    check('crm_cases_status_chk', sql`${t.status} IN ('new', 'open', 'waiting_customer', 'waiting_internal', 'on_hold', 'resolved', 'closed')`),
    check('crm_cases_channel_chk', sql`${t.channel} IN ('phone', 'whatsapp', 'sms', 'email', 'web', 'walk_in', 'staff', 'system')`),
    check('crm_cases_subject_chk', sql`length(btrim(${t.subject})) > 0`),
    check('crm_cases_hold_chk', sql`(${t.status} = 'on_hold') = (${t.holdReason} IS NOT NULL)`),
    check('crm_cases_resolved_chk', sql`${t.status} NOT IN ('resolved', 'closed') OR ${t.resolutionCodeId} IS NOT NULL`),
    check('crm_cases_closed_chk', sql`(${t.status} = 'closed') = (${t.closedAt} IS NOT NULL)`),
  ],
);

/** What was said and done on a case, in order. `direction`: in (the customer to us), out (us to the customer), internal (a note for staff). */
export const crmCaseNotes = pgTable(
  'crm_case_notes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id').notNull().references(() => companySettings.id, { onDelete: 'cascade' }),
    caseId: uuid('case_id').notNull().references(() => crmCases.id, { onDelete: 'cascade' }),
    direction: text('direction').notNull(),
    channel: text('channel'),
    body: text('body').notNull(),
    authorId: text('author_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('crm_case_notes_case_idx').on(t.caseId, t.createdAt.desc()),
    check('crm_case_notes_direction_chk', sql`${t.direction} IN ('in', 'out', 'internal')`),
    check('crm_case_notes_body_chk', sql`length(btrim(${t.body})) > 0`),
  ],
);

/** The return requests and credit notes a case is tied to, by id. */
export const crmCaseLinks = pgTable(
  'crm_case_links',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id').notNull().references(() => companySettings.id, { onDelete: 'cascade' }),
    caseId: uuid('case_id').notNull().references(() => crmCases.id, { onDelete: 'cascade' }),
    /** return_request | credit_note */
    kind: text('kind').notNull(),
    refId: uuid('ref_id').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('crm_case_links_uidx').on(t.caseId, t.kind, t.refId), index('crm_case_links_ref_idx').on(t.kind, t.refId), check('crm_case_links_kind_chk', sql`${t.kind} IN ('return_request', 'credit_note')`)],
);

/** When a team works: the hours service times are counted in. A company with no calendar has no service times. */
export const crmCalendars = pgTable(
  'crm_calendars',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id').notNull().references(() => companySettings.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    /** Every hour of every day counts (a 24/7 team); the weekly hours are then not used. */
    alwaysOpen: boolean('always_open').notNull().default(false),
    isDefault: boolean('is_default').notNull().default(false),
    isActive: boolean('is_active').notNull().default(true),
  },
  (t) => [
    uniqueIndex('crm_calendars_name_uidx').on(t.companyId, sql`lower(${t.name})`),
    uniqueIndex('crm_calendars_one_default_uidx').on(t.companyId).where(sql`${t.isDefault}`),
    check('crm_calendars_default_chk', sql`NOT ${t.isDefault} OR ${t.isActive}`),
    check('crm_calendars_name_chk', sql`length(btrim(${t.name})) > 0`),
  ],
);

/** One working window of one weekday (1 Monday to 7 Sunday), in minutes from midnight in the business time zone. A day may have several. */
export const crmCalendarHours = pgTable(
  'crm_calendar_hours',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    calendarId: uuid('calendar_id').notNull().references(() => crmCalendars.id, { onDelete: 'cascade' }),
    weekday: integer('weekday').notNull(),
    fromMinute: integer('from_minute').notNull(),
    toMinute: integer('to_minute').notNull(),
  },
  (t) => [index('crm_calendar_hours_idx').on(t.calendarId, t.weekday), check('crm_calendar_hours_chk', sql`${t.weekday} BETWEEN 1 AND 7 AND ${t.fromMinute} >= 0 AND ${t.toMinute} <= 1440 AND ${t.fromMinute} < ${t.toMinute}`)],
);

export const crmCalendarHolidays = pgTable(
  'crm_calendar_holidays',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    calendarId: uuid('calendar_id').notNull().references(() => crmCalendars.id, { onDelete: 'cascade' }),
    day: date('day').notNull(),
    name: text('name').notNull(),
  },
  (t) => [uniqueIndex('crm_calendar_holidays_uidx').on(t.calendarId, t.day)],
);

/**
 * Which service times apply to which cases. A policy matches a case when each criterion it names (priority, case type) is the case's; one
 * that names more criteria wins over one that names fewer, then the lower `rank`.
 */
export const crmSlaPolicies = pgTable(
  'crm_sla_policies',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id').notNull().references(() => companySettings.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    calendarId: uuid('calendar_id').notNull().references(() => crmCalendars.id, { onDelete: 'restrict' }),
    priorityId: uuid('priority_id').references(() => crmCasePriorities.id, { onDelete: 'restrict' }),
    typeId: uuid('type_id').references(() => crmCaseTypes.id, { onDelete: 'restrict' }),
    rank: integer('rank').notNull().default(100),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('crm_sla_policies_name_uidx').on(t.companyId, sql`lower(${t.name})`), index('crm_sla_policies_company_idx').on(t.companyId, t.isActive), check('crm_sla_policies_name_chk', sql`length(btrim(${t.name})) > 0`)],
);

/** A time a policy promises: `first_response` (the first thing said to the customer) or `resolution`, in working minutes, with the share at which to warn. */
export const crmSlaTargets = pgTable(
  'crm_sla_targets',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    policyId: uuid('policy_id').notNull().references(() => crmSlaPolicies.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    minutes: integer('minutes').notNull(),
    warnPercent: integer('warn_percent'),
  },
  (t) => [
    uniqueIndex('crm_sla_targets_uidx').on(t.policyId, t.kind),
    check('crm_sla_targets_kind_chk', sql`${t.kind} IN ('first_response', 'resolution')`),
    check('crm_sla_targets_minutes_chk', sql`${t.minutes} BETWEEN 1 AND 525600`),
    check('crm_sla_targets_warn_chk', sql`${t.warnPercent} IS NULL OR ${t.warnPercent} BETWEEN 1 AND 99`),
  ],
);

/** What happens when a target is this far gone (100 is the target itself). Each step applies once to a clock, in order. */
export const crmSlaEscalations = pgTable(
  'crm_sla_escalations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    policyId: uuid('policy_id').notNull().references(() => crmSlaPolicies.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    atPercent: integer('at_percent').notNull(),
    /** flag | raise_priority | move_queue */
    action: text('action').notNull(),
    priorityId: uuid('priority_id').references(() => crmCasePriorities.id, { onDelete: 'restrict' }),
    queueId: uuid('queue_id').references(() => crmQueues.id, { onDelete: 'restrict' }),
  },
  (t) => [
    uniqueIndex('crm_sla_escalations_uidx').on(t.policyId, t.kind, t.atPercent),
    check('crm_sla_escalations_kind_chk', sql`${t.kind} IN ('first_response', 'resolution')`),
    check('crm_sla_escalations_pct_chk', sql`${t.atPercent} BETWEEN 100 AND 1000`),
    check('crm_sla_escalations_action_chk', sql`(${t.action} = 'flag' AND ${t.priorityId} IS NULL AND ${t.queueId} IS NULL) OR (${t.action} = 'raise_priority' AND ${t.priorityId} IS NOT NULL AND ${t.queueId} IS NULL) OR (${t.action} = 'move_queue' AND ${t.queueId} IS NOT NULL AND ${t.priorityId} IS NULL)`),
  ],
);

/**
 * The service clock of one target of one case. Working seconds are added up while it runs; it stops (`paused`) while the case is in a state
 * the company stops it for, and ends (`met`) when the thing promised happens. It carries the target as it was when the case began, so a
 * later change of policy never moves a promise already made.
 */
export const crmSlaClocks = pgTable(
  'crm_sla_clocks',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id').notNull().references(() => companySettings.id, { onDelete: 'cascade' }),
    caseId: uuid('case_id').notNull().references(() => crmCases.id, { onDelete: 'cascade' }),
    policyId: uuid('policy_id').notNull().references(() => crmSlaPolicies.id, { onDelete: 'restrict' }),
    calendarId: uuid('calendar_id').notNull().references(() => crmCalendars.id, { onDelete: 'restrict' }),
    kind: text('kind').notNull(),
    targetSeconds: integer('target_seconds').notNull(),
    warnPercent: integer('warn_percent'),
    /** running | paused | met */
    state: text('state').notNull().default('running'),
    elapsedSeconds: integer('elapsed_seconds').notNull().default(0),
    /** When it last began to run; empty while paused or met. */
    runStartedAt: timestamp('run_started_at', { withTimezone: true }),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    metAt: timestamp('met_at', { withTimezone: true }),
    /** The working seconds it took, kept when it ended. */
    metElapsedSeconds: integer('met_elapsed_seconds'),
    warnedAt: timestamp('warned_at', { withTimezone: true }),
    breachedAt: timestamp('breached_at', { withTimezone: true }),
    /** How many escalation steps have been applied. */
    escalationLevel: integer('escalation_level').notNull().default(0),
    restarts: integer('restarts').notNull().default(0),
  },
  (t) => [
    uniqueIndex('crm_sla_clocks_case_uidx').on(t.caseId, t.kind),
    index('crm_sla_clocks_running_idx').on(t.state, t.runStartedAt),
    index('crm_sla_clocks_company_idx').on(t.companyId, t.startedAt),
    check('crm_sla_clocks_state_chk', sql`${t.state} IN ('running', 'paused', 'met')`),
    check('crm_sla_clocks_kind_chk', sql`${t.kind} IN ('first_response', 'resolution')`),
    check('crm_sla_clocks_run_chk', sql`(${t.state} = 'running') = (${t.runStartedAt} IS NOT NULL)`),
    check('crm_sla_clocks_met_chk', sql`(${t.state} = 'met') = (${t.metAt} IS NOT NULL)`),
  ],
);

/** Every start, pause, resume, stop, warning, breach and escalation of a clock, with its server time. Only added to. */
export const crmSlaEvents = pgTable(
  'crm_sla_events',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    companyId: uuid('company_id').notNull().references(() => companySettings.id, { onDelete: 'cascade' }),
    caseId: uuid('case_id').notNull().references(() => crmCases.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    event: text('event').notNull(),
    detail: text('detail'),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('crm_sla_events_case_idx').on(t.caseId, t.id.desc())],
);

/**
 * One thread with one address on one channel (a phone number by text or WhatsApp, an email address). A sender nobody has attached to a
 * customer stays unattached: a person attaches it, by choosing the customer, and nothing guesses a customer from a number.
 */
export const crmConversations = pgTable(
  'crm_conversations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id').notNull().references(() => companySettings.id, { onDelete: 'cascade' }),
    /** sms | email | whatsapp | web_chat | telegram | messenger | instagram */
    channel: text('channel').notNull(),
    /** The other side's address in one fixed form: +254… for a number, lower case for an email, the provider's own id otherwise. */
    address: text('address').notNull(),
    displayName: text('display_name'),
    subject: text('subject'),
    customerId: uuid('customer_id').references(() => customers.id, { onDelete: 'restrict' }),
    contactId: uuid('contact_id').references(() => crmContacts.id, { onDelete: 'restrict' }),
    leadId: uuid('lead_id').references(() => crmLeads.id, { onDelete: 'restrict' }),
    caseId: uuid('case_id').references(() => crmCases.id, { onDelete: 'restrict' }),
    /** open | closed */
    status: text('status').notNull().default('open'),
    assignedTo: text('assigned_to'),
    lastMessageAt: timestamp('last_message_at', { withTimezone: true }).notNull().defaultNow(),
    /** When the other side last wrote; the window in which replies need no prior agreement. */
    lastInboundAt: timestamp('last_inbound_at', { withTimezone: true }),
    unread: integer('unread').notNull().default(0),
    /** Set when the other side asked for no more messages (STOP); nothing is sent to the thread until they ask again. */
    optedOutAt: timestamp('opted_out_at', { withTimezone: true }),
    version: integer('version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('crm_conversations_thread_uidx').on(t.companyId, t.channel, t.address),
    index('crm_conversations_recent_idx').on(t.companyId, t.status, t.lastMessageAt.desc(), t.id.desc()),
    index('crm_conversations_owner_idx').on(t.companyId, t.assignedTo, t.status),
    index('crm_conversations_customer_idx').on(t.customerId),
    check('crm_conversations_status_chk', sql`${t.status} IN ('open', 'closed')`),
    check('crm_conversations_channel_chk', sql`${t.channel} IN ('sms', 'email', 'whatsapp', 'web_chat', 'telegram', 'messenger', 'instagram')`),
    check('crm_conversations_contact_chk', sql`${t.contactId} IS NULL OR ${t.customerId} IS NOT NULL`),
  ],
);

/** What was said in a thread. A message the provider sent twice is kept once (its id is unique per channel); nothing here is edited. */
export const crmMessages = pgTable(
  'crm_messages',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    companyId: uuid('company_id').notNull().references(() => companySettings.id, { onDelete: 'cascade' }),
    conversationId: uuid('conversation_id').notNull().references(() => crmConversations.id, { onDelete: 'cascade' }),
    channel: text('channel').notNull(),
    /** in | out */
    direction: text('direction').notNull(),
    body: text('body').notNull(),
    /** text | template | image | other: what the message carried. A kind we cannot show is kept as a line saying what it was. */
    kind: text('kind').notNull().default('text'),
    providerMessageId: text('provider_message_id'),
    /** received | queued | sent | delivered | read | failed */
    status: text('status').notNull(),
    error: text('error'),
    sentBy: text('sent_by'),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('crm_messages_provider_uidx').on(t.companyId, t.channel, t.providerMessageId).where(sql`${t.providerMessageId} IS NOT NULL`),
    index('crm_messages_thread_idx').on(t.conversationId, t.id.desc()),
    check('crm_messages_direction_chk', sql`${t.direction} IN ('in', 'out')`),
    check('crm_messages_kind_chk', sql`${t.kind} IN ('text', 'template', 'image', 'other')`),
    check('crm_messages_status_chk', sql`${t.status} IN ('received', 'queued', 'sent', 'delivered', 'read', 'failed')`),
    check('crm_messages_body_chk', sql`length(btrim(${t.body})) > 0`),
  ],
);

/** The secret in the address a provider posts incoming messages to. Only a fingerprint is kept; the address itself is shown once, when it is made. */
export const crmInboundAddresses = pgTable(
  'crm_inbound_addresses',
  {
    companyId: uuid('company_id').notNull().references(() => companySettings.id, { onDelete: 'cascade' }),
    channel: text('channel').notNull(),
    secretHash: text('secret_hash').notNull(),
    hint: text('hint').notNull(),
    isActive: boolean('is_active').notNull().default(true),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('crm_inbound_addresses_uidx').on(t.companyId, t.channel), uniqueIndex('crm_inbound_addresses_hash_uidx').on(t.secretHash)],
);

/**
 * A connection to a messaging provider (one per channel per company): WhatsApp through Meta's Cloud API, and later the others. Tokens and
 * secrets are sealed with the same key as every other credential and are never returned by a screen, a view or a log.
 */
export const crmChannelAccounts = pgTable(
  'crm_channel_accounts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id').notNull().references(() => companySettings.id, { onDelete: 'cascade' }),
    channel: text('channel').notNull(),
    name: text('name').notNull(),
    /** Plain settings: the number's id, the business account's id, the API version. */
    settings: jsonb('settings').$type<Record<string, string>>().notNull().default({}),
    secretsSealed: jsonb('secrets_sealed').$type<unknown>(),
    isActive: boolean('is_active').notNull().default(true),
    lastTestAt: timestamp('last_test_at', { withTimezone: true }),
    lastTestOk: boolean('last_test_ok'),
    lastTestError: text('last_test_error'),
    lastTemplateSyncAt: timestamp('last_template_sync_at', { withTimezone: true }),
    version: integer('version').notNull().default(1),
    updatedBy: text('updated_by').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('crm_channel_accounts_uidx').on(t.companyId, t.channel), check('crm_channel_accounts_channel_chk', sql`${t.channel} IN ('whatsapp', 'telegram', 'messenger', 'instagram')`)],
);

/** A message pattern the provider has approved for starting or restarting a conversation, kept as the provider reports it. */
export const crmMessageTemplates = pgTable(
  'crm_message_templates',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id').notNull().references(() => companySettings.id, { onDelete: 'cascade' }),
    channel: text('channel').notNull(),
    name: text('name').notNull(),
    language: text('language').notNull(),
    /** The words with {{1}}, {{2}} where values go. */
    body: text('body').notNull(),
    /** approved | pending | rejected | other, as the provider says */
    status: text('status').notNull(),
    category: text('category'),
    syncedAt: timestamp('synced_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('crm_message_templates_uidx').on(t.companyId, t.channel, t.name, t.language), index('crm_message_templates_status_idx').on(t.companyId, t.channel, t.status)],
);

/** A picture that came with a message, kept through the media module; the message points to the asset by id. */
export const crmMessageAttachments = pgTable(
  'crm_message_attachments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    messageId: bigint('message_id', { mode: 'number' }).notNull().references(() => crmMessages.id, { onDelete: 'cascade' }),
    mediaAssetId: text('media_asset_id').notNull(),
    kind: text('kind').notNull(),
    caption: text('caption'),
  },
  (t) => [index('crm_message_attachments_idx').on(t.messageId)],
);

/**
 * Something a person has to do for a customer or about a lead, a deal or a case: a task, a call, a meeting, a follow-up. It has one owner, a day
 * (and perhaps a time of day) in the business time zone, and ends done or cancelled. Marking one done can start the next of a repeating series.
 */
export const crmActivities = pgTable(
  'crm_activities',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id').notNull().references(() => companySettings.id, { onDelete: 'cascade' }),
    /** task | call | meeting | follow_up */
    kind: text('kind').notNull(),
    subject: text('subject').notNull(),
    notes: text('notes'),
    ownerId: text('owner_id').notNull(),
    assignedBy: text('assigned_by').notNull(),
    customerId: uuid('customer_id').references(() => customers.id, { onDelete: 'restrict' }),
    leadId: uuid('lead_id').references(() => crmLeads.id, { onDelete: 'restrict' }),
    opportunityId: uuid('opportunity_id').references(() => crmOpportunities.id, { onDelete: 'restrict' }),
    caseId: uuid('case_id').references(() => crmCases.id, { onDelete: 'restrict' }),
    /** The day it is due, in the business time zone; empty for something with no day. */
    dueOn: date('due_on'),
    /** Minutes from midnight, when a time of day matters (a meeting at 14:30). */
    dueMinute: integer('due_minute'),
    durationMinutes: integer('duration_minutes'),
    /** When done, the next one is made this many days after the day it was due. Empty means it does not repeat. */
    repeatEveryDays: integer('repeat_every_days'),
    /** open | done | cancelled */
    status: text('status').notNull().default('open'),
    outcome: text('outcome'),
    doneAt: timestamp('done_at', { withTimezone: true }),
    /** The earlier one in a repeating series this one came from. */
    repeatedFrom: uuid('repeated_from'),
    version: integer('version').notNull().default(1),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('crm_activities_owner_idx').on(t.companyId, t.ownerId, t.status, t.dueOn),
    index('crm_activities_due_idx').on(t.companyId, t.status, t.dueOn),
    index('crm_activities_customer_idx').on(t.customerId, t.createdAt.desc()),
    index('crm_activities_lead_idx').on(t.leadId),
    index('crm_activities_opportunity_idx').on(t.opportunityId),
    index('crm_activities_case_idx').on(t.caseId),
    check('crm_activities_kind_chk', sql`${t.kind} IN ('task', 'call', 'meeting', 'follow_up')`),
    check('crm_activities_status_chk', sql`${t.status} IN ('open', 'done', 'cancelled')`),
    check('crm_activities_subject_chk', sql`length(btrim(${t.subject})) > 0`),
    check('crm_activities_one_link_chk', sql`(${t.leadId} IS NOT NULL)::int + (${t.opportunityId} IS NOT NULL)::int + (${t.caseId} IS NOT NULL)::int <= 1`),
    check('crm_activities_time_chk', sql`${t.dueMinute} IS NULL OR (${t.dueOn} IS NOT NULL AND ${t.dueMinute} BETWEEN 0 AND 1439)`),
    check('crm_activities_duration_chk', sql`${t.durationMinutes} IS NULL OR ${t.durationMinutes} BETWEEN 1 AND 1440`),
    check('crm_activities_repeat_chk', sql`${t.repeatEveryDays} IS NULL OR (${t.dueOn} IS NOT NULL AND ${t.repeatEveryDays} BETWEEN 1 AND 730)`),
    check('crm_activities_done_chk', sql`(${t.status} = 'done') = (${t.doneAt} IS NOT NULL)`),
  ],
);

/** What the company wants set up for it when something happens: a follow-up some days after a quote is raised, a call after a lead becomes a customer. No rule ships. */
export const crmActivityRules = pgTable(
  'crm_activity_rules',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id').notNull().references(() => companySettings.id, { onDelete: 'cascade' }),
    /** quote_raised | lead_converted | case_resolved */
    trigger: text('trigger').notNull(),
    kind: text('kind').notNull(),
    subject: text('subject').notNull(),
    daysAfter: integer('days_after').notNull(),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('crm_activity_rules_idx').on(t.companyId, t.trigger, t.isActive),
    check('crm_activity_rules_trigger_chk', sql`${t.trigger} IN ('quote_raised', 'lead_converted', 'case_resolved')`),
    check('crm_activity_rules_kind_chk', sql`${t.kind} IN ('task', 'call', 'meeting', 'follow_up')`),
    check('crm_activity_rules_days_chk', sql`${t.daysAfter} BETWEEN 0 AND 365`),
    check('crm_activity_rules_subject_chk', sql`length(btrim(${t.subject})) > 0`),
  ],
);

/**
 * A set of questions the company asks: a **survey** customers answer themselves (satisfaction, NPS) or an **assessment** a staff member fills in
 * about a customer or a lead (a needs check, a site visit). Questions, scoring and what a poor result triggers are the company's own.
 */
export const crmSurveyTemplates = pgTable(
  'crm_survey_templates',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id').notNull().references(() => companySettings.id, { onDelete: 'cascade' }),
    /** survey | assessment */
    kind: text('kind').notNull(),
    name: text('name').notNull(),
    /** What the person sees before the questions. */
    intro: text('intro'),
    /** The words of the text sent with the link; `{link}` is where the address goes. */
    invitationText: text('invitation_text'),
    /** An assessment passes at or above this share of the points; empty means it is not marked. */
    passPercent: integer('pass_percent'),
    /** A survey answered at or below this score opens a follow-up case. Empty means never. */
    alertAtOrBelowPercent: integer('alert_at_or_below_percent'),
    /** A link goes stale after this many days; empty means it never does. */
    linkDays: integer('link_days'),
    /** Whether the survey is sent by itself when a case is resolved. */
    sendOnCaseResolved: boolean('send_on_case_resolved').notNull().default(false),
    isActive: boolean('is_active').notNull().default(true),
    version: integer('version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('crm_survey_templates_name_uidx').on(t.companyId, sql`lower(${t.name})`),
    check('crm_survey_templates_kind_chk', sql`${t.kind} IN ('survey', 'assessment')`),
    check('crm_survey_templates_name_chk', sql`length(btrim(${t.name})) > 0`),
    check('crm_survey_templates_pct_chk', sql`(${t.passPercent} IS NULL OR ${t.passPercent} BETWEEN 1 AND 100) AND (${t.alertAtOrBelowPercent} IS NULL OR ${t.alertAtOrBelowPercent} BETWEEN 0 AND 99)`),
    check('crm_survey_templates_days_chk', sql`${t.linkDays} IS NULL OR ${t.linkDays} BETWEEN 1 AND 365`),
    check('crm_survey_templates_auto_chk', sql`NOT ${t.sendOnCaseResolved} OR ${t.kind} = 'survey'`),
  ],
);

export const crmSurveyQuestions = pgTable(
  'crm_survey_questions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    templateId: uuid('template_id').notNull().references(() => crmSurveyTemplates.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    text: text('text').notNull(),
    /** rating (1 to 5) | nps (0 to 10) | yes_no | choice | text */
    type: text('type').notNull(),
    required: boolean('required').notNull().default(false),
    /** For a choice: the options with the share of the points each is worth. */
    options: jsonb('options').$type<{ label: string; score: number }[]>().notNull().default([]),
    /** How much the question counts towards the score; 0 for a question that is not scored. */
    weight: integer('weight').notNull().default(1),
  },
  (t) => [
    uniqueIndex('crm_survey_questions_pos_uidx').on(t.templateId, t.position),
    check('crm_survey_questions_type_chk', sql`${t.type} IN ('rating', 'nps', 'yes_no', 'choice', 'text')`),
    check('crm_survey_questions_weight_chk', sql`${t.weight} BETWEEN 0 AND 100`),
    check('crm_survey_questions_text_chk', sql`length(btrim(${t.text})) > 0`),
  ],
);

/** One survey sent to one customer. The address carries a secret, kept only as a fingerprint; the questions are copied so a later change never alters what was asked. */
export const crmSurveyInvites = pgTable(
  'crm_survey_invites',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id').notNull().references(() => companySettings.id, { onDelete: 'cascade' }),
    templateId: uuid('template_id').notNull().references(() => crmSurveyTemplates.id, { onDelete: 'restrict' }),
    customerId: uuid('customer_id').notNull().references(() => customers.id, { onDelete: 'restrict' }),
    contactId: uuid('contact_id').references(() => crmContacts.id, { onDelete: 'restrict' }),
    caseId: uuid('case_id').references(() => crmCases.id, { onDelete: 'restrict' }),
    secretHash: text('secret_hash').notNull(),
    /** sms | email | link: how the address reached the customer. */
    channel: text('channel').notNull(),
    questions: jsonb('questions').$type<SurveyQuestionCopy[]>().notNull(),
    intro: text('intro'),
    /** sent | answered | failed */
    status: text('status').notNull().default('sent'),
    error: text('error'),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    sentBy: text('sent_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('crm_survey_invites_hash_uidx').on(t.secretHash),
    index('crm_survey_invites_customer_idx').on(t.companyId, t.customerId, t.createdAt.desc()),
    index('crm_survey_invites_case_idx').on(t.caseId),
    check('crm_survey_invites_status_chk', sql`${t.status} IN ('sent', 'answered', 'failed')`),
    check('crm_survey_invites_channel_chk', sql`${t.channel} IN ('sms', 'email', 'link')`),
  ],
);

/** What came back: a customer's answers to an invite, or a staff member's answers about a customer or a lead. Only added to. */
export const crmSurveyResponses = pgTable(
  'crm_survey_responses',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id').notNull().references(() => companySettings.id, { onDelete: 'cascade' }),
    templateId: uuid('template_id').notNull().references(() => crmSurveyTemplates.id, { onDelete: 'restrict' }),
    inviteId: uuid('invite_id').references(() => crmSurveyInvites.id, { onDelete: 'restrict' }),
    customerId: uuid('customer_id').references(() => customers.id, { onDelete: 'restrict' }),
    leadId: uuid('lead_id').references(() => crmLeads.id, { onDelete: 'restrict' }),
    caseId: uuid('case_id').references(() => crmCases.id, { onDelete: 'restrict' }),
    /** customer | staff */
    respondent: text('respondent').notNull(),
    answeredBy: text('answered_by'),
    questions: jsonb('questions').$type<SurveyQuestionCopy[]>().notNull(),
    answers: jsonb('answers').$type<Record<string, string | number>>().notNull(),
    kind: text('kind').notNull(),
    scorePercent: integer('score_percent'),
    passed: boolean('passed'),
    /** The answer to the first 0-to-10 question, for the net promoter figure. */
    nps: integer('nps'),
    comment: text('comment'),
    /** A key made on the phone for an assessment filled in with no signal, so bringing it in twice makes one record. */
    clientKey: text('client_key'),
    /** When the phone says it was filled in. Kept beside the record, never used to order anything. */
    clientTime: timestamp('client_time', { withTimezone: true }),
    receivedOffline: boolean('received_offline').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('crm_survey_responses_client_key_uidx').on(t.companyId, t.answeredBy, t.clientKey).where(sql`${t.clientKey} IS NOT NULL`),
    uniqueIndex('crm_survey_responses_invite_uidx').on(t.inviteId).where(sql`${t.inviteId} IS NOT NULL`),
    index('crm_survey_responses_template_idx').on(t.companyId, t.templateId, t.createdAt.desc()),
    index('crm_survey_responses_customer_idx').on(t.customerId, t.createdAt.desc()),
    check('crm_survey_responses_respondent_chk', sql`${t.respondent} IN ('customer', 'staff')`),
    check('crm_survey_responses_subject_chk', sql`${t.customerId} IS NOT NULL OR ${t.leadId} IS NOT NULL`),
    check('crm_survey_responses_nps_chk', sql`${t.nps} IS NULL OR ${t.nps} BETWEEN 0 AND 10`),
    check('crm_survey_responses_score_chk', sql`${t.scorePercent} IS NULL OR ${t.scorePercent} BETWEEN 0 AND 100`),
    check('crm_survey_responses_who_chk', sql`(${t.respondent} = 'customer') = (${t.inviteId} IS NOT NULL)`),
  ],
);

/** A question as copied into an invitation or a response. */
export interface SurveyQuestionCopy {
  id: string;
  text: string;
  type: 'rating' | 'nps' | 'yes_no' | 'choice' | 'text';
  required: boolean;
  options: { label: string; score: number }[];
  weight: number;
}

/** The headings articles are filed under. The company's own list. */
export const crmArticleCategories = pgTable(
  'crm_article_categories',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id').notNull().references(() => companySettings.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    slug: text('slug').notNull(),
    isActive: boolean('is_active').notNull().default(true),
  },
  (t) => [
    uniqueIndex('crm_article_categories_name_uidx').on(t.companyId, sql`lower(${t.name})`),
    uniqueIndex('crm_article_categories_slug_uidx').on(t.companyId, t.slug),
    check('crm_article_categories_name_chk', sql`length(btrim(${t.name})) > 0`),
  ],
);

/**
 * A page of help the company has written. `audience` says who may read it: staff only, or everyone on the public help pages. Only a
 * published article is shown to anyone but its writers. Every save is kept in `crm_article_versions`.
 */
export const crmArticles = pgTable(
  'crm_articles',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id').notNull().references(() => companySettings.id, { onDelete: 'cascade' }),
    slug: text('slug').notNull(),
    title: text('title').notNull(),
    summary: text('summary'),
    body: text('body').notNull(),
    categoryId: uuid('category_id').references(() => crmArticleCategories.id, { onDelete: 'restrict' }),
    /** staff | public */
    audience: text('audience').notNull().default('staff'),
    /** draft | published | archived */
    status: text('status').notNull().default('draft'),
    /** The day someone should read it again to check it is still right; empty for none. */
    reviewOn: date('review_on'),
    helpfulYes: integer('helpful_yes').notNull().default(0),
    helpfulNo: integer('helpful_no').notNull().default(0),
    currentVersion: integer('current_version').notNull().default(1),
    publishedAt: timestamp('published_at', { withTimezone: true }),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('crm_articles_slug_uidx').on(t.companyId, t.slug),
    index('crm_articles_list_idx').on(t.companyId, t.status, t.updatedAt.desc(), t.id.desc()),
    index('crm_articles_category_idx').on(t.categoryId),
    check('crm_articles_audience_chk', sql`${t.audience} IN ('staff', 'public')`),
    check('crm_articles_status_chk', sql`${t.status} IN ('draft', 'published', 'archived')`),
    check('crm_articles_title_chk', sql`length(btrim(${t.title})) > 0 AND length(btrim(${t.body})) > 0`),
    check('crm_articles_published_chk', sql`(${t.status} = 'published') = (${t.publishedAt} IS NOT NULL) OR ${t.status} = 'archived'`),
  ],
);

/** Every version of every article, kept so a change can be seen and undone. Only added to. */
export const crmArticleVersions = pgTable(
  'crm_article_versions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    articleId: uuid('article_id').notNull().references(() => crmArticles.id, { onDelete: 'cascade' }),
    version: integer('version').notNull(),
    title: text('title').notNull(),
    summary: text('summary'),
    body: text('body').notNull(),
    editedBy: text('edited_by').notNull(),
    editedAt: timestamp('edited_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('crm_article_versions_uidx').on(t.articleId, t.version)],
);

/** Whether an article helped. One answer from each person (a staff member, or a visitor by a fingerprint of their address) for each article. */
export const crmArticleFeedback = pgTable(
  'crm_article_feedback',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    articleId: uuid('article_id').notNull().references(() => crmArticles.id, { onDelete: 'cascade' }),
    voter: text('voter').notNull(),
    helpful: boolean('helpful').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('crm_article_feedback_uidx').on(t.articleId, t.voter)],
);

/** An article an agent used on a case, so it is known which articles resolve cases. */
export const crmArticleCases = pgTable(
  'crm_article_cases',
  {
    articleId: uuid('article_id').notNull().references(() => crmArticles.id, { onDelete: 'restrict' }),
    caseId: uuid('case_id').notNull().references(() => crmCases.id, { onDelete: 'cascade' }),
    usedBy: text('used_by').notNull(),
    usedAt: timestamp('used_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('crm_article_cases_uidx').on(t.articleId, t.caseId), index('crm_article_cases_case_idx').on(t.caseId)],
);

/**
 * A message the company sends to many customers at once by text, email or WhatsApp. Who gets it is fixed when it is launched: contacts of the
 * customers the filter picks, who have agreed to that channel, with an address on it, and who have not asked to stop. Each send checks again
 * just before it goes.
 */
export const crmCampaigns = pgTable(
  'crm_campaigns',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id').notNull().references(() => companySettings.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    /** sms | email | whatsapp */
    channel: text('channel').notNull(),
    /** draft | awaiting_approval | scheduled | sending | sent | cancelled */
    status: text('status').notNull().default('draft'),
    subject: text('subject'),
    body: text('body'),
    /** What closes a text, for example how to stop: the company's own words. */
    footer: text('footer'),
    whatsappTemplateId: uuid('whatsapp_template_id').references(() => crmMessageTemplates.id, { onDelete: 'restrict' }),
    /** For a WhatsApp template: the value of each {{n}}, where `{name}` stands for the person's first name. */
    whatsappParams: jsonb('whatsapp_params').$type<string[]>().notNull().default([]),
    audience: jsonb('audience').$type<{ accountType?: string; profileId?: string; groupId?: string; city?: string }>().notNull().default({}),
    /** The day and time it goes, in the business time zone; empty means as soon as it is launched. */
    sendAt: timestamp('send_at', { withTimezone: true }),
    audienceCount: integer('audience_count'),
    launchedBy: text('launched_by'),
    launchedAt: timestamp('launched_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    version: integer('version').notNull().default(1),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('crm_campaigns_list_idx').on(t.companyId, t.createdAt.desc(), t.id.desc()),
    index('crm_campaigns_due_idx').on(t.status, t.sendAt),
    check('crm_campaigns_channel_chk', sql`${t.channel} IN ('sms', 'email', 'whatsapp')`),
    check('crm_campaigns_status_chk', sql`${t.status} IN ('draft', 'awaiting_approval', 'scheduled', 'sending', 'sent', 'cancelled')`),
    check('crm_campaigns_name_chk', sql`length(btrim(${t.name})) > 0`),
    check('crm_campaigns_content_chk', sql`(${t.channel} = 'whatsapp' AND ${t.whatsappTemplateId} IS NOT NULL) OR (${t.channel} <> 'whatsapp' AND ${t.body} IS NOT NULL AND length(btrim(${t.body})) > 0)`),
    check('crm_campaigns_subject_chk', sql`${t.channel} <> 'email' OR (${t.subject} IS NOT NULL AND length(btrim(${t.subject})) > 0)`),
  ],
);

/** One recipient of a campaign. Written when it is launched; each moves from queued to sent, failed or skipped, with the reason. */
export const crmCampaignSends = pgTable(
  'crm_campaign_sends',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    campaignId: uuid('campaign_id').notNull().references(() => crmCampaigns.id, { onDelete: 'cascade' }),
    companyId: uuid('company_id').notNull().references(() => companySettings.id, { onDelete: 'cascade' }),
    customerId: uuid('customer_id').notNull().references(() => customers.id, { onDelete: 'restrict' }),
    contactId: uuid('contact_id').notNull().references(() => crmContacts.id, { onDelete: 'restrict' }),
    address: text('address').notNull(),
    name: text('name').notNull(),
    /** queued | sending | sent | failed | skipped. `sending` is a message on its way; one found stuck is marked failed, never sent again. */
    status: text('status').notNull().default('queued'),
    reason: text('reason'),
    sentAt: timestamp('sent_at', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('crm_campaign_sends_address_uidx').on(t.campaignId, t.address),
    index('crm_campaign_sends_queue_idx').on(t.campaignId, t.status, t.id),
    check('crm_campaign_sends_status_chk', sql`${t.status} IN ('queued', 'sending', 'sent', 'failed', 'skipped')`),
  ],
);

/** A phone call someone on the team had with a customer or a lead, logged by hand. A call that happened is a record: it is not edited. */
export const crmCalls = pgTable(
  'crm_calls',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id').notNull().references(() => companySettings.id, { onDelete: 'cascade' }),
    customerId: uuid('customer_id').references(() => customers.id, { onDelete: 'restrict' }),
    leadId: uuid('lead_id').references(() => crmLeads.id, { onDelete: 'restrict' }),
    contactId: uuid('contact_id').references(() => crmContacts.id, { onDelete: 'restrict' }),
    caseId: uuid('case_id').references(() => crmCases.id, { onDelete: 'restrict' }),
    /** in | out */
    direction: text('direction').notNull(),
    /** reached | no_answer | voicemail | busy | wrong_number */
    result: text('result').notNull(),
    /** The number spoken to, for the person reading the log. Never used to find a customer. */
    number: text('number'),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull(),
    durationSeconds: integer('duration_seconds').notNull().default(0),
    summary: text('summary'),
    loggedBy: text('logged_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('crm_calls_list_idx').on(t.companyId, t.startedAt.desc(), t.id.desc()),
    index('crm_calls_customer_idx').on(t.customerId, t.startedAt.desc()),
    index('crm_calls_lead_idx').on(t.leadId, t.startedAt.desc()),
    check('crm_calls_direction_chk', sql`${t.direction} IN ('in', 'out')`),
    check('crm_calls_result_chk', sql`${t.result} IN ('reached', 'no_answer', 'voicemail', 'busy', 'wrong_number')`),
    check('crm_calls_subject_chk', sql`(${t.customerId} IS NULL) <> (${t.leadId} IS NULL)`),
    check('crm_calls_duration_chk', sql`${t.durationSeconds} BETWEEN 0 AND 86400`),
    check('crm_calls_contact_chk', sql`${t.contactId} IS NULL OR ${t.customerId} IS NOT NULL`),
  ],
);

/**
 * The outbox: what happened, written in the same transaction as the change, and handed on afterwards by the worker. Rules, webhooks,
 * rollups, search indexing and sends all read it, so nothing is lost when a process stops and nothing runs twice. A key of the caller's
 * own makes a repeated write harmless. Many companies share the table, so the worker takes a fair share from each.
 */
export const kernelOutbox = pgTable(
  'kernel_outbox',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    companyId: uuid('company_id').notNull().references(() => companySettings.id, { onDelete: 'cascade' }),
    eventType: text('event_type').notNull(),
    subjectType: text('subject_type').notNull(),
    subjectId: text('subject_id').notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    /** The caller's own key for this event; the same key for the same company is taken once. */
    idempotencyKey: text('idempotency_key'),
    status: text('status').notNull().default('pending'),
    attempts: integer('attempts').notNull().default(0),
    nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }).notNull().defaultNow(),
    lastError: text('last_error'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    doneAt: timestamp('done_at', { withTimezone: true }),
  },
  (t) => [
    index('kernel_outbox_due_idx').on(t.nextAttemptAt, t.id).where(sql`${t.status} = 'pending'`),
    index('kernel_outbox_company_due_idx').on(t.companyId, t.id).where(sql`${t.status} = 'pending'`),
    index('kernel_outbox_dead_idx').on(t.companyId, t.id.desc()).where(sql`${t.status} = 'dead'`),
    uniqueIndex('kernel_outbox_key_uidx').on(t.companyId, t.idempotencyKey).where(sql`${t.idempotencyKey} IS NOT NULL`),
    check('kernel_outbox_status_chk', sql`${t.status} IN ('pending', 'done', 'dead')`),
  ],
);

/** Which handler has already dealt with an event, so a retry after a partial failure runs only the handlers that did not finish. */
export const kernelOutboxDeliveries = pgTable(
  'kernel_outbox_deliveries',
  {
    outboxId: bigint('outbox_id', { mode: 'number' }).notNull().references(() => kernelOutbox.id, { onDelete: 'cascade' }),
    handler: text('handler').notNull(),
    doneAt: timestamp('done_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.outboxId, t.handler] })],
);
