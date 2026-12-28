import { contactListAction } from '@/server/domains/crm/actions';
import { ContactsClient } from '@/components/admin/crm/ContactsClient';
import { SettingsFrame } from '@/components/admin/settings/frame';

export default function Page() {
  return (
    <SettingsFrame label="contacts">
      <ContactsClient firstPage={contactListAction({})} />
    </SettingsFrame>
  );
}
