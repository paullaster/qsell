import { articleListAction } from '@/server/domains/crm/knowledge-actions';
import { KnowledgeClient } from '@/components/admin/crm/KnowledgeClient';
import { SettingsFrame } from '@/components/admin/settings/frame';

export default function Page() {
  return (
    <SettingsFrame label="knowledge">
      <KnowledgeClient firstPage={articleListAction({})} />
    </SettingsFrame>
  );
}
