import type { Metadata } from 'next';
import { Suspense } from 'react';
import { SellingRegisterClient } from '@/components/admin/selling/SellingRegisterClient';
import { PageSkeleton } from '@/components/ui/screen-kit';
import { placedFromSearch } from '@/lib/selling-placed';
import { orderRegisterAction } from '@/server/domains/selling/register-actions';

export const metadata: Metadata = { title: 'Credit sales' };

export default async function CreditSalesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const placed = placedFromSearch(await searchParams);
  return (
    <Suspense fallback={<PageSkeleton label="Loading the credit sales" />}>
      <SellingRegisterClient kind="credit_sale" first={orderRegisterAction('credit_sale', {})} placed={placed} />
    </Suspense>
  );
}
