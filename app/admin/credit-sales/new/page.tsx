import type { Metadata } from 'next';
import { NewSellingDocument } from '@/components/admin/selling/NewSellingDocument';
import { requirePermission } from '@/server/domains/access-control/guard';

export const metadata: Metadata = { title: 'New credit sale' };

export default async function Page() {
  // Whether the person may make this document is decided before the screen is drawn; the actions check it again.
  await requirePermission('credit_sales:create');
  return <NewSellingDocument kind="credit_sale" />;
}
