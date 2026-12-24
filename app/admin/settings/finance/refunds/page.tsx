import type { Metadata } from 'next';
import { SettingsFrame } from '@/components/admin/settings/frame';
import { ControlsClient } from '@/components/admin/settings/ControlsClient';
import { PageHeader } from '@/components/ui/screen-kit';
import { controlsAction } from '@/server/domains/controls/actions';

export const metadata: Metadata = { title: 'Refunds and credits' };

export default function Page() {
  return (
    <SettingsFrame label="refunds and credits">
      <div className="w-full space-y-5">
        <PageHeader title="Refunds and credits" />
        <ControlsClient promise={controlsAction('receivables')} />
      </div>
    </SettingsFrame>
  );
}
