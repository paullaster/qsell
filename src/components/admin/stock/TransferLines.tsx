'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  addTransferItemsAction,
  changeArrivalsAction,
  changeTransferLinesAction,
  importArrivalsAction,
  importTransferRowsAction,
  removeTransferLinesAction,
  saveArrivalsAction,
  saveTransferLinesAction,
  transferLinesAction,
  transferSummaryAction,
} from '@/server/domains/stock/transfer-actions';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import { LinesWorkspace, type LineBase, type LinesApi, type Selector } from '@/components/ui/lines/LinesWorkspace';
import { attempt, buttonClass, fieldClass } from '@/components/ui/screen-kit';
import { shortfallWords, type StockPosition } from '@/lib/stock-position';
import type { Choice } from '@/lib/payment-options';
import type { TransferSummary } from '@/server/domains/stock/transfer-lines-service';

export interface TransferLine extends LineBase {
  productId: string;
  name: string;
  sku: string;
  /** The unit the quantity is written in. */
  unit: string;
  quantity: string;
  baseUnit: string;
  baseQuantity: string;
  perBase: string;
  from: StockPosition;
  to: StockPosition;
  shipped: string;
  received: string;
  lost: string;
  sentBack: string;
  onItsWay: string;
  arriving: string | null;
}

const num = `${fieldClass} h-11 text-right font-mono tabular-nums`;
const headCell = 'border-b border-line bg-surface-sunken px-2 py-2.5 text-xs font-bold tracking-wider text-fg-subtle uppercase';
const cell = 'border-b border-line px-2 py-2 align-top';
const small = 'text-xs font-semibold text-fg-subtle xl:sr-only';
const figure = (n: number): string => String(Math.round(n * 1000) / 1000);

/**
 * How a product stands at the sender and at the receiver, in the product's own unit: two small panels that sit side by side when the
 * cell is wide enough and stack when it is not, so nothing is squeezed and nothing leaves a gap.
 */
