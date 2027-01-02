import { notFound } from 'next/navigation';
import { canPermission } from '@/server/domains/access-control/guard';
import { getDimensionAction } from '@/server/domains/dimensions/actions';
import { DimensionFormModal } from '@/components/admin/settings/DimensionFormModal';

export default async function EditInterceptedDimensionPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!(await canPermission('dimensions:manage'))) return null;
  const found = await getDimensionAction(id);
  if (!found.ok) notFound();
  return <DimensionFormModal presentation="intercepted" dimension={found.data} />;
}
