import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import type { ReactNode } from 'react';
import { auth } from '@/auth';
import { CompanyScope } from '@/components/company-scope';
import { BusinessTimeZoneProvider } from '@/components/business-time';
import { getContainer } from '@/server/di/container';
import { logoutAction } from '@/server/domains/auth/actions';
import { ThemeToggle } from '@/components/theme/ThemeToggle';
import { buttonClass } from '@/components/ui/screen-kit';
import { VendorPortalNavigation } from '@/components/vendor/VendorPortalNavigation';
import { findPortalAccess } from '@/server/domains/vendors/portal-access';

// The portal is private to vendors and never indexed.
export const metadata: Metadata = { title: 'Vendor portal', robots: { index: false, follow: false } };

/**
 * The vendor portal's frame. The proxy already turns away anyone who is not a vendor; this checks again on the server so a
 * misconfigured proxy can never expose a page.
 */
export default async function VendorPortalLayout({ children }: { children: ReactNode }) {
  const session = await auth();
  const user = session?.user;
  if (user === undefined || user.isStaff || (user.role !== 'vendor' && user.role !== 'customer')) redirect('/vendor/login');
  const [access, company] = await Promise.all([findPortalAccess(user.id), getContainer().companySettings.ensureSeeded()]);
  if (access === null) redirect('/vendor/login');
  const business = await getContainer().vendors.portalView(access.vendorId);
  return (
    <BusinessTimeZoneProvider timeZone={company.timezone}>
      <CompanyScope>
      <div className="min-h-dvh bg-canvas">
        <header className="border-b border-line bg-surface-raised">
          <div className="mx-auto flex w-[95%] flex-wrap items-center justify-between gap-3 py-3">
            <div className="min-w-0">
              <p className="text-xs font-semibold tracking-wider text-fg-subtle uppercase">Vendor portal</p>
              <p className="truncate text-base font-bold text-fg-strong">{business?.legalName ?? company.tradingName}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-right text-xs leading-tight text-fg-muted">
                <span className="block font-semibold text-fg-strong">{user.name}</span>
                <span className="block capitalize">{access.portalRole === 'readonly' ? 'View only' : access.portalRole}</span>
              </span>
              <ThemeToggle />
              <form action={logoutAction}>
                <input type="hidden" name="returnTo" value="/vendor/login" />
                <button type="submit" className={buttonClass}>Sign out</button>
              </form>
            </div>
          </div>
        </header>
        <VendorPortalNavigation role={access.portalRole} />
        <main className="mx-auto w-[95%] py-6">{children}</main>
      </div>
      </CompanyScope>
    </BusinessTimeZoneProvider>
  );
}
