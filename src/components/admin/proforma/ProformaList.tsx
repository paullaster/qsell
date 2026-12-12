'use client';

import { useEffect, useRef, useState } from 'react';
import { proformaPageAction } from '@/server/domains/quotes/proforma-actions';
import type { ProformaView } from '@/server/domains/quotes/proforma-service';
import { PROFORMA_STATE_WORDS, type ProformaFilter } from '@/lib/proforma';
import { Chip, buttonClass, fieldClass } from '@/components/ui/screen-kit';
import { SegmentedChoice } from '@/components/ui/SegmentedChoice';
import { useDebouncedValue } from '@/components/ui/useDebouncedValue';
import { usePagedList } from '@/components/ui/usePagedList';
import { useDate } from '@/components/business-time';

const FILTERS: readonly { value: ProformaFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'open', label: 'Awaiting payment' },
  { value: 'order_placed', label: 'Order placed' },
  { value: 'settled', label: 'Settled' },
  { value: 'closed', label: 'Lapsed or withdrawn' },
];

const PAYMENT_WORDS: Record<string, string> = { paid: 'order paid', reconciled: 'order paid', partially_paid: 'order partly paid' };
const paymentWords = (status: string | null): string => {
  const words = status === null ? undefined : PAYMENT_WORDS[status];
  return words === undefined ? '' : ` (${words})`;
};

/**
 * The proforma invoices: which are still waiting for payment, which became an order or a sale, which a tax invoice settled. Opening one
 * shows its lines and what can be done with it; the list itself only reads. `changed` goes up by one whenever something was done to one,
 * so the list reads again.
 */
export function ProformaList({ onOpen, changed }: { onOpen: (row: ProformaView) => void; changed: number }) {
  const date = useDate();
  const [typed, setTyped] = useState('');
  const query = useDebouncedValue(typed, 300);
  const [filter, setFilter] = useState<ProformaFilter>('all');
  const list = usePagedList<ProformaView, { query: string; filter: ProformaFilter }>({
    filters: { query, filter },
    load: (filters, cursor) => proformaPageAction({ query: filters.query, filter: filters.filter, cursor }),
  });
  const seen = useRef(changed);
  useEffect(() => {
    if (seen.current === changed) return;
    seen.current = changed;
    list.reload();
  }, [changed, list]);
  return (
    <section className="space-y-4" aria-label="Proforma invoices" data-testid="proforma-list">
      <div className="grid gap-3 lg:grid-cols-[1fr_auto] lg:items-end">
        <div>
          <label htmlFor="proforma-search" className="mb-1 block text-sm font-medium text-fg-muted">Find a proforma invoice</label>
          <input id="proforma-search" type="search" className={fieldClass} placeholder="Proforma number, quote number or customer" value={typed} onChange={(e) => setTyped(e.target.value)} maxLength={100} />
        </div>
        <SegmentedChoice label="Where it stands" value={filter} options={FILTERS} onChange={setFilter} />
      </div>
      {list.phase === 'error' ? <p role="alert" className="text-sm text-red-700">{list.error} <button type="button" className={buttonClass} onClick={list.retry}>Try again</button></p> : null}
      {list.phase === 'loading' ? <p role="status" className="text-sm text-fg-muted">Loading proforma invoices…</p> : null}
      {list.phase !== 'loading' && list.phase !== 'error' && list.rows.length === 0 ? (
        <p className="rounded-xl border border-line bg-surface-raised p-8 text-center text-sm text-fg-muted" data-testid="proforma-empty">
          {query === '' && filter === 'all' ? 'No proforma invoices yet. Choose New proforma invoice to raise the first.' : 'No proforma invoices match.'}
        </p>
      ) : null}
      <ul className="space-y-2" aria-label="Proforma invoices">
        {list.rows.map((row) => {
          const words = PROFORMA_STATE_WORDS[row.state];
          return (
            <li key={row.id} className="space-y-1 rounded-xl border border-line bg-surface-raised p-4" data-testid="proforma-row">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-semibold break-words text-fg-strong">{row.proformaNumber}</p>
                  <p className="text-sm break-words text-fg-muted">
                    {[row.customerName, row.independent ? '' : `from quotation ${row.quoteNumber}`, date(row.createdAt), row.emailedAt === null ? '' : 'emailed'].filter((part) => part !== '').join(' · ')}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-sm font-semibold text-fg-strong">{row.currency} {row.total.toLocaleString()}</span>
                  <Chip tone={words.tone}>{words.label}</Chip>
                  <button type="button" className={buttonClass} aria-label={`Open proforma invoice ${row.proformaNumber}`} onClick={() => onOpen(row)}>Open</button>
                </div>
              </div>
              {row.state === 'open' && row.validUntil !== null ? <p className="text-sm text-fg-muted">Stands until {date(row.validUntil)}.</p> : null}
              {row.orderNumber === null ? null : (
                <p className="text-sm text-fg-muted" data-testid="proforma-settlement">
                  Became order {row.orderNumber}
                  {paymentWords(row.orderPayment)}
                  {row.settledBy === null ? '.' : `, settled by tax invoice ${row.settledBy}.`}
                </p>
              )}
            </li>
          );
        })}
      </ul>
      {list.cursor === null ? null : <button type="button" className={buttonClass} disabled={list.phase === 'more'} onClick={list.loadMore}>{list.phase === 'more' ? 'Loading…' : 'Show more'}</button>}
    </section>
  );
}
