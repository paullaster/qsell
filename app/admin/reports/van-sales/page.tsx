import type { Metadata } from 'next';
import { SettingsFrame } from '@/components/admin/settings/frame';
import { VanReportClient } from '@/components/admin/van-sales/VanReportClient';
import { vanReportAction } from '@/server/domains/van-sales/actions';

export const metadata: Metadata = { title: 'Van sales report' };

export default function VanReportPage() {
  const first = vanReportAction({});
  return (
    <SettingsFrame label="the van sales report">
      <VanReportClient firstPromise={first} />
    </SettingsFrame>
  );
}
