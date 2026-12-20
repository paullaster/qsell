import { Suspense } from 'react';
import { pettyFloatRegisterAction } from '@/server/domains/petty-cash/actions';
import { PettyFloatsClient } from '@/components/admin/petty-cash/PettyFloatsClient';
import { PageSkeleton } from '@/components/ui/screen-kit';

export default function Page() {
  const first = pettyFloatRegisterAction({});
  return (
    <Suspense fallback={<PageSkeleton label="petty cash" />}>
      <PettyFloatsClient firstPage={first} />
    </Suspense>
  );
}
