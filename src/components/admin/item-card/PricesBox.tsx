'use client';

import Link from 'next/link';
import { use } from 'react';
import { marginOn, placeWords, type ItemPrices } from '@/lib/item-prices';
import { useDate } from '@/components/business-time';
import { Chip, LoadFailed, money } from '@/components/ui/screen-kit';
import type { Answer } from './boxes';

const percent = (value: number | null): string => (value === null ? '' : `${String(value)}%`);

/**
 * The figures people look for first: what the item sells for, the price the pricing engine starts from and what it costs, then the
 * prices that hold only at certain branches or on certain routes. Cost and margin are there only when the server sent a cost.
 */
export function PricesBox({ answer }: { answer: Answer<ItemPrices> }) {
  const date = useDate();
  const result = use(answer);
  if (!result.ok) return <LoadFailed error={result.error} />;
  const p = result.data;
  const per = p.unitCode === null ? '' : ` per ${p.unitCode}`;
  const sellingMargin = marginOn(p.selling, p.cost, p.taxRate, p.taxInclusive);
  const standardMargin = marginOn(p.standard, p.cost, p.taxRate, p.taxInclusive);
  const standardMarginWords = standardMargin === null ? null : `Margin ${percent(standardMargin)}`;
  const standardNote = p.ownStandard ? standardMarginWords : 'Follows the selling price';
  return (
    <div className="space-y-4">
      <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3" aria-label="Prices of this item">
        <Figure
          label="Selling price"
          value={p.selling}
          note={sellingMargin === null ? null : `Margin ${percent(sellingMargin)}`}
          per={per}
        />
        <Figure
          label="Standard price"
          value={p.standard}
          note={standardNote}
          per={per}
        />
        {p.cost === null ? null : (
          <Figure label="Cost price" value={p.cost} note="Average, whole company" per={per} />
        )}
      </dl>
      <p className="text-xs text-fg-muted">
        {p.taxInclusive ? 'Prices include' : 'Prices leave out'} tax
        {p.taxRate > 0 ? ` at ${String(p.taxRate)}%` : ''}.
        {p.compareAt === null
          ? ''
          : ` The shop shows ${money(String(p.compareAt))} crossed out beside the price.`}
      </p>
      <div>
        <h4 className="text-xs font-semibold text-fg">Prices at particular branches and routes</h4>
        {p.places.length === 0 ? (
          <p className="mt-1 text-sm text-fg-muted">
            No branch or route has a price of its own for this item.
          </p>
        ) : (
          <ul className="mt-1 divide-y divide-line" aria-label="Branch and route prices">
            {p.places.map((l) => {
              const margin = marginOn(l.price, p.cost, p.taxRate, l.taxInclusive);
              return (
                <li
                  key={l.listId}
                  className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2 text-sm"
                  data-place-price={l.listCode}
                >
                  <div className="min-w-0">
                    <p className="font-medium text-fg-strong">{placeWords(l)}</p>
                    <p className="text-xs text-fg-muted">
                      <Link
                        href={`/admin/pricing/lists/${l.listId}`}
                        className="text-indigo-700 hover:underline dark:text-indigo-300"
                      >
                        {l.listName}
                      </Link>
                      <span className="ml-2 font-mono text-[11px]">{l.listCode}</span>
                      {l.otherLimits.length === 0 ? '' : ` · ${l.otherLimits.join(' · ')}`}
                      {l.hasQuantityPrices ? ' · cheaper in quantity' : ''}
                    </p>
                  </div>
                  <p className="text-right">
                    <span className="font-semibold tabular-nums">
                      {l.currency} {money(String(l.price))}
                    </span>
                    {margin === null ? null : (
                      <span className="block text-xs text-fg-muted">Margin {percent(margin)}</span>
                    )}
                    <span className="block text-xs text-fg-muted">
                      {l.status === 'active' ? (
                        <Chip tone="green">In use</Chip>
                      ) : (
                        <Chip tone="gray">Draft</Chip>
                      )}{' '}
                      from {date(l.validFrom)}
                      {l.validTo === null ? '' : ` to ${date(l.validTo)}`}
                    </span>
                  </p>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}

function Figure({
  label,
  value,
  note,
  per,
}: {
  label: string;
  value: number | null;
  note: string | null;
  per: string;
}) {
  return (
    <div className="rounded-lg border border-line bg-surface-sunken px-3 py-2" data-figure={label}>
      <dt className="text-xs text-fg-muted">{label}</dt>
      <dd className="text-lg font-semibold text-fg-strong tabular-nums">
        {value === null ? 'Not set' : money(String(value))}
      </dd>
      <p className="text-xs text-fg-muted">
        {value === null
          ? ''
          : `${per.trim()}${note === null ? '' : `${per === '' ? '' : ' · '}${note}`}`}
      </p>
    </div>
  );
}
