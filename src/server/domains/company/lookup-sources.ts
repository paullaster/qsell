import { SUPPORT_KIND_CHOICES } from '@/lib/support-kinds';
import { BANNER_MOTION_CHOICES, BANNER_SIZE_CHOICES, BANNER_SPEED_CHOICES, type BannerChoice } from '@/lib/banner-choices';
import { acceptFilters, staticSource, type LookupSource } from '@/server/domains/lookups/runner';
import { PAPER_PRESETS, PAPER_PRESET_LABELS, PRINT_DOCUMENTS, PRINT_DOCUMENT_LABELS, PRINTER_TYPES, PRINTER_TYPE_LABELS, REPRINT_RULES, REPRINT_RULE_LABELS } from '@/lib/print-profiles';
import { offsetLabel } from '@/lib/business-timezone';
import { timeZoneCatalogue } from './timezone-catalogue';

const bannerChoices = (key: string, choices: BannerChoice[]): LookupSource =>
  staticSource({
    key,
    permission: 'company:manage',
    items: ({ filters }) => {
      acceptFilters(filters, {});
      return choices.map((c) => ({ ...c, description: null }));
    },
  });

export const COMPANY_LOOKUP_SOURCES: LookupSource[] = [
  staticSource({
    key: 'support-channel-kinds',
    permission: 'company:manage',
    items: ({ filters }) => {
      acceptFilters(filters, {});
      return SUPPORT_KIND_CHOICES.map((k) => ({ ...k, description: null }));
    },
  }),
  // The time zones to choose from: the open list of IANA zones (or the system's own when it cannot be reached), each with how far it is from UTC.
  staticSource({
    key: 'business-timezones',
    permission: 'timezone:manage',
    items: async ({ filters }) => {
      acceptFilters(filters, {});
      const { zones } = await timeZoneCatalogue.zones();
      const now = new Date();
      return zones.map((zone) => ({ id: zone, label: zone, description: offsetLabel(zone, now) }));
    },
  }),
  staticSource({
    key: 'print-printer-types',
    permission: 'company:manage',
    items: ({ filters }) => {
      acceptFilters(filters, {});
      return PRINTER_TYPES.map((id) => ({ id, label: PRINTER_TYPE_LABELS[id], description: null }));
    },
  }),
  staticSource({
    key: 'print-paper-presets',
    permission: 'company:manage',
    items: ({ filters }) => {
      acceptFilters(filters, {});
      return PAPER_PRESETS.map((id) => ({ id, label: PAPER_PRESET_LABELS[id], description: null }));
    },
  }),
  staticSource({
    key: 'print-reprint-rules',
    permission: 'company:manage',
    items: ({ filters }) => {
      acceptFilters(filters, {});
      return REPRINT_RULES.map((id) => ({ id, label: REPRINT_RULE_LABELS[id], description: null }));
    },
  }),
  staticSource({
    key: 'print-documents',
    permission: 'company:manage',
    items: ({ filters }) => {
      acceptFilters(filters, {});
      return PRINT_DOCUMENTS.map((id) => ({ id, label: PRINT_DOCUMENT_LABELS[id], description: null }));
    },
  }),
  bannerChoices('banner-motions', BANNER_MOTION_CHOICES),
  bannerChoices('banner-speeds', BANNER_SPEED_CHOICES),
  bannerChoices('banner-sizes', BANNER_SIZE_CHOICES),
];
