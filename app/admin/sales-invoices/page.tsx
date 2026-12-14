import type { Metadata } from 'next';
import { Suspense } from 'react';
import { SellingRegisterClient } from '@/components/admin/selling/SellingRegisterClient';
import { PageSkeleton } from '@/components/ui/screen-kit';
import { placedFromSearch } from '@/lib/selling-placed';
import { invoiceRegisterAction } from '@/server/domains/selling/register-actions';

export const metadata: Metadata = { title: 'Sales invoices' };

export default async function SalesInvoicesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const placed = placedFromSearch(await searchParams);
  return (
    <Suspense fallback={<PageSkeleton label="Loading the invoices" />}>
      <SellingRegisterClient kind="sales_invoice" first={invoiceRegisterAction({})} placed={placed} />
    </Suspense>
  );
}
