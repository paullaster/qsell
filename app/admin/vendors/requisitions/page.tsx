import { Suspense } from 'react';
import { requisitionRegisterAction } from '@/server/domains/vendors/requisition-actions';
import { RequisitionRegisterClient } from '@/components/admin/vendors/RequisitionRegisterClient';
import { PageSkeleton } from '@/components/ui/screen-kit';

export default function Page() {
  const first = requisitionRegisterAction({});
  return (
    <Suspense fallback={<PageSkeleton label="requisitions" />}>
      <RequisitionRegisterClient firstPage={first} />
    </Suspense>
  );
}
