import { caseListAction } from '@/server/domains/crm/case-actions';
import { CasesClient } from '@/components/admin/crm/CasesClient';
import { SettingsFrame } from '@/components/admin/settings/frame';

export default function Page() {
  return (
    <SettingsFrame label="cases">
      <CasesClient firstPage={caseListAction({})} />
    </SettingsFrame>
  );
}
