import type { Metadata } from 'next';
import { Suspense } from 'react';
import { SettingsFrame } from '@/components/admin/settings/frame';
import { VanOfflineSettingsClient } from '@/components/admin/settings/van-sales/VanOfflineSettingsClient';
import { VanSalesSettingsClient } from '@/components/admin/settings/van-sales/VanSalesSettingsClient';
import { vanOfflineScreenAction } from '@/server/domains/van-sales/actions';
import { vanSalesSettingsScreenAction } from '@/server/domains/van-sales/settings-actions';

export const metadata: Metadata = { title: 'Van sales' };

export default function VanSalesSettingsPage() {
  const first = vanSalesSettingsScreenAction();
  const offline = vanOfflineScreenAction();
  return (
    <SettingsFrame label="van sales">
      <VanSalesSettingsClient firstPromise={first} />
      <div className="mt-6 max-w-3xl">
        <Suspense fallback={null}>
          <VanOfflineSettingsClient firstPromise={offline} />
        </Suspense>
      </div>
    </SettingsFrame>
  );
}
