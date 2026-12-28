import { SlaReportClient } from '@/components/admin/crm/SlaReportClient';
import { complianceAction } from '@/server/domains/crm/sla-actions';
import { SettingsFrame } from '@/components/admin/settings/frame';

export default function Page() {
  return (
    <SettingsFrame label="service times">
      <SlaReportClient firstPromise={complianceAction({})} />
    </SettingsFrame>
  );
}
