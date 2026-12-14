import type { Metadata } from 'next';
import { Suspense } from 'react';
import { SellingRegisterClient } from '@/components/admin/selling/SellingRegisterClient';
import { PageSkeleton } from '@/components/ui/screen-kit';
import { invoiceRegisterAction } from '@/server/domains/selling/register-actions';

export const metadata: Metadata = { title: 'Sales invoices' };

export default function SalesInvoicesPage() {
  // Nothing is awaited here: the first page of the list starts at once, and the screen draws at once. What was just placed (named in
  // the address) is read by the list itself, as it is only a note on the screen.
  return (
    <Suspense fallback={<PageSkeleton label="Loading the sales invoices" />}>
      <SellingRegisterClient kind="sales_invoice" first={invoiceRegisterAction({})} />
    </Suspense>
  );
}
