import type { Metadata } from 'next';
import { Suspense } from 'react';
import { SellingRegisterClient } from '@/components/admin/selling/SellingRegisterClient';
import { PageSkeleton } from '@/components/ui/screen-kit';
import { businessDate } from '@/server/kernel/numbering/business-date';
import { invoiceRegisterAction } from '@/server/domains/selling/register-actions';

export const metadata: Metadata = { title: 'Sales invoices' };

export default function SalesInvoicesPage() {
  // The list opens on today's documents, the person's own; the company's day is worked out here, the rows are read at once.
  const today = businessDate();
  // Nothing is awaited here: the first page of the list starts at once, and the screen draws at once. What was just placed (named in
  // the address) is read by the list itself, as it is only a note on the screen.
  return (
    <Suspense fallback={<PageSkeleton label="Loading the sales invoices" />}>
      <SellingRegisterClient kind="sales_invoice" today={today} first={invoiceRegisterAction({ from: today, to: today })} />
    </Suspense>
  );
}
