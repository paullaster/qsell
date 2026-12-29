'use client';

import { Bell } from 'lucide-react';
import { useFeedback } from './FeedbackProvider';

/** The header button that opens the list of recent messages. */
export function FeedbackHistoryButton() {
  const { openHistory } = useFeedback();
  return (
    <button
      type="button"
      onClick={openHistory}
      aria-label="Recent messages"
      title="Recent messages"
      className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-line bg-surface-raised text-fg transition-colors hover:border-line-strong hover:bg-hover focus-visible:outline-2 focus-visible:outline-indigo-500"
    >
      <Bell className="h-4 w-4" aria-hidden />
    </button>
  );
}
