import { Suspense } from 'react';
import { stockReturnAction } from '@/server/domains/vendors/purchase-return-actions';
import { StockReturnClient } from '@/components/admin/vendors/StockReturnClient';
import { PageSkeleton } from '@/components/ui/screen-kit';
import { MissingAs404 } from '@/components/ui/missing-record';

export default function Page({ params }: { params: Promise<{ id: string }> }) {
  const view = params.then(({ id }) => stockReturnAction(id));
  return (
    <Suspense fallback={<PageSkeleton label="the return" />}>
      <MissingAs404 result={view}>
        <StockReturnClient viewPromise={view} />
      </MissingAs404>
    </Suspense>
  );
}
