'use client';

import { useMemo, useState } from 'react';
import { Plus } from 'lucide-react';
import {
  addRequisitionItemsAction,
  changeRequisitionLinesAction,
  importRequisitionRowsAction,
  removeRequisitionLinesAction,
  requisitionLinesAction,
  saveRequisitionLinesAction,
} from '@/server/domains/vendors/requisition-actions';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import {
  LinesWorkspace,
  type LineBase,
  type LinesApi,
  type Selector,
} from '@/components/ui/lines/LinesWorkspace';
import { attempt, buttonClass, fieldClass } from '@/components/ui/screen-kit';
import type { Choice } from '@/lib/payment-options';

export interface ReqLine extends LineBase {
  productId: string;
  description: string;
  specification: string;
  quantity: string;
  unit: string;
  estimatedUnitPrice: string;
  amount: string;
}

const num = `${fieldClass} h-11 text-right font-mono tabular-nums`;
const headCell =
  'border-b border-line bg-surface-sunken px-2 py-2.5 text-xs font-bold tracking-wider text-fg-subtle uppercase';
const cell = 'border-b border-line px-2 py-2 align-top';
const small = 'text-xs font-semibold text-fg-subtle xl:sr-only';

/** The money of a line as typed, to the cent. */
const amountOf = (l: Pick<ReqLine, 'quantity' | 'estimatedUnitPrice'>): string => {
  const q = Number(l.quantity);
  const p = Number(l.estimatedUnitPrice);
  return Number.isFinite(q) && Number.isFinite(p) && l.estimatedUnitPrice.trim() !== ''
    ? (Math.round(q * p * 100) / 100).toLocaleString('en-KE', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      })
    : '';
};

/**
 * The items of a requisition: kept on the server as they are written and shown a page at a time, so ten thousand items cost no more to open
 * than ten. Stock items are added by search; a pasted list or a spreadsheet adds many; a change or a removal reaches every ticked line or every
 * line a search finds.
 */
