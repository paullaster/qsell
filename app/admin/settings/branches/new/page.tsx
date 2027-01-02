import { notFound } from 'next/navigation';
import { canPermission } from '@/server/domains/access-control/guard';
import { BranchFormModal } from '@/components/admin/settings/BranchFormModal';

export default async function NewBranchPage() {
  if (!(await canPermission('branches:manage'))) notFound();
  return <BranchFormModal presentation="page" />;
}
