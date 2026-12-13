'use client';

import {
  documentHref,
  DOCUMENT_KIND_WORDS,
  figure,
  statusWords,
  type DocumentRow,
} from '@/lib/item-card';
import { itemDocumentsAction } from '@/server/domains/item-card/actions';
import { usePagedList } from '@/components/ui/usePagedList';
import { buttonClass } from '@/components/ui/screen-kit';
import { DataList } from '@/components/ui/data-list/DataList';
import { useWhen } from '@/components/business-time';

/** The documents that carry the item, newest first, a page at a time: sales orders, quotes, purchase orders, transfers, counts, credit notes, deliveries and returns to vendors. */
export function DocumentsTab({ productId }: { productId: string }) {
  const when = useWhen();
  const list = usePagedList<DocumentRow, { productId: string }>({
    load: async (filters, cursor) => {
      const res = await itemDocumentsAction(filters.productId, cursor ?? undefined);
      return res.ok
        ? { ok: true as const, data: { rows: res.data.rows, nextCursor: res.data.nextCursor } }
        : res;
    },
    filters: { productId },
  });
  return (
    <div className="space-y-3" data-tab="documents">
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
        label="Documents that carry this item"
        rows={list.rows}
        rowKey={(d) => `${d.kind}:${d.id}`}
        href={(d) => documentHref(d.kind, d.id)}
        loading={list.phase === 'loading'}
        empty="This item is on no document yet."
        onMore={list.cursor === null ? undefined : list.loadMore}
        moreBusy={list.phase === 'more'}
        columns={[
          {
            id: 'number',
            header: 'Document',
            width: 'w-[18%]',
            card: 'title',
            cell: (d) => d.number,
          },
          {
            id: 'kind',
            header: 'Kind',
            width: 'w-[16%]',
            card: 'subtitle',
            cell: (d) => DOCUMENT_KIND_WORDS[d.kind],
          },
          { id: 'party', header: 'Customer or vendor', card: 'detail', cell: (d) => d.party },
          {
            id: 'when',
            header: 'Date',
            width: 'w-[18%]',
            card: 'detail',
            cell: (d) => when(d.occurredAt),
          },
          {
            id: 'status',
            header: 'Status',
            width: 'w-[14%]',
            card: 'status',
            cell: (d) => statusWords(d.status),
          },
          {
            id: 'qty',
            header: 'Quantity',
            width: 'w-[10%]',
            align: 'right',
            card: 'end',
            cell: (d) => <span className="font-semibold tabular-nums">{figure(d.quantity)}</span>,
          },
          { id: 'unit', header: 'Unit', width: 'w-[8%]', card: 'hidden', cell: (d) => d.unit },
        ]}
      />
    </div>
  );
}
