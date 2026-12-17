import { getPricingLookupsAction } from '@/server/domains/pricing/actions';
import { canPermission } from '@/server/domains/access-control/guard';
import { NewPriceListClient } from '@/components/admin/pricing/NewPriceListClient';
import { ErrorNote } from '@/components/admin/approvals/ErrorNote';

export default async function NewPriceListPage() {
  const [lookups, canManage] = await Promise.all([getPricingLookupsAction(), canPermission('pricing:manage')]);
  if (!lookups.ok) return <ErrorNote message={lookups.error} />;
  if (!canManage) return <ErrorNote message="You do not have permission to make price lists." />;
  return <NewPriceListClient lookups={lookups.data} />;
}
