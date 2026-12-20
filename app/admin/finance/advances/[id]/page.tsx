import { Suspense } from 'react';
import { advanceAction } from '@/server/domains/finance/advances/advance-actions';
import { AdvanceReader } from '@/components/admin/finance/advances/AdvanceReader';
import { PageSkeleton } from '@/components/ui/screen-kit';
import { MissingAs404 } from '@/components/ui/missing-record';
import { businessDate } from '@/server/kernel/numbering/business-date';

export default function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ do?: string }> }) {
  const view = params.then(({ id }) => advanceAction(id));
  const open = searchParams.then((q) => q.do ?? null);
  return (
    <Suspense fallback={<PageSkeleton label="the advance payment" />}>
      <MissingAs404 result={view}>
        <AdvanceReader viewPromise={view} openPromise={open} today={businessDate()} />
      </MissingAs404>
    </Suspense>
  );
}
