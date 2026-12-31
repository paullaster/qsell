'use client';

import { Tell } from '@/components/feedback/Tell';
import { LiveRegion } from '@/components/feedback/LiveRegion';
import React, { useEffect } from 'react';
import { Loader2 } from 'lucide-react';

export interface BulkNotice {
  tone: 'ok' | 'warn' | 'error';
  text: string;
  details: string[];
}

/** Warns before leaving the page while a bulk change is running. */
export function useWarnBeforeLeaving(active: boolean) {
  useEffect(() => {
    if (!active) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [active]);
}

/** Covers the page while a bulk change runs, so nothing can be clicked twice. */
export function BusyOverlay({ text }: { text: string }) {
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/30 p-4">
      <LiveRegion as="div"
        kind="status"
        aria-live="polite"
        className="flex max-w-sm items-center gap-3 rounded-xl border border-line bg-surface-raised p-4 shadow-2xl"
      >
        <Loader2 className="h-6 w-6 shrink-0 animate-spin text-indigo-600" aria-hidden="true" />
        <div>
          <p className="text-sm font-semibold text-fg-strong">{text}</p>
          <p className="text-xs text-fg-muted">Please keep this page open until it finishes.</p>
        </div>
      </LiveRegion>
    </div>
  );
}

const BULK_KIND = { error: 'error', warn: 'warning', ok: 'success' } as const;

/** How a bulk change ended, with the products it could not handle listed. */
export function ResultNotice({ notice, onDismiss }: { notice: BulkNotice; onDismiss: () => void }) {
  return (
    <Tell
      kind={BULK_KIND[notice.tone]}
      title={notice.text}
      {...(notice.details.length > 0 ? { message: notice.details.join(', ') } : {})}
      actions={[{ label: 'Dismiss', onSelect: onDismiss }]}
    />
  );
}
