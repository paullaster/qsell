import type { Metadata } from 'next';
import { Suspense } from 'react';
import { ProformaWorkspace } from '@/components/admin/proforma/ProformaWorkspace';
import { PageSkeleton } from '@/components/ui/screen-kit';
import { getSalesQuoteCapabilitiesAction } from '@/server/domains/quotes/actions';

export const metadata: Metadata = { title: 'New proforma invoice' };

export default function NewProformaPage() {
  return (
    <Suspense fallback={<PageSkeleton label="Opening the proforma invoice" />}>
      <ProformaWorkspace capabilitiesPromise={getSalesQuoteCapabilitiesAction()} startWithNew />
    </Suspense>
  );
}
