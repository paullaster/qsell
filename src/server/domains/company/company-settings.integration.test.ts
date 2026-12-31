import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AppContainer } from '@/server/di/container';
import type { CompanySettingsRow } from '@/server/db/drizzle/schema';
import {
  appearancePayload,
  moduleLabelsPayload,
  profileFormFrom,
  profilePayload,
} from '@/lib/company-forms';
import { toPublicCompany } from '@/lib/company-view';
import { resolveCompanyUiConfig, resolveSupportConfig } from '@/config/company-ui';
import { resolveDocumentLayouts } from '@/lib/document-layouts';
import {
  PLAIN_HEADING,
  STANDARD_LETTERHEAD,
  headingFor,
  resolveRecordPrint,
  resolveReportPrint,
} from '@/lib/print-branding';

/**
 * Company setup against a real database: the profile is saved from the checked form (empty boxes clear the
 * optional parts), each part of the stored look changes on its own without touching the others, and the
 * public view never carries the bank details.
 *   TEST_DATABASE_URL=postgres://... pnpm test
 */
const url = process.env.TEST_DATABASE_URL ?? '';
if (url !== '') process.env.DATABASE_URL = url;

describe.skipIf(url === '')('company setup (database)', () => {
  let c: AppContainer;
  let original: CompanySettingsRow;

  beforeAll(async () => {
    c = (await import('@/server/di/container')).getContainer();
    original = await c.companySettings.ensureSeeded();
  });

  afterAll(async () => {
    // The company row is shared by every test: put back what was there.
    const { id: _id, createdAt: _created, updatedAt: _updated, ...rest } = original;
    await c.companySettings.update(rest);
  });

  it('saves the profile from the checked form, and an empty optional box clears what was there', async () => {
    const form = {
      ...profileFormFrom(original),
      legalName: 'Setup Test Ltd',
      tradingName: 'Setup Test',
      code: 'setup test',
      email: 'Hello@Setup.TEST',
      phone: '+254 711 000 111',
      kraPin: 'p012345678q',
      streetAddress: '1 Test Rd',
      city: 'Nairobi',
      countyOrState: 'Nairobi',
      postalCode: '00100',
      country: 'Kenya',
      bankName: 'Test Bank',
      bankAccountNumber: '12345',
      tagline: 'Hello',
      appName: 'Setup Shop',
      appShortName: 'Setup',
    };
    const checked = profilePayload(form);
    if (!checked.ok) throw new Error(checked.error);
    const saved = await c.companySettings.update(checked.payload);
    expect(saved).toMatchObject({
      legalName: 'Setup Test Ltd',
      email: 'hello@setup.test',
      kraPin: 'P012345678Q',
      bankName: 'Test Bank',
      tagline: 'Hello',
      appName: 'Setup Shop',
      appShortName: 'Setup',
      code: 'SETUP_TEST',
    });
    // The company's value on the Company dimension is saved in the same step.
    const { eq } = await import('drizzle-orm');
    const db = (await import('@/server/db/drizzle/client')).drizzleDb;
    const schema = await import('@/server/db/drizzle/schema');
    const [value] = await db.select().from(schema.dimensionValues).where(eq(schema.dimensionValues.linkedCompanyId, saved.id));
    expect(value).toMatchObject({ code: 'SETUP_TEST', name: 'Setup Test', description: 'Setup Test Ltd' });

    const cleared = profilePayload({ ...form, bankName: '', bankAccountNumber: '', tagline: '  ', appName: ' ', appShortName: '' });
    if (!cleared.ok) throw new Error(cleared.error);
    const after = await c.companySettings.update(cleared.payload);
    expect(after).toMatchObject({
      bankName: null,
      bankAccountNumber: null,
      tagline: null,
      appName: null,
      appShortName: null,
      legalName: 'Setup Test Ltd',
    });
  });

  it('refuses, in the database itself, an installed-app name too long to show', async () => {
    await expect(c.companySettings.update({ appShortName: 'A name far too long' })).rejects.toThrow();
    await expect(c.companySettings.update({ appName: '' })).rejects.toThrow();
  });

  it('changes one part of the stored look without touching the others, even when saved one after the other', async () => {
    await c.companySettings.setUiConfigSection(
      'support',
      resolveSupportConfig({
        name: 'Help desk',
        channels: [
          { id: 'a', kind: 'phone', label: 'Call', value: '0700 000 000', detail: '', url: '' },
        ],
      }),
    );
    const look = appearancePayload({
      primaryColor: '#112233',
      accentColor: '#aabbcc',
      desktopColumns: 3,
    });
    if (!look.ok) throw new Error(look.error);
    await c.companySettings.update({
      primaryColor: look.payload.primaryColor,
      accentColor: look.payload.accentColor,
    });
    await c.companySettings.setUiConfigSection('productGrid', {
      desktopColumns: look.payload.desktopColumns,
    });
    const labels = moduleLabelsPayload({ sales: ' Selling ', nope: 'x' }, ['sales', 'orders']);
    if (!labels.ok) throw new Error(labels.error);
    const row = await c.companySettings.setUiConfigSection('moduleLabels', labels.payload);

    const ui = resolveCompanyUiConfig(row.uiConfig);
    expect(ui.productGrid.desktopColumns).toBe(3);
    expect(ui.moduleLabels).toEqual({ sales: 'Selling' });
    expect(ui.support.name).toBe('Help desk');
    expect(ui.support.channels).toHaveLength(1);
    expect(row).toMatchObject({ primaryColor: '#112233', accentColor: '#aabbcc' });
  });

  it('keeps the bank details out of what visitors are told', async () => {
    const row = await c.companySettings.update({
      bankName: 'Secret Bank',
      bankAccountName: 'Acme',
      bankAccountNumber: '999',
      bankBranch: 'Main',
    });
    const view = toPublicCompany(row);
    expect(JSON.stringify(view)).not.toMatch(
      /Secret Bank|"999"|bankName|bankAccountNumber|bankBranch|bankAccountName/,
    );
    expect(view.tradingName).toBe(row.tradingName);
  });

  it('keeps the report heading and the receipt heading beside the other stored settings', async () => {
    const letterhead = { ...STANDARD_LETTERHEAD };
    await c.companySettings.setUiConfigSection('reportPrint', {
      general: letterhead,
      modules: { sales: { ...PLAIN_HEADING, email: true } },
    });
    const saved = await c.companySettings.setUiConfigSection('recordPrint', {
      cash_sale: { ...PLAIN_HEADING, phone: true },
    });
    const report = resolveReportPrint(saved.uiConfig.reportPrint, ['sales', 'finance']);
    expect(report.general).toEqual(letterhead);
    expect(headingFor(report, 'sales').email).toBe(true);
    expect(headingFor(report, 'finance')).toEqual(letterhead);
    expect(resolveRecordPrint(saved.uiConfig.recordPrint).cash_sale.phone).toBe(true);
    // Saving the second part did not touch the first, nor the layouts.
    expect(saved.uiConfig.documentLayouts).toEqual(
      (await c.companySettings.ensureSeeded()).uiConfig.documentLayouts,
    );
  });

  it('saves printable quote and invoice layouts on the company row and resolves defaults for receipts', async () => {
    const layouts = resolveDocumentLayouts({
      quote: {
        headerText: 'Project quotation',
        headerPosition: 'below_company',
        footerText: 'Prices valid for 30 days',
        footerPosition: 'after_totals',
      },
      invoice: {
        headerText: '',
        headerPosition: 'above_company',
        footerText: 'Pay within 14 days',
        footerPosition: 'page_bottom',
      },
    });
    const saved = await c.companySettings.setDocumentLayouts(layouts);

    expect(
      resolveDocumentLayouts(saved.uiConfig.documentLayouts, saved.invoiceFooterNote ?? ''),
    ).toEqual(layouts);
    expect(saved.invoiceFooterNote).toBe(layouts.invoice.footerText);
    const cleared = await c.companySettings.setDocumentLayouts({
      ...layouts,
      invoice: { ...layouts.invoice, footerText: '' },
    });
    expect(cleared.invoiceFooterNote).toBeNull();
    expect(resolveDocumentLayouts({ quote: { footerText: 'Quote only' } }).receipt).toMatchObject({
      headerText: '',
      headerPosition: 'above_company',
      footerText: '',
      footerPosition: 'page_bottom',
    });
  });
});
