import { CONSENT_SOURCES, CONTACT_SORTS, CRM_CHANNELS, RECORD_SCOPES } from '@/lib/crm';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { crmArticleCategories, crmArticles, customerGroups, customerProfiles, crmCalendars, crmLeads, crmMessageTemplates, crmSurveyTemplates, crmCasePriorities, crmCaseTypes, crmContacts, crmLeadSources, crmLossReasons, crmPipelines, crmQueues, crmResolutionCodes, crmStages, orders, products, users } from '@/server/db/drizzle/schema';
import { ACTIVE_STAFF_ACCOUNT } from '@/server/domains/auth/staff-accounts';
import { AUDIENCES, STATUSES } from '@/lib/crm-knowledge';
import { CAMPAIGN_CHANNELS, CAMPAIGN_STATUSES } from '@/lib/crm-campaigns';
import { CALL_DIRECTIONS, CALL_RESULTS } from '@/lib/crm-calls';
import { QUESTION_TYPES, SURVEY_KINDS } from '@/lib/crm-surveys';
import { ACTIVITY_KINDS, RULE_TRIGGERS } from '@/lib/crm-activities';
import { INBOX_CHANNELS, INBOX_SORTS } from '@/lib/crm-inbox';
import { ESCALATION_ACTIONS, SLA_KINDS } from '@/lib/crm-sla';
import { CASE_CHANNELS, CASE_SORTS, CASE_STATUSES, NOTE_DIRECTIONS } from '@/lib/crm-cases';
import { OPP_SORTS, OPP_STATUSES } from '@/lib/crm-opportunities';
import { LEAD_SORTS, LEAD_STATUSES, SCORE_KINDS } from '@/lib/crm-leads';
import { acceptFilters, LookupFilterError, staticSource, tableSource, type LookupSource } from '@/server/domains/lookups/runner';

const fixed = (key: string, permission: 'crm_contacts:read' | 'crm_leads:read' | 'crm_opportunities:read' | 'crm_cases:read' | 'crm_settings:manage' | 'crm_sla:manage' | 'crm_inbox:read' | 'crm_inbox:reply' | 'crm_channels:manage' | 'crm_activities:read' | 'crm_surveys:read' | 'crm_surveys:send' | 'crm_surveys:manage' | 'crm_knowledge:read' | 'crm_calls:read' | 'crm_campaigns:read' | 'crm_campaigns:write', list: Readonly<Record<string, string>>) =>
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

const activeNamed = (key: string, table: typeof crmCaseTypes | typeof crmResolutionCodes | typeof crmQueues | typeof crmCasePriorities) =>
  tableSource({
    key,
    permission: 'crm_cases:read',
    table,
    id: table.id,
    label: table.name,
    searchColumns: [table.name],
    select: {},
    scope: ({ companyId, filters }) => {
      acceptFilters(filters, {});
      return [eq(table.companyId, companyId), eq(table.isActive, true)];
    },
    toOption: (row) => ({ id: String(row.id), label: String(row.label), description: null, badge: null }),
  });

/** The contacts of one customer (the `customer` filter names it): who a case or a deal is with. */
const customerContacts = tableSource({
  key: 'crm-customer-contacts',
  permission: 'crm_cases:read',
  table: crmContacts,
  id: crmContacts.id,
  label: crmContacts.name,
  searchColumns: [crmContacts.name, crmContacts.phone, crmContacts.email],
  select: { main: crmContacts.isMain },
  scope: ({ companyId, filters }) => {
    const { customer, ...rest } = filters;
    acceptFilters(rest, {});
    if (customer === undefined || customer === '') throw new LookupFilterError('Choose the customer first.');
    return [eq(crmContacts.companyId, companyId), eq(crmContacts.customerId, customer), eq(crmContacts.isActive, true)];
  },
  toOption: (row) => ({ id: String(row.id), label: String(row.label), description: null, badge: row.main === true ? 'Main' : null }),
});

