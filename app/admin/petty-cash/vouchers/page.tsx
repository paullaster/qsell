import { Suspense } from 'react';
import { pettyVoucherRegisterAction } from '@/server/domains/petty-cash/actions';
import { PettyVouchersClient } from '@/components/admin/petty-cash/PettyVouchersClient';
import { PageSkeleton } from '@/components/ui/screen-kit';

export default function Page() {
  const first = pettyVoucherRegisterAction({});
  return (
    <Suspense fallback={<PageSkeleton label="cash-outs" />}>
      <PettyVouchersClient firstPage={first} />
    </Suspense>
  );
}
