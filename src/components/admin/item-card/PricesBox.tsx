'use client';

import Link from 'next/link';
import { use } from 'react';
import { marginOn, type ItemPrices, type ListPrice } from '@/lib/item-prices';
import { useDate } from '@/components/business-time';
import { Chip, LoadFailed, money } from '@/components/ui/screen-kit';
import { DataList, type Column } from '@/components/ui/data-list/DataList';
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
      <div className="space-y-2">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h4 className="text-xs font-semibold text-fg">Prices in price lists</h4>
          <Link href="/admin/pricing/check" className="text-xs text-indigo-700 hover:underline dark:text-indigo-300">
            Check the price of a sale
          </Link>
        </div>
        <p className="text-xs text-fg-muted">Every list that gives this item a price, for any customer, group, branch, route, channel or contract, and by the carton as well as by the piece. When a sale fits several, the most specific list wins.</p>
        {p.lists.length === 0 ? (
          <p className="text-sm text-fg-muted">This item is in no price list, so it sells at its standard price everywhere.</p>
        ) : (
          <ListPricesTable lists={p.lists} cost={p.cost} taxRate={p.taxRate} />
        )}
        {p.moreLists ? <p className="text-xs text-fg-muted">There are more price lists than these. The price book shows every price.</p> : null}
      </div>
    </div>
  );
}

function ListPricesTable({ lists, cost, taxRate }: { lists: ListPrice[]; cost: number | null; taxRate: number }) {
  const date = useDate();
  const columns: Column<ListPrice>[] = [
    {
      id: 'list',
      header: 'Price list',
      card: 'title',
      cell: (l) => (
        <>
          <span className="block font-semibold text-fg-strong">{l.listName}</span>
          <span className="block font-mono text-[11px] font-normal text-fg-muted">{l.listCode}</span>
        </>
      ),
    },
    { id: 'for', header: 'For', width: 'w-[22%]', card: 'subtitle', cell: (l) => l.appliesTo },
    {
      id: 'status',
      header: 'Status',
      width: 'w-[12%]',
      card: 'status',
      cell: (l) => (
        <span className="flex flex-wrap gap-1">
          {l.status === 'active' ? <Chip tone="green">In use</Chip> : <Chip tone="gray">Draft</Chip>}
          {l.kind === 'contract' ? <Chip tone="sky">Contract</Chip> : null}
        </span>
      ),
    },
    {
      id: 'unit',
      header: 'Unit',
      width: 'w-[9%]',
      cell: (l) => (
        <>
          <span className="block font-semibold">{l.unitCode}</span>
          {l.perBase === null ? null : <span className="block text-xs font-normal text-fg-muted">holds {String(l.perBase)}</span>}
        </>
      ),
    },
    {
      id: 'price',
      header: 'Price',
      width: 'w-[14%]',
      align: 'right',
      card: 'end',
      cell: (l) => {
        const margin = marginOn(l.perBase === null ? l.price : l.price / l.perBase, cost, taxRate, l.taxInclusive);
        const diff = l.standardForUnit !== null && l.standardForUnit > 0 ? ((l.price - l.standardForUnit) / l.standardForUnit) * 100 : null;
        return (
          <span className="tabular-nums">
            <span className="block font-semibold text-fg-strong">
              {l.currency} {money(String(l.price))}
            </span>
            <span className="block text-xs font-normal text-fg-muted">{l.taxInclusive ? 'with tax' : 'before tax'}</span>
            {diff === null ? null : (
              <span className={`block text-xs font-normal ${diff < 0 ? 'text-amber-700' : 'text-emerald-700'}`}>
                {Math.abs(diff).toFixed(1)}% {diff < 0 ? 'below' : 'above'} standard
              </span>
            )}
            {margin === null ? null : <span className="block text-xs font-normal text-fg-muted">Margin {percent(margin)}</span>}
          </span>
        );
      },
    },
    {
      id: 'breaks',
      header: 'Breaks and floor',
      width: 'w-[16%]',
      cell: (l) => (
        <span className="text-xs font-normal">
          {l.breaks.length === 0 ? null : <span className="block">{l.breaks.map((b) => `${String(b.fromQty)}+ ${l.unitCode}: ${money(String(b.price))}`).join(' · ')}</span>}
          {l.floorPrice === null ? null : <span className="block text-fg-muted">floor {money(String(l.floorPrice))}</span>}
        </span>
      ),
    },
    {
      id: 'when',
      header: 'In force',
      width: 'w-[13%]',
      cell: (l) => (
        <span className="text-xs font-normal">
          from {date(l.validFrom)}
          {l.validTo === null ? '' : ` to ${date(l.validTo)}`}
        </span>
      ),
    },
  ];
  return <DataList label="Prices in price lists" rows={lists} rowKey={(l) => `${l.listId}:${l.unitCode}`} columns={columns} href={(l) => `/admin/pricing/lists/${l.listId}`} empty="This item is in no price list." />;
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
