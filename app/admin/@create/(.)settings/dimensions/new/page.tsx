import { canPermission } from '@/server/domains/access-control/guard';
import { DimensionFormModal } from '@/components/admin/settings/DimensionFormModal';

export default async function InterceptedDimensionCreatePage() {
  if (!(await canPermission('dimensions:manage'))) return null;
  return <DimensionFormModal presentation="intercepted" />;
}
