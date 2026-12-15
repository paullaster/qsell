import { Suspense } from 'react';
import { prequalRegisterAction } from '@/server/domains/vendors/prequal-actions';
import { PrequalQueueClient } from '@/components/admin/vendors/PrequalQueueClient';
import { businessDate } from '@/server/kernel/numbering/business-date';
import { PageSkeleton } from '@/components/ui/screen-kit';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The applications list; a category's count of waiting applications opens it already narrowed to that category. */
export default function Page({ searchParams }: { searchParams: Promise<{ category?: string | string[]; name?: string | string[] }> }) {
  const narrowed = searchParams.then((q) => ({
    id: typeof q.category === 'string' && UUID.test(q.category) ? q.category : null,
    name: typeof q.name === 'string' ? q.name.slice(0, 80) : '',
  }));
  const initial = narrowed.then((c) => prequalRegisterAction({ categoryId: c.id ?? undefined }));
  return (
    <Suspense fallback={<PageSkeleton label="applications" />}>
      <PrequalQueueClient initialPromise={initial} asOf={businessDate()} narrowed={narrowed} />
    </Suspense>
  );
}
