import { inboxListAction } from '@/server/domains/crm/inbox-actions';
import { InboxClient } from '@/components/admin/crm/InboxClient';
import { SettingsFrame } from '@/components/admin/settings/frame';

export default function Page() {
  return (
    <SettingsFrame label="the inbox">
      <InboxClient firstPage={inboxListAction({})} />
    </SettingsFrame>
  );
}
