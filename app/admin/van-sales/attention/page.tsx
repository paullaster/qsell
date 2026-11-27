import type { Metadata } from 'next';
import { SettingsFrame } from '@/components/admin/settings/frame';
import { OfflineReviewClient } from '@/components/admin/van-sales/OfflineReviewClient';
import { vanOfflineReviewAction } from '@/server/domains/van-sales/actions';

export const metadata: Metadata = { title: 'From the phones' };

export default function OfflineReviewPage() {
  const first = vanOfflineReviewAction();
  return (
    <SettingsFrame label="what the phones sent">
      <OfflineReviewClient firstPromise={first} />
    </SettingsFrame>
  );
}
