import { responseListAction } from '@/server/domains/crm/survey-actions';
import { FeedbackClient } from '@/components/admin/crm/FeedbackClient';
import { SettingsFrame } from '@/components/admin/settings/frame';

export default function Page() {
  return (
    <SettingsFrame label="feedback">
      <FeedbackClient firstPage={responseListAction({})} />
    </SettingsFrame>
  );
}