/** The orders of one customer (the `customer` filter names it), newest first by number. */
const customerOrders = tableSource({
  key: 'crm-customer-orders',
  permission: 'crm_cases:read',
  table: orders,
  id: orders.id,
  label: orders.orderNumber,
  searchColumns: [orders.orderNumber],
  select: {},
  scope: ({ filters }) => {
    const { customer, ...rest } = filters;
    acceptFilters(rest, {});
    if (customer === undefined || customer === '') throw new LookupFilterError('Choose the customer first.');
    return [eq(orders.tradeCustomerId, customer)];
  },
  toOption: (row) => ({ id: String(row.id), label: String(row.label), description: null, badge: null }),
});

const staffList = tableSource({
  key: 'crm-staff',
  permission: 'crm_settings:manage',
  table: users,
  id: users.id,
  label: users.name,
  searchColumns: [users.name, users.email],
  select: { email: users.email },
  scope: ({ filters }) => {
    acceptFilters(filters, {});
    return [ACTIVE_STAFF_ACCOUNT];
  },
  toOption: (row) => ({ id: String(row.id), label: String(row.label), description: String(row.email), badge: null }),
});

const calendarList = tableSource({
  key: 'crm-calendars',
  permission: 'crm_sla:manage',
  table: crmCalendars,
  id: crmCalendars.id,
  label: crmCalendars.name,
  searchColumns: [crmCalendars.name],
  select: { isDefault: crmCalendars.isDefault },
  scope: ({ companyId, filters }) => {
    acceptFilters(filters, {});
    return [eq(crmCalendars.companyId, companyId), eq(crmCalendars.isActive, true)];
  },
  toOption: (row) => ({ id: String(row.id), label: String(row.label), description: null, badge: row.isDefault === true ? 'Default' : null }),
});

/** The WhatsApp message templates the provider has approved, with their words so the reply box can ask for the values they need. */
const whatsappTemplates = tableSource({
  key: 'crm-wa-templates',
  permission: 'crm_inbox:reply',
  table: crmMessageTemplates,
  id: crmMessageTemplates.id,
  label: crmMessageTemplates.name,
  searchColumns: [crmMessageTemplates.name],
  select: { language: crmMessageTemplates.language, body: crmMessageTemplates.body },
  scope: ({ companyId, filters }) => {
    acceptFilters(filters, {});
    return [eq(crmMessageTemplates.companyId, companyId), eq(crmMessageTemplates.channel, 'whatsapp'), eq(crmMessageTemplates.status, 'approved')];
  },
  toOption: (row) => ({ id: String(row.id), label: String(row.label), description: String(row.language), badge: null, meta: { body: String(row.body) } }),
});

/** Staff people an activity can be given to or looked at for; only those with the wide right on activities are offered the list. */
const staffPeople = tableSource({
  key: 'crm-staff-people',
  permission: 'crm_activities:read_all',
  table: users,
  id: users.id,
  label: users.name,
  searchColumns: [users.name, users.email],
  select: { email: users.email },
  scope: ({ filters }) => {
    acceptFilters(filters, {});
    return [ACTIVE_STAFF_ACCOUNT];
  },
  toOption: (row) => ({ id: String(row.id), label: String(row.label), description: String(row.email), badge: null }),
});

/** The company's sets of questions in use; the `kind` filter picks surveys or assessments. */
const surveyTemplates = tableSource({
  key: 'crm-survey-templates',
  permission: 'crm_surveys:read',
  table: crmSurveyTemplates,
  id: crmSurveyTemplates.id,
  label: crmSurveyTemplates.name,
  searchColumns: [crmSurveyTemplates.name],
  select: { kind: crmSurveyTemplates.kind },
  scope: ({ companyId, filters }) => {
    const { kind, ...rest } = filters;
    acceptFilters(rest, {});
    const where = [eq(crmSurveyTemplates.companyId, companyId), eq(crmSurveyTemplates.isActive, true)];
    if (kind === 'survey' || kind === 'assessment') where.push(eq(crmSurveyTemplates.kind, kind));
    return where;
  },
  toOption: (row) => ({ id: String(row.id), label: String(row.label), description: row.kind === 'assessment' ? 'Assessment' : 'Survey', badge: null }),
});

