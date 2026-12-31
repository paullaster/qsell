'use client';

import { ChevronDown } from 'lucide-react';
import { useId, useState } from 'react';
import { Tell } from '@/components/feedback/Tell';
import { Timeline, type TimelineItem } from './Timeline';
import { buttonClass, cardClass } from './screen-kit';

export type ActivityPage<Cursor> =
  { ok: true; items: TimelineItem[]; next: Cursor | null } | { ok: false; error: string };

/**
 * The history of a record, as the last section of its screen: closed when the screen opens, and nothing is asked of the server
 * until a person opens it (section 32 of the project rules). The first opening loads one page; "Show more" loads the next.
 * `load` gets the cursor of the page wanted (null for the first) and answers with that page, newest first.
 */
export function ActivityDisclosure<Cursor>({
  title = 'Activity',
  label,
  empty,
  load,
}: {
  title?: string;
  label: string;
  empty: string;
  load: (after: Cursor | null) => Promise<ActivityPage<Cursor>>;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<TimelineItem[] | null>(null);
  const [next, setNext] = useState<Cursor | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchPage = async (after: Cursor | null) => {
    setBusy(true);
    setError(null);
    const page = await load(after);
    setBusy(false);
    if (!page.ok) {
      setError(page.error);
      return;
    }
    setItems((old) => (after === null || old === null ? page.items : [...old, ...page.items]));
    setNext(page.next);
  };

  const toggle = () => {
    const opening = !open;
    setOpen(opening);
    if (opening && items === null && !busy) void fetchPage(null);
  };

  return (
    <section aria-labelledby={`${id}-head`} className={cardClass}>
      <h3 id={`${id}-head`} className="text-sm font-bold text-fg-strong">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={`${id}-body`}
          onClick={toggle}
          className="flex min-h-10 w-full cursor-pointer items-center justify-between gap-3 rounded-lg text-left hover:text-indigo-600"
        >
          {title}
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-600">
            {open ? 'Hide' : 'Show'}
            <ChevronDown
              className={`size-4 transition-transform ${open ? 'rotate-180' : ''}`}
              aria-hidden
            />
          </span>
        </button>
      </h3>
      {open ? (
        <div id={`${id}-body`} className="mt-3 space-y-3">
          <Tell kind="error" title={error} />
          {error === null ? null : (
            <button
              type="button"
              className={buttonClass}
              disabled={busy}
              onClick={() => void fetchPage(items === null ? null : next)}
            >
              Try again
            </button>
          )}
          {items === null && busy ? (
            <p className="text-sm text-fg-muted" aria-busy="true">
              Loading…
            </p>
          ) : null}
          {items?.length === 0 ? <p className="text-sm text-fg-muted">{empty}</p> : null}
          {items !== null && items.length > 0 ? <Timeline label={label} items={items} /> : null}
          {next === null || items === null ? null : (
            <button
              type="button"
              className={buttonClass}
              disabled={busy}
              onClick={() => void fetchPage(next)}
            >
              {busy ? 'Loading…' : 'Show more'}
            </button>
          )}
        </div>
      ) : null}
    </section>
  );
}
