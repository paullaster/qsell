'use client';

import { useEffect, useRef } from 'react';
import type { FeedbackKind } from '@/config/company-ui/feedback';
import type { FeedbackAction } from '@/lib/feedback/model';
import { has } from '@/lib/values';
import { useOptionalFeedback } from './FeedbackProvider';

const FALLBACK_TONE: Record<FeedbackKind, string> = {
  success: 'text-emerald-700',
  info: 'text-fg-muted',
  warning: 'text-amber-800',
  error: 'text-red-700',
  fatal: 'text-red-700',
};

/**
 * For a screen that holds a result in its own state ("the save failed"): the message is shown through the feedback system
 * while the screen holds it. An error or warning is withdrawn when the screen clears it (a new attempt, a fixed field), so a
 * stale problem never stays on screen; a success or note goes by itself. With no feedback system around (a component drawn on
 * its own in a test) it is a plain line, so the words are still there.
 */
export function Tell({ kind, title, message, actions, testId }: { kind: FeedbackKind; title: string | null | undefined; message?: string; actions?: FeedbackAction[]; testId?: string }) {
  const feedback = useOptionalFeedback();
  // A screen writes its buttons inline, so the array is new on every render. Only their words decide whether this is a new message;
  // what a button does is read when it is pressed.
  const latest = useRef(actions);
  useEffect(() => {
    latest.current = actions;
  });
  const labels = actions?.map((a) => `${a.label}\u0001${a.href ?? ''}`).join('\u0000');
  useEffect(() => {
    if (feedback === null || !has(title)) return;
    const wired = labels === undefined ? undefined : labels.split('\u0000').map((pair): FeedbackAction => {
          const [label = '', href = ''] = pair.split('\u0001');
          return { label, tone: 'primary', ...(href === '' ? { onSelect: () => latest.current?.find((a) => a.label === label)?.onSelect?.() } : { href }) };
        });
    const id = feedback.notify({ kind, title, ...(message === undefined ? {} : { message }), ...(testId === undefined ? {} : { testId }), ...(wired === undefined ? {} : { actions: wired }) });
    return () => {
      if (kind === 'error' || kind === 'warning') feedback.dismiss(id);
    };
  }, [feedback, kind, title, message, labels, testId]);
  if (feedback !== null || !has(title)) return null;
  return (
    <p role={kind === 'error' || kind === 'warning' || kind === 'fatal' ? 'alert' : 'status'} className={`text-sm ${FALLBACK_TONE[kind]}`} data-testid={testId}>
      {title}
      {message === undefined ? '' : ` ${message}`}
    </p>
  );
}
