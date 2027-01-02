import { notFound } from 'next/navigation';
import { canPermission } from '@/server/domains/access-control/guard';
import { DimensionFormModal } from '@/components/admin/settings/DimensionFormModal';

export default async function DimensionCreatePage() {
  if (!(await canPermission('dimensions:manage'))) notFound();
  return <DimensionFormModal presentation="page" />;
}
