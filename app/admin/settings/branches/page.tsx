import { branchRegisterAction } from '@/server/domains/branches/actions';
import { AdminBranchesClient } from '@/components/admin/settings/AdminBranchesClient';
import { SettingsFrame } from '@/components/admin/settings/frame';

export default function AdminBranchesPage() {
  // Started now and read by the screen inside its frame, so the frame shows at once.
  const firstPage = branchRegisterAction({});
  return (
    <SettingsFrame label="branches">
      <AdminBranchesClient firstPage={firstPage} />
    </SettingsFrame>
  );
}
