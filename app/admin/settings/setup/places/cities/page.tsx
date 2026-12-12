import type { Metadata } from 'next';
import { Suspense } from 'react';
import { placesAction } from '@/server/domains/places/actions';
import { PlacesClient } from '@/components/admin/settings/PlacesClient';
import { PageSkeleton } from '@/components/ui/screen-kit';

export const metadata: Metadata = { title: 'Cities' };

export default function PlacesCitiesPage() {
  return (
    <Suspense fallback={<PageSkeleton label="the list" />}>
      <PlacesClient kind="city" initial={placesAction({ kind: 'city' })} />
    </Suspense>
  );
}
