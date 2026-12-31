'use client';

import Link from 'next/link';
import type { FeedbackAction, FeedbackItem } from '@/lib/feedback/model';

const TONE: Record<NonNullable<FeedbackAction['tone']>, string> = {
  primary: 'bg-fg-strong text-canvas hover:opacity-90',
  danger: 'bg-red-600 text-white hover:bg-red-700',
  neutral: 'border border-line bg-surface-raised text-fg hover:bg-hover',
};

/** The buttons of a message. A button with an address is a link, so it can be opened in a new tab and read as one. */
export function ActionButtons({ item, onChoose }: { item: FeedbackItem; onChoose: (item: FeedbackItem, action: FeedbackAction) => void | Promise<void> }) {
  const actions = item.actions ?? [];
  if (actions.length === 0) return null;
  return (
    <div className="mt-3 flex flex-wrap gap-2">
      {actions.map((action) => {
        const className = `pointer-events-auto inline-flex min-h-10 items-center justify-center rounded-lg px-3 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500 ${TONE[action.tone ?? 'neutral']}`;
        return action.href === undefined ? (
          <button key={action.label} type="button" className={className} onClick={() => void onChoose(item, action)}>
            {action.label}
          </button>
        ) : (
          <Link key={action.label} href={action.href} className={className} onClick={() => void onChoose(item, action)}>
            {action.label}
          </Link>
        );
      })}
    </div>
  );
}
