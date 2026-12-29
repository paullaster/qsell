import { BusinessTimeZoneProvider } from '@/components/business-time';
import { getContainer } from '@/server/di/container';
import type { ReactNode } from 'react';
import { StoreShell } from '@/components/store/StoreShell';
import { storefrontSeo } from '@/server/domains/storefront/seo';
import { organizationJsonLd, websiteJsonLd } from '@/lib/seo/jsonld';
import { jsonLdText } from '@/lib/product-seo';
import { resolveCompanyLogoUrl } from '@/lib/companyLogo';
import { StoreChat } from '@/components/store/StoreChat';
import { drizzleDb } from '@/server/db/drizzle/client';
import { chatEnabled } from '@/server/domains/crm/webchat';
import { paymentMethodLabels, shopCategories, shopCurrency, signedInIsStaff, signedInName } from '@/server/domains/storefront/shell';

/**
 * The shop's frame: header, footer, cart and the panels that open from them. Its few small reads run side by side and are
 * awaited here on purpose: the page below may answer "not found" or redirect, and the response status can only be set
 * before the first byte is sent. The page's own slow parts still stream behind their own loading states.
 */
export default async function StoreLayout({ children }: { children: ReactNode }) {
  const [{ company, ui, base }, currency, paymentLabels, categories, sessionName, isStaff, companyRow, chat] = await Promise.all([
    storefrontSeo(),
    shopCurrency(),
    paymentMethodLabels(),
    shopCategories(),
    signedInName(),
    signedInIsStaff(),
    getContainer().companySettings.ensureSeeded(),
    getContainer().companySettings.ensureSeeded().then(async (c) => await chatEnabled(drizzleDb, c.id)),
  ]);
  const logo = resolveCompanyLogoUrl(company.logoUrl);
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdText(organizationJsonLd(company, ui.support, base, logo)) }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdText(websiteJsonLd(company, base)) }} />
      <BusinessTimeZoneProvider timeZone={companyRow.timezone}>
        <StoreShell company={company} currency={currency} paymentLabels={paymentLabels} categories={categories} sessionName={sessionName} isStaff={isStaff} year={new Date().getFullYear()}>
          {children}
        </StoreShell>
        {chat.enabled ? <StoreChat greeting={chat.greeting} /> : null}
      </BusinessTimeZoneProvider>
    </>
  );
}
