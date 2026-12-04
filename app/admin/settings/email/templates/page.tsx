import type { Metadata } from 'next';
import { SettingsFrame } from '@/components/admin/settings/frame';
import { EmailTemplatesClient } from '@/components/admin/settings/email-templates/EmailTemplatesClient';
import { emailTemplatesListAction } from '@/server/domains/email-templates/actions';

export const metadata: Metadata = { title: 'Email templates' };

export default function EmailTemplatesPage() {
  const first = emailTemplatesListAction();
  return (
    <SettingsFrame label="email templates">
      <EmailTemplatesClient firstPromise={first} />
    </SettingsFrame>
  );
}
