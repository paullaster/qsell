'use client';

import { useState, type ReactNode } from 'react';
import { Check, CircleDot, Send, X } from 'lucide-react';

export type TimelineTone = 'neutral' | 'good' | 'bad' | 'info';

export interface TimelineItem {
  id: string;
  /** The moment it happened (an ISO time), which the order follows. */
  at: string;
  /** The time, already written for the reader. */
  when: string;
  title: string;
  tone: TimelineTone;
  /** What was decided, or the reason. */
  detail?: string | null;
  /** Words a person wrote. */
  quote?: string | null;
  /** Who did it, when the reader needs to know. */
  by?: string | null;
  links?: readonly { href: string; label: string }[];
}

const DOT: Record<TimelineTone, { icon: ReactNode; ring: string }> = {
  good: { icon: <Check className="size-3.5" aria-hidden />, ring: 'bg-emerald-600 text-white' },
  bad: { icon: <X className="size-3.5" aria-hidden />, ring: 'bg-red-600 text-white' },
  info: { icon: <Send className="size-3.5" aria-hidden />, ring: 'bg-indigo-600 text-white' },
  neutral: { icon: <CircleDot className="size-3.5" aria-hidden />, ring: 'bg-surface-sunken text-fg-muted ring-1 ring-line' },
};

/**
 * Things that happened, with a rail down the side. One design for every history in the system (a vendor's application, an order, an
 * audit trail): the caller turns its records into items, this only draws them. Newest first, as every ordered thing is here, and the
 * person may turn it round. The newest item is the current state and is drawn a little stronger. Nothing scrolls on its own and
 * nothing is squeezed: text wraps.
 */
export function Timeline({ label, items, initialOrder = 'newest' }: { label: string; items: readonly TimelineItem[]; initialOrder?: 'newest' | 'oldest' }) {
  const [order, setOrder] = useState<'newest' | 'oldest'>(initialOrder);
  const newestFirst = [...items].sort((a, b) => {
    const byTime = b.at.localeCompare(a.at);
    return byTime === 0 ? b.id.localeCompare(a.id, undefined, { numeric: true }) : byTime;
  });
  const shown = order === 'newest' ? newestFirst : [...newestFirst].reverse();
  const newestId = newestFirst[0]?.id;
  return (
    <div className="space-y-3">
      {items.length < 2 ? null : (
        <div className="flex justify-end">
          <button type="button" onClick={() => setOrder(order === 'newest' ? 'oldest' : 'newest')} className="min-h-10 cursor-pointer rounded-lg px-3 text-xs font-semibold text-indigo-600 hover:bg-hover" aria-label={order === 'newest' ? 'Showing newest first. Show oldest first' : 'Showing oldest first. Show newest first'}>
            {order === 'newest' ? 'Newest first' : 'Oldest first'}
          </button>
        </div>
      )}
      <ol aria-label={label} className="relative">
        {shown.map((item, i) => {
          const end = i === shown.length - 1;
          const dot = DOT[item.tone];
          const current = item.id === newestId;
          return (
            <li key={item.id} className="relative flex gap-3 pb-5 last:pb-0">
              {end ? null : <span aria-hidden className="absolute top-7 bottom-0 left-3 w-px -translate-x-1/2 bg-line" />}
              <span className={`z-10 mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full ${dot.ring}`}>{dot.icon}</span>
              <div className="min-w-0 flex-1">
                <p className={`text-sm text-fg-strong ${current ? 'font-bold' : 'font-semibold'}`}>{item.title}</p>
                <p className="text-xs text-fg-muted">
                  {item.when}
                  {item.by === null || item.by === undefined ? '' : ` · ${item.by}`}
                </p>
                {item.detail === null || item.detail === undefined ? null : <p className="mt-1 text-sm text-fg">{item.detail}</p>}
                {item.quote === null || item.quote === undefined ? null : <blockquote className="mt-1 border-l-2 border-line pl-3 text-sm whitespace-pre-line text-fg-muted">{item.quote}</blockquote>}
                {item.links === undefined || item.links.length === 0 ? null : (
                  <ul className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs">
                    {item.links.map((l) => (
                      <li key={l.href}>
                        <a href={l.href} target="_blank" rel="noopener noreferrer" className="font-semibold text-indigo-600 hover:underline">{l.label}</a>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
