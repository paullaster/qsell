import { NewWorkflowClient } from '@/components/admin/approvals/NewWorkflowClient';
import { SettingsFrame } from '@/components/admin/settings/frame';

/** A new workflow on its own page: a direct visit or a refresh. From the list it opens as a dialog instead. */
export default function Page() {
  return (
    <SettingsFrame label="a new approval workflow">
      <NewWorkflowClient variant="page" />
    </SettingsFrame>
  );
}
