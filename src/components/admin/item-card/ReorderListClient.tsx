'use client';

import Link from 'next/link';
import { use } from 'react';
import { needsReorderingAction } from '@/server/domains/item-card/actions';
import type { ReorderLine } from '@/lib/replenishment';
import { figure } from '@/lib/item-card';
import { usePagedList } from '@/components/ui/usePagedList';
import { buttonClass, LoadFailed, PageHeader } from '@/components/ui/screen-kit';

type First = Awaited<ReturnType<typeof needsReorderingAction>>;

export function ReorderListClient({ firstPage }: { firstPage: Promise<First> }) {
  const first = use(firstPage);
  return first.ok ? <ReorderList first={first.data} /> : <LoadFailed error={first.error} />;
}

const keyOf = (l: ReorderLine): string => `${l.productId}:${l.locationId ?? 'all'}`;

function ReorderList({ first }: { first: { lines: ReorderLine[]; nextCursor: string | null } }) {
  const list = usePagedList<ReorderLine, Record<string, never>>({
    load: async (_filters, cursor) => {
      const res = await needsReorderingAction(cursor);
      return res.ok ? { ok: true as const, data: { rows: res.data.lines, nextCursor: res.data.nextCursor } } : res;
    },
    filters: {},
    initialPage: { ok: true, data: { rows: first.lines, nextCursor: first.nextCursor } },
  });
  const vendorWords = (l: ReorderLine): string =>
    l.vendorName === null ? 'No vendor set' : `${l.vendorName}${l.vendorItemCode === null ? '' : ` · ${l.vendorItemCode}`}`;

  return (
    <div className="max-w-6xl space-y-5">
      <PageHeader
        title="Items to reorder"
        intro="Items whose available stock plus what is already on order has fallen to the reorder point. Set the points on each item card."
      />
      {list.phase === 'error' ? (
        <p role="alert" className="text-sm text-red-700">
          {list.error}{' '}
          <button type="button" className={buttonClass} onClick={list.retry}>
            Try again
          </button>
        </p>
      ) : null}
      <div className="hidden md:block">
        <table className="w-full table-fixed border-separate border-spacing-0 text-sm" aria-label="Items to reorder">
          <thead>
            <tr className="text-left text-xs text-fg-muted">
              <th scope="col" className="w-[30%] border-b border-line p-2">Item</th>
              <th scope="col" className="border-b border-line p-2 text-right">Available</th>
              <th scope="col" className="border-b border-line p-2 text-right">On order</th>
              <th scope="col" className="border-b border-line p-2 text-right">Reorder point</th>
              <th scope="col" className="border-b border-line p-2 text-right">Order</th>
              <th scope="col" className="w-[24%] border-b border-line p-2">Vendor</th>
            </tr>
          </thead>
          <tbody>
            {list.rows.map((l) => (
              <tr key={keyOf(l)} data-reorder={l.productId}>
                <th scope="row" className="border-b border-line p-2 text-left font-medium break-words text-fg-strong">
                  <Link href={`/admin/products/${l.productId}/card`} className="underline-offset-2 hover:underline">
                    {l.name}
                  </Link>
                  <span className="block text-[11px] font-normal text-fg-muted">{l.locationName === null ? l.sku : `${l.sku} · at ${l.locationName}`}</span>
                </th>
                <td className="border-b border-line p-2 text-right tabular-nums">{figure(l.available)}</td>
                <td className="border-b border-line p-2 text-right tabular-nums">{figure(l.onOrder)}</td>
                <td className="border-b border-line p-2 text-right tabular-nums">{figure(l.reorderPoint)}</td>
                <td className="border-b border-line p-2 text-right font-semibold tabular-nums">{figure(l.suggested)}</td>
                <td className="border-b border-line p-2 break-words">
                  {vendorWords(l)}
                  {l.leadTimeDays === null ? null : <span className="block text-[11px] text-fg-muted">{String(l.leadTimeDays)} days to arrive</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="space-y-2 md:hidden" aria-label="Items to reorder">
        {list.rows.map((l) => (
          <li key={keyOf(l)} className="rounded-xl border border-line bg-surface-raised p-3" data-reorder={l.productId}>
            <Link href={`/admin/products/${l.productId}/card`} className="text-sm font-bold break-words text-fg-strong">
              {l.name}
            </Link>
            <p className="text-[11px] text-fg-muted">{l.locationName === null ? l.sku : `${l.sku} · at ${l.locationName}`}</p>
            <p className="mt-2 text-sm text-fg">
              Order <span className="font-semibold tabular-nums">{figure(l.suggested)}</span>
              <span className="text-fg-muted">
                {' '}
                ({figure(l.available)} available, {figure(l.onOrder)} on order, point {figure(l.reorderPoint)})
              </span>
            </p>
            <p className="text-xs text-fg-muted">{vendorWords(l)}</p>
          </li>
        ))}
      </ul>
      {list.phase === 'idle' && list.rows.length === 0 ? (
        <p className="rounded-xl border border-dashed border-line p-6 text-center text-sm text-fg-muted">
          {list.cursor === null ? 'Nothing needs ordering.' : 'Nothing needs ordering so far.'}
        </p>
      ) : null}
      {list.cursor === null ? null : (
        <button type="button" className={buttonClass} onClick={list.loadMore} disabled={list.phase === 'more'}>
          {list.phase === 'more' ? 'Loading…' : 'Look further'}
        </button>
      )}
    </div>
  );
}
