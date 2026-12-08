import type { Metadata } from 'next';
import { receivingSettingsAction } from '@/server/domains/vendors/rgn-actions';
import { ReceivingSettingsClient } from '@/components/admin/vendors/ReceivingSettingsClient';
import { SettingsFrame } from '@/components/admin/settings/frame';

export const metadata: Metadata = { title: 'Receiving goods' };

export default function ReceivingSettingsPage() {
  return (
    <SettingsFrame label="the receiving settings">
      <ReceivingSettingsClient firstPromise={receivingSettingsAction()} />
    </SettingsFrame>
  );
}
