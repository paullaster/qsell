'use client';

import { LiveRegion } from '@/components/feedback/LiveRegion';
import { Tell } from '@/components/feedback/Tell';
import Link from 'next/link';
import { use, useId, useState } from 'react';
import { openOrdersForReceivingAction } from '@/server/domains/vendors/rgn-actions';
import { usePagedList } from '@/components/ui/usePagedList';
import { buttonClass, Chip, fieldClass, LoadFailed, PageHeader, primaryClass } from '@/components/ui/screen-kit';
import { useDate } from '@/components/business-time';

type FirstPage = Extract<Awaited<ReturnType<typeof openOrdersForReceivingAction>>, { ok: true }>;
type Row = FirstPage['data']['rows'][number];

const STATUS_WORDS: Record<string, string> = { sent: 'Sent to the vendor', confirmed: 'Confirmed by the vendor', partially_received: 'Partly received' };

/**
 * Where a delivery starts: the orders that still expect goods, soonest due first, so the person at the dock finds the one the
 * delivery note names. Coming from an item narrows the list to the orders that still expect that item.
 */
export function ReceiveStartClient({ firstPage, itemId, group }: { firstPage: ReturnType<typeof openOrdersForReceivingAction>; itemId: string; group: string }) {
  const first = use(firstPage);
  return first.ok ? <StartView first={first} itemId={itemId} group={group} /> : <LoadFailed error={first.error} />;
}

