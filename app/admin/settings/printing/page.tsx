import type { Metadata } from 'next';
import { SettingsFrame } from '@/components/admin/settings/frame';
import { PrintingSettingsClient } from '@/components/admin/settings/printing/PrintingSettingsClient';
import { printSettingsScreenAction } from '@/server/domains/printing/actions';

export const metadata: Metadata = { title: 'Printing' };

export default function PrintingSettingsPage() {
  const first = printSettingsScreenAction();
  return (
    <SettingsFrame label="printing">
      <PrintingSettingsClient firstPromise={first} />
    </SettingsFrame>
  );
}
