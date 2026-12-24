import { Suspense } from 'react';
import { rgnAction } from '@/server/domains/vendors/rgn-actions';
import { RgnEditorClient } from '@/components/admin/vendors/RgnEditorClient';
import { RgnModal } from '@/components/admin/vendors/RgnModal';
import { PageSkeleton } from '@/components/ui/screen-kit';
import { MissingAs404 } from '@/components/ui/missing-record';
import { OpenAsPage } from '@/components/admin/vendors/OpenAsPage';
import { isUuid } from '@/lib/uuid';

/** A received goods note opened from another screen (an invoice's line, for one) is a dialog over that screen; opened by its own address it is a page. */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  // Receipts also has pages of its own (new, no-order, not-invoiced, ...); those are not notes.
  if (!isUuid(id)) return <OpenAsPage id={id} />;
  const view = rgnAction(id, null);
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
