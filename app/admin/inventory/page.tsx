import { listInventoryProductsAction } from '@/server/domains/catalog/actions';
import { AdminInventoryClient } from '@/components/admin/AdminInventoryClient';

export default async function Page() {
  const productsPromise = listInventoryProductsAction();
  return <AdminInventoryClient productsPromise={productsPromise} />;
}
