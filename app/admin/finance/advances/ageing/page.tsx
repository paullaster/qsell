import { Suspense } from 'react';
import { advanceAgeingAction } from '@/server/domains/finance/advances/advance-actions';
import { AdvanceAgeingClient } from '@/components/admin/finance/advances/AdvanceAgeingClient';
import { PageSkeleton } from '@/components/ui/screen-kit';

export default function Page() {
  const initial = advanceAgeingAction({});
  return (
    <Suspense fallback={<PageSkeleton label="advances still out" />}>
      <AdvanceAgeingClient initialPromise={initial} />
    </Suspense>
  );
}
