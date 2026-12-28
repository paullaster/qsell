import { crmReportAction } from '@/server/domains/crm/report-actions';
import { CrmReportsClient } from '@/components/admin/crm/CrmReportsClient';
import { SettingsFrame } from '@/components/admin/settings/frame';

export default function Page() {
  return (
    <SettingsFrame label="CRM reports">
      <CrmReportsClient firstPage={crmReportAction({})} />
    </SettingsFrame>
  );
}
