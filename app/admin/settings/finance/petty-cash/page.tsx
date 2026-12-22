import type { Metadata } from 'next';
import { SettingsFrame } from '@/components/admin/settings/frame';
import { ControlsClient } from '@/components/admin/settings/ControlsClient';
import { PageHeader } from '@/components/ui/screen-kit';
import { controlsAction } from '@/server/domains/controls/actions';

export const metadata: Metadata = { title: 'Petty cash' };

export default function Page() {
  return (
    <SettingsFrame label="petty cash">
      <div className="w-full space-y-5">
        <PageHeader title="Petty cash" />
        <ControlsClient promise={controlsAction('petty_cash')} />
      </div>
    </SettingsFrame>
  );
}
