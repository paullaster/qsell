import { opportunityListAction } from '@/server/domains/crm/opportunity-actions';
import { OpportunitiesClient } from '@/components/admin/crm/OpportunitiesClient';
import { SettingsFrame } from '@/components/admin/settings/frame';

export default function Page() {
  return (
    <SettingsFrame label="deals">
      <OpportunitiesClient firstPage={opportunityListAction({})} />
    </SettingsFrame>
  );
}
