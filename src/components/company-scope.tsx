import type { ReactNode } from 'react';
import { CompanyCurrencyProvider } from '@/components/company-currency';
import { TaxAuthorityProvider } from '@/components/tax-authority';
import { getContainer } from '@/server/di/container';
import { baseCurrencyOf } from '@/server/domains/currencies/base';

/**
 * Reads, on the server, what the company has chosen that every screen needs to write correctly: its currency and the tax authority it
 * reports to (rules 28 and 29). No screen below holds a currency or an authority of its own.
 */
export async function CompanyScope({ children }: { children: ReactNode }) {
  const container = getContainer();
  const company = await container.companySettings.ensureSeeded();
  const currency = await baseCurrencyOf(container.db, company.id);
  return (
    <CompanyCurrencyProvider currency={currency}>
      <TaxAuthorityProvider code={company.taxAuthority}>{children}</TaxAuthorityProvider>
    </CompanyCurrencyProvider>
  );
}
