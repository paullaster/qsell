import type { Metadata } from 'next';
import { Suspense } from 'react';
import { SellingRegisterClient } from '@/components/admin/selling/SellingRegisterClient';
import { PageSkeleton } from '@/components/ui/screen-kit';
import { businessDate } from '@/server/kernel/numbering/business-date';
import { orderRegisterAction } from '@/server/domains/selling/register-actions';

export const metadata: Metadata = { title: 'Credit sales' };

export default function CreditSalesPage() {
  // The list opens on today's documents, the person's own; the company's day is worked out here, the rows are read at once.
  const today = businessDate();
  // Nothing is awaited here: the first page of the list starts at once, and the screen draws at once. What was just placed (named in
  // the address) is read by the list itself, as it is only a note on the screen.
  return (
    <Suspense fallback={<PageSkeleton label="Loading the credit sales" />}>
      <SellingRegisterClient kind="credit_sale" today={today} first={orderRegisterAction('credit_sale', { from: today, to: today })} />
    </Suspense>
  );
}
