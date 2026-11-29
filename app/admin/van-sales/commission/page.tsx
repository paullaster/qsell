import type { Metadata } from 'next';
import { SettingsFrame } from '@/components/admin/settings/frame';
import { CommissionClient } from '@/components/admin/van-sales/CommissionClient';
import { commissionPageAction } from '@/server/domains/van-sales/actions';

export const metadata: Metadata = { title: 'Commission' };

export default function CommissionPage() {
  const first = commissionPageAction();
  return (
    <SettingsFrame label="commission">
      <CommissionClient firstPromise={first} />
    </SettingsFrame>
  );
}
