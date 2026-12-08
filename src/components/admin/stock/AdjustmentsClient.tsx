'use client';

import { useWhen } from '@/components/business-time';
import Link from 'next/link';
import { use, useId, useState } from 'react';
import { stockAdjustmentsPageAction, type AdjustmentRowView } from '@/server/domains/stock/adjustment-actions';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import { usePagedList } from '@/components/ui/usePagedList';
import { buttonClass, Chip, fieldClass, LoadFailed, PageHeader, primaryClass } from '@/components/ui/screen-kit';
import { ADJUSTMENT_STATE_WORDS, isAdjustmentState } from '@/lib/stock-adjustments';
import type { Choice } from '@/lib/payment-options';

type FirstPage = Extract<Awaited<ReturnType<typeof stockAdjustmentsPageAction>>, { ok: true }>;

export function AdjustmentsClient({ firstPage, canAdjust }: { firstPage: ReturnType<typeof stockAdjustmentsPageAction>; canAdjust: Promise<boolean> }) {
  const first = use(firstPage);
  const may = use(canAdjust);
  return first.ok ? <AdjustmentsView first={first} may={may} /> : <LoadFailed error={first.error} />;
}

function AdjustmentsView({ first, may }: { first: FirstPage; may: boolean }) {
  const when = useWhen();
  const uid = useId();
  const [query, setQuery] = useState('');
  const [state, setState] = useState<Choice | null>(null);
  const [place, setPlace] = useState<Choice | null>(null);
  const list = usePagedList<AdjustmentRowView, { query: string; state: string; place: string }>({
    load: (filters, cursor) => stockAdjustmentsPageAction({ query: filters.query, cursor, ...(filters.state === '' ? {} : { state: filters.state }), ...(filters.place === '' ? {} : { locationId: filters.place }) }),
    filters: { query: query.trim(), state: state?.id ?? '', place: place?.id ?? '' },
    initialPage: first,
  });

  return (
    <div className="max-w-6xl space-y-5">
      <PageHeader
        title="Stock adjustments"
        intro="Put stock right when goods are found, lost, damaged, spilled or miscounted. Each adjustment says why, and a second person agrees to the large ones."
        actions={
          may ? (
            <Link href="/admin/inventory/adjustments/new" className={primaryClass}>
              New adjustment
            </Link>
          ) : null
        }
      />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,18rem)_minmax(0,14rem)_minmax(0,14rem)] sm:items-end">
        <div>
          <label htmlFor={`${uid}-search`} className="sr-only">
            Search adjustments
          </label>
          <input id={`${uid}-search`} type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search by number" className={fieldClass} autoComplete="off" />
        </div>
        <ChoicePicker label="State" source="stock-adjustment-states" choice={state} onChoice={setState} placeholder="Any state" clearable />
        <ChoicePicker label="Location" source="stock-locations" choice={place} onChoice={setPlace} placeholder="Any location" clearable />
      </div>

      {list.phase === 'error' ? (
        <p role="alert" className="text-sm text-red-700">
          {list.error}{' '}
          <button type="button" className={buttonClass} onClick={list.retry}>
            Try again
          </button>
        </p>
      ) : null}
      {list.phase === 'loading' ? (
        <p role="status" className="text-sm text-fg-muted">
          Loading…
        </p>
      ) : null}

      <ul className="space-y-2" aria-label="Stock adjustments">
        {list.rows.map((row) => {
          const words = isAdjustmentState(row.state) ? ADJUSTMENT_STATE_WORDS[row.state] : { label: row.state, tone: 'gray' as const };
          return (
            <li key={row.id} className="rounded-xl border border-line bg-surface-raised p-3 sm:p-4">
              <Link href={`/admin/inventory/adjustments/${row.id}`} className="flex min-h-10 flex-wrap items-start justify-between gap-3" aria-label={`Open adjustment ${row.number}`}>
                <span className="min-w-0">
                  <span className="block text-sm font-bold break-words text-fg-strong">
                    <span className="font-mono">{row.number}</span>
                    {row.locationCode === null ? '' : ` · ${row.locationCode}`}
                  </span>
                  <span className="mt-1 block text-xs text-fg-muted">
                    {row.lines} {row.lines === 1 ? 'item' : 'items'}
                    {row.reasonName === null ? '' : ` · ${row.reasonName}`} · by {row.createdByName} on {when(row.createdAt)}
                  </span>
                </span>
                <Chip tone={words.tone}>{words.label}</Chip>
              </Link>
            </li>
          );
        })}
      </ul>

      {list.phase === 'idle' && list.rows.length === 0 ? (
        <p className="rounded-xl border border-dashed border-line p-6 text-center text-sm text-fg-muted">{query.trim() === '' && state === null && place === null ? 'No adjustments yet.' : 'No adjustment matches that.'}</p>
      ) : null}
      {list.cursor === null ? null : (
        <button type="button" className={buttonClass} onClick={list.loadMore} disabled={list.phase === 'more'}>
          {list.phase === 'more' ? 'Loading…' : 'Show more'}
        </button>
      )}
    </div>
  );
}
