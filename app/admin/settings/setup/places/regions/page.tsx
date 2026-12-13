import type { Metadata } from 'next';
import { Suspense } from 'react';
import { placesAction } from '@/server/domains/places/actions';
import { PlacesClient } from '@/components/admin/settings/PlacesClient';
import { PageSkeleton } from '@/components/ui/screen-kit';

export const metadata: Metadata = { title: 'Counties, states and provinces' };

export default function PlacesRegionsPage() {
  return (
    <Suspense fallback={<PageSkeleton label="the list" />}>
      <PlacesClient kind="region" initial={placesAction({ kind: 'region' })} />
    </Suspense>
  );
}
