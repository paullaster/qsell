import { activityListAction } from '@/server/domains/crm/activity-actions';
import { MyDayClient } from '@/components/admin/crm/MyDayClient';
import { SettingsFrame } from '@/components/admin/settings/frame';

export default function Page() {
  return (
    <SettingsFrame label="your day">
      <MyDayClient firstPage={activityListAction({})} />
    </SettingsFrame>
  );
}
