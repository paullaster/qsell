import { notFound } from 'next/navigation';
import { canPermission } from '@/server/domains/access-control/guard';
import { getDimensionAction, getDimensionValueAction } from '@/server/domains/dimensions/actions';
import { DimensionValueFormModal } from '@/components/admin/settings/DimensionValueFormModal';

export default async function EditInterceptedDimensionValuePage({ params }: { params: Promise<{ id: string; valueId: string }> }) {
  const { id, valueId } = await params;
  if (!(await canPermission('dimensions:manage'))) return null;
  const [dimension, value] = await Promise.all([getDimensionAction(id), getDimensionValueAction(valueId)]);
  if (!dimension.ok || !value.ok || value.data.dimensionId !== dimension.data.id) notFound();
  return <DimensionValueFormModal presentation="intercepted" dimension={dimension.data} value={value.data} />;
}
