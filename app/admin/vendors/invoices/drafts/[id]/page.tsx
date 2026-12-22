import { Suspense } from 'react';
import { entryViewAction } from '@/server/domains/vendors/invoice-entry-actions';
import { SupplierInvoiceDraftClient } from '@/components/admin/vendors/SupplierInvoiceDraftClient';
import { PageSkeleton } from '@/components/ui/screen-kit';
import { MissingAs404 } from '@/components/ui/missing-record';

export default function Page({ params }: { params: Promise<{ id: string }> }) {
  const view = params.then(({ id }) => entryViewAction(id));
  return (
    <Suspense fallback={<PageSkeleton label="the invoice" />}>
      <MissingAs404 result={view}>
        <SupplierInvoiceDraftClient viewPromise={view} />
      </MissingAs404>
    </Suspense>
  );
}
