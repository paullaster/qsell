import { Suspense } from 'react';
import { invoiceRegisterAction } from '@/server/domains/vendors/invoice-actions';
import { InvoiceQueueClient } from '@/components/admin/vendors/InvoiceQueueClient';
import { PageSkeleton } from '@/components/ui/screen-kit';

export default function Page() {
  const first = invoiceRegisterAction({});
  return (
    <Suspense fallback={<PageSkeleton label="supplier invoices" />}>
      <InvoiceQueueClient firstPage={first} />
    </Suspense>
  );
}
