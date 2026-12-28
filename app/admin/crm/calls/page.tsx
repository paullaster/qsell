import { callListAction } from '@/server/domains/crm/call-actions';
import { CallsClient } from '@/components/admin/crm/CallsClient';
import { SettingsFrame } from '@/components/admin/settings/frame';

export default function Page() {
  return (
    <SettingsFrame label="calls">
      <CallsClient firstPage={callListAction({})} />
    </SettingsFrame>
  );
}
