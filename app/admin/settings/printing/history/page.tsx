import type { Metadata } from 'next';
import { SettingsFrame } from '@/components/admin/settings/frame';
import { PrintHistoryClient } from '@/components/admin/settings/printing/PrintHistoryClient';
import { printHistoryPageAction } from '@/server/domains/printing/actions';

export const metadata: Metadata = { title: 'Printouts' };

export default function PrintHistoryPage() {
  const first = printHistoryPageAction({});
  return (
    <SettingsFrame label="printouts">
      <PrintHistoryClient firstPromise={first} />
    </SettingsFrame>
  );
}
