import type { Metadata } from 'next';
import { NewSellingDocument } from '@/components/admin/selling/NewSellingDocument';
import { requirePermission } from '@/server/domains/access-control/guard';

export const metadata: Metadata = { title: 'New sales invoice' };

export default async function Page() {
  // Whether the person may make this document is decided before the screen is drawn; the actions check it again.
  await requirePermission('sales_invoices:create');
  return <NewSellingDocument kind="sales_invoice" />;
}
