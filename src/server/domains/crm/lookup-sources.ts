import { CONSENT_SOURCES, CONTACT_SORTS, CRM_CHANNELS, RECORD_SCOPES } from '@/lib/crm';
import { acceptFilters, staticSource, type LookupSource } from '@/server/domains/lookups/runner';

const fixed = (key: string, permission: 'crm_contacts:read' | 'crm_settings:manage', list: Readonly<Record<string, string>>) =>
  staticSource({
    key,
    permission,
    items: ({ filters }) => {
      acceptFilters(filters, {});
      return Object.entries(list).map(([id, label]) => ({ id, label, description: null, badge: null }));
    },
  });

export const CRM_LOOKUP_SOURCES: LookupSource[] = [
  fixed('crm-channels', 'crm_contacts:read', CRM_CHANNELS),
  fixed('crm-contact-sorts', 'crm_contacts:read', CONTACT_SORTS),
  fixed('crm-contact-statuses', 'crm_contacts:read', { active: 'In use', inactive: 'No longer used' }),
  fixed('crm-consent-sources', 'crm_contacts:read', CONSENT_SOURCES),
  fixed('crm-record-scopes', 'crm_settings:manage', RECORD_SCOPES),
];
