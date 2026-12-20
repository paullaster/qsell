import { Suspense } from 'react';
import { advanceListAction } from '@/server/domains/finance/advances/advance-actions';
import { AdvanceListClient } from '@/components/admin/finance/advances/AdvanceListClient';
import { PageSkeleton } from '@/components/ui/screen-kit';
import { businessDate } from '@/server/kernel/numbering/business-date';

export default function Page() {
  const initial = advanceListAction({});
  return (
    <Suspense fallback={<PageSkeleton label="advance payments" />}>
      <AdvanceListClient initialPromise={initial} today={businessDate()} />
    </Suspense>
  );
}