export function RequisitionLines({
  id,
  editable,
  money,
  onTotal,
  refreshKey,
}: {
  id: string;
  editable: boolean;
  money: (total: string) => string;
  onTotal?: (total: string) => void;
  refreshKey?: number;
}) {
  const api = useMemo<LinesApi<ReqLine>>(
    () => ({
      page: async (q) => {
        const res = await requisitionLinesAction(id, q);
        return res.ok ? { ok: true, data: { ...res.data, rows: res.data.rows } } : res;
      },
      save: async (lines) => {
        const res = await saveRequisitionLinesAction(
          id,
          lines.map(
            ({
              id: lineId,
              productId,
              description,
              specification,
              quantity,
              unit,
              estimatedUnitPrice,
            }) => ({
              id: lineId,
              productId,
              description,
              specification,
              quantity,
              unit,
              estimatedUnitPrice: Number(estimatedUnitPrice) === 0 ? '' : estimatedUnitPrice,
            }),
          ),
        );
        return res.ok
          ? {
              ok: true,
              data: res.data.ok
                ? { ok: true as const, total: res.data.total }
                : { ok: false as const, problems: res.data.problems },
            }
          : res;
      },
      importRows: async (rows) => await importRequisitionRowsAction(id, rows),
      remove: async (s) => await removeRequisitionLinesAction(id, s),
    }),
    [id],
  );
  const [picker, setPicker] = useState(0);
  const [addNote, setAddNote] = useState<string | null>(null);
  const [free, setFree] = useState({
    description: '',
    quantity: '1',
    unit: null as Choice | null,
    price: '',
  });

  return (
    <LinesWorkspace<ReqLine>
      api={api}
      editable={editable}
      money={money}
      noun="item"
      refreshKey={refreshKey ?? 0}
      {...(onTotal === undefined ? {} : { onTotal })}
      head={
        <>
          <th scope="col" className={`${headCell} text-left`}>
            Item
          </th>
          <th scope="col" className={`${headCell} w-28 text-right`}>
            Quantity
          </th>
          <th scope="col" className={`${headCell} w-36 text-left`}>
            Unit
          </th>
          <th scope="col" className={`${headCell} w-36 text-right`}>
            Estimated price each
          </th>
          <th scope="col" className={`${headCell} w-36 text-right`}>
            Estimated amount
          </th>
        </>
      }
      row={(l, edit, problem) => (
        <>
          <td className={`${cell} col-span-2 min-w-0`}>
            {l.productId === '' ? null : (
              <p className="mb-1 text-xs font-semibold text-fg-muted">Stock item</p>
            )}
            <label htmlFor={`d-${l.id}`} className="sr-only">
              What line {l.no} is
            </label>
            <input
              id={`d-${l.id}`}
              value={l.description}
              maxLength={300}
              disabled={!editable}
              onChange={(e) => edit({ description: e.target.value })}
              className={`${fieldClass} h-11`}
              autoComplete="off"
              aria-invalid={problem !== null}
            />
            {problem === null ? null : <p className="mt-1 text-xs text-red-700">{problem}</p>}
          </td>
          <td className={`${cell} min-w-0`}>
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
                onFocus={(e) => e.currentTarget.select()}
              />
            </label>
          </td>
          <td className={`${cell} min-w-0`}>
            <div className="flex flex-col gap-1">
              <span className={small}>Unit</span>
              <ChoicePicker
                label={`Unit of line ${String(l.no)}`}
                hideLabel
                source={l.productId === '' ? 'requisition-units' : 'requisition-item-units'}
                {...(l.productId === '' ? {} : { filters: { product: l.productId } })}
                choice={l.unit === '' ? null : { id: l.unit, label: l.unit }}
                onChoice={(c) => c !== null && edit({ unit: c.id })}
                disabled={!editable}
                required
                clearable={false}
                placeholder="Unit"
              />
            </div>
          </td>
          <td className={`${cell} min-w-0`}>
            <label className="flex flex-col gap-1">
              <span className={small}>Estimated price each</span>
              <input
                inputMode="decimal"
                value={
                  Number(l.estimatedUnitPrice) === 0 &&
                  l.estimatedUnitPrice.trim() !== '' &&
                  l.estimatedUnitPrice === '0.00'
                    ? ''
                    : l.estimatedUnitPrice
                }
                disabled={!editable}
                onChange={(e) => edit({ estimatedUnitPrice: e.target.value })}
                className={num}
                autoComplete="off"
                aria-label={`Estimated price each of line ${String(l.no)}`}
                onFocus={(e) => e.currentTarget.select()}
              />
            </label>
          </td>
          <td className={`${cell} min-w-0`}>
            <div className="flex flex-col gap-1" aria-live="polite">
              <span className={small}>Estimated amount</span>
              <p className="flex h-11 items-center justify-end font-mono font-bold text-fg-strong tabular-nums">
                {amountOf(l)}
              </p>
            </div>
          </td>
        </>
      )}
      adders={(after) => (
        <div className="space-y-2 rounded-xl border border-line bg-surface p-3">
          <ChoicePicker
            key={picker}
            label="Add a stock item"
            source="requisition-products"
            choice={null}
            onChoice={(c) => {
              if (c === null) return;
              void attempt(
                addRequisitionItemsAction(id, [{ productId: c.id, quantity: '1' }]),
              ).then((res) => {
                setPicker((n) => n + 1);
                if (!res.ok) {
                  setAddNote(res.error);
                  return;
                }
                if (!res.data.ok) {
                  setAddNote(res.data.problems[0]?.message ?? 'That item could not be added.');
                  return;
                }
                setAddNote(`${c.label} added.`);
                onTotal?.(res.data.total);
                after();
              });
            }}
            placeholder="Search by name or code: its unit and usual price come with it"
          />
          <form
            className="grid gap-2 sm:grid-cols-2 xl:grid-cols-[minmax(0,1fr)_7rem_9rem_9rem_auto] xl:items-end"
            aria-label="Add something that is not a stock item"
            onSubmit={(e) => {
              e.preventDefault();
              void attempt(
                saveRequisitionLinesAction(id, [
                  {
                    productId: '',
                    description: free.description,
                    specification: '',
                    quantity: free.quantity,
                    unit: free.unit?.id ?? '',
                    estimatedUnitPrice: free.price,
                  },
                ]),
              ).then((res) => {
                if (!res.ok) {
                  setAddNote(res.error);
                  return;
                }
                if (!res.data.ok) {
                  setAddNote(res.data.problems[0]?.message ?? 'That could not be added.');
                  return;
                }
                setAddNote(`${free.description.trim()} added.`);
                setFree({ description: '', quantity: '1', unit: free.unit, price: '' });
                onTotal?.(res.data.total);
                after();
              });
            }}
          >
            <div className="sm:col-span-2 xl:col-span-1">
              <label htmlFor={`free-d-${id}`} className="mb-1 block text-xs font-semibold text-fg">
                Something that is not a stock item
              </label>
              <input
                id={`free-d-${id}`}
                className={fieldClass}
                value={free.description}
                maxLength={300}
                autoComplete="off"
                onChange={(e) => setFree((f) => ({ ...f, description: e.target.value }))}
                placeholder="A service, or something new"
              />
            </div>
            <div>
              <label htmlFor={`free-q-${id}`} className="mb-1 block text-xs font-semibold text-fg">
                Quantity
              </label>
              <input
                id={`free-q-${id}`}
                className={num}
                inputMode="decimal"
                value={free.quantity}
                autoComplete="off"
                onChange={(e) => setFree((f) => ({ ...f, quantity: e.target.value }))}
              />
            </div>
            <ChoicePicker
              label="Unit"
              source="requisition-units"
              choice={free.unit}
              onChoice={(c) => setFree((f) => ({ ...f, unit: c }))}
              clearable={false}
              placeholder="Unit"
            />
            <div>
              <label htmlFor={`free-p-${id}`} className="mb-1 block text-xs font-semibold text-fg">
                Estimated price each
              </label>
              <input
                id={`free-p-${id}`}
                className={num}
                inputMode="decimal"
                value={free.price}
                autoComplete="off"
                onChange={(e) => setFree((f) => ({ ...f, price: e.target.value }))}
              />
            </div>
            <button
              type="submit"
              className={`${buttonClass} gap-1.5`}
              disabled={free.description.trim().length < 2 || free.unit === null}
            >
              <Plus className="size-4" aria-hidden />
              Add
            </button>
          </form>
          {addNote === null ? null : (
            <p role="status" className="text-sm text-fg-muted">
              {addNote}
            </p>
          )}
        </div>
      )}
      bulk={(reach: Selector, _label, run) => <BulkChanges id={id} reach={reach} run={run} />}
    />
  );
}

