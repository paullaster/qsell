import { leadListAction } from '@/server/domains/crm/lead-actions';
import { LeadsClient } from '@/components/admin/crm/LeadsClient';
import { SettingsFrame } from '@/components/admin/settings/frame';

export default function Page() {
  return (
    <SettingsFrame label="leads">
      <LeadsClient firstPage={leadListAction({})} />
    </SettingsFrame>
  );
}
