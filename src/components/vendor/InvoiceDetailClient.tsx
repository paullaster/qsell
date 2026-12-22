'use client';

import { use, useMemo } from 'react';
import type { vendorInvoiceAction } from '@/server/domains/vendors/invoice-portal-actions';
import { LoadFailed } from '@/components/ui/screen-kit';
import { InvoiceEditor, type View } from './InvoiceEditor';
import { vendorOps } from './invoice-ops';

/** The vendor's own invoice screen: the shared invoice editor, given the vendor's actions. */
export function InvoiceDetailClient({ viewPromise }: { viewPromise: ReturnType<typeof vendorInvoiceAction> }) {
  const res = use(viewPromise);
  return res.ok ? <VendorEditor view={res.data} /> : <LoadFailed error={res.error} />;
}

function VendorEditor({ view }: { view: View }) {
  const ops = useMemo(() => vendorOps(view.id), [view.id]);
  return <InvoiceEditor view={view} ops={ops} mode="vendor" />;
}
