import { Suspense } from 'react';
import { rgnAction } from '@/server/domains/vendors/rgn-actions';
import { RgnEditorClient } from '@/components/admin/vendors/RgnEditorClient';
import { RgnModal } from '@/components/admin/vendors/RgnModal';
import { PageSkeleton } from '@/components/ui/screen-kit';
import { MissingAs404 } from '@/components/ui/missing-record';

/** A received goods note opened from another screen (an invoice's line, for one) is a dialog over that screen; opened by its own address it is a page. */
export default function Page({ params }: { params: Promise<{ id: string }> }) {
  const view = params.then(({ id }) => rgnAction(id, null));
  return (
    <RgnModal>
      <Suspense fallback={<PageSkeleton label="the note" />}>
        <MissingAs404 result={view}>
          <RgnEditorClient viewPromise={view} />
        </MissingAs404>
      </Suspense>
    </RgnModal>
  );
}
