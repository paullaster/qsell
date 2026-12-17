'use client';

import { Fragment, useCallback, useEffect, useId, useState } from 'react';
import {
  importPriceLinesAction,
  listPriceLinesAction, priceHistoryAction,
  removePriceLinesAction,
  removeUnitPriceLineAction,
  searchProductsAction,
  unitPriceLinesAction,
  type PriceLineView,
} from '@/server/domains/pricing/actions';
import { ReasonField, type ReasonValue } from '../settings/numbering/ReasonField';
import {
  EmptyState,
  Notice,
  buttonClass,
  cardClass,
  fieldClass,
  labelClass,
  primaryButtonClass,
  type Message,
} from '../approvals/shared';
import { useDate } from '@/components/business-time';
import { PriceEditor, type EditorStart } from './PriceEditor';

const money = (n: number): string => n.toLocaleString('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 4 });

/** A price in a list as one table row says it, whether it is for the item's own unit or for a carton or pack. */
interface TableLine {
  key: string;
  productId: string;
  name: string;
  sku: string;
  unitId: string;
  unitCode: string;
  /** How many of the item's own unit one of this holds; null for the own unit. */
  perBase: number | null;
  standard: number | null;
  price: number;
  tiers: { fromQty: number; price: number }[];
  floorPrice: number | null;
  lockedUntil: string | null;
  validFrom: string | null;
}

/** The prices in a list: find, add, change, schedule, remove, import, and see how each one changed. Every price says its unit, its currency and what it is against. */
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
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<{
    rows: PriceLineView[];
    total: number;
    pageSize: number;
  } | null>(null);
  const [unitRows, setUnitRows] = useState<TableLine[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [editing, setEditing] = useState<EditorStart | 'new' | null>(null);
  const [importing, setImporting] = useState(false);
  const [csv, setCsv] = useState('');
  const [reason, setReason] = useState<ReasonValue>({ code: '', text: '' });
  const [message, setMessage] = useState<Message>(null);
  const [busy, setBusy] = useState(false);
  const [history, setHistory] = useState<{
    productId: string;
    rows: { validFrom: string; validTo: string | null; price: number; by: string }[];
  } | null>(null);
  const [lockOverride, setLockOverride] = useState(false);
  const [removing, setRemoving] = useState<TableLine | null>(null);

  const load = useCallback(async () => {
    const [r, u] = await Promise.all([listPriceLinesAction(listId, { search, page }), unitPriceLinesAction(listId)]);
    if (r.ok) {
      setData(r.data);
      setLoadError(null);
    } else setLoadError(r.error);
    if (u.ok) {
      const q = search.trim().toLowerCase();
      setUnitRows(
        u.data
          .filter((l) => q === '' || l.productName.toLowerCase().includes(q) || l.sku.toLowerCase().includes(q))
          .map((l) => ({ key: l.id, productId: l.productId, name: l.productName, sku: l.sku, unitId: l.unitId, unitCode: l.unitCode, perBase: l.qtyPerBase, standard: null, price: l.price, tiers: l.tiers, floorPrice: l.floorPrice, lockedUntil: null, validFrom: l.validFrom })),
      );
    }
  }, [listId, search, page]);

  useEffect(() => {
    const t = setTimeout(() => void load(), search === '' ? 0 : 250);
    return () => clearTimeout(t);
  }, [load, search]);

  const finish = async (text: string) => {
    setMessage({ kind: 'ok', text });
    setEditing(null);
    setImporting(false);
    setRemoving(null);
    setCsv('');
    setReason({ code: '', text: '' });
    setLockOverride(false);
    await load();
    onChanged();
  };
  const fail = (r: { error: string; code?: string; issues?: { message: string }[] }) => {
    const extra = r.issues !== undefined && r.issues.length > 1 ? ` ${r.issues.slice(0, 5).map((i) => i.message).join(' ')}` : '';
    setMessage({ kind: 'error', text: `${r.error}${extra}` });
    if (r.code === 'LOCKED') setLockOverride(false);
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
    if (r.ok)
      await finish(
        r.data.pending
          ? r.data.message
          : `${String(r.data.created)} added, ${String(r.data.replaced)} changed, ${String(r.data.unchanged)} already as given${r.data.unitPrices > 0 ? `, ${String(r.data.unitPrices)} carton ${r.data.unitPrices === 1 ? 'price' : 'prices'} set` : ''}.`,
      );
    else fail(r);
  };

  const remove = async () => {
    if (removing === null) return;
    if (reason.code === '') {
      setMessage({ kind: 'error', text: 'Choose a reason for this change before removing.' });
      return;
    }
    setBusy(true);
    setMessage(null);
    const r =
      removing.unitId === ''
        ? await removePriceLinesAction(listId, [removing.productId], reason, { overrideLock: lockOverride })
        : await removeUnitPriceLineAction(listId, removing.productId, removing.unitId, reason);
    setBusy(false);
    if (r.ok) await finish(r.data.pending ? r.data.message : `${removing.name} is no longer priced per ${removing.unitCode} in this list.`);
    else fail(r);
  };

  const showHistory = async (line: TableLine) => {
    if (history?.productId === line.productId) {
      setHistory(null);
      return;
    }
    const r = await priceHistoryAction(listId, line.productId);
    if (r.ok) setHistory({ productId: line.productId, rows: r.data });
  };

  const ownRows: TableLine[] = (data?.rows ?? []).map((l) => ({ key: l.id, productId: l.productId, name: l.name, sku: l.sku, unitId: '', unitCode: l.unit, perBase: null, standard: l.standardPrice, price: l.price, tiers: l.tiers, floorPrice: l.floorPrice, lockedUntil: l.lockedUntil, validFrom: l.validFrom }));
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const confirming = importing || removing !== null;
  const nothing = data !== null && ownRows.length === 0 && unitRows.length === 0;

  const table = (title: string, lines: TableLine[]) =>
    lines.length === 0 ? null : (
      <div key={title}>
        <p className="py-2 text-xs font-bold tracking-wide text-fg-subtle uppercase md:hidden">{title}</p>
        <ul className="space-y-2 md:hidden" aria-label={title}>
          {lines.map((l) => {
            const diff = l.standard !== null && l.standard > 0 ? ((l.price - l.standard) / l.standard) * 100 : null;
            const side = diff !== null && diff < 0 ? 'below' : 'above';
            return (
              <li key={l.key} className="rounded-xl border border-line bg-surface p-3" data-price-line={`${l.sku}:${l.unitCode}`}>
                <p className="text-sm font-semibold text-fg-strong">{l.name}</p>
                <p className="font-mono text-xs text-fg-muted">{l.sku}</p>
                <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-2 text-sm">
                  <div>
                    <dt className="text-[11px] text-fg-subtle">Priced per</dt>
                    <dd>
                      <span className="font-semibold">{l.unitCode}</span>
                      <span className="block text-xs text-fg-muted">{l.perBase === null ? 'the item’s own unit' : `holds ${String(l.perBase)}`}</span>
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[11px] text-fg-subtle">This list ({currency})</dt>
                    <dd className="tabular-nums">
                      <span className="font-semibold text-fg-strong">{money(l.price)}</span>
                      {diff === null ? null : (
                        <span className={`block text-xs ${diff < 0 ? 'text-amber-700' : 'text-emerald-700'}`}>
                          {Math.abs(diff).toFixed(1)}% {side} standard
                        </span>
                      )}
                    </dd>
                  </div>
                  {l.standard === null ? null : (
                    <div>
                      <dt className="text-[11px] text-fg-subtle">Standard ({currency})</dt>
                      <dd className="tabular-nums text-fg-muted">{money(l.standard)}</dd>
                    </div>
                  )}
                  {l.tiers.length === 0 ? null : (
                    <div className="col-span-2">
                      <dt className="text-[11px] text-fg-subtle">Breaks</dt>
                      <dd className="text-xs">{l.tiers.map((t) => `${String(t.fromQty)}+ ${l.unitCode}: ${money(t.price)}`).join(' · ')}</dd>
                    </div>
                  )}
                  {l.floorPrice === null ? null : (
                    <div>
                      <dt className="text-[11px] text-fg-subtle">Floor</dt>
                      <dd className="tabular-nums">{money(l.floorPrice)}</dd>
                    </div>
                  )}
                </dl>
                <div className="mt-3 flex flex-wrap gap-2">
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
                          setRemoving(null);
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
                          setRemoving(l);
                        }}
                      >
                        Remove
                      </button>
                    </>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
        <table className="hidden w-full text-left text-sm md:table">
          <caption className="py-2 text-left text-xs font-bold tracking-wide text-fg-subtle uppercase">{title}</caption>
          <thead className="border-b border-line text-xs text-fg-muted">
            <tr>
              <th scope="col" className="py-2 pr-3">
                Product
              </th>
              <th scope="col" className="py-2 pr-3">
                Priced per
              </th>
              <th scope="col" className="py-2 pr-3 text-right">
                Standard ({currency})
              </th>
              <th scope="col" className="py-2 pr-3 text-right">
                This list ({currency}, {taxInclusive ? 'with tax' : 'before tax'})
              </th>
              <th scope="col" className="py-2 pr-3">
                Breaks
              </th>
              <th scope="col" className="py-2 pr-3">
                Since
              </th>
              <th scope="col" className="py-2">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {lines.map((l) => {
              const diff = l.standard !== null && l.standard > 0 ? ((l.price - l.standard) / l.standard) * 100 : null;
              const side = diff !== null && diff < 0 ? 'below' : 'above';
              return (
                <Fragment key={l.key}>
                  <tr className="border-b border-line align-top" data-price-line={`${l.sku}:${l.unitCode}`}>
                    <th scope="row" className="py-2 pr-3 font-medium text-fg-strong">
                      {l.name}
                      <div className="text-xs font-normal text-fg-muted">{l.sku}</div>
                    </th>
                    <td className="py-2 pr-3 text-fg">
                      <span className="font-semibold">{l.unitCode}</span>
                      {l.perBase === null ? <div className="text-xs text-fg-muted">the item’s own unit</div> : <div className="text-xs text-fg-muted">holds {String(l.perBase)}</div>}
                    </td>
                    <td className="py-2 pr-3 text-right text-fg-muted tabular-nums">{l.standard === null ? '' : money(l.standard)}</td>
                    <td className="py-2 pr-3 text-right tabular-nums">
                      <span className="font-semibold text-fg-strong">{money(l.price)}</span>
                      {diff === null ? null : (
                        <div className={`text-xs ${diff < 0 ? 'text-amber-700' : 'text-emerald-700'}`}>
                          {Math.abs(diff).toFixed(1)}% {side} standard
                        </div>
                      )}
                      {l.floorPrice === null ? null : <div className="text-xs text-fg-muted">floor {money(l.floorPrice)}</div>}
                    </td>
                    <td className="py-2 pr-3 text-xs text-fg">
                      {l.tiers.length === 0 ? '' : l.tiers.map((t) => `${String(t.fromQty)}+ ${l.unitCode}: ${money(t.price)}`).join(' · ')}
                      {l.lockedUntil === null ? null : <div className="text-fg-muted">fixed until {day(l.lockedUntil)}</div>}
                    </td>
                    <td className="py-2 pr-3 text-xs text-fg-muted">{l.validFrom === null ? '' : day(l.validFrom)}</td>
                    <td className="py-2">
                      <div className="flex flex-wrap justify-end gap-1.5">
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
                                setRemoving(null);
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
                                setRemoving(l);
                              }}
                            >
                              Remove
                            </button>
                          </>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                  {history?.productId === l.productId && l.unitId === '' ? (
                    <tr className="border-b border-line bg-surface-sunken">
                      <td colSpan={7} className="px-3 py-2 text-xs">
                        <p className="mb-1 font-semibold text-fg-strong">
                          Every price of one {l.unitCode} of {l.name} in this list
                        </p>
                        <ul className="space-y-0.5">
                          {history.rows.map((h) => (
                            <li key={h.validFrom} className="tabular-nums">
                              {currency} {money(h.price)} · from {day(h.validFrom)}
                              {h.validTo === null ? ' until changed' : ` to ${day(h.validTo)}`}
                            </li>
                          ))}
                        </ul>
                      </td>
                    </tr>
                  ) : null}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    );

  return (
    <section aria-labelledby={`${uid}-h`} className={`${cardClass} space-y-4`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 id={`${uid}-h`} className="text-sm font-bold text-fg-strong">
            Prices <span className="font-normal text-fg-muted">({String((data?.total ?? 0) + unitRows.length)})</span>
          </h3>
          <p className="text-xs text-fg-muted">
            In {currency}, {taxInclusive ? 'including' : 'before'} tax. Each price says which unit it is for.
          </p>
        </div>
        {editable ? (
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className={primaryButtonClass}
              onClick={() => {
                setImporting(false);
                setRemoving(null);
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
                setRemoving(null);
                setImporting(true);
              }}
            >
              Import from a file
            </button>
          </div>
        ) : null}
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
          onSaved={(text) => void finish(text)}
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
          {removing === null ? null : (
            <p className="text-sm text-fg-strong">
              Stop pricing {removing.name} per {removing.unitCode} in this list? Its past prices stay in the history.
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
            {removing === null ? null : (
              <button type="button" className={primaryButtonClass} disabled={busy} onClick={() => void remove()}>
                {busy ? 'Removing…' : 'Remove price'}
              </button>
            )}
            <button
              type="button"
              className={buttonClass}
              onClick={() => {
                setImporting(false);
                setRemoving(null);
              }}
            >
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <Notice message={message} />
      )}

      <div>
        <label htmlFor={`${uid}-search`} className="sr-only">
          Search the prices in this list
        </label>
        <input
          id={`${uid}-search`}
          type="search"
          className={`${fieldClass} sm:max-w-sm`}
          placeholder="Search by name or SKU…"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
        />
      </div>

      {loadError !== null ? (
        <p role="alert" className="text-sm text-red-700">
          {loadError}
        </p>
      ) : data === null ? (
        <p className="text-sm text-fg-muted">Loading…</p>
      ) : nothing ? (
        <EmptyState title={search === '' ? 'No prices in this list yet' : 'No prices match that search'}>{search === '' ? 'Set a price for an item, or import a file of them.' : undefined}</EmptyState>
      ) : (
        <>
          {table('Priced per the item’s own unit', ownRows)}
          {table('Priced per carton, pack or another unit', unitRows)}
          {pages > 1 ? (
            <nav aria-label="Pages" className="flex items-center justify-between gap-2 text-xs">
              <button type="button" className={buttonClass} disabled={page <= 1} onClick={() => setPage(page - 1)}>
                Previous
              </button>
              <span>
                Page {page} of {pages}
              </span>
              <button type="button" className={buttonClass} disabled={page >= pages} onClick={() => setPage(page + 1)}>
                Next
              </button>
            </nav>
          ) : null}
        </>
      )}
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
