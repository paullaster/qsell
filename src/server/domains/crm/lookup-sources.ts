import { CONSENT_SOURCES, CONTACT_SORTS, CRM_CHANNELS, RECORD_SCOPES } from '@/lib/crm';
import { and, eq, isNull } from 'drizzle-orm';
import { crmLeadSources, crmLossReasons, crmPipelines, crmStages, products } from '@/server/db/drizzle/schema';
import { OPP_SORTS, OPP_STATUSES } from '@/lib/crm-opportunities';
import { LEAD_SORTS, LEAD_STATUSES, SCORE_KINDS } from '@/lib/crm-leads';
import { acceptFilters, staticSource, tableSource, type LookupSource } from '@/server/domains/lookups/runner';

const fixed = (key: string, permission: 'crm_contacts:read' | 'crm_leads:read' | 'crm_opportunities:read' | 'crm_settings:manage', list: Readonly<Record<string, string>>) =>
  staticSource({
    key,
    permission,
    items: ({ filters }) => {
      acceptFilters(filters, {});
      return Object.entries(list).map(([id, label]) => ({ id, label, description: null, badge: null }));
    },
  });

const sourceList = (key: string, permission: 'crm_leads:read' | 'crm_settings:manage') =>
  tableSource({
    key,
    permission,
    table: crmLeadSources,
    id: crmLeadSources.id,
    label: crmLeadSources.name,
    searchColumns: [crmLeadSources.name],
    select: {},
    scope: ({ companyId, filters }) => {
      acceptFilters(filters, {});
      return [eq(crmLeadSources.companyId, companyId), eq(crmLeadSources.isActive, true)];
    },
    toOption: (row) => ({ id: String(row.id), label: String(row.label), description: null, badge: null }),
  });

const pipelineList = tableSource({
  key: 'crm-pipelines',
  permission: 'crm_opportunities:read',
  table: crmPipelines,
  id: crmPipelines.id,
  label: crmPipelines.name,
  searchColumns: [crmPipelines.name],
  select: { isDefault: crmPipelines.isDefault },
  scope: ({ companyId, filters }) => {
    acceptFilters(filters, {});
    return [eq(crmPipelines.companyId, companyId), eq(crmPipelines.isActive, true)];
  },
  toOption: (row) => ({ id: String(row.id), label: String(row.label), description: null, badge: row.isDefault === true ? 'Default' : null }),
});

const stageList = tableSource({
  key: 'crm-stages',
  permission: 'crm_opportunities:read',
  table: crmStages,
  id: crmStages.id,
  label: crmStages.name,
  searchColumns: [crmStages.name],
  select: { kind: crmStages.kind },
  scope: ({ companyId, filters }) => {
    const { pipeline, ...rest } = filters;
    acceptFilters(rest, {});
    const where = [eq(crmStages.companyId, companyId)];
    if (pipeline !== undefined && pipeline !== '') where.push(eq(crmStages.pipelineId, pipeline));
    return where;
  },
  toOption: (row) => ({ id: String(row.id), label: String(row.label), description: null, badge: row.kind === 'open' ? null : String(row.kind) }),
});

const lossReasonList = tableSource({
  key: 'crm-loss-reasons',
  permission: 'crm_opportunities:read',
  table: crmLossReasons,
  id: crmLossReasons.id,
  label: crmLossReasons.name,
  searchColumns: [crmLossReasons.name],
  select: {},
  scope: ({ companyId, filters }) => {
    acceptFilters(filters, {});
    return [eq(crmLossReasons.companyId, companyId), eq(crmLossReasons.isActive, true)];
  },
  toOption: (row) => ({ id: String(row.id), label: String(row.label), description: null, badge: null }),
});

/** Products a deal can be about: what is sold, with its code. The catalogue is the company's own. */
const dealProducts = tableSource({
  key: 'crm-products',
  permission: 'crm_opportunities:read',
  table: products,
  id: products.id,
  label: products.name,
  searchColumns: [products.name, products.sku, products.stockCode],
  select: { sku: products.sku },
  scope: ({ filters }) => {
    acceptFilters(filters, {});
    return [and(eq(products.isActive, true), eq(products.isSellable, true), eq(products.isCheckoutPackaging, false), isNull(products.deletedAt)) ?? eq(products.isActive, true)];
  },
  toOption: (row) => ({ id: String(row.id), label: String(row.label), description: String(row.sku), badge: null }),
});

export const CRM_LOOKUP_SOURCES: LookupSource[] = [
  pipelineList,
  stageList,
  lossReasonList,
  dealProducts,
  fixed('crm-opp-sorts', 'crm_opportunities:read', OPP_SORTS),
  fixed('crm-opp-statuses', 'crm_opportunities:read', OPP_STATUSES),
  fixed('crm-opp-owners', 'crm_opportunities:read', { me: 'Mine', none: 'Nobody has taken it' }),
  sourceList('crm-lead-sources', 'crm_leads:read'),
  sourceList('crm-lead-sources-settings', 'crm_settings:manage'),
  fixed('crm-lead-statuses', 'crm_leads:read', LEAD_STATUSES),
  fixed('crm-lead-sorts', 'crm_leads:read', LEAD_SORTS),
  fixed('crm-lead-owners', 'crm_leads:read', { me: 'Mine', none: 'Nobody has taken it' }),
  fixed('crm-score-kinds', 'crm_settings:manage', SCORE_KINDS),
  fixed('crm-channels', 'crm_contacts:read', CRM_CHANNELS),
  fixed('crm-contact-sorts', 'crm_contacts:read', CONTACT_SORTS),
  fixed('crm-contact-statuses', 'crm_contacts:read', { active: 'In use', inactive: 'No longer used' }),
  fixed('crm-consent-sources', 'crm_contacts:read', CONSENT_SOURCES),
  fixed('crm-record-scopes', 'crm_settings:manage', RECORD_SCOPES),
];
