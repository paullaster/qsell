import { desc, eq } from 'drizzle-orm';
import { companySettings, type CompanySettingsInsert, type CompanySettingsRow } from '@/server/db/drizzle/schema';
import { deriveCompanyCode, syncCompanyValue, type Executor } from '@/server/domains/dimensions/system-dimensions';
import { has, orElse } from '@/lib/values';

/** Minimal company row so the app can boot; replace via Company settings. Not demo brand data. */
export const DEFAULT_COMPANY: Omit<CompanySettingsInsert, 'id' | 'createdAt' | 'updatedAt'> = {
  legalName: 'Company',
  tradingName: 'Company',
  email: 'admin@localhost',
  phone: '',
  tel: null,
  website: null,
  streetAddress: '',
  city: '',
  countyOrState: '',
  postalCode: '',
  country: '',
  locationLabel: null,
  tagline: null,
  appName: null,
  appShortName: null,
  kraPin: '',
  taxAuthority: null,
  vatNumber: null,
  registrationNumber: null,
  bankName: null,
  bankAccountName: null,
  bankAccountNumber: null,
  bankBranch: null,
  invoiceFooterNote: null,
  logoUrl: null,
  primaryColor: '#111827',
  accentColor: '#4F46E5',
  publicBaseUrl: null,
  uiConfig: {},
  isActive: true,
};


/**
 * The company a new installation starts with, and its code. Safe to run again at any time: it never makes a second company,
 * and it never touches what the person wrote in Company setup; it only gives the company a code when it has none.
 * The company's value on the Company dimension is made or brought up to date with it.
 */
export async function seedCompany(db: Executor): Promise<CompanySettingsRow> {
  const [existing] = await db.select().from(companySettings).where(eq(companySettings.isActive, true)).orderBy(desc(companySettings.updatedAt)).limit(1);
  let company = existing;
  if (!company) {
    const [created] = await db.insert(companySettings).values(DEFAULT_COMPANY).returning();
    if (!created) throw new Error('Failed to seed company settings');
    company = created;
  }
  if (!has(company.code ?? '')) {
    const [coded] = await db
      .update(companySettings)
      .set({ code: deriveCompanyCode(orElse(company.tradingName, company.legalName)), updatedAt: new Date() })
      .where(eq(companySettings.id, company.id))
      .returning();
    company = coded ?? company;
  }
  await syncCompanyValue(db, company);
  return company;
}
