'use server';

import { requirePermission } from '@/server/domains/access-control/guard';
import { getContainer } from '@/server/di/container';
import { runSetting, SettingsError } from '@/server/domains/settings/action-runner';
import { isUniqueViolation } from '@/server/domains/settings/errors';
import type { PageInput } from '@/server/domains/settings/paging';
import { toTaxCategory } from '@/server/domains/catalog/mappers';
import { TaxDomainService } from './service';
import type { TaxCategory } from '@/types/index';

const TAX_PAGE = '/admin/settings/tax-compliance/kra-tims-etims/classification';

export async function listTaxCategoriesAction(): Promise<TaxCategory[]> {
  await requirePermission('products:read');
  return TaxDomainService.getAll();
}


/** A rule failing a KRA code check or similar: the message is meant for the person. */
const friendly = (error: unknown): string | null => {
  if (isUniqueViolation(error)) return 'A tax rule with that code already exists.';
  return error instanceof Error && /^Invalid KRA|not found$/.test(error.message) ? error.message : null;
};

const PATHS = [TAX_PAGE, '/admin/products'];

export interface TaxSummary {
  total: number;
  active: number;
  countries: number;
  defaultRule: TaxCategory | null;
}

/** One page of tax rules, narrowed by text, type and pricing model. */
export async function taxCategoriesPageAction(input: PageInput & { type?: string; inclusive?: boolean }) {
  return runSetting('taxes:manage', async () => {
    const page = await getContainer().catalog.pageTaxCategories(input);
    return { rows: page.rows.map((r) => toTaxCategory(r, r.productCount)), nextCursor: page.nextCursor };
  });
}

/** The default rule and the counts for the summary cards. */
export async function taxSummaryAction() {
  return runSetting('taxes:manage', async (): Promise<TaxSummary> => {
    const s = await getContainer().catalog.taxSummary();
    return { total: s.total, active: s.active, countries: s.countries, defaultRule: s.defaultRule === null ? null : toTaxCategory(s.defaultRule) };
  });
}

/** The country a rule belongs to is one of the places, and its name is the place's own, never what the screen sent. */
async function withCountry<T extends { countryCode?: string; countryName?: string }>(data: T, keep?: string): Promise<T> {
  const code = (data.countryCode ?? '').trim().toUpperCase();
  if (code === '') return { ...data, countryCode: '', countryName: '' };
  if (keep !== undefined && keep === code) return data;
  const country = await getContainer().places.country(code);
  if (country?.isActive !== true) throw new SettingsError('Choose the country from the list. If it is missing, add it under Setup, Places.');
  return { ...data, countryCode: country.code, countryName: country.name };
}

export async function createTaxCategoryAction(data: Omit<TaxCategory, 'id' | 'createdAt' | 'updatedAt' | 'productCount'>) {
  return runSetting('taxes:manage', async () => {
    if (data.countryCode.trim() === '') throw new SettingsError('Choose the country this tax belongs to.');
    return TaxDomainService.create(await withCountry(data));
  }, { paths: PATHS, friendly });
}

export async function updateTaxCategoryAction(id: string, updates: Partial<TaxCategory>) {
  return runSetting('taxes:manage', async () => {
    const was = await getContainer().catalog.getTaxCategoryById(id);
    // A rule written before countries were a list keeps the country it has until another is chosen.
    return TaxDomainService.update(id, await withCountry(updates, was?.countryCode));
  }, { paths: PATHS, friendly });
}

export async function deleteTaxCategoryAction(id: string) {
  return runSetting(
    'taxes:manage',
    async () => {
      const row = await getContainer().catalog.getTaxCategoryById(id);
      if (row === null) throw new SettingsError('That tax rule does not exist.', 'NOT_FOUND');
      if (row.isDefault) throw new SettingsError('The default rule cannot be deleted. Make another rule the default first.');
      return { deleted: await TaxDomainService.remove(id) };
    },
    { paths: PATHS, friendly },
  );
}

export async function setDefaultTaxCategoryAction(id: string) {
  return runSetting('taxes:manage', () => TaxDomainService.setDefault(id), { paths: PATHS, friendly });
}