function BulkChanges({
  id,
  reach,
  run,
}: {
  id: string;
  reach: Selector;
  run: (
    call: Promise<
      | { ok: true; data: { changed: number; skipped: number; total: string } }
      | { ok: false; error: string }
    >,
  ) => void;
}) {
  const [unit, setUnit] = useState<Choice | null>(null);
  const [price, setPrice] = useState('');
  const [percent, setPercent] = useState('');
  const go = (patch: { unit?: string; estimatedUnitPrice?: string; priceChangePercent?: string }) =>
    run(attempt(changeRequisitionLinesAction(id, reach, patch)));
  return (
    <div className="grid gap-3 border-t border-line pt-3 sm:grid-cols-2 xl:grid-cols-3 xl:items-end">
      <div className="flex items-end gap-2">
        <div className="min-w-0 flex-1">
          <ChoicePicker
            label="Count them all in"
            source="requisition-units"
            choice={unit}
            onChoice={setUnit}
            clearable={false}
            placeholder="Choose a unit"
          />
        </div>
        <button
          type="button"
          className={buttonClass}
          disabled={unit === null}
          onClick={() => unit !== null && go({ unit: unit.id })}
        >
          Set
        </button>
      </div>
      <div className="flex items-end gap-2">
        <div className="min-w-0 flex-1">
          <label htmlFor="bulk-price" className="mb-1 block text-xs font-semibold text-fg">
            Set the estimated price each to
          </label>
          <input
            id="bulk-price"
            className={num}
            inputMode="decimal"
            value={price}
            autoComplete="off"
            onChange={(e) => setPrice(e.target.value.replace(/[^\d.]/g, ''))}
          />
        </div>
        <button
          type="button"
          className={buttonClass}
          disabled={price === ''}
          onClick={() => go({ estimatedUnitPrice: price })}
        >
          Set
        </button>
      </div>
      <div className="flex items-end gap-2">
        <div className="min-w-0 flex-1">
          <label htmlFor="bulk-pct" className="mb-1 block text-xs font-semibold text-fg">
            Raise or lower the price by (%)
          </label>
          <input
            id="bulk-pct"
            className={num}
            inputMode="decimal"
            value={percent}
            autoComplete="off"
            placeholder="10 or -5"
            onChange={(e) => setPercent(e.target.value.replace(/[^\d.-]/g, ''))}
          />
        </div>
        <button
          type="button"
          className={buttonClass}
          disabled={percent === '' || !Number.isFinite(Number(percent))}
          onClick={() => go({ priceChangePercent: percent })}
        >
          Apply
        </button>
      </div>
    </div>
  );
}
