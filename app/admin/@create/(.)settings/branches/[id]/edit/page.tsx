import { notFound } from 'next/navigation';
import { canPermission } from '@/server/domains/access-control/guard';
import { getBranchAction } from '@/server/domains/branches/actions';
import { BranchFormModal } from '@/components/admin/settings/BranchFormModal';

export default async function InterceptedEditBranchPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!(await canPermission('branches:manage'))) return null;
  const found = await getBranchAction(id);
  if (!found.ok) notFound();
  return <BranchFormModal presentation="intercepted" branch={found.data} />;
}
