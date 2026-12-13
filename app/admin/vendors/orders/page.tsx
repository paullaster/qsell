import { Suspense } from 'react';
import { poRegisterAction } from '@/server/domains/vendors/po-actions';
import { PoRegisterClient } from '@/components/admin/vendors/PoRegisterClient';
import { PageSkeleton } from '@/components/ui/screen-kit';

export default function Page() {
  const first = poRegisterAction({});
  return (
    <Suspense fallback={<PageSkeleton label="purchase orders" />}>
      <PoRegisterClient firstPage={first} />
    </Suspense>
  );
}
