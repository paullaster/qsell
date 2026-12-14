import type { Metadata } from 'next';
import { Suspense } from 'react';
import { SellingRegisterClient } from '@/components/admin/selling/SellingRegisterClient';
import { PageSkeleton } from '@/components/ui/screen-kit';
import { placedFromSearch } from '@/lib/selling-placed';
import { orderRegisterAction } from '@/server/domains/selling/register-actions';

export const metadata: Metadata = { title: 'Sales orders' };

export default async function SalesOrdersPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const placed = placedFromSearch(await searchParams);
  // The first page loads while the screen is drawn; the list reads it with use() inside Suspense.
  return (
    <Suspense fallback={<PageSkeleton label="Loading the sales orders" />}>
      <SellingRegisterClient kind="sales_order" first={orderRegisterAction('sales_order', {})} placed={placed} />
    </Suspense>
  );
}
