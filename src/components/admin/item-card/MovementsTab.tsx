'use client';

import { figure, MOVEMENT_WORDS, type MovementRow } from '@/lib/item-card';
import { itemMovementsAction } from '@/server/domains/item-card/actions';
import { usePagedList } from '@/components/ui/usePagedList';
import { buttonClass } from '@/components/ui/screen-kit';
import { DataList } from '@/components/ui/data-list/DataList';
import { useWhen } from '@/components/business-time';

/** The item's own ledger, newest first, a page at a time. The cursor is the movement number, kept as text for the shared list reader. */
export function MovementsTab({ productId }: { productId: string }) {
  const when = useWhen();
  const list = usePagedList<MovementRow, { productId: string }>({
    load: async (filters, cursor) => {
      const res = await itemMovementsAction(
        filters.productId,
        cursor === null ? undefined : Number(cursor),
      );
      if (!res.ok) return res;
      return {
        ok: true as const,
        data: {
          rows: res.data.rows,
          nextCursor: res.data.nextCursor === null ? null : String(res.data.nextCursor),
        },
      };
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
      <DataList
        label="Stock movements of this item"
        rows={list.rows}
        rowKey={(m) => String(m.id)}
        loading={list.phase === 'loading'}
        empty="This item has no stock movements yet."
        onMore={list.cursor === null ? undefined : list.loadMore}
        moreBusy={list.phase === 'more'}
        columns={[
          {
            id: 'when',
            header: 'Posting date',
            width: 'w-[18%]',
            card: 'subtitle',
            cell: (m) => when(m.occurredAt),
          },
          {
            id: 'type',
            header: 'Entry type',
            card: 'title',
            cell: (m) => MOVEMENT_WORDS[m.type] ?? m.type,
          },
          {
            id: 'location',
            header: 'Location',
            width: 'w-[12%]',
            card: 'detail',
            cell: (m) => m.locationCode,
          },
          {
            id: 'doc',
            header: 'Document',
            width: 'w-[16%]',
            card: 'detail',
            cell: (m) => (m.documentType === null ? null : m.documentType.replace(/_/g, ' ')),
          },
          {
            id: 'why',
            header: 'Reason',
            width: 'w-[18%]',
            card: 'detail',
            cell: (m) =>
              [m.reason === null ? '' : m.reason.replace(/_/g, ' '), m.note]
                .filter((x) => x !== '')
                .join(' · '),
          },
          {
            id: 'qty',
            header: 'Quantity',
            width: 'w-[10%]',
            align: 'right',
            card: 'end',
            cell: (m) => (
              <span
                className={`font-semibold tabular-nums ${m.quantity < 0 ? 'text-red-700' : 'text-emerald-700'}`}
              >
                {m.quantity > 0 ? '+' : ''}
                {figure(m.quantity)}
              </span>
            ),
          },
          { id: 'unit', header: 'Unit', width: 'w-[8%]', card: 'hidden', cell: (m) => m.unit },
        ]}
      />
    </div>
  );
}
