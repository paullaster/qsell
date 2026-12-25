import { customerFieldsAction } from '@/server/domains/customers/manage-actions';
import { customerRegisterAction } from '@/server/domains/customers/register-actions';
import { CustomerRegisterClient } from '@/components/admin/customers/CustomerRegisterClient';
import { SettingsFrame } from '@/components/admin/settings/frame';

export default function Page() {
  return (
    <SettingsFrame label="customers">
      <CustomerRegisterClient firstPage={customerRegisterAction({})} fieldsPromise={customerFieldsAction()} />
    </SettingsFrame>
  );
}
