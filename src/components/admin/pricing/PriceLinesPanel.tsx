'use client';

import { useEffect, useId, useState } from 'react';
import {
  importPriceLinesAction,
  priceHistoryAction,
  priceLineRegisterAction,
  priceLineTotalsAction,
  removePriceLinesAction,
  removeUnitPriceLineAction,
  searchProductsAction,
} from '@/server/domains/pricing/actions';
import type { PriceLineRow, PriceLineTotals } from '@/server/domains/pricing/price-line-register';
import { ReasonField, type ReasonValue } from '../settings/numbering/ReasonField';
import { Notice, buttonClass, cardClass, fieldClass, labelClass, primaryButtonClass, type Message } from '../approvals/shared';
import { useDate } from '@/components/business-time';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import { usePagedList } from '@/components/ui/usePagedList';
import { DataList, type Column } from '@/components/ui/data-list/DataList';
import { BulkBar, ExportLinks, FigureTiles, FilterPanel, QuickViews } from '@/components/ui/data-list/ListParts';
import { EMPTY_PRICE_LINE_FILTER, PRICE_LINE_SORTS, isPriceLineSort, priceLineFilterQuery, priceLineNarrowedBy, type PriceLineFilter } from '@/lib/price-line-register';
import type { Choice } from '@/lib/payment-options';
import { PriceEditor, type EditorStart } from './PriceEditor';

