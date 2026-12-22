import type { Metadata } from 'next';
import { SettingsFrame } from '@/components/admin/settings/frame';
import { ControlsClient } from '@/components/admin/settings/ControlsClient';
import { PageHeader } from '@/components/ui/screen-kit';
import { controlsAction } from '@/server/domains/controls/actions';

export const metadata: Metadata = { title: 'Stock approvals' };

export default function Page() {
  return (
    <SettingsFrame label="stock approvals">
      <div className="w-full space-y-5">
        <PageHeader title="Stock approvals" />
        <ControlsClient promise={controlsAction('stock')} />
      </div>
    </SettingsFrame>
  );
}
