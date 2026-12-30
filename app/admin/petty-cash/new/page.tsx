import { Tell } from '@/components/feedback/Tell';
import { canPermission } from '@/server/domains/access-control/guard';
import { FloatCreateModal } from '@/components/admin/petty-cash/FloatCreateModal';

export default async function NewFloatPage() {
  // A security decision, so it is settled before the form is drawn; saving checks the same right again on the server.
  if (!(await canPermission('petty_cash:manage'))) return <Tell kind="error" title="You do not have the right to add a float." />;
  return <FloatCreateModal presentation="page" />;
}
