import { Suspense } from 'react';
import { advanceStartAction } from '@/server/domains/finance/advances/advance-actions';
import { AdvanceFormClient } from '@/components/admin/finance/advances/AdvanceFormClient';

/** The same form, intercepted: shown over the screen that asked for it (an order, a bill), already filled in from `?source=`. */
export default function Page({ searchParams }: { searchParams: Promise<{ source?: string; kind?: string }> }) {
  const start = searchParams.then((q) => advanceStartAction(typeof q.source === 'string' ? q.source : null));
  const kind = searchParams.then((q) => q.kind ?? null);
  return (
    <Suspense fallback={<p className="p-6 text-sm text-fg-muted">Loading…</p>}>
      <AdvanceFormClient startPromise={start} kindPromise={kind} variant="modal" />
    </Suspense>
  );
}