/** The leads an assessment can be about: the ones not yet closed one way or the other. */
const leadPick = tableSource({
  key: 'crm-lead-pick',
  permission: 'crm_surveys:assess',
  table: crmLeads,
  id: crmLeads.id,
  label: crmLeads.name,
  searchColumns: [crmLeads.name, crmLeads.businessName, crmLeads.phone, crmLeads.email],
  select: { businessName: crmLeads.businessName },
  scope: ({ companyId, filters }) => {
    acceptFilters(filters, {});
    return [eq(crmLeads.companyId, companyId), sql`${crmLeads.status} NOT IN ('converted', 'disqualified')`];
  },
  toOption: (row) => ({ id: String(row.id), label: String(row.label), description: typeof row.businessName === 'string' ? row.businessName : null, badge: null }),
});

const articleCategories = tableSource({
  key: 'crm-article-categories',
  permission: 'crm_knowledge:read',
  table: crmArticleCategories,
  id: crmArticleCategories.id,
  label: crmArticleCategories.name,
  searchColumns: [crmArticleCategories.name],
  select: {},
  scope: ({ companyId, filters }) => {
    acceptFilters(filters, {});
    return [eq(crmArticleCategories.companyId, companyId), eq(crmArticleCategories.isActive, true)];
  },
  toOption: (row) => ({ id: String(row.id), label: String(row.label), description: null, badge: null }),
});

/** Published articles a staff member can put into a reply: their words and, for a public one, the address to send. */
const publishedArticles = tableSource({
  key: 'crm-articles',
  permission: 'crm_knowledge:read',
  table: crmArticles,
  id: crmArticles.id,
  label: crmArticles.title,
  searchColumns: [crmArticles.title, crmArticles.summary],
  select: { summary: crmArticles.summary, slug: crmArticles.slug, audience: crmArticles.audience, body: crmArticles.body },
  scope: ({ companyId, filters }) => {
    acceptFilters(filters, {});
    return [eq(crmArticles.companyId, companyId), eq(crmArticles.status, 'published')];
  },
  toOption: (row) => ({ id: String(row.id), label: String(row.label), description: typeof row.summary === 'string' ? row.summary : null, badge: row.audience === 'public' ? 'Public' : 'Staff', meta: { slug: String(row.slug), audience: String(row.audience), summary: typeof row.summary === 'string' ? row.summary : '', body: String(row.body) } }),
});

const audienceGroups = tableSource({
  key: 'crm-audience-groups',
  permission: 'crm_campaigns:write',
  table: customerGroups,
  id: customerGroups.id,
  label: customerGroups.name,
  searchColumns: [customerGroups.name, customerGroups.code],
  select: {},
  scope: ({ companyId, filters }) => {
    acceptFilters(filters, {});
    return [eq(customerGroups.companyId, companyId), eq(customerGroups.isActive, true)];
  },
  toOption: (row) => ({ id: String(row.id), label: String(row.label), description: null, badge: null }),
});

const audienceProfiles = tableSource({
  key: 'crm-audience-profiles',
  permission: 'crm_campaigns:write',
  table: customerProfiles,
  id: customerProfiles.id,
  label: customerProfiles.name,
  searchColumns: [customerProfiles.name, customerProfiles.code],
  select: {},
  scope: ({ companyId, filters }) => {
    acceptFilters(filters, {});
    return [eq(customerProfiles.companyId, companyId), eq(customerProfiles.isActive, true)];
  },
  toOption: (row) => ({ id: String(row.id), label: String(row.label), description: null, badge: null }),
});

