import { Suspense } from 'react';
import { stockAdjustmentAction, stockAdjustmentFormAction } from '@/server/domains/stock/adjustment-actions';
import { AdjustmentDetailClient } from '@/components/admin/stock/AdjustmentDetailClient';
import { PageSkeleton } from '@/components/ui/screen-kit';
import { MissingAs404 } from '@/components/ui/missing-record';

export default function StockAdjustmentPage({ params }: { params: Promise<{ id: string }> }) {
  const view = params.then(({ id }) => stockAdjustmentAction(id));
  const form = stockAdjustmentFormAction();
  return (
    <Suspense fallback={<PageSkeleton label="the adjustment" />}>
      <MissingAs404 result={view}>
        <AdjustmentDetailClient viewPromise={view} formPromise={form} />
      </MissingAs404>
    </Suspense>
  );
}
