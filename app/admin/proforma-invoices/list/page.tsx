import type { Metadata } from 'next';
import { Suspense } from 'react';
import { ProformaWorkspace } from '@/components/admin/proforma/ProformaWorkspace';
import { PageSkeleton } from '@/components/ui/screen-kit';
import { getSalesQuoteCapabilitiesAction } from '@/server/domains/quotes/actions';

export const metadata: Metadata = { title: 'Proforma invoices' };

export default function ProformaListPage() {
  // The permissions are read while the screen is drawn; the screen reads them with use() inside Suspense.
  return (
    <Suspense fallback={<PageSkeleton label="Loading the proforma invoices" />}>
      <ProformaWorkspace capabilitiesPromise={getSalesQuoteCapabilitiesAction()} startWithNew={false} />
    </Suspense>
  );
}
