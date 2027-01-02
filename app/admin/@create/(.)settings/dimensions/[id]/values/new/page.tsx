import { notFound } from 'next/navigation';
import { canPermission } from '@/server/domains/access-control/guard';
import { getDimensionAction } from '@/server/domains/dimensions/actions';
import { DimensionValueFormModal } from '@/components/admin/settings/DimensionValueFormModal';

export default async function InterceptedDimensionValueCreatePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ field?: string }> }) {
  const { id } = await params;
  const { field } = await searchParams;
  if (!(await canPermission('dimensions:manage'))) return null;
  const result = await getDimensionAction(id);
  if (!result.ok) notFound();
  return <DimensionValueFormModal presentation="intercepted" dimension={result.data} fieldName={field ?? ''} />;
}
