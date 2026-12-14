import type { Metadata } from 'next';
import { Suspense } from 'react';
import { SellingRegisterClient } from '@/components/admin/selling/SellingRegisterClient';
import { PageSkeleton } from '@/components/ui/screen-kit';
import { orderRegisterAction } from '@/server/domains/selling/register-actions';

export const metadata: Metadata = { title: 'Credit sales' };

export default function CreditSalesPage() {
  // Nothing is awaited here: the first page of the list starts at once, and the screen draws at once. What was just placed (named in
  // the address) is read by the list itself, as it is only a note on the screen.
  return (
    <Suspense fallback={<PageSkeleton label="Loading the credit sales" />}>
      <SellingRegisterClient kind="credit_sale" first={orderRegisterAction('credit_sale', {})} />
    </Suspense>
  );
}
