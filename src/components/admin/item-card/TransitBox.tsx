'use client';

import { use, useState } from 'react';
import { figure, type ItemHeader, type TransitSummary, type TransitTransferRow } from '@/lib/item-card';
import { itemTransfersAction } from '@/server/domains/item-card/actions';
import { TRANSFER_STATE_WORDS, isTransferState } from '@/lib/stock-documents';
import { usePagedList } from '@/components/ui/usePagedList';
import { DataList } from '@/components/ui/data-list/DataList';
import { SegmentedChoice } from '@/components/ui/SegmentedChoice';
import { Chip, LoadFailed, buttonClass } from '@/components/ui/screen-kit';
import { useDate } from '@/components/business-time';
import type { Answer } from './boxes';

const DAY = 86_400_000;

/** Whole days from a date to today, both read as calendar dates, so no clock is read here. */
const daysSince = (sent: string, today: string): number => Math.max(0, Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${sent.slice(0, 10)}T00:00:00Z`)) / DAY));
const ageWords = (days: number): string => {
  if (days === 0) return 'today';
  return days === 1 ? '1 day ago' : `${String(days)} days ago`;
};

/**
 * What is on its way for the item. Stock sent on a transfer is owned but at no place, so it is not a row among the places: it is one line
 * here, with the transfers behind it a page at a time, newest first, each opening its transfer. The same list shows every transfer that
 * ever carried the item, so a finished one is as easy to find as one still on its way.
 */
export function TransitBox({ productId, transit, header, today }: { productId: string; transit: Answer<TransitSummary>; header: Answer<ItemHeader>; today: string }) {
  const summary = use(transit);
  const head = use(header);
  const date = useDate();
  const [scope, setScope] = useState<'open' | 'all'>('open');
  const list = usePagedList<TransitTransferRow, { productId: string; scope: 'open' | 'all' }>({
    load: async (filters, cursor) => await itemTransfersAction(filters.productId, filters.scope, cursor ?? undefined),
    filters: { productId, scope },
  });
  if (!summary.ok) return <LoadFailed error={summary.error} />;
  const t = summary.data;
  const owned = head.ok ? head.data.onHand + t.onItsWay : null;
  const unit = t.unit === '' ? '' : ` ${t.unit}`;

  return (
    <div className="space-y-3" data-box-body="transit">
      <p className="text-sm text-fg" aria-live="polite">
        {t.onItsWay === 0 ? (
          'Nothing of this item is on its way.'
        ) : (
          <>
            <span className="text-lg font-bold tabular-nums text-fg-strong">{figure(t.onItsWay)}</span>
            {unit} on its way, in {t.open.toLocaleString('en-KE')} {t.open === 1 ? 'transfer' : 'transfers'}.
          </>
        )}
      </p>
      {head.ok && owned !== null ? (
        <p className="rounded-lg bg-surface-sunken px-3 py-2 text-xs text-fg-muted" data-total="owned">
          At the places {figure(head.data.onHand)} + on its way {figure(t.onItsWay)} = <span className="font-semibold text-fg-strong">{figure(owned)}{unit} owned</span>. {figure(head.data.reserved)} is promised to customers, and {figure(head.data.available)} can be sold now.
        </p>
      ) : null}
      {t.open + t.finished === 0 ? null : (
        <SegmentedChoice
          label="Show"
          hideLabel
          value={scope}
          options={[
            { value: 'open', label: `On its way (${t.open.toLocaleString('en-KE')})` },
            { value: 'all', label: `Every transfer (${(t.open + t.finished).toLocaleString('en-KE')})` },
          ]}
          onChange={setScope}
        />
      )}
      {list.phase === 'error' ? (
        <p role="alert" className="text-sm text-red-700">
          {list.error}{' '}
          <button type="button" className={buttonClass} onClick={list.retry}>
            Try again
          </button>
        </p>
      ) : null}
      {t.open + t.finished === 0 ? null : (
        <DataList
          label="Transfers that carried this item"
          rows={list.rows}
          rowKey={(r) => r.transferId}
          href={(r) => `/admin/inventory/transfers/${r.transferId}`}
          loading={list.phase === 'loading'}
          empty={scope === 'open' ? 'None of it is on its way.' : 'No transfer has carried this item.'}
          onMore={list.cursor === null ? undefined : list.loadMore}
          moreBusy={list.phase === 'more'}
          columns={[
            { id: 'number', header: 'Transfer', card: 'title', cell: (r) => r.number },
            {
              id: 'state',
              header: 'Status',
              card: 'status',
              cell: (r) => {
                const words = isTransferState(r.state) ? TRANSFER_STATE_WORDS[r.state] : { label: r.state, tone: 'gray' as const };
                return <Chip tone={words.tone}>{words.label}</Chip>;
              },
            },
            { id: 'route', header: 'From to', width: 'w-[18%]', card: 'subtitle', cell: (r) => `${r.fromCode} → ${r.toCode}` },
            { id: 'sent', header: 'Sent on', width: 'w-[16%]', card: 'detail', cell: (r) => `${date(r.sentAt)} (${ageWords(daysSince(r.sentAt, today))})` },
            { id: 'qty', header: 'Sent', width: 'w-[8%]', align: 'right', card: 'detail', cell: (r) => figure(r.sent) },
            { id: 'got', header: 'Received', width: 'w-[8%]', align: 'right', card: 'detail', cell: (r) => (r.received === 0 ? '' : figure(r.received)) },
            { id: 'gone', header: 'Lost or sent back', width: 'w-[10%]', align: 'right', card: 'detail', cell: (r) => (r.lost + r.sentBack === 0 ? '' : figure(r.lost + r.sentBack)) },
            { id: 'way', header: 'On its way', width: 'w-[9%]', align: 'right', card: 'end', cell: (r) => <span className="font-semibold tabular-nums">{r.onItsWay === 0 ? '' : figure(r.onItsWay)}</span> },
            { id: 'unit', header: 'Unit', width: 'w-[6%]', card: 'detail', cell: (r) => r.unit },
          ]}
        />
      )}
    </div>
  );
}
