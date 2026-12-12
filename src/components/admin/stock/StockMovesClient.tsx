'use client';

import { use, useId, useState } from 'react';
import { stockMovesAction } from '@/server/domains/stock/moves-actions';
import type { StockMove } from '@/server/domains/stock/moves';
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
      {list.phase === 'loading' ? (
        <p role="status" className="text-sm text-fg-muted">
          Loading…
        </p>
      ) : null}

      <div className="hidden 2xl:block">
        <table
          className="w-full table-fixed border-separate border-spacing-0 text-xs"
          aria-label="Stock moves"
        >
          <thead className="text-fg-muted">
            <tr>
              <th scope="col" className={`${head} w-[6%]`}>
                Posting date
              </th>
              <th scope="col" className={`${head} w-[7.5%]`}>
                Document no.
              </th>
              <th scope="col" className={`${head} w-[6.5%]`}>
                Entry type
              </th>
              <th scope="col" className={`${head} w-[6%]`}>
                Item no.
              </th>
              <th scope="col" className={`${head} w-[10.5%]`}>
                Item
              </th>
              <th scope="col" className={`${head} w-[5.5%] text-right`}>
                Quantity
              </th>
              <th scope="col" className={`${head} w-[3.5%]`}>
                Unit
              </th>
              <th scope="col" className={`${head} w-[5%] text-right`}>
                Stock after
              </th>
              <th scope="col" className={`${head} w-[5%] text-right`}>
                Left to fulfil
              </th>
              <th scope="col" className={`${head} w-[7%]`}>
                Customer
              </th>
              <th scope="col" className={`${head} w-[6%]`}>
                Branch
              </th>
              <th scope="col" className={`${head} w-[6%]`}>
                Location
              </th>
              <th scope="col" className={`${head} w-[5.5%] text-right`}>
                Unit price
              </th>
              <th scope="col" className={`${head} w-[6.5%] text-right`}>
                Sales amount
              </th>
              <th scope="col" className={`${head} w-[6%]`}>
                Vehicle no.
              </th>
              <th scope="col" className={`${head} w-[7.5%]`}>
                Project code
              </th>
            </tr>
          </thead>
          <tbody>
            {list.rows.map((m) => {
              const d = dateOf(m.postedAt);
              return (
                <tr key={m.id} data-move={m.id} className="hover:bg-hover">
                  <td className={cell}>
                    {d.day}
                    <span className="block text-[11px] text-fg-muted">{d.time}</span>
                  </td>
                  <td className={`${cell} font-medium text-fg-strong`}>{m.documentNo}</td>
                  <td className={cell}>{moveWords(m.entryType)}</td>
                  <td className={`${cell} font-mono`}>{m.itemNo}</td>
                  <td className={cell}>
                    {m.itemName}
                    {m.note === '' ? null : (
                      <span className="mt-0.5 block text-[11px] text-fg-muted">{m.note}</span>
                    )}
                  </td>
                  <td
                    className={`${cell} text-right font-semibold tabular-nums ${tone(m.quantity)}`}
                  >
                    {signed(m.quantity)}
                  </td>
                  <td className={cell}>{m.unit}</td>
                  <td className={`${cell} text-right tabular-nums`}>{figure(m.stockAfter)}</td>
                  <td className={`${cell} text-right tabular-nums`}>
                    {m.remaining === null ? '' : figure(m.remaining)}
                  </td>
                  <td className={cell}>{m.customer ?? ''}</td>
                  <td className={cell}>{m.branch ?? ''}</td>
                  <td className={cell}>{m.location ?? ''}</td>
                  <td className={`${cell} text-right tabular-nums`}>
                    {m.unitPrice === null ? '' : amount(m.unitPrice)}
                  </td>
                  <td className={`${cell} text-right tabular-nums`}>
                    {m.salesAmount === null ? '' : amount(m.salesAmount)}
                  </td>
                  <td className={`${cell} font-mono`}>{m.vehicleNo ?? ''}</td>
                  <td className={cell}>{m.projectCode ?? ''}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <ul className="space-y-2 2xl:hidden" aria-label="Stock moves">
        {list.rows.map((m) => {
          const d = dateOf(m.postedAt);
          const facts: [string, string][] = [
            ['Posting date', `${d.day}${d.time === '' ? '' : `, ${d.time}`}`],
            ['Document no.', m.documentNo],
            ['Customer', m.customer ?? ''],
            ['Branch', m.branch ?? ''],
            ['Location', m.location ?? ''],
            [
              'Left to fulfil',
              m.remaining === null ? '' : `${figure(m.remaining)} ${m.unit}`.trim(),
            ],
            ['Unit price', m.unitPrice === null ? '' : amount(m.unitPrice)],
            ['Sales amount', m.salesAmount === null ? '' : amount(m.salesAmount)],
            ['Vehicle no.', m.vehicleNo ?? ''],
            ['Project code', m.projectCode ?? ''],
          ];
          return (
            <li
              key={m.id}
              data-move={m.id}
              className="rounded-xl border border-line bg-surface-raised p-3 text-sm"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-bold break-words text-fg-strong">{m.itemName}</p>
                  <p className="text-xs text-fg-muted">
                    {[m.itemNo, moveWords(m.entryType)].filter((x) => x !== '').join(' · ')}
                  </p>
                </div>
                <p className={`shrink-0 text-right font-bold tabular-nums ${tone(m.quantity)}`}>
                  {signed(m.quantity)} {m.unit}
                  <span className="block text-xs font-normal text-fg-muted">
                    Stock after {figure(m.stockAfter)}
                  </span>
                </p>
              </div>
              <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-2 text-xs sm:grid-cols-3 lg:grid-cols-5">
                {facts
                  .filter(([, v]) => v !== '')
                  .map(([k, v]) => (
                    <div key={k}>
                      <dt className="text-fg-muted">{k}</dt>
                      <dd className="font-medium break-words text-fg-strong">{v}</dd>
                    </div>
                  ))}
              </dl>
            </li>
          );
        })}
      </ul>

      {list.phase === 'idle' && list.rows.length === 0 ? (
        <p className="rounded-xl border border-dashed border-line p-6 text-center text-sm text-fg-muted">
          {filtered ? 'No stock move matches that.' : 'No stock has moved yet.'}
        </p>
      ) : null}
      {list.cursor === null ? null : (
        <button
          type="button"
          className={buttonClass}
          onClick={list.loadMore}
          disabled={list.phase === 'more'}
        >
          {list.phase === 'more' ? 'Loading…' : 'Show more'}
        </button>
      )}
    </div>
  );
}
