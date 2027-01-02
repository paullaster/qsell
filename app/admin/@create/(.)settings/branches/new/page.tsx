import { canPermission } from '@/server/domains/access-control/guard';
import { BranchFormModal } from '@/components/admin/settings/BranchFormModal';

export default async function InterceptedNewBranchPage() {
  if (!(await canPermission('branches:manage'))) return null;
  return <BranchFormModal presentation="intercepted" />;
}
