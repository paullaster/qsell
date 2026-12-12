'use client';

import { figure, MOVEMENT_WORDS, type MovementRow } from '@/lib/item-card';
import { itemMovementsAction } from '@/server/domains/item-card/actions';
import { usePagedList } from '@/components/ui/usePagedList';
import { buttonClass } from '@/components/ui/screen-kit';
import { useWhen } from '@/components/business-time';

/** The item's own ledger, newest first, a page at a time. The cursor is the movement number, kept as text for the shared list reader. */
export function MovementsTab({ productId }: { productId: string }) {
  const when = useWhen();
  const list = usePagedList<MovementRow, { productId: string }>({
    load: async (filters, cursor) => {
      const res = await itemMovementsAction(filters.productId, cursor === null ? undefined : Number(cursor));
      if (!res.ok) return res;
      return { ok: true as const, data: { rows: res.data.rows, nextCursor: res.data.nextCursor === null ? null : String(res.data.nextCursor) } };
    },
    filters: { productId },
  });
  return (
    <div className="space-y-3" data-tab="movements">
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
      {list.phase === 'idle' && list.rows.length === 0 ? <p className="text-sm text-fg-muted">This item has no stock movements yet.</p> : null}
      <ul className="divide-y divide-line" aria-label="Stock movements of this item">
        {list.rows.map((m) => (
          <li key={m.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 py-2 text-sm" data-movement={m.id}>
            <div className="min-w-0">
              <span className="font-medium text-fg-strong">{MOVEMENT_WORDS[m.type] ?? m.type}</span>
              <span className="text-fg-muted"> · {m.locationCode}</span>
              <p className="text-xs break-words text-fg-muted">
                {when(m.occurredAt)}
                {m.documentType === null ? '' : ` · ${m.documentType.replace(/_/g, ' ')}`}
                {m.reason === null ? '' : ` · ${m.reason.replace(/_/g, ' ')}`}
                {m.note === '' ? '' : ` · ${m.note}`}
              </p>
            </div>
            <p className="flex items-baseline gap-2 text-right">
              <span className={`font-semibold tabular-nums ${m.quantity < 0 ? 'text-red-700' : 'text-emerald-700'}`}>
                {m.quantity > 0 ? '+' : ''}
                {figure(m.quantity)}
              </span>
              <span className="min-w-8 text-left text-xs text-fg-muted">{m.unit}</span>
            </p>
          </li>
        ))}
      </ul>
      {list.cursor !== null ? (
        <button type="button" className={buttonClass} onClick={list.loadMore} disabled={list.phase === 'more'}>
          {list.phase === 'more' ? 'Loading…' : 'Show older movements'}
        </button>
      ) : null}
    </div>
  );
}
