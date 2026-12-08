import { Suspense } from 'react';
import { openOrdersForReceivingAction, rgnAction } from '@/server/domains/vendors/rgn-actions';
import { ReceiveEntryClient } from '@/components/admin/vendors/ReceiveEntryClient';
import { PageSkeleton } from '@/components/ui/screen-kit';
import { MissingAs404 } from '@/components/ui/missing-record';

export default function Page({ searchParams }: { searchParams: Promise<{ po?: string; item?: string; group?: string; pos?: string }> }) {
  const view = searchParams.then(({ po, group }) => (po === undefined || po === '' ? null : rgnAction(null, po, group ?? null)));
  const delivery = searchParams.then(({ pos }) => (pos === undefined || pos === '' ? null : Promise.all(pos.split(',').slice(0, 10).map((id) => rgnAction(null, id.trim())))));
  const start = searchParams.then(({ po, item, group, pos }) => {
    const choosing = (po === undefined || po === '') && (pos === undefined || pos === '');
    return choosing ? openOrdersForReceivingAction({ itemId: item ?? '', group: group ?? '' }) : null;
  });
  return (
    <Suspense fallback={<PageSkeleton label="the delivery" />}>
      <MissingAs404 result={view.then((v) => v ?? { ok: true as const, data: null })}>
        <ReceiveEntryClient query={searchParams} view={view as never} start={start as never} delivery={delivery} />
      </MissingAs404>
    </Suspense>
  );
}
