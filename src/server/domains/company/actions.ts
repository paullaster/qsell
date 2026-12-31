'use server';

import { getContainer } from '@/server/di/container';
import { MediaConfigError, MediaError } from '@/server/domains/media/service';
import type { CompanySettingsRow } from '@/server/db/drizzle/schema';
import { runSetting } from '@/server/domains/settings/action-runner';
import { SettingsError } from '@/server/domains/settings/errors';
import { getAdminNav } from '@/config/admin-nav';
import {
  flattenModuleLabelOptions,
  resolveCompanyUiConfig,
  resolveBanners,
  resolveFeedbackSettings,
  resolveLoadingSettings,
  resolvePolicies,
  resolveSupportConfig,
  supportOverLimits,
  type CompanySupportConfig,
  type CompanyUiConfig,
  type FeedbackSettings,
  type LoadingSettings,
  type PolicyPage,
  type PromoBanner,
} from '@/config/company-ui';
import {
  appearancePayload,
  moduleLabelsPayload,
  profileFormFrom,
  profilePayload,
  type AppearanceForm,
  type ProfileForm,
  type ProfileView,
} from '@/lib/company-forms';
import { MAX_LOGO_BYTES } from '@/lib/logo-file';
import { toPublicCompany, type PublicCompany } from '@/lib/company-view';
import {
  documentLayoutsProblem,
  resolveDocumentLayouts,
  type DocumentLayouts,
} from '@/lib/document-layouts';

const PAGES = [
  '/',
  '/admin',
  '/admin/company',
  '/admin/company/profile',
  '/admin/company/documents',
  '/admin/company/appearance',
  '/admin/company/messages',
  '/admin/company/modules',
  '/admin/company/support',
  '/admin/orders',
];

/**
 * What the storefront and the admin shell may know about the company. Bank details are left out:
 * this answers anyone, so it only holds what is already printed on invoices and shown to customers.
 */
export async function getCompanySettingsAction(): Promise<PublicCompany> {
  return toPublicCompany(await getContainer().companySettings.ensureSeeded());
}

/** Resolved UI config with defaults — safe for storefront/admin consumers. */
export async function getCompanyUiConfigAction(): Promise<CompanyUiConfig> {
  const row = await getContainer().companySettings.ensureSeeded();
  return resolveCompanyUiConfig(row.uiConfig);
}

const knownModuleIds = (): string[] => flattenModuleLabelOptions(getAdminNav()).map((m) => m.id);

// ── Reading, for the people who manage the company ───────────────────────

export async function companyProfileAction() {
  return runSetting('company:manage', async ({ company }): Promise<ProfileView> =>
    profileFormFrom(company),
  );
}

export async function companyDocumentLayoutsAction() {
  return runSetting('company:manage', async ({ company }): Promise<DocumentLayouts> =>
    resolveDocumentLayouts(company.uiConfig.documentLayouts, company.invoiceFooterNote ?? ''),
  );
}

export async function companyAppearanceAction() {
  return runSetting('company:manage', async ({ company }): Promise<AppearanceForm> => {
    return {
      primaryColor: company.primaryColor,
      accentColor: company.accentColor,
      desktopColumns: resolveCompanyUiConfig(company.uiConfig).productGrid.desktopColumns,
    };
  });
}

export async function companyModulesAction() {
  return runSetting('company:manage', async ({ company }): Promise<Record<string, string>> => {
    return resolveCompanyUiConfig(company.uiConfig).moduleLabels;
  });
}

export async function companySupportAction() {
  return runSetting('company:manage', async ({ company }): Promise<CompanySupportConfig> => {
    return resolveCompanyUiConfig(company.uiConfig).support;
  });
}

// ── Saving ───────────────────────────────────────────────────────────────

/** Saves the profile. The form is checked again here: what the browser sent is never trusted. */
export async function saveCompanyProfileAction(form: ProfileForm) {
  return runSetting(
    'company:manage',
    async (): Promise<ProfileView> => {
      const checked = profilePayload(form);
      if (!checked.ok) throw new SettingsError(checked.error);
      return profileFormFrom(await getContainer().companySettings.update(checked.payload));
    },
    { paths: PAGES },
  );
}

export async function saveCompanyDocumentLayoutsAction(layouts: unknown) {
  return runSetting(
    'company:manage',
    async (): Promise<DocumentLayouts> => {
      const problem = documentLayoutsProblem(layouts);
      if (problem !== null) throw new SettingsError(problem);
      const clean = resolveDocumentLayouts(layouts);
      const row = await getContainer().companySettings.setDocumentLayouts(clean);
      return resolveDocumentLayouts(row.uiConfig.documentLayouts, row.invoiceFooterNote ?? '');
    },
    { paths: ['/admin/company/documents'] },
  );
}

/** Saves the colours and the product density. Only these two parts of the stored look change. */
export async function saveCompanyAppearanceAction(form: AppearanceForm) {
  return runSetting(
    'company:manage',
    async (): Promise<AppearanceForm> => {
      const checked = appearancePayload(form);
      if (!checked.ok) throw new SettingsError(checked.error);
      const { companySettings } = getContainer();
      await companySettings.update({
        primaryColor: checked.payload.primaryColor,
        accentColor: checked.payload.accentColor,
      });
      await companySettings.setUiConfigSection('productGrid', {
        desktopColumns: checked.payload.desktopColumns,
      });
      return checked.payload;
    },
    { paths: PAGES },
  );
}

