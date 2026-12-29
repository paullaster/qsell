'use client';

import { useEffect, useId, useRef } from 'react';
import { useModalKeys } from '@/components/ui/useModalKeys';
import { KIND_LABEL, type FeedbackAction, type FeedbackItem } from '@/lib/feedback/model';
import { ActionButtons } from './ActionButtons';
import { CopyReference } from './CopyReference';
import { KIND_STYLE } from './kind-style';

/**
 * Holds the screen for a failure that stops the work, and for a question that needs an answer. Focus moves in, stays in,
 * goes back to where it was on close, and Escape closes it, which counts as a no.
 */
export function FeedbackDialog({ item, onClose, onChoose }: { item: FeedbackItem; onClose: () => void; onChoose: (item: FeedbackItem, action: FeedbackAction) => void | Promise<void> }) {
  const ref = useModalKeys<HTMLDivElement>(onClose);
  const titleId = useId();
  const bodyId = useId();
  const headRef = useRef<HTMLDivElement>(null);
  const { Icon, icon, label } = KIND_STYLE[item.kind];
  useEffect(() => headRef.current?.focus(), []);
  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center bg-backdrop/70 p-3 backdrop-blur-sm sm:p-6" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <div
        ref={ref}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={item.message === undefined ? undefined : bodyId}
        className="w-full max-w-lg rounded-2xl border border-line bg-surface-raised p-5 text-fg shadow-2xl sm:p-6"
      >
        <div ref={headRef} tabIndex={-1} className="flex items-start gap-3 outline-none" data-feedback="off">
          <Icon className={`mt-0.5 h-6 w-6 shrink-0 ${icon}`} aria-hidden />
          <div className="min-w-0 flex-1">
            <p className={`text-xs font-semibold uppercase tracking-wide ${label}`}>{KIND_LABEL[item.kind]}</p>
            <h2 id={titleId} className="mt-0.5 text-lg font-bold text-fg-strong">
              {item.title}
            </h2>
            {item.message === undefined ? null : (
              <p id={bodyId} className="mt-1 text-sm leading-relaxed text-fg-muted">
                {item.message}
              </p>
            )}
          </div>
        </div>
        {item.reference === undefined ? null : <CopyReference reference={item.reference} />}
        {(item.actions?.length ?? 0) > 0 ? (
          <ActionButtons item={item} onChoose={onChoose} />
        ) : (
          <div className="mt-4 flex justify-end">
            <button type="button" onClick={onClose} className="inline-flex min-h-10 items-center rounded-lg bg-fg-strong px-4 text-sm font-medium text-canvas hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500">
              Close
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