function StartView({ first, itemId, group }: { first: FirstPage; itemId: string; group: string }) {
  const uid = useId();
  const date = useDate();
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState<{ id: string; vendorId: string }[]>([]);
  const toggle = (o: { id: string; vendorId: string }) => setPicked((all) => (all.some((x) => x.id === o.id) ? all.filter((x) => x.id !== o.id) : [...all, { id: o.id, vendorId: o.vendorId }]));
  const list = usePagedList<Row, { query: string }>({
    load: (filters, cursor) => openOrdersForReceivingAction({ query: filters.query, itemId, group, cursor }),
    filters: { query: query.trim() },
    initialPage: first,
  });
  const itemName = first.data.itemName;
  const nothingWaiting = itemName === null ? 'No order is waiting for goods.' : `No order still expects ${itemName}.`;
  const introWords = describeStart(first.data.from, itemName);
  const emptyWords = query.trim() === '' ? nothingWaiting : 'No order matches that.';

  return (
    <div className="w-full space-y-5">
      <PageHeader
        title="Receive goods"
        intro={introWords}
        actions={
          <span className="flex flex-wrap gap-2">
            <Link href="/admin/vendors/receipts/registers" className={buttonClass}>Stamps and containers</Link>
            <Link href="/admin/vendors/receipts/performance" className={buttonClass}>How vendors delivered</Link>
            {first.data.noOrder ? <Link href="/admin/vendors/receipts/no-order" className={buttonClass}>Goods with no order</Link> : null}
            <Link href="/admin/vendors/receipts" className={buttonClass}>
              Received goods notes
            </Link>
          </span>
        }
      />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,22rem)_auto] sm:items-end">
        <div>
          <label htmlFor={`${uid}-search`} className="sr-only">
            Search orders
          </label>
          <input id={`${uid}-search`} type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search by order number or vendor" className={fieldClass} autoComplete="off" />
        </div>
        {itemName === null ? null : (
          <p className="flex items-center gap-2 text-sm text-fg">
            <Chip tone="sky">{itemName}</Chip>
            <Link href="/admin/vendors/receipts/new" className="font-semibold text-indigo-700 hover:underline dark:text-indigo-300">
              Show every order
            </Link>
          </p>
        )}
      </div>

      {picked.length >= 2 ? (
        <LiveRegion as="div" className="sticky bottom-3 z-10 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-surface-raised p-3 shadow-lg" kind="status">
          <span className="text-sm text-fg">{picked.length} orders of one vendor chosen</span>
          <Link href={`/admin/vendors/receipts/new?pos=${picked.map((x) => x.id).join(',')}`} className={primaryClass}>Receive them together</Link>
        </LiveRegion>
      ) : null}
      {list.phase === 'error' ? (
        <Tell kind="error" title={list.error} actions={[{ label: 'Try again', onSelect: list.retry }]} />
      ) : null}
      {list.phase === 'loading' ? (
        <p className="text-sm text-fg-muted" aria-busy="true">
          Loading…
        </p>
      ) : null}

      <ul className="space-y-2" aria-label="Orders waiting for goods">
        {list.rows.map((o) => (
          <li key={o.id} className="rounded-xl border border-line bg-surface-raised p-3 sm:p-4" data-order={o.number ?? ''}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-bold break-words text-fg-strong">
                  <span className="font-mono">{o.number}</span> · {o.vendorName}
                </p>
                <p className="mt-1 text-xs text-fg-muted">
                  {STATUS_WORDS[o.status] ?? o.status} · {o.dueDate === null ? 'No date promised' : `Due ${date(o.dueDate)}`}
                  {o.overdueDays === null ? '' : `, ${String(o.overdueDays)} ${o.overdueDays === 1 ? 'day' : 'days'} late`} ·{' '}
                  {o.itemToCome !== null && itemName !== null ? `${o.itemToCome} of ${itemName} still to come` : `${String(o.openLines)} ${o.openLines === 1 ? 'line' : 'lines'}, ${o.toCome} still to come`}
                </p>
              </div>
              <div className="flex items-center gap-2">
                {first.data.may && group === '' ? (
                  <label className="flex min-h-10 items-center gap-2 text-xs text-fg-muted">
                    <input type="checkbox" checked={picked.some((x) => x.id === o.id)} disabled={picked.length > 0 && picked[0]?.vendorId !== o.vendorId} onChange={() => toggle(o)} aria-label={`Receive order ${o.number ?? ''} together with others`} />
                    Together
                  </label>
                ) : null}
                {o.overdueDays === null ? null : <Chip tone="amber">Late</Chip>}
                {o.onTheWay.length === 0 ? null : <Chip tone="sky">On the way: {o.onTheWay.map((a) => a.deliveryNoteNo).join(', ')}</Chip>}
                {/* A plain link: the dialog route beside this page would catch a soft move to the same page with another query. */}
                {first.data.may ? (
                  <a href={`/admin/vendors/receipts/new?po=${o.id}${group === '' ? '' : `&group=${group}`}`} className={primaryClass} aria-label={`Receive goods on order ${o.number ?? ''}`}>
                    Receive
                  </a>
                ) : null}
              </div>
            </div>
          </li>
        ))}
      </ul>

      {list.phase === 'idle' && list.rows.length === 0 ? (
        <div className="rounded-xl border border-dashed border-line p-6 text-center text-sm text-fg-muted">
          <p>{emptyWords}</p>
          <p className="mt-2">
            <Link href="/admin/vendors/orders" className="font-semibold text-indigo-700 hover:underline dark:text-indigo-300">
              Open the purchase orders
            </Link>
          </p>
        </div>
      ) : null}
      {list.cursor === null ? null : (
        <button type="button" className={buttonClass} onClick={list.loadMore} disabled={list.phase === 'more'}>
          {list.phase === 'more' ? 'Loading…' : 'Show more'}
        </button>
      )}
    </div>
  );
}

function describeStart(from: { vendorName: string; deliveryNoteNo: string } | null, itemName: string | null): string {
  if (from !== null) return `Another order on the delivery of ${from.vendorName} with delivery note ${from.deliveryNoteNo}. Choose the order the rest of it is for.`;
  if (itemName === null) return 'Choose the order the delivery is for. The delivery note names it.';
  return `Orders that still expect ${itemName}. Choose the one the delivery note names.`;
}
