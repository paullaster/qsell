import { Suspense } from 'react';
import { withholdingCodesAction } from '@/server/domains/vendors/payment-terms-actions';
import { WithholdingCodesClient } from '@/components/admin/vendors/WithholdingCodesClient';
import { PageSkeleton } from '@/components/ui/screen-kit';

export default function Page() {
  const initial = withholdingCodesAction();
  return (
    <Suspense fallback={<PageSkeleton label="withholding tax codes" />}>
      <WithholdingCodesClient initialPromise={initial} />
    </Suspense>
  );
}
