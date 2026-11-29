import type { Metadata } from 'next';
import { Suspense } from 'react';
import { OfflineVanClient } from '@/components/rep/OfflineVanClient';
import { RepSkeleton } from '@/components/rep/RepShell';

export const metadata: Metadata = { title: 'Working with no signal' };

/** The page the rep works the day from with no signal. It is kept on the phone by a service worker and reads everything it needs from the phone's own memory. */
export default function OfflineVanPage() {
  return (
    <Suspense fallback={<RepSkeleton label="the day" />}>
      <OfflineVanClient />
    </Suspense>
  );
}
