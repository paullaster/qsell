'use client';

import { use, useMemo } from 'react';
import type { entryViewAction } from '@/server/domains/vendors/invoice-entry-actions';
import { LoadFailed } from '@/components/ui/screen-kit';
import { InvoiceEditor, type EditorView } from '@/components/vendor/InvoiceEditor';
import { staffOps } from '@/components/vendor/invoice-ops';

/** A staff member's draft of a vendor's invoice: the shared invoice editor, given the staff actions. */
export function SupplierInvoiceDraftClient({ viewPromise }: { viewPromise: ReturnType<typeof entryViewAction> }) {
  const res = use(viewPromise);
  return res.ok ? <Draft view={res.data} /> : <LoadFailed error={res.error} />;
}

function Draft({ view }: { view: EditorView }) {
  const ops = useMemo(() => staffOps(view.id), [view.id]);
  return <InvoiceEditor view={view} ops={ops} mode="staff" />;
}
