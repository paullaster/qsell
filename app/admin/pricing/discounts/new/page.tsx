import { getDiscountLookupsAction } from '@/server/domains/pricing/discount-actions';
import { getProductAction } from '@/server/domains/catalog/actions';
import { canPermission } from '@/server/domains/access-control/guard';
import { NewDiscountClient } from '@/components/admin/pricing/NewDiscountClient';
import { ErrorNote } from '@/components/admin/approvals/ErrorNote';

/**
 * A new discount. Opened from an item's card, it starts out aimed at that item: the item is named in `?product=`, read here (not
 * trusted: it is looked up, and an item that is not there is simply not pre-filled).
 */
export default async function NewDiscountPage({ searchParams }: { searchParams: Promise<{ product?: string | string[] }> }) {
  const { product } = await searchParams;
  const [lookups, canManage, item] = await Promise.all([
    getDiscountLookupsAction(),
    canPermission('pricing:manage'),
    typeof product === 'string' && product !== '' && product.length <= 100 ? getProductAction(product).catch(() => null) : Promise.resolve(null),
  ]);
  if (!lookups.ok) return <ErrorNote message={lookups.error} />;
  if (!canManage) return <ErrorNote message="You do not have permission to make discount rules." />;
  return <NewDiscountClient lookups={lookups.data} {...(item === null ? {} : { startWith: { id: item.id, label: item.name } })} />;
}
