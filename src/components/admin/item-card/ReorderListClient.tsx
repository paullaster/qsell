'use client';

import Link from 'next/link';
import { use, useState } from 'react';
import { makeReorderDraftsAction, needsReorderingAction } from '@/server/domains/item-card/actions';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import type { Choice } from '@/lib/payment-options';
import type { DraftsResult, ReorderLine } from '@/lib/replenishment';
import { figure } from '@/lib/item-card';
import { usePagedList } from '@/components/ui/usePagedList';
import { attempt, buttonClass, LoadFailed, Message, PageHeader, primaryClass, type Notice } from '@/components/ui/screen-kit';

type First = Awaited<ReturnType<typeof needsReorderingAction>>;

export function ReorderListClient({ firstPage, access }: { firstPage: Promise<First>; access: Promise<{ makeOrders: boolean }> }) {
  const first = use(firstPage);
  const may = use(access);
  return first.ok ? <ReorderList first={first.data} canMakeOrders={may.makeOrders} /> : <LoadFailed error={first.error} />;
}

const keyOf = (l: ReorderLine): string => `${l.productId}:${l.locationId ?? 'all'}`;

function ReorderList({ first, canMakeOrders }: { first: { lines: ReorderLine[]; nextCursor: string | null }; canMakeOrders: boolean }) {
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [category, setCategory] = useState<Choice | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const [result, setResult] = useState<DraftsResult | null>(null);
  const list = usePagedList<ReorderLine, Record<string, never>>({
    load: async (_filters, cursor) => {
      const res = await needsReorderingAction(cursor);
      return res.ok ? { ok: true as const, data: { rows: res.data.lines, nextCursor: res.data.nextCursor } } : res;
    },
    filters: {},
    initialPage: { ok: true, data: { rows: first.lines, nextCursor: first.nextCursor } },
  });
  const orderable = list.rows.filter((l) => l.vendorId !== null);
  const toggle = (id: string) =>
    setChosen((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const make = async () => {
    setBusy(true);
    setNotice(null);
    const res = await attempt(makeReorderDraftsAction([...chosen], category?.id ?? ''));
    setBusy(false);
    if (res.ok) {
      setResult(res.data);
      setChosen(new Set());
    } else {
      setNotice({ kind: 'error', text: res.error });
    }
  };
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
      {canMakeOrders && orderable.length > 0 ? (
        <section className="space-y-3 rounded-xl border border-line bg-surface-raised p-3 sm:p-4" aria-label="Make draft orders">
          <p className="text-sm text-fg">
            Tick the items to order. One draft order is made for each preferred vendor, at the vendor&rsquo;s last cost, and waits for you to look it over and send it for approval.
          </p>
          <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-[minmax(0,20rem)_auto]">
            <ChoicePicker label="Category of the orders" source="procurement-categories" choice={category} onChoice={setCategory} placeholder="Choose the category…" clearable={false} />
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className={buttonClass}
                onClick={() => setChosen(chosen.size === new Set(orderable.map((l) => l.productId)).size ? new Set() : new Set(orderable.map((l) => l.productId)))}
              >
                {chosen.size === new Set(orderable.map((l) => l.productId)).size ? 'Clear ticks' : 'Tick all'}
              </button>
              <button type="button" className={primaryClass} disabled={busy || chosen.size === 0 || category === null} onClick={() => void make()}>
                {busy ? 'Making…' : `Make draft orders (${String(chosen.size)})`}
              </button>
            </div>
          </div>
          <Message notice={notice} />
        </section>
      ) : null}
      {result === null ? null : (
        <section className="space-y-2 rounded-xl border border-line bg-surface-raised p-3 sm:p-4" aria-label="Draft orders made" data-drafts>
          {result.made.length === 0 ? <p className="text-sm text-fg">No order was made.</p> : null}
          <ul className="space-y-1 text-sm">
            {result.made.map((m) => (
              <li key={m.poId}>
                <Link href={`/admin/vendors/orders/${m.poId}`} className="font-medium text-indigo-700 hover:underline">
                  Draft order to {m.vendorName}
                </Link>{' '}
                <span className="text-fg-muted">({String(m.lines)} {m.lines === 1 ? 'line' : 'lines'})</span>
              </li>
            ))}
          </ul>
          {result.left.length === 0 ? null : (
            <div>
              <p className="text-xs font-semibold text-fg">Left out</p>
              <ul className="text-xs text-fg-muted">
                {result.left.map((l) => (
                  <li key={l.name}>
                    {l.name}: {l.reason}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}
      <div className="hidden md:block">
        <table className="w-full table-fixed border-separate border-spacing-0 text-sm" aria-label="Items to reorder">
          <thead>
            <tr className="text-left text-xs text-fg-muted">
              {canMakeOrders ? <th scope="col" className="w-10 border-b border-line p-2"><span className="sr-only">Order</span></th> : null}
              <th scope="col" className="w-[30%] border-b border-line p-2">Item</th>
              <th scope="col" className="border-b border-line p-2 text-right">Available</th>
              <th scope="col" className="border-b border-line p-2 text-right">On order</th>
              <th scope="col" className="border-b border-line p-2 text-right">Reorder point</th>
              <th scope="col" className="border-b border-line p-2 text-right">Order</th>
              <th scope="col" className="border-b border-line p-2">Unit</th>
              <th scope="col" className="w-[24%] border-b border-line p-2">Vendor</th>
            </tr>
          </thead>
          <tbody>
            {list.rows.map((l) => (
              <tr key={keyOf(l)} data-reorder={l.productId}>
                {canMakeOrders ? (
                  <td className="border-b border-line p-2">
                    {l.vendorId === null ? null : (
                      <input type="checkbox" className="h-5 w-5" checked={chosen.has(l.productId)} onChange={() => toggle(l.productId)} aria-label={`Order ${l.name}`} />
                    )}
                  </td>
                ) : null}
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
                <td className="border-b border-line p-2">{l.unit}</td>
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
            <div className="flex items-start gap-3">
              {canMakeOrders && l.vendorId !== null ? (
                <input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0" checked={chosen.has(l.productId)} onChange={() => toggle(l.productId)} aria-label={`Order ${l.name}`} />
              ) : null}
              <Link href={`/admin/products/${l.productId}/card`} className="text-sm font-bold break-words text-fg-strong">
                {l.name}
              </Link>
            </div>
            <p className="text-[11px] text-fg-muted">{l.locationName === null ? l.sku : `${l.sku} · at ${l.locationName}`}</p>
            <p className="mt-2 text-sm text-fg">
              Order <span className="font-semibold tabular-nums">{figure(l.suggested)}</span> <span className="font-semibold">{l.unit}</span>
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
