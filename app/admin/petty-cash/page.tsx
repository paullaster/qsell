import { Suspense } from 'react';
import { pettyFloatsAction } from '@/server/domains/petty-cash/actions';
import { PettyFloatsClient } from '@/components/admin/petty-cash/PettyFloatsClient';
import { PageSkeleton } from '@/components/ui/screen-kit';

export default function Page() {
  const initial = pettyFloatsAction();
  return (
    <Suspense fallback={<PageSkeleton label="petty cash" />}>
      <PettyFloatsClient initialPromise={initial} />
    </Suspense>
  );
}
