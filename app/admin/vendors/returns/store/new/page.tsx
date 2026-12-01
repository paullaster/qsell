import { Suspense } from 'react';
import { stockReturnFormAction } from '@/server/domains/vendors/purchase-return-actions';
import { StockReturnEditorClient } from '@/components/admin/vendors/StockReturnEditorClient';
import { PageSkeleton } from '@/components/ui/screen-kit';
import { MissingAs404 } from '@/components/ui/missing-record';

export default function Page() {
  const view = stockReturnFormAction();
  return (
    <Suspense fallback={<PageSkeleton label="the return" />}>
      <MissingAs404 result={view}>
        <StockReturnEditorClient viewPromise={view} />
      </MissingAs404>
    </Suspense>
  );
}
