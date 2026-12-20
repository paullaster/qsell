import { Suspense } from 'react';
import { pettyVouchersAction } from '@/server/domains/petty-cash/actions';
import { PettyVouchersClient } from '@/components/admin/petty-cash/PettyVouchersClient';
import { PageSkeleton } from '@/components/ui/screen-kit';

export default function Page() {
  const initial = pettyVouchersAction();
  return (
    <Suspense fallback={<PageSkeleton label="cash-outs" />}>
      <PettyVouchersClient initialPromise={initial} />
    </Suspense>
  );
}
