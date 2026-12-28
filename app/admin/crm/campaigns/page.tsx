import { campaignListAction } from '@/server/domains/crm/campaign-actions';
import { CampaignsClient } from '@/components/admin/crm/CampaignsClient';
import { SettingsFrame } from '@/components/admin/settings/frame';

export default function Page() {
  return (
    <SettingsFrame label="campaigns">
      <CampaignsClient firstPage={campaignListAction({})} />
    </SettingsFrame>
  );
}
