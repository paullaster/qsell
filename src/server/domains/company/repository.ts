import { primeLogo } from './logo-source';
import { followBusinessTimeZone } from '@/server/kernel/numbering/business-date';
import { cache } from 'react';
import { desc, eq, sql } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import {
  companySettings,
  type CompanySettingsInsert,
  type CompanySettingsRow,
} from '@/server/db/drizzle/schema';
import type { CompanyProfile } from '@/server/ports/communications';
import { resolveDocumentLayouts, type DocumentLayouts } from '@/lib/document-layouts';

/** Minimal company row so the app can boot; replace via Company settings. Not demo brand data. */
const DEFAULT_COMPANY: Omit<CompanySettingsInsert, 'id' | 'createdAt' | 'updatedAt'> = {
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

export function toCompanyProfile(row: CompanySettingsRow): CompanyProfile {
  return {
    legalName: row.legalName,
    tradingName: row.tradingName,
    email: row.email,
    phone: row.phone,
    tel: row.tel,
    website: row.website,
    streetAddress: row.streetAddress,
    city: row.city,
    countyOrState: row.countyOrState,
    postalCode: row.postalCode,
    country: row.country,
    locationLabel: row.locationLabel,
    tagline: row.tagline,
    appName: row.appName,
    appShortName: row.appShortName,
    kraPin: row.kraPin,
    vatNumber: row.vatNumber,
    registrationNumber: row.registrationNumber,
    bankName: row.bankName,
    bankAccountName: row.bankAccountName,
    bankAccountNumber: row.bankAccountNumber,
    bankBranch: row.bankBranch,
    documentLayouts: resolveDocumentLayouts(
      row.uiConfig.documentLayouts,
      row.invoiceFooterNote ?? '',
    ),
    invoiceFooterNote: row.invoiceFooterNote,
    logoUrl: row.logoUrl,
    primaryColor: row.primaryColor,
    accentColor: row.accentColor,
  };
}

function dbErrorMessage(err: unknown): string {
  if (!(err instanceof Error)) return 'Unknown database error';
  const cause = (err as Error & { cause?: unknown }).cause;
  if (cause instanceof Error && cause.message !== '') {
    return `${err.message} (${cause.message})`;
  }
  if (typeof cause === 'string' && cause.trim() !== '') {
    return `${err.message} (${cause})`;
  }
  return err.message;
}

/**
 * The company's row as read earlier in this request. Many parts of one page need it (layouts, metadata, currency, payments);
 * each used to run its own query, side by side, on connections of their own. A holder per request keeps one read. A write
 * empties it, so whatever is read after a save in the same request is the saved row. Outside a request (the worker, a test)
 * every call gets a fresh holder and reads the database, as before.
 */
const readThisRequest = cache(() => ({ row: null as Promise<CompanySettingsRow> | null }));

export class CompanySettingsRepository {
  constructor(private readonly db: DrizzleDb) {}

  async ensureSeeded(): Promise<CompanySettingsRow> {
    const held = readThisRequest();
    held.row ??= this.loadOrSeed();
    try {
      const row = await held.row;
      // Every request and every job reads this row, so the process always dates things in the zone the company chose.
      followBusinessTimeZone(row.timezone);
      return row;
    } catch (error) {
      held.row = null;
      throw error;
    }
  }

  private async loadOrSeed(): Promise<CompanySettingsRow> {
    try {
      const existing = await this.getActive();
      if (existing) return existing;

      // Two processes starting together on an empty database must not each make a company (each would number its orders from 1): one at a time, looking again once it is their turn.
      return await this.db.transaction(async (tx) => {
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('company_settings_seed'))`);
        const [again] = await tx.select().from(companySettings).where(eq(companySettings.isActive, true)).limit(1);
        if (again) return again;
        const [created] = await tx.insert(companySettings).values(DEFAULT_COMPANY).returning();
        if (!created) {
          throw new Error('Failed to seed company settings');
        }
        return created;
      });
    } catch (err) {
      throw new Error(
        `Company settings unavailable. If you recently changed the schema, run \`npm run db:push\`. ${dbErrorMessage(err)}`,
        { cause: err },
      );
    }
  }

  async getActive(): Promise<CompanySettingsRow | null> {
    const rows = await this.db
      .select()
      .from(companySettings)
      .where(eq(companySettings.isActive, true))
      .orderBy(desc(companySettings.updatedAt))
      .limit(1);
    return rows[0] ?? null;
  }

  async getProfile(): Promise<CompanyProfile> {
    const row = await this.ensureSeeded();
    // Printouts draw the logo from memory, so it is fetched from the media provider here, where the profile is read for them.
    await primeLogo(row.logoUrl);
    return toCompanyProfile(row);
  }

  async update(
    updates: Partial<Omit<CompanySettingsInsert, 'id' | 'createdAt'>>,
  ): Promise<CompanySettingsRow> {
    const current = await this.ensureSeeded();
    const [updated] = await this.db
      .update(companySettings)
      .set({
        ...updates,
        updatedAt: new Date(),
      })
      .where(eq(companySettings.id, current.id))
      .returning();
    if (!updated) {
      throw new Error('Failed to update company settings');
    }
    readThisRequest().row = null;
    return updated;
  }

  /**
   * Atomically replace one top-level key of `ui_config` without touching the others,
   * so concurrent edits to different config sections cannot clobber each other.
   */
  async setUiConfigSection(key: string, value: unknown): Promise<CompanySettingsRow> {
    const current = await this.ensureSeeded();
    const patch = JSON.stringify({ [key]: value });
    const [updated] = await this.db
      .update(companySettings)
      .set({
        uiConfig: sql`coalesce(${companySettings.uiConfig}, '{}'::jsonb) || ${patch}::jsonb`,
        updatedAt: new Date(),
      })
      .where(eq(companySettings.id, current.id))
      .returning();
    if (!updated) {
      throw new Error('Failed to update company settings');
    }
    readThisRequest().row = null;
    return updated;
  }

  /** Saves how each kind of document is printed, leaving the rest of the stored look alone. */
  async setPrintProfiles(profiles: unknown): Promise<CompanySettingsRow> {
    const current = await this.ensureSeeded();
    const patch = JSON.stringify({ printProfiles: profiles });
    const [updated] = await this.db
      .update(companySettings)
      .set({ uiConfig: sql`coalesce(${companySettings.uiConfig}, '{}'::jsonb) || ${patch}::jsonb`, updatedAt: new Date() })
      .where(eq(companySettings.id, current.id))
      .returning();
    if (!updated) throw new Error('Failed to save the printing choices');
    readThisRequest().row = null;
    return updated;
  }

  /** Saves print layouts atomically with the legacy invoice footer projection for older consumers. */
  async setDocumentLayouts(layouts: DocumentLayouts): Promise<CompanySettingsRow> {
    const current = await this.ensureSeeded();
    const patch = JSON.stringify({ documentLayouts: layouts });
    const invoiceFooterNote = layouts.invoice.footerText.trim();
    const [updated] = await this.db
      .update(companySettings)
      .set({
        uiConfig: sql`coalesce(${companySettings.uiConfig}, '{}'::jsonb) || ${patch}::jsonb`,
        invoiceFooterNote: invoiceFooterNote === '' ? null : invoiceFooterNote,
        updatedAt: new Date(),
      })
      .where(eq(companySettings.id, current.id))
      .returning();
    if (!updated) throw new Error('Failed to save company document layouts');
    readThisRequest().row = null;
    return updated;
  }
}
