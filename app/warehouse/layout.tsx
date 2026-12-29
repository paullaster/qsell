import type { Metadata, Viewport } from 'next';
import { CompanyScope } from '@/components/company-scope';
import { BusinessTimeZoneProvider } from '@/components/business-time';
import { getContainer } from '@/server/di/container';
import { WarehouseShell } from '@/components/warehouse/WarehouseShell';
import { RegisterWarehouseWorker } from '@/components/warehouse/RegisterWarehouseWorker';

/** The warehouse app is for signed-in staff only and is never listed by search engines. */
export const metadata: Metadata = {
  title: { default: 'Warehouse', template: '%s · Warehouse' },
  robots: { index: false, follow: false },
  manifest: '/warehouse/manifest.webmanifest',
  appleWebApp: { capable: true, title: 'Warehouse', statusBarStyle: 'default' },
};

export const viewport: Viewport = { width: 'device-width', initialScale: 1, viewportFit: 'cover' };

export default async function WarehouseLayout({ children }: { children: React.ReactNode }) {
  const company = await getContainer().companySettings.ensureSeeded();
  return (
    <BusinessTimeZoneProvider timeZone={company.timezone}>
      <CompanyScope>
        <RegisterWarehouseWorker />
        <WarehouseShell>{children}</WarehouseShell>
      </CompanyScope>
    </BusinessTimeZoneProvider>
  );
}