function Figures({ from, to, unit, here, there }: { from: string; to: string; unit: string; here: StockPosition; there: StockPosition }) {
  const panels: [string, string, StockPosition][] = [
    ['From', from, here],
    ['To', to, there],
  ];
  return (
    <div className="@container mt-2" role="group" aria-label={`Stock at both places${unit === '' ? '' : `, in ${unit}`}`}>
      <div className="grid gap-2 @md:grid-cols-2">
        {panels.map(([word, place, p]) => (
          <div key={word} className="min-w-0 rounded-lg border border-line bg-surface-sunken px-3 py-2">
            <p className="flex items-baseline gap-1.5 text-xs">
              <span className="shrink-0 font-bold tracking-wide text-fg-subtle uppercase">{word}</span>
              <span className="truncate font-semibold text-fg-strong" title={place}>
                {place}
              </span>
              {unit === '' ? null : <span className="ml-auto shrink-0 text-fg-subtle">in {unit}</span>}
            </p>
            <dl className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1">
              {(
                [
                  ['On hand', p.onHand],
                  ['Reserved', p.reserved],
                  ['On order', p.onOrder],
                  ['Available', p.available],
                ] as const
              ).map(([label, value]) => (
                <div key={label} className="min-w-0">
                  <dt className="text-[10px] text-fg-subtle">{label}</dt>
                  <dd className={`font-mono text-sm tabular-nums ${label === 'Available' ? 'font-bold text-fg-strong' : 'text-fg'}`}>{figure(value)}</dd>
                </div>
              ))}
            </dl>
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * The products of a draft transfer, kept on the server and shown a page at a time, so a thousand products (or ten thousand) cost no more to
 * open than ten. Each row shows how the product stands at the sender and at the receiver; products are added by search, by a pasted list or a
 * spreadsheet, and a change or a removal reaches every ticked line or every line a search finds.
 */
export function TransferLines({ id, editable, from, to, moved = false, receiving = false, onCounted }: { id: string; editable: boolean; from: Choice; to: Choice; moved?: boolean; /** Counting what arrived: each row takes the figure that came, and the steps are about counts. */ receiving?: boolean; /** Called after every change to the count, so the figures over the whole count can follow. */ onCounted?: () => void }) {
  const api = useMemo<LinesApi<TransferLine>>(
    () =>
      receiving
        ? {
            page: async (q) => await transferLinesAction(id, q),
            save: async (lines) => {
              const res = await saveArrivalsAction(id, lines.map((l) => ({ id: l.id, quantity: l.arriving ?? l.onItsWay })));
              return res.ok ? { ok: true, data: res.data.ok ? { ok: true as const, total: String(Date.now()) } : { ok: false as const, problems: res.data.problems } } : res;
            },
            importRows: async (rows) => {
              const res = await importArrivalsAction(id, rows);
              return res.ok ? { ok: true, data: { added: res.data.counted, problems: res.data.problems, total: String(Date.now()) } } : res;
            },
            remove: () => Promise.resolve({ ok: false as const, error: 'Lines cannot be taken out of a transfer that has been sent.' }),
          }
        : {
            page: async (q) => await transferLinesAction(id, q),
            save: async (lines) => {
              const res = await saveTransferLinesAction(id, lines.map((l) => ({ id: l.id, quantity: l.quantity, unit: l.unit })));
              return res.ok ? { ok: true, data: res.data.ok ? { ok: true as const, total: res.data.total } : { ok: false as const, problems: res.data.problems } } : res;
            },
            importRows: async (rows) => await importTransferRowsAction(id, rows),
            remove: async (s) => await removeTransferLinesAction(id, s),
          },
    [id, receiving],
  );
  const [picker, setPicker] = useState(0);
  const [note, setNote] = useState<string | null>(null);
  const [total, setTotal] = useState('0');
  const [summary, setSummary] = useState<TransferSummary | null>(null);

  // Every load and every change reports the total; the figures over the whole transfer are read again only when it moved, so this cannot loop.
  const changed = useCallback(
    (t: string) => {
      setTotal(t);
      onCounted?.();
    },
    [onCounted],
  );

  // The figures over the whole transfer follow every change to its lines.
  useEffect(() => {
    if (receiving) return;
    let current = true;
    void attempt(transferSummaryAction(id)).then((res) => {
      if (current && res.ok) setSummary(res.data);
    });
    return () => {
      current = false;
    };
  }, [id, total, receiving]);

  return (
    <div className="space-y-3">
      {summary !== null && summary.lines > 0 && !moved ? (
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1 rounded-xl border border-line bg-surface-sunken px-4 py-2.5 text-sm" aria-label="The whole transfer">
          <span>
            <span className="font-mono font-bold tabular-nums text-fg-strong">{summary.lines.toLocaleString('en-KE')}</span> {summary.lines === 1 ? 'product' : 'products'}
          </span>
          <span>
            <span className="font-mono font-bold tabular-nums text-fg-strong">{Number(summary.units).toLocaleString('en-KE')}</span> {Number(summary.units) === 1 ? 'unit' : 'units'} in all
          </span>
          {summary.short > 0 ? (
            <span role="status" className="font-medium text-red-700">
              {summary.short.toLocaleString('en-KE')} {summary.short === 1 ? 'product asks' : 'products ask'} for more than {from.label} has free
            </span>
          ) : (
            <span className="text-fg-muted">Everything asked for is free at {from.label}</span>
          )}
        </div>
      ) : null}
      <LinesWorkspace<TransferLine>
        api={api}
        editable={editable}
        money={(t) => `${Number(t).toLocaleString('en-KE')} units`}
        noun="product"
        removable={!receiving}
        {...(receiving ? { quickSearches: [{ label: 'Short only', query: '@short' }, { label: 'Still on its way', query: '@waiting' }], importWords: { title: 'Paste or scan what arrived', help: <>One product a row: <strong>code, quantity</strong>. The code is the item&apos;s SKU or stock code and the quantity is what arrived, in the stock unit. Counts are kept until you record them.</>, done: 'counted', verb: 'Count', busy: 'Counting…' } } : {})}
        onTotal={changed}
        head={
          <>
            <th scope="col" className={`${headCell} text-left`}>
              Product
            </th>
            <th scope="col" className={`${headCell} ${moved ? 'w-24 2xl:w-36' : 'w-32'} text-right`}>
              {moved ? 'Asked' : 'Quantity'}
            </th>
            <th scope="col" className={`${headCell} ${moved ? 'w-24 2xl:w-28' : 'w-44'} text-left`}>
              Unit
            </th>
            {moved && receiving ? (
              <>
                <th scope="col" className={`${headCell} w-24 text-right 2xl:w-32`}>
                  Received
                </th>
                <th scope="col" className={`${headCell} w-24 text-right 2xl:w-32`}>
                  On its way
                </th>
                <th scope="col" className={`${headCell} w-32 text-right 2xl:w-40`}>
                  Arriving now
                </th>
                <th scope="col" className={`${headCell} w-24 text-left`}>
                  Stock unit
                </th>
              </>
            ) : null}
            {moved && !receiving ? (
              <>
                <th scope="col" className={`${headCell} w-20 text-right 2xl:w-32`}>
                  Sent
                </th>
                <th scope="col" className={`${headCell} w-24 text-right 2xl:w-32`}>
                  Received
                </th>
                <th scope="col" className={`${headCell} w-16 text-right 2xl:w-28`}>
                  Lost
                </th>
                <th scope="col" className={`${headCell} w-24 text-right 2xl:w-32`}>
                  Sent back
                </th>
                <th scope="col" className={`${headCell} w-24 text-right 2xl:w-32`}>
                  On its way
                </th>
                <th scope="col" className={`${headCell} w-24 text-left`}>
                  Stock unit
                </th>
              </>
            ) : null}
          </>
        }
        row={(l, edit, problem) => {
          const asked = l.quantity.trim() === '' ? 0 : Number(l.quantity);
          const askedBase = asked * Number(l.perBase);
          const short = moved || !editable ? null : shortfallWords(l.from, askedBase, from.label, l.baseUnit);
          return (
            <>
              <td className={`${cell} col-span-2 min-w-0`}>
                <p className="text-sm font-semibold break-words text-fg-strong">{l.name}</p>
                {l.sku === '' ? null : <p className="font-mono text-xs text-fg-muted">{l.sku}</p>}
                {problem === null ? null : <p className="mt-1 text-xs text-red-700">{problem}</p>}
                {problem === null && short !== null ? (
                  <p role="alert" className="mt-1 text-xs font-medium text-red-700">
                    {short}
                  </p>
                ) : null}
                {moved ? null : <Figures from={from.label} to={to.label} unit={l.baseUnit} here={l.from} there={l.to} />}
              </td>
              <td className={`${cell} min-w-0`}>
                {moved ? (
                  <div className="flex flex-col gap-1">
                    <span className={small}>Asked</span>
                    <p className="flex h-11 items-center justify-end font-mono text-sm tabular-nums text-fg">{figure(Number(l.quantity))}</p>
                    {l.unit !== l.baseUnit && l.baseUnit !== '' ? (
                      <span className="-mt-2 text-right font-mono text-[11px] text-fg-muted tabular-nums">
                        = {figure(Number(l.baseQuantity))} {l.baseUnit}
                      </span>
                    ) : null}
                  </div>
                ) : (
                  <label className="flex flex-col gap-1">
                    <span className={small}>Quantity</span>
                    <input
                      inputMode="decimal"
                      value={l.quantity}
                      disabled={!editable}
                      onChange={(e) => edit({ quantity: e.target.value })}
                      className={num}
                      autoComplete="off"
                      aria-label={`Quantity of line ${String(l.no)}`}
                      aria-invalid={problem !== null || short !== null}
                      onFocus={(e) => e.currentTarget.select()}
                    />
                  </label>
                )}
              </td>
              <td className={`${cell} min-w-0`}>
                <span className={`${small} block`}>Unit</span>
                {editable && !moved ? (
                  <ChoicePicker
                    label={`Unit of line ${String(l.no)}`}
                    hideLabel
                    source="stock-item-units"
                    filters={{ product: l.productId }}
                    choice={l.unit === '' ? null : { id: l.unit, label: l.unit }}
                    onChoice={(c) => c !== null && edit({ unit: c.id, perBase: c.meta?.perBase ?? '1' })}
                    required
                    clearable={false}
                    placeholder="Unit"
                  />
                ) : (
                  <p className="flex h-11 items-center text-sm text-fg">{l.unit}</p>
                )}
              </td>
              {moved && receiving ? (
                <>
                  {([['Received', l.received], ['On its way', l.onItsWay]] as const).map(([label, value]) => (
                    <td key={label} className={`${cell} min-w-0 text-right`}>
                      <span className={`${small} block`}>{label}</span>
                      <p className="flex h-11 items-center justify-end font-mono text-sm tabular-nums text-fg">{Number(value) === 0 ? '' : figure(Number(value))}</p>
                    </td>
                  ))}
                  <td className={`${cell} min-w-0`}>
                    {Number(l.onItsWay) > 0 ? (
                      <label className="flex flex-col gap-1">
                        <span className={small}>Arriving now</span>
                        <input
                          inputMode="decimal"
                          value={l.arriving ?? l.onItsWay}
                          onChange={(e) => edit({ arriving: e.target.value })}
                          className={num}
                          autoComplete="off"
                          aria-label={`Arriving of line ${String(l.no)}`}
                          aria-invalid={problem !== null}
                          onFocus={(e) => e.currentTarget.select()}
                        />
                        {Number(l.arriving ?? l.onItsWay) < Number(l.onItsWay) ? (
                          <span className="text-right text-[11px] font-medium text-amber-700">{figure(Number(l.onItsWay) - Number(l.arriving ?? l.onItsWay))} short</span>
                        ) : null}
                      </label>
                    ) : null}
                  </td>
                  <td className={`${cell} min-w-0`}>
                    <span className={`${small} block`}>Stock unit</span>
                    <p className="flex h-11 items-center text-sm text-fg-muted">{l.baseUnit}</p>
                  </td>
                </>
              ) : null}
              {moved && !receiving ? (
                <>
                  {([['Sent', l.shipped], ['Received', l.received], ['Lost', l.lost], ['Sent back', l.sentBack], ['On its way', l.onItsWay]] as const).map(([label, value]) => (
                    <td key={label} className={`${cell} min-w-0 text-right`}>
                      <span className={`${small} block`}>{label}</span>
                      <p className="flex h-11 items-center justify-end font-mono text-sm tabular-nums text-fg">{Number(value) === 0 ? '' : figure(Number(value))}</p>
                    </td>
                  ))}
                  <td className={`${cell} min-w-0`}>
                    <span className={`${small} block`}>Stock unit</span>
                    <p className="flex h-11 items-center text-sm text-fg-muted">{l.baseUnit}</p>
                  </td>
                </>
              ) : null}
            </>
          );
        }}
        adders={receiving ? undefined : (after) => (
          <div className="space-y-2 rounded-xl border border-line bg-surface p-3">
            <ChoicePicker
              key={picker}
              label="Add a product"
              source="stock-products"
              filters={{ at: from.id }}
              choice={null}
              onChoice={(c) => {
                if (c === null) return;
                void attempt(addTransferItemsAction(id, [{ productId: c.id, quantity: '1' }])).then((res) => {
                  setPicker((n) => n + 1);
                  if (!res.ok) {
                    setNote(res.error);
                    return;
                  }
                  if (!res.data.ok) {
                    setNote(res.data.problems[0]?.message ?? 'That product could not be added.');
                    return;
                  }
                  setNote(`${c.label} added.`);
                  changed(res.data.total);
                  after();
                });
              }}
              placeholder={`Search ${from.label} by name or code: only what it holds is offered`}
            />
            <p className="text-xs text-fg-muted">For a long list, paste it or import a spreadsheet below: one product a row, its code then the quantity.</p>
            {note === null ? null : (
              <p role="status" className="text-sm text-fg-muted">
                {note}
              </p>
            )}
          </div>
        )}
        bulk={(reach: Selector, _label, run) => (receiving ? <ArrivalBulk id={id} reach={reach} run={run} /> : <BulkChanges id={id} reach={reach} run={run} />)}
      />
    </div>
  );
}

function BulkChanges({
  id,
  reach,
  run,
}: {
  id: string;
  reach: Selector;
  run: (call: Promise<{ ok: true; data: { changed: number; skipped: number; total: string } } | { ok: false; error: string }>) => void;
}) {
  const [quantity, setQuantity] = useState('');
  const [unit, setUnit] = useState<Choice | null>(null);
  return (
    <div className="grid gap-3 border-t border-line pt-3 sm:grid-cols-2 xl:grid-cols-3 xl:items-end">
      <div className="flex items-end gap-2">
        <div className="min-w-0 flex-1">
          <label htmlFor={`bulk-qty-${id}`} className="mb-1 block text-xs font-semibold text-fg">
            Set the quantity of all of them to (in each line&rsquo;s unit)
          </label>
          <input id={`bulk-qty-${id}`} className={num} inputMode="decimal" value={quantity} autoComplete="off" onChange={(e) => setQuantity(e.target.value.replace(/[^\d.]/g, ''))} />
        </div>
        <button type="button" className={buttonClass} disabled={quantity === '' || Number(quantity) <= 0} onClick={() => run(attempt(changeTransferLinesAction(id, reach, { quantity })))}>
          Set
        </button>
      </div>
      <div className="flex items-end gap-2">
        <div className="min-w-0 flex-1">
          <ChoicePicker label="Count them all in" source="stock-transfer-units" choice={unit} onChoice={setUnit} clearable={false} placeholder="Choose a unit" />
        </div>
        <button type="button" className={buttonClass} disabled={unit === null} onClick={() => unit !== null && run(attempt(changeTransferLinesAction(id, reach, { unit: unit.label })))}>
          Set
        </button>
      </div>
      <div className="flex items-end">
        <button type="button" className={buttonClass} onClick={() => run(attempt(changeTransferLinesAction(id, reach, { allFree: true })))}>
          Ask for everything free at the sender
        </button>
      </div>
    </div>
  );
}

type Run = (call: Promise<{ ok: true; data: { changed: number; skipped: number; total: string } } | { ok: false; error: string }>) => void;

/** The steps on many counted lines at once: all of it arrived, none of it, or a figure. */
function ArrivalBulk({ id, reach, run }: { id: string; reach: Selector; run: Run }) {
  const [quantity, setQuantity] = useState('');
  const go = (patch: { mode: 'all' | 'none' | 'set'; quantity?: string }) =>
    run(
      attempt(changeArrivalsAction(id, reach, patch)).then((res) => (res.ok ? { ok: true as const, data: { changed: res.data.changed, skipped: res.data.skipped, total: String(Date.now()) } } : res)),
    );
  return (
    <div className="grid gap-3 border-t border-line pt-3 sm:grid-cols-2 xl:grid-cols-3 xl:items-end">
      <div className="flex items-end">
        <button type="button" className={buttonClass} onClick={() => go({ mode: 'all' })}>
          All of it arrived
        </button>
      </div>
      <div className="flex items-end">
        <button type="button" className={buttonClass} onClick={() => go({ mode: 'none' })}>
          None of it arrived
        </button>
      </div>
      <div className="flex items-end gap-2">
        <div className="min-w-0 flex-1">
          <label htmlFor={`bulk-arrive-${id}`} className="mb-1 block text-xs font-semibold text-fg">
            Set what arrived to
          </label>
          <input id={`bulk-arrive-${id}`} className={num} inputMode="decimal" value={quantity} autoComplete="off" onChange={(e) => setQuantity(e.target.value.replace(/[^\d.]/g, ''))} />
        </div>
        <button type="button" className={buttonClass} disabled={quantity === ''} onClick={() => go({ mode: 'set', quantity })}>
          Set
        </button>
      </div>
    </div>
  );
}