const money = (n: number): string => n.toLocaleString('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
const whole = (n: number): string => n.toLocaleString('en-KE', { maximumFractionDigits: 0 });

const VIEWS: { id: string; label: string; set: Partial<PriceLineFilter> }[] = [
  { id: 'all', label: 'All', set: {} },
  { id: 'own', label: 'Per piece', set: { unit: 'own' } },
  { id: 'other', label: 'Per carton or pack', set: { unit: 'other' } },
  { id: 'breaks', label: 'With quantity breaks', set: { breaksOnly: true } },
  { id: 'below', label: 'Below standard', set: { belowOnly: true } },
  { id: 'fixed', label: 'Fixed', set: { fixedOnly: true } },
];

/** The prices in a list: find, add, change, schedule, remove, import, download, and see how each one changed. Every price says its unit, its currency and what it is against. */
export function PriceLinesPanel({
  listId,
  editable,
  live,
  quantityMode,
  currency,
  taxInclusive,
  onChanged,
}: {
  listId: string;
  /** False for a retired list or one waiting for approval. */
  editable: boolean;
  /** True when changes take effect on real sales. */
  live: boolean;
  quantityMode: 'all_units' | 'incremental';
  currency: string;
  taxInclusive: boolean;
  onChanged: () => void;
}) {
  const day = useDate();
  const uid = useId();
  const [filter, setFilter] = useState<PriceLineFilter>(EMPTY_PRICE_LINE_FILTER);
  const [sortPick, setSortPick] = useState<Choice | null>(null);
  const [totals, setTotals] = useState<PriceLineTotals | null>(null);
  const [totalsFailed, setTotalsFailed] = useState(false);
  const [changes, setChanges] = useState(0);
  const [exportFiles, setExportFiles] = useState(false);
  const [editing, setEditing] = useState<EditorStart | 'new' | null>(null);
  const [importing, setImporting] = useState(false);
  const [csv, setCsv] = useState('');
  const [reason, setReason] = useState<ReasonValue>({ code: '', text: '' });
  const [message, setMessage] = useState<Message>(null);
  const [busy, setBusy] = useState(false);
  const [history, setHistory] = useState<{ line: PriceLineRow; rows: { validFrom: string; validTo: string | null; price: number; by: string }[] } | null>(null);
  const [lockOverride, setLockOverride] = useState(false);
  const [removing, setRemoving] = useState<PriceLineRow[]>([]);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const patch = (p: Partial<PriceLineFilter>) => setFilter((f) => ({ ...f, ...p }));

  const list = usePagedList<PriceLineRow, PriceLineFilter & { changes: number }>({
    load: async (f, cursor) => {
      const res = await priceLineRegisterAction(listId, { ...f, cursor });
      if (!res.ok) return res;
      setExportFiles(res.data.exportFiles);
      return { ok: true as const, data: { rows: res.data.rows, nextCursor: res.data.nextCursor } };
    },
    filters: { ...filter, query: filter.query.trim(), changes },
  });

  const signature = JSON.stringify({ ...filter, sort: 'name', query: filter.query.trim(), changes });
  useEffect(() => {
    let current = true;
    const wait = setTimeout(() => {
      void priceLineTotalsAction(listId, JSON.parse(signature)).then((r) => {
        if (!current) return;
        setTotalsFailed(!r.ok);
        if (r.ok) setTotals(r.data);
      });
    }, 250);
    return () => {
      current = false;
      clearTimeout(wait);
    };
  }, [listId, signature]);

  const narrowed = priceLineNarrowedBy(filter);
  const activeView = VIEWS.find((v) => v.id !== 'all' && Object.entries(v.set).every(([k, val]) => filter[k as keyof PriceLineFilter] === val) && narrowed === Object.keys(v.set).length)?.id ?? (narrowed === 0 ? 'all' : '');
  const applyView = (id: string) => {
    const view = VIEWS.find((v) => v.id === id);
    if (view === undefined) return;
    setFilter({ ...EMPTY_PRICE_LINE_FILTER, sort: filter.sort, ...view.set });
    setTicked(new Set());
  };
  const clear = () => {
    setFilter({ ...EMPTY_PRICE_LINE_FILTER, sort: filter.sort });
    setTicked(new Set());
  };

  const finish = (text: string) => {
    setMessage({ kind: 'ok', text });
    setEditing(null);
    setImporting(false);
    setRemoving([]);
    setTicked(new Set());
    setCsv('');
    setReason({ code: '', text: '' });
    setLockOverride(false);
    setChanges((n) => n + 1);
    onChanged();
  };
  const fail = (r: { error: string; code?: string; issues?: { message: string }[] }) => {
    const extra = r.issues !== undefined && r.issues.length > 1 ? ` ${r.issues.slice(0, 5).map((i) => i.message).join(' ')}` : '';
    setMessage({ kind: 'error', text: `${r.error}${extra}` });
  };

  const runImport = async (e?: React.SyntheticEvent) => {
    e?.preventDefault();
    if (reason.code === '') {
      setMessage({ kind: 'error', text: 'Choose a reason for this change before importing.' });
      return;
    }
    setBusy(true);
    setMessage(null);
    const r = await importPriceLinesAction(listId, csv, reason, { overrideLock: lockOverride });
    setBusy(false);
    if (r.ok) finish(r.data.pending ? r.data.message : `${String(r.data.created)} added, ${String(r.data.replaced)} changed, ${String(r.data.unchanged)} already as given${r.data.unitPrices > 0 ? `, ${String(r.data.unitPrices)} carton ${r.data.unitPrices === 1 ? 'price' : 'prices'} set` : ''}.`);
    else fail(r);
  };

  const remove = async () => {
    if (removing.length === 0) return;
    if (reason.code === '') {
      setMessage({ kind: 'error', text: 'Choose a reason for this change before removing.' });
      return;
    }
    setBusy(true);
    setMessage(null);
    const own = removing.filter((l) => l.kind === 'own');
    const others = removing.filter((l) => l.kind === 'unit');
    let held: string | null = null;
    if (own.length > 0) {
      const r = await removePriceLinesAction(listId, [...new Set(own.map((l) => l.productId))], reason, { overrideLock: lockOverride });
      if (!r.ok) {
        setBusy(false);
        fail(r);
        return;
      }
      if (r.data.pending) held = r.data.message;
    }
    for (const l of others) {
      const r = await removeUnitPriceLineAction(listId, l.productId, l.unitId, reason);
      if (!r.ok) {
        setBusy(false);
        fail(r);
        return;
      }
      if (r.data.pending) held = r.data.message;
    }
    setBusy(false);
    finish(held ?? (removing.length === 1 ? `${removing[0]?.name ?? 'The item'} is no longer priced per ${removing[0]?.unitCode ?? 'unit'} in this list.` : `${String(removing.length)} prices are removed from this list.`));
  };

  const showHistory = async (line: PriceLineRow) => {
    if (history?.line.key === line.key) {
      setHistory(null);
      return;
    }
    const r = await priceHistoryAction(listId, line.productId);
    if (r.ok) setHistory({ line, rows: r.data });
  };

  const confirming = importing || removing.length > 0;
  const chosen = list.rows.filter((r) => ticked.has(r.key));

  const columns: Column<PriceLineRow>[] = [
    {
      id: 'item',
      header: 'Item',
      card: 'title',
      sort: { asc: 'name' },
      cell: (l) => (
        <>
          <span className="block font-semibold text-fg-strong">{l.name}</span>
          <span className="block font-mono text-[11px] font-normal text-fg-muted">{l.sku}</span>
        </>
      ),
    },
    {
      id: 'unit',
      header: 'Priced per',
      width: 'w-[11%]',
      card: 'subtitle',
      cell: (l) => (
        <>
          <span className="block font-semibold">{l.unitCode}</span>
          <span className="block text-xs font-normal text-fg-muted">{l.perBase === null ? 'the item’s own unit' : `holds ${String(l.perBase)}`}</span>
        </>
      ),
    },
    { id: 'standard', header: `Standard (${currency})`, width: 'w-[11%]', align: 'right', cell: (l) => (l.standard === null ? null : <span className="tabular-nums text-fg-muted">{money(l.standard)}</span>) },
    {
      id: 'price',
      header: `This list (${currency}, ${taxInclusive ? 'with tax' : 'before tax'})`,
      width: 'w-[17%]',
      align: 'right',
      card: 'end',
      sort: { asc: 'cheapest', desc: 'dearest' },
      cell: (l) => {
        const diff = l.standard !== null && l.standard > 0 ? ((l.price - l.standard) / l.standard) * 100 : null;
        return (
          <span className="tabular-nums">
            <span className="block font-semibold text-fg-strong">{money(l.price)}</span>
            {diff === null ? null : (
              <span className={`block text-xs font-normal ${diff < 0 ? 'text-amber-700' : 'text-emerald-700'}`}>
                {Math.abs(diff).toFixed(1)}% {diff < 0 ? 'below' : 'above'} standard
              </span>
            )}
            {l.floorPrice === null ? null : <span className="block text-xs font-normal text-fg-muted">floor {money(l.floorPrice)}</span>}
          </span>
        );
      },
    },
    {
      id: 'breaks',
      header: 'Breaks',
      width: 'w-[17%]',
      cell: (l) => (
        <span className="text-xs font-normal">
          {l.tiers.length === 0 ? null : <span className="block">{l.tiers.map((t) => `${String(t.fromQty)}+ ${l.unitCode}: ${money(t.price)}`).join(' · ')}</span>}
          {l.lockedUntil === null ? null : <span className="block text-fg-muted">fixed until {day(l.lockedUntil)}</span>}
        </span>
      ),
    },
    { id: 'since', header: 'Since', width: 'w-[9%]', sort: { asc: 'newest' }, cell: (l) => <span className="text-xs font-normal">{day(l.validFrom)}</span> },
    {
      id: 'actions',
      header: 'Steps',
      width: 'w-[17%]',
      card: 'detail',
      cell: (l) => (
        <span className="flex flex-wrap justify-end gap-1.5" onClick={(e) => e.stopPropagation()}>
          <button type="button" className={buttonClass} onClick={() => void showHistory(l)}>
            History
          </button>
          {editable ? (
            <>
              <button
                type="button"
                className={buttonClass}
                onClick={() => {
                  setImporting(false);
                  setRemoving([]);
                  setEditing({ productId: l.productId, productLabel: `${l.name} (${l.sku})`, unitId: l.unitId });
                }}
              >
                Change
              </button>
              <button
                type="button"
                className={buttonClass}
                disabled={busy}
                onClick={() => {
                  setEditing(null);
                  setImporting(false);
                  setRemoving([l]);
                }}
              >
                Remove
              </button>
            </>
          ) : null}
        </span>
      ),
    },
  ];

  return (
    <section aria-labelledby={`${uid}-h`} className={`${cardClass} space-y-4`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 id={`${uid}-h`} className="text-sm font-bold text-fg-strong">
            Prices <span className="font-normal text-fg-muted">({totals === null ? '' : whole(totals.count)})</span>
          </h3>
          <p className="text-xs text-fg-muted">
            In {currency}, {taxInclusive ? 'including' : 'before'} tax. Each price says which unit it is for.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {exportFiles ? <ExportLinks base={`/api/admin/pricing/lists/${listId}/lines/export`} query={priceLineFilterQuery({ ...filter, query: filter.query.trim() })} testId="price-line-download" /> : null}
          {editable ? (
            <>
              <button
                type="button"
                className={primaryButtonClass}
                onClick={() => {
                  setImporting(false);
                  setRemoving([]);
                  setEditing('new');
                }}
              >
                Set a price
              </button>
              <button
                type="button"
                className={buttonClass}
                onClick={() => {
                  setEditing(null);
                  setRemoving([]);
                  setImporting(true);
                }}
              >
                Import from a file
              </button>
            </>
          ) : null}
        </div>
      </div>

      {live ? <p className="text-xs text-fg-muted">This list is in force. A change starts now (or at the time you set) and applies to the next sale; sales already made keep the price they were given. Large or risky changes may be held for approval first.</p> : null}

      {editing === null ? null : (
        <PriceEditor
          key={editing === 'new' ? 'new' : `${editing.productId}:${editing.unitId}`}
          listId={listId}
          currency={currency}
          taxInclusive={taxInclusive}
          quantityMode={quantityMode}
          live={live}
          {...(editing === 'new' ? {} : { start: editing })}
          onSaved={(text) => finish(text)}
          onCancel={() => setEditing(null)}
        />
      )}

      {importing ? (
        <form onSubmit={(e) => void runImport(e)} className="space-y-2 rounded-lg border border-line p-3">
          <label htmlFor={`${uid}-csv`} className={labelClass}>
            Paste prices, one product per line
          </label>
          <p className="text-xs text-fg-muted">
            Columns: <code>sku, price, floor price, breaks, unit</code>. Floor price, breaks and unit are optional; breaks read like <code>50:90;100:85</code> (from 50 units, 90 each). Give the code of one of the item&rsquo;s own units, like <code>CT</code>, to price a carton: the price is for one carton and its breaks count cartons. If any row has a problem, nothing is changed.
          </p>
          <textarea id={`${uid}-csv`} rows={6} className={`${fieldClass} font-mono`} value={csv} onChange={(e) => setCsv(e.target.value)} placeholder={'SKU-001,1200,1000,50:1100;100:1050\nSKU-002,350\nSKU-002,3900,,5:3800,CT'} required />
        </form>
      ) : null}

      {confirming ? (
        <div className="space-y-3 rounded-lg border border-line p-3">
          {removing.length === 0 ? null : (
            <p className="text-sm text-fg-strong">
              {removing.length === 1 ? `Stop pricing ${removing[0]?.name ?? 'this item'} per ${removing[0]?.unitCode ?? 'unit'} in this list?` : `Stop pricing these ${String(removing.length)} prices in this list?`} Their past prices stay in the history.
            </p>
          )}
          <ReasonField
            value={reason}
            onChange={(next) => {
              setReason(next);
              setMessage(null);
            }}
            source="pricing-reasons"
          />
          <label className="flex min-h-10 cursor-pointer items-center gap-2 text-xs text-fg">
            <input type="checkbox" className="size-4" checked={lockOverride} onChange={(e) => setLockOverride(e.target.checked)} />
            Replace prices that are fixed (recorded in the history)
          </label>
          <Notice message={message} />
          <div className="flex flex-wrap gap-2">
            {importing ? (
              <button type="button" className={primaryButtonClass} disabled={busy || csv.trim() === ''} onClick={() => void runImport()}>
                {busy ? 'Importing…' : 'Import prices'}
              </button>
            ) : null}
            {removing.length === 0 ? null : (
              <button type="button" className={primaryButtonClass} disabled={busy} onClick={() => void remove()}>
                {busy ? 'Removing…' : 'Remove from this list'}
              </button>
            )}
            <button
              type="button"
              className={buttonClass}
              onClick={() => {
                setImporting(false);
                setRemoving([]);
              }}
            >
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <Notice message={message} />
      )}

      <FigureTiles
        label="Figures for these prices"
        tiles={[
          { key: 'count', title: 'Prices', body: <span className="text-2xl font-bold tabular-nums">{totals === null ? '' : whole(totals.count)}</span> },
          {
            key: 'kinds',
            title: 'Per piece and per carton',
            body: (
              <span className="text-sm tabular-nums">
                <span className="text-lg font-bold">{totals === null ? '' : whole(totals.own)}</span> per piece, <span className="text-lg font-bold">{totals === null ? '' : whole(totals.other)}</span> per carton or pack
              </span>
            ),
          },
          { key: 'below', title: 'Below standard', pressLabel: 'Show the prices below standard', onPress: () => applyView('below'), body: <span className="text-2xl font-bold tabular-nums">{totals === null ? '' : whole(totals.below)}</span> },
          { key: 'breaks', title: 'With quantity breaks', pressLabel: 'Show the prices with quantity breaks', onPress: () => applyView('breaks'), body: <span className="text-2xl font-bold tabular-nums">{totals === null ? '' : whole(totals.withBreaks)}</span> },
        ]}
      />
      {totalsFailed ? (
        <p role="alert" className="text-sm text-red-700">
          The figures above could not be worked out. The list below is not affected.
        </p>
      ) : null}

      <QuickViews views={VIEWS} active={activeView} onPick={applyView} />

      <FilterPanel
        search={filter.query}
        onSearch={(query) => patch({ query })}
        searchPlaceholder="Item name, SKU or unit"
        inUse={narrowed}
        onClear={clear}
        main={
          <ChoicePicker
            label="Order"
            source="price-line-sorts"
            choice={sortPick ?? { id: filter.sort, label: PRICE_LINE_SORTS[filter.sort] }}
            onChoice={(c) => {
              setSortPick(c);
              patch({ sort: isPriceLineSort(c?.id) ? c.id : 'name' });
            }}
            clearable={false}
          />
        }
        more={
          <>
            {(
              [
                ['floorOnly', 'Has a floor price'],
                ['fixedOnly', 'Fixed for a time'],
              ] as const
            ).map(([k, label]) => (
              <label key={k} className="flex min-h-10 items-center gap-2 text-sm text-fg">
                <input type="checkbox" className="size-4" checked={filter[k]} onChange={(e) => patch({ [k]: e.target.checked })} />
                {label}
              </label>
            ))}
          </>
        }
      />

      {history === null ? null : (
        <section className="rounded-lg border border-line bg-surface-sunken p-3 text-xs" aria-label="History of a price">
          <p className="mb-1 font-semibold text-fg-strong">
            Every price of {history.line.name} in this list
          </p>
          <ul className="space-y-0.5">
            {history.rows.map((h) => (
              <li key={h.validFrom} className="tabular-nums">
                {currency} {money(h.price)} · from {day(h.validFrom)}
                {h.validTo === null ? ' until changed' : ` to ${day(h.validTo)}`}
              </li>
            ))}
          </ul>
        </section>
      )}

      {list.phase === 'error' ? (
        <p role="alert" className="text-sm text-red-700">
          {list.error}{' '}
          <button type="button" className={buttonClass} onClick={list.retry}>
            Try again
          </button>
        </p>
      ) : null}

      {editable ? (
        <BulkBar
          count={chosen.length}
          noun="price"
          onClear={() => setTicked(new Set())}
        >
          <button
            type="button"
            className={buttonClass}
            onClick={() => {
              setEditing(null);
              setImporting(false);
              setRemoving(chosen);
            }}
          >
            Remove from this list
          </button>
        </BulkBar>
      ) : null}

      <DataList
        label="Prices in this list"
        rows={list.rows}
        rowKey={(r) => r.key}
        columns={columns}
        sort={filter.sort}
        onSort={(key) => {
          setSortPick(null);
          patch({ sort: isPriceLineSort(key) ? key : 'name' });
        }}
        {...(editable
          ? {
              selection: {
                ids: ticked,
                onToggle: (id: string) =>
                  setTicked((t) => {
                    const n = new Set(t);
                    if (n.has(id)) n.delete(id);
                    else n.add(id);
                    return n;
                  }),
                onToggleAll: () => setTicked((t) => (list.rows.every((r) => t.has(r.key)) ? new Set() : new Set(list.rows.map((r) => r.key)))),
              },
              selectLabel: (r: PriceLineRow) => `Choose the price of ${r.name} per ${r.unitCode}`,
            }
          : {})}
        loading={list.phase === 'loading'}
        empty={narrowed === 0 && filter.query === '' ? 'No prices in this list yet. Set a price for an item, or import a file of them.' : 'No price matches that.'}
        onMore={list.cursor === null ? undefined : list.loadMore}
        moreBusy={list.phase === 'more'}
        rowTone={(r) => (r.standard !== null && r.price < r.standard * 0.5 ? 'attention' : undefined)}
      />
    </section>
  );
}

export function ProductPick({
  value,
  onPick,
  onClear,
  disabled,
}: {
  value: string;
  onPick: (p: { id: string; name: string; sku: string }) => void;
  onClear: () => void;
  disabled?: boolean;
}) {
  const uid = useId();
  const [q, setQ] = useState('');
  const [found, setFound] = useState<
    { id: string; name: string; sku: string; price: string | null }[]
  >([]);
  useEffect(() => {
    if (q.trim().length < 2) {
      setFound([]);
      return;
    }
    let live = true;
    const t = setTimeout(() => {
      void searchProductsAction(q).then((r) => {
        if (live && r.ok) setFound(r.data);
      });
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [q]);
  if (value)
    return (
      <div>
        <span className={labelClass}>Product</span>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-semibold text-fg-strong">{value}</span>
          {!disabled ? (
            <button type="button" className={buttonClass} onClick={onClear}>
              Choose another
            </button>
          ) : null}
        </div>
      </div>
    );
  return (
    <div>
      <label htmlFor={uid} className={labelClass}>
        Product
      </label>
      <input
        id={uid}
        className={fieldClass}
        value={q}
        placeholder="Type a name or SKU…"
        onChange={(e) => setQ(e.target.value)}
      />
      {found.length > 0 ? (
        <ul className="mt-1 max-h-48 divide-y divide-line overflow-auto rounded-lg border border-line">
          {found.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                className="min-h-10 w-full cursor-pointer px-3 py-2 text-left text-sm hover:bg-hover"
                onClick={() => {
                  onPick(p);
                  setQ('');
                }}
              >
                {p.name} <span className="text-fg-muted">{p.sku}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
