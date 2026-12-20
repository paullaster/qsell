import { Suspense } from 'react';
import { advanceRulesAction } from '@/server/domains/finance/advances/advance-actions';
import { AdvanceRulesClient } from '@/components/admin/finance/advances/AdvanceRulesClient';
import { PageSkeleton } from '@/components/ui/screen-kit';

export default function Page() {
  const view = advanceRulesAction();
  return (
    <Suspense fallback={<PageSkeleton label="advance rules" />}>
      <AdvanceRulesClient viewPromise={view} />
    </Suspense>
  );
}
