import { companyMessagesAction } from '@/server/domains/company/actions';
import { CompanyMessagesClient } from '@/components/admin/company/CompanyMessagesClient';
import { SettingsFrame } from '@/components/admin/settings/frame';

export default function AdminCompanyMessagesPage() {
  return (
    <SettingsFrame label="the message settings">
      <CompanyMessagesClient messagesPromise={companyMessagesAction()} />
    </SettingsFrame>
  );
}
