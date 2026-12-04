import type { Metadata } from 'next';
import { SettingsFrame } from '@/components/admin/settings/frame';
import { EmailTemplateEditor } from '@/components/admin/settings/email-templates/EmailTemplateEditor';
import { emailTemplateAction } from '@/server/domains/email-templates/actions';

export const metadata: Metadata = { title: 'Email template' };

export default async function EmailTemplatePage({ params }: { params: Promise<{ key: string }> }) {
  const { key } = await params;
  const first = emailTemplateAction(key);
  return (
    <SettingsFrame label="this email">
      <EmailTemplateEditor firstPromise={first} />
    </SettingsFrame>
  );
}
