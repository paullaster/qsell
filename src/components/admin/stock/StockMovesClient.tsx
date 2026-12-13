'use client';

import { use, useId, useState } from 'react';
import { stockMovesAction } from '@/server/domains/stock/moves-actions';
import type { StockMove } from '@/server/domains/stock/moves';
import { DataList } from '@/components/ui/data-list/DataList';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import { usePagedList } from '@/components/ui/usePagedList';
import { buttonClass, fieldClass, LoadFailed, PageHeader } from '@/components/ui/screen-kit';
import { useWhen } from '@/components/business-time';
import { moveWords } from '@/lib/stock-moves';
import type { Choice } from '@/lib/payment-options';

type First = Extract<Awaited<ReturnType<typeof stockMovesAction>>, { ok: true }>;

export function StockMovesClient({
  firstPage,
}: {
  firstPage: ReturnType<typeof stockMovesAction>;
}) {
  const first = use(firstPage);
  return first.ok ? <MovesView first={first} /> : <LoadFailed error={first.error} />;
}

const figure = (n: number): string => n.toLocaleString('en-KE', { maximumFractionDigits: 3 });
const signed = (n: number): string => (n > 0 ? `+${figure(n)}` : figure(n));
const amount = (n: number): string =>
  n.toLocaleString('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const cell = 'border-b border-line px-1.5 py-2 align-top break-words';
const head = 'border-b border-line px-1.5 py-2 text-left align-bottom font-semibold';
const tone = (n: number): string => (n > 0 ? 'text-emerald-700' : 'text-red-700');

function MovesView({ first }: { first: First }) {
  const uid = useId();
  const when = useWhen();
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState<Choice | null>(null);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');

  const list = usePagedList<StockMove, { query: string; kind: string; from: string; to: string }>({
    load: async (filters, cursor) => {
      const res = await stockMovesAction({ ...filters, cursor });
      return res.ok
        ? { ok: true as const, data: { rows: res.data.rows, nextCursor: res.data.nextCursor } }
        : res;
    },
    filters: { query: query.trim(), kind: kind?.id ?? '', from, to },
    initialPage: { ok: true, data: { rows: first.data.rows, nextCursor: first.data.nextCursor } },
  });

  const filtered = query.trim() !== '' || kind !== null || from !== '' || to !== '';

  const dateOf = (iso: string) => {
    const text = when(iso);
    const at = text.lastIndexOf(', ');
    return at < 0 ? { day: text, time: '' } : { day: text.slice(0, at), time: text.slice(at + 2) };
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Stock moves"
        intro="Every change to the stock, newest first: what moved, how much, what was left after it, and the document it came from."
      />

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)_9rem_9rem] xl:items-end">
        <div>
          <label htmlFor={`${uid}-q`} className="mb-1 block text-xs font-semibold text-fg">
            Search
          </label>
          <input
            id={`${uid}-q`}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Item, document or customer"
            className={fieldClass}
            autoComplete="off"
          />
        </div>
        <ChoicePicker
          label="Entry type"
          source="stock-move-kinds"
          choice={kind}
          onChoice={setKind}
          placeholder="All entry types"
          clearable
        />
        <div>
          <label htmlFor={`${uid}-from`} className="mb-1 block text-xs font-semibold text-fg">
            From
          </label>
          <input
            id={`${uid}-from`}
            type="date"
            value={from}
            max={to === '' ? undefined : to}
            onChange={(e) => setFrom(e.target.value)}
            className={fieldClass}
          />
        </div>
        <div>
          <label htmlFor={`${uid}-to`} className="mb-1 block text-xs font-semibold text-fg">
            To
          </label>
          <input
            id={`${uid}-to`}
            type="date"
            value={to}
            min={from === '' ? undefined : from}
            onChange={(e) => setTo(e.target.value)}
            className={fieldClass}
          />
        </div>
      </div>

      {list.phase === 'error' ? (
        <p role="alert" className="text-sm text-red-700">
          {list.error}{' '}
          <button type="button" className={buttonClass} onClick={list.retry}>
            Try again
          </button>
        </p>
      ) : null}
      <DataList
        label="Stock moves"
        rows={list.rows}
        rowKey={(m) => m.id}
        from="2xl"
        loading={list.phase === 'loading'}
        empty={filtered ? 'No stock move matches that.' : 'No stock has moved yet.'}
        onMore={list.cursor === null ? undefined : list.loadMore}
        moreBusy={list.phase === 'more'}
        columns={[
          {
            id: 'date',
            header: 'Posting date',
            width: 'w-[6%]',
            card: 'detail',
            cell: (m) => {
              const d = dateOf(m.postedAt);
              return (
                <>
                  {d.day}
                  {d.time === '' ? null : (
                    <span className="block text-[11px] text-fg-muted">{d.time}</span>
                  )}
                </>
              );
            },
          },
          {
            id: 'doc',
            header: 'Document no.',
            card: 'detail',
            cell: (m) => <span className="font-medium text-fg-strong">{m.documentNo}</span>,
          },
          { id: 'kind', header: 'Entry type', card: 'status', cell: (m) => moveWords(m.entryType) },
          {
            id: 'itemNo',
            header: 'Item no.',
            card: 'subtitle',
            cell: (m) => <span className="font-mono">{m.itemNo}</span>,
          },
          {
            id: 'item',
            header: 'Item',
            card: 'title',
            cell: (m) => (
              <>
                {m.itemName}
                {m.note === '' ? null : (
                  <span className="mt-0.5 block text-[11px] font-normal text-fg-muted">
                    {m.note}
                  </span>
                )}
              </>
            ),
          },
          {
            id: 'qty',
            header: 'Quantity',
            align: 'right',
            card: 'end',
            cell: (m) => (
              <span className={`font-semibold tabular-nums ${tone(m.quantity)}`}>
                {signed(m.quantity)} {m.unit}
              </span>
            ),
          },
          { id: 'unit', header: 'Unit', card: 'hidden', cell: (m) => m.unit },
          {
            id: 'after',
            header: 'Stock after',
            align: 'right',
            card: 'detail',
            cell: (m) => <span className="tabular-nums">{figure(m.stockAfter)}</span>,
          },
          {
            id: 'left',
            header: 'Left to fulfil',
            align: 'right',
            card: 'detail',
            cell: (m) =>
              m.remaining === null ? null : (
                <span className="tabular-nums">{`${figure(m.remaining)} ${m.unit}`.trim()}</span>
              ),
          },
          { id: 'customer', header: 'Customer', card: 'detail', cell: (m) => m.customer },
          { id: 'branch', header: 'Branch', card: 'detail', cell: (m) => m.branch },
          { id: 'location', header: 'Location', card: 'detail', cell: (m) => m.location },
          {
            id: 'price',
            header: 'Unit price',
            align: 'right',
            card: 'detail',
            cell: (m) =>
              m.unitPrice === null ? null : (
                <span className="tabular-nums">{amount(m.unitPrice)}</span>
              ),
          },
          {
            id: 'sales',
            header: 'Sales amount',
            align: 'right',
            card: 'detail',
            cell: (m) =>
              m.salesAmount === null ? null : (
                <span className="tabular-nums">{amount(m.salesAmount)}</span>
              ),
          },
          {
            id: 'vehicle',
            header: 'Vehicle no.',
            card: 'detail',
            cell: (m) =>
              m.vehicleNo === null ? null : <span className="font-mono">{m.vehicleNo}</span>,
          },
          { id: 'project', header: 'Project code', card: 'detail', cell: (m) => m.projectCode },
        ]}
      />
    </div>
  );
}