/** How messages and waiting are shown to everyone who uses the shop and the console. */
export interface MessagesForm {
  feedback: FeedbackSettings;
  loading: LoadingSettings;
}

export async function companyMessagesAction() {
  return runSetting('company:manage', async ({ company }): Promise<MessagesForm> => {
    const ui = resolveCompanyUiConfig(company.uiConfig);
    return { feedback: ui.feedback, loading: ui.loading };
  });
}

/** Saves where messages appear, how long each stays, and when the loaders show. Numbers are brought into their range; nothing else of the stored look changes. */
export async function saveCompanyMessagesAction(form: unknown) {
  return runSetting(
    'company:manage',
    async (): Promise<MessagesForm> => {
      const source = typeof form === 'object' && form !== null ? (form as Record<string, unknown>) : {};
      const feedback = resolveFeedbackSettings(source.feedback);
      const loading = resolveLoadingSettings(source.loading);
      const { companySettings } = getContainer();
      await companySettings.setUiConfigSection('feedback', feedback);
      await companySettings.setUiConfigSection('loading', loading);
      return { feedback, loading };
    },
    { paths: PAGES },
  );
}

/** Saves the module names: only the modules that exist, only the one part of the stored look. */
export async function saveCompanyModulesAction(labels: Record<string, string>) {
  return runSetting(
    'company:manage',
    async (): Promise<Record<string, string>> => {
      const checked = moduleLabelsPayload(labels, knownModuleIds());
      if (!checked.ok) throw new SettingsError(checked.error);
      await getContainer().companySettings.setUiConfigSection('moduleLabels', checked.payload);
      return checked.payload;
    },
    { paths: PAGES },
  );
}

/** Replaces the storefront help & support content; rows without a value are dropped by the sanitiser. */
export async function saveCompanySupportAction(support: Partial<CompanySupportConfig>) {
  return runSetting(
    'company:manage',
    async (): Promise<CompanySupportConfig> => {
      const over = supportOverLimits(support);
      if (over.length > 0) throw new SettingsError(`${over.slice(0, 3).join(' ')}${over.length > 3 ? ` And ${String(over.length - 3)} more.` : ''}`);
      const clean = resolveSupportConfig(support);
      const updated = await getContainer().companySettings.setUiConfigSection('support', clean);
      return resolveCompanyUiConfig(updated.uiConfig).support;
    },
    { paths: PAGES },
  );
}

export async function companyPoliciesAction() {
  return runSetting('company:manage', async ({ company }): Promise<PolicyPage[]> => {
    return resolveCompanyUiConfig(company.uiConfig).policies;
  });
}

/** Replaces the shop's policy pages; pages without a title or text are dropped and addresses are made unique. */
export async function saveCompanyPoliciesAction(policies: Partial<PolicyPage>[]) {
  return runSetting(
    'company:manage',
    async (): Promise<PolicyPage[]> => {
      const clean = resolvePolicies(policies);
      const updated = await getContainer().companySettings.setUiConfigSection('policies', clean);
      return resolveCompanyUiConfig(updated.uiConfig).policies;
    },
    { paths: [...PAGES, '/admin/company/policies', '/sitemap.xml'] },
  );
}

export async function companyBannersAction() {
  return runSetting('company:manage', async ({ company }): Promise<PromoBanner[]> => {
    return resolveCompanyUiConfig(company.uiConfig).banners;
  });
}

/** Replaces the front-page banners; ones without a title are dropped, and a link that is not a shop page or an http(s) address is removed. */
export async function saveCompanyBannersAction(banners: Partial<PromoBanner>[]) {
  return runSetting(
    'company:manage',
    async (): Promise<PromoBanner[]> => {
      const clean = resolveBanners(banners);
      const updated = await getContainer().companySettings.setUiConfigSection('banners', clean);
      return resolveCompanyUiConfig(updated.uiConfig).banners;
    },
    { paths: [...PAGES, '/admin/company/banners'] },
  );
}

/** Stores a new logo on the company's media provider. What the file is comes from its own bytes, not from its name or the type the
 * browser reported; the media module refuses anything that is not a picture.
 */
export async function uploadCompanyLogoAction(formData: FormData) {
  return runSetting(
    'company:manage',
    async (ctx): Promise<{ logoUrl: string }> => {
      const file = formData.get('logo');
      if (!(file instanceof File) || file.size === 0)
        throw new SettingsError('Choose a logo image to upload.');
      if (file.size > MAX_LOGO_BYTES) throw new SettingsError('The logo must be 2 MB or smaller.');
      const { media, companySettings } = getContainer();
      try {
        const { asset } = await media.uploadImage({ data: Buffer.from(await file.arrayBuffer()), originalName: file.name, purpose: 'company', visibility: 'public', altText: 'Company logo', actor: { id: ctx.userId, email: '' } });
        await media.markReady([asset.id]);
        const updated: CompanySettingsRow = await companySettings.update({ logoUrl: asset.url });
        return { logoUrl: updated.logoUrl ?? asset.url };
      } catch (error) {
        if (error instanceof MediaConfigError) throw new SettingsError('The logo cannot be saved yet: this installation has no place to keep pictures. Ask whoever runs the server to set it up.');
        if (error instanceof MediaError) throw new SettingsError(`The logo must be a PNG, JPEG or WebP picture. ${error.message}`);
        throw error;
      }
    },
    { paths: PAGES },
  );
}
