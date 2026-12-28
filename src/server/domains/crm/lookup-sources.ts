import { CONSENT_SOURCES, CONTACT_SORTS, CRM_CHANNELS, RECORD_SCOPES } from '@/lib/crm';
import { eq } from 'drizzle-orm';
import { crmLeadSources } from '@/server/db/drizzle/schema';
import { LEAD_SORTS, LEAD_STATUSES, SCORE_KINDS } from '@/lib/crm-leads';
import { acceptFilters, staticSource, tableSource, type LookupSource } from '@/server/domains/lookups/runner';

const fixed = (key: string, permission: 'crm_contacts:read' | 'crm_leads:read' | 'crm_settings:manage', list: Readonly<Record<string, string>>) =>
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

export const CRM_LOOKUP_SOURCES: LookupSource[] = [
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