/** The WhatsApp messages the provider has approved, the only ones a campaign may send. */
const approvedWhatsApp = tableSource({
  key: 'crm-approved-whatsapp-templates',
  permission: 'crm_campaigns:write',
  table: crmMessageTemplates,
  id: crmMessageTemplates.id,
  label: crmMessageTemplates.name,
  searchColumns: [crmMessageTemplates.name, crmMessageTemplates.body],
  select: { body: crmMessageTemplates.body, language: crmMessageTemplates.language },
  scope: ({ companyId, filters }) => {
    acceptFilters(filters, {});
    return [eq(crmMessageTemplates.companyId, companyId), eq(crmMessageTemplates.channel, 'whatsapp'), eq(crmMessageTemplates.status, 'approved')];
  },
  toOption: (row) => ({ id: String(row.id), label: String(row.label), description: String(row.body), badge: String(row.language), meta: { body: String(row.body) } }),
});

export const CRM_LOOKUP_SOURCES: LookupSource[] = [
  audienceGroups,
  audienceProfiles,
  approvedWhatsApp,
  fixed('crm-call-directions', 'crm_calls:read', CALL_DIRECTIONS),
  fixed('crm-call-results', 'crm_calls:read', CALL_RESULTS),
  fixed('crm-campaign-channels', 'crm_campaigns:read', CAMPAIGN_CHANNELS),
  fixed('crm-campaign-statuses', 'crm_campaigns:read', CAMPAIGN_STATUSES),
  fixed('crm-account-kinds', 'crm_campaigns:write', { credit: 'Credit customers', cash: 'Cash customers' }),
  articleCategories,
  publishedArticles,
  fixed('crm-article-audiences', 'crm_knowledge:read', AUDIENCES),
  fixed('crm-article-statuses', 'crm_knowledge:read', STATUSES),
  surveyTemplates,
  leadPick,
  fixed('crm-survey-kinds', 'crm_surveys:manage', SURVEY_KINDS),
  fixed('crm-question-types', 'crm_surveys:manage', QUESTION_TYPES),
  fixed('crm-send-channels', 'crm_surveys:send', { sms: 'Text message', email: 'Email', link: 'Give the link myself' }),
  staffPeople,
  fixed('crm-activity-kinds', 'crm_activities:read', ACTIVITY_KINDS),
  fixed('crm-rule-triggers', 'crm_settings:manage', RULE_TRIGGERS),
  whatsappTemplates,
  fixed('crm-inbox-channels', 'crm_inbox:read', INBOX_CHANNELS),
  fixed('crm-inbox-sorts', 'crm_inbox:read', INBOX_SORTS),
  fixed('crm-inbox-who', 'crm_inbox:read', { me: 'Mine', none: 'Nobody has taken it', unlinked: 'Not attached to a customer' }),
  fixed('crm-inbox-status', 'crm_inbox:read', { open: 'Open', closed: 'Closed' }),
  calendarList,
  fixed('crm-sla-kinds', 'crm_sla:manage', SLA_KINDS),
  fixed('crm-escalation-actions', 'crm_sla:manage', ESCALATION_ACTIONS),
  fixed('crm-sla-looks', 'crm_cases:read', { warned: 'Time nearly used', breached: 'Time is up' }),
  activeNamed('crm-case-types', crmCaseTypes),
  activeNamed('crm-resolutions', crmResolutionCodes),
  activeNamed('crm-queues', crmQueues),
  activeNamed('crm-priorities', crmCasePriorities),
  customerContacts,
  customerOrders,
  staffList,
  fixed('crm-case-statuses', 'crm_cases:read', { live: 'Still being worked', ...CASE_STATUSES }),
  fixed('crm-case-moves', 'crm_cases:read', CASE_STATUSES),
  fixed('crm-case-sorts', 'crm_cases:read', CASE_SORTS),
  fixed('crm-case-channels', 'crm_cases:read', CASE_CHANNELS),
  fixed('crm-case-owners', 'crm_cases:read', { me: 'Mine', none: 'Nobody has taken it' }),
  fixed('crm-note-directions', 'crm_cases:read', NOTE_DIRECTIONS),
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
