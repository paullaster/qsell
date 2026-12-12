'use client';

import Link from 'next/link';
import { documentHref, DOCUMENT_KIND_WORDS, figure, statusWords, type DocumentRow } from '@/lib/item-card';
import { itemDocumentsAction } from '@/server/domains/item-card/actions';
import { usePagedList } from '@/components/ui/usePagedList';
import { buttonClass } from '@/components/ui/screen-kit';
import { useWhen } from '@/components/business-time';

/** The documents that carry the item, newest first, a page at a time: sales orders, quotes, purchase orders, transfers, counts, credit notes, deliveries and returns to vendors. */
export function DocumentsTab({ productId }: { productId: string }) {
  const when = useWhen();
  const list = usePagedList<DocumentRow, { productId: string }>({
    load: async (filters, cursor) => {
      const res = await itemDocumentsAction(filters.productId, cursor ?? undefined);
      return res.ok ? { ok: true as const, data: { rows: res.data.rows, nextCursor: res.data.nextCursor } } : res;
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
      {list.phase === 'idle' && list.rows.length === 0 ? <p className="text-sm text-fg-muted">This item is on no document yet.</p> : null}
      <ul className="divide-y divide-line" aria-label="Documents that carry this item">
        {list.rows.map((d) => {
          const href = documentHref(d.kind, d.id);
          return (
            <li key={`${d.kind}:${d.id}`} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 py-2 text-sm" data-document={`${d.kind}:${d.id}`}>
              <div className="min-w-0">
                <span className="text-xs text-fg-muted">{DOCUMENT_KIND_WORDS[d.kind]}</span>{' '}
                {href === null ? (
                  <span className="font-medium text-fg-strong">{d.number}</span>
                ) : (
                  <Link href={href} className="font-medium text-indigo-700 hover:underline">
                    {d.number}
                  </Link>
                )}
                <p className="text-xs break-words text-fg-muted">
                  {[when(d.occurredAt), d.party, statusWords(d.status)].filter((x) => x !== '').join(' · ')}
                </p>
              </div>
              <p className="flex items-baseline gap-2 text-right">
                <span className="font-semibold tabular-nums">{figure(d.quantity)}</span>
                <span className="min-w-8 text-left text-xs text-fg-muted">{d.unit}</span>
              </p>
            </li>
          );
        })}
      </ul>
      {list.cursor !== null ? (
        <button type="button" className={buttonClass} onClick={list.loadMore} disabled={list.phase === 'more'}>
          {list.phase === 'more' ? 'Loading…' : 'Show older documents'}
        </button>
      ) : null}
    </div>
  );
}
