import { canPermission } from '@/server/domains/access-control/guard';
import { FloatCreateModal } from '@/components/admin/petty-cash/FloatCreateModal';

export default async function InterceptedNewFloatPage() {
  if (!(await canPermission('petty_cash:manage'))) return null;
  return <FloatCreateModal presentation="intercepted" />;
}
