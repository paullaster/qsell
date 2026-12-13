'use client';

import { use } from 'react';
import { LoadFailed, PageHeader } from '@/components/ui/screen-kit';
import type { stockAdjustmentFormAction } from '@/server/domains/stock/adjustment-actions';
import { AdjustmentEditor } from './AdjustmentEditor';

export function AdjustmentFormPage({ formPromise, startWith }: { formPromise: ReturnType<typeof stockAdjustmentFormAction>; startWith: Promise<string | null> }) {
  const item = use(startWith);
  const form = use(formPromise);
  if (!form.ok) return <LoadFailed error={form.error} />;
  return (
    <div className="space-y-5">
      <PageHeader title="New stock adjustment" intro="Choose where the stock is, add the items, and say how each one changes and why. Nothing moves until you hand it in." />
      <AdjustmentEditor form={form.data} initial={null} startWith={item} />
    </div>
  );
}
