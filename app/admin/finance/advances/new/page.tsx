import { Suspense } from 'react';
import { advanceStartAction } from '@/server/domains/finance/advances/advance-actions';
import { AdvanceFormClient } from '@/components/admin/finance/advances/AdvanceFormClient';
import { PageSkeleton } from '@/components/ui/screen-kit';

/** A new advance on its own page: a direct visit, a refresh, or a link with no screen to open over. `?source=purchase_order:<id>` fills it in from an order. */
export default function Page({ searchParams }: { searchParams: Promise<{ source?: string; kind?: string }> }) {
  const start = searchParams.then((q) => advanceStartAction(typeof q.source === 'string' ? q.source : null));
  const kind = searchParams.then((q) => q.kind ?? null);
  return (
    <Suspense fallback={<PageSkeleton label="a new advance" />}>
      <AdvanceFormClient startPromise={start} kindPromise={kind} variant="page" />
    </Suspense>
  );
}
