'use client';

import { useMemo, useState } from 'react';
import { Plus } from 'lucide-react';
import {
  addRfqItemsAction,
  changeRfqLinesAction,
  importRfqRowsAction,
  removeRfqLinesAction,
  rfqLinesAction,
  saveRfqLinesAction,
} from '@/server/domains/vendors/rfq-actions';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import {
  LinesWorkspace,
  type LineBase,
  type LinesApi,
  type Selector,
} from '@/components/ui/lines/LinesWorkspace';
import { attempt, buttonClass, fieldClass } from '@/components/ui/screen-kit';
import type { Choice } from '@/lib/payment-options';

export interface RfqLine extends LineBase {
  productId: string;
  description: string;
  specification: string;
  quantity: string;
  unit: string;
  requiredDate: string;
}

const num = `${fieldClass} h-11 text-right font-mono tabular-nums`;
const headCell =
  'border-b border-line bg-surface-sunken px-2 py-2.5 text-xs font-bold tracking-wider text-fg-subtle uppercase';
const cell = 'border-b border-line px-2 py-2 align-top';
const small = 'text-xs font-semibold text-fg-subtle xl:sr-only';

/**
 * What a request for quotation asks for: kept on the server as it is written and shown a page at a time, built for requests of ten thousand lines.
 * A draft is edited in place (changes are saved a moment after the last one); an issued request is read here.
 */
export function RfqLinesWorkspace({
  id,
  editable,
  refreshKey,
}: {
  id: string;
  editable: boolean;
  refreshKey?: number;
}) {
  const api = useMemo<LinesApi<RfqLine>>(
    () => ({
      page: async (q) => {
        const res = await rfqLinesAction(id, q);
        return res.ok ? { ok: true, data: { ...res.data, total: '' } } : res;
      },
      save: async (lines) => {
        const res = await saveRfqLinesAction(
          id,
          lines.map(
            ({
              id: lineId,
              productId,
              description,
              specification,
              quantity,
              unit,
              requiredDate,
            }) => ({
              id: lineId,
              productId,
              description,
              specification,
              quantity,
              unit,
              requiredDate,
            }),
          ),
        );
        return res.ok
          ? {
              ok: true,
              data: res.data.ok
                ? { ok: true as const, total: '' }
                : { ok: false as const, problems: res.data.problems },
            }
          : res;
      },
      importRows: async (rows) => {
        const res = await importRfqRowsAction(id, rows);
        return res.ok ? { ok: true, data: { ...res.data, total: '' } } : res;
      },
      remove: async (s) => {
        const res = await removeRfqLinesAction(id, s);
        return res.ok ? { ok: true, data: { ...res.data, total: '' } } : res;
      },
    }),
    [id],
  );
  const [picker, setPicker] = useState(0);
  const [note, setNote] = useState<string | null>(null);
  const [free, setFree] = useState({ description: '', quantity: '1', unit: null as Choice | null });

  return (
    <LinesWorkspace<RfqLine>
      api={api}
      editable={editable}
      money={(t) => t}
      noun="line"
      refreshKey={refreshKey ?? 0}
      head={
        <>
          <th scope="col" className={`${headCell} text-left`}>
            What is wanted
          </th>
          <th scope="col" className={`${headCell} w-28 text-right`}>
            Quantity
          </th>
          <th scope="col" className={`${headCell} w-36 text-left`}>
            Unit
          </th>
          <th scope="col" className={`${headCell} w-40 text-left`}>
            Needed by
          </th>
        </>
      }
      row={(l, edit, problem) => (
        <>
          <td className={`${cell} col-span-2 min-w-0`}>
            {l.productId === '' ? null : (
              <p className="mb-1 text-xs font-semibold text-fg-muted">Stock item</p>
            )}
            <label htmlFor={`rd-${l.id}`} className="sr-only">
              What line {l.no} is
            </label>
            <input
              id={`rd-${l.id}`}
              value={l.description}
              maxLength={300}
              disabled={!editable}
              onChange={(e) => edit({ description: e.target.value })}
              className={`${fieldClass} h-11`}
              autoComplete="off"
              aria-invalid={problem !== null}
            />
            <label htmlFor={`rs-${l.id}`} className="sr-only">
              Specification of line {l.no}
            </label>
            <input
              id={`rs-${l.id}`}
              value={l.specification}
              maxLength={800}
              disabled={!editable}
              onChange={(e) => edit({ specification: e.target.value })}
              className={`${fieldClass} mt-1.5 h-10 text-xs`}
              autoComplete="off"
              placeholder={editable ? 'Specification (optional)' : ''}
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
                source={l.productId === '' ? 'rfq-units' : 'rfq-item-units'}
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
              <span className={small}>Needed by</span>
              <input
                type="date"
                value={l.requiredDate}
                disabled={!editable}
                onChange={(e) => edit({ requiredDate: e.target.value })}
                className={`${fieldClass} h-11`}
                aria-label={`Line ${String(l.no)} needed by`}
              />
            </label>
          </td>
        </>
      )}
      adders={(after) => (
        <div className="space-y-2 rounded-xl border border-line bg-surface p-3">
          <ChoicePicker
            key={picker}
            label="Add a stock item"
            source="rfq-products"
            choice={null}
            onChoice={(c) => {
              if (c === null) return;
              void attempt(addRfqItemsAction(id, [{ productId: c.id, quantity: '1' }])).then(
                (res) => {
                  setPicker((n) => n + 1);
                  if (!res.ok) {
                    setNote(res.error);
                    return;
                  }
                  if (!res.data.ok) {
                    setNote(res.data.problems[0]?.message ?? 'That item could not be added.');
                    return;
                  }
                  setNote(`${c.label} added.`);
                  after();
                },
              );
            }}
            placeholder="Search by name or code"
          />
          <form
            className="grid gap-2 sm:grid-cols-2 xl:grid-cols-[minmax(0,1fr)_7rem_9rem_auto] xl:items-end"
            aria-label="Add something that is not a stock item"
            onSubmit={(e) => {
              e.preventDefault();
              void attempt(
                saveRfqLinesAction(id, [
                  {
                    productId: '',
                    description: free.description,
                    specification: '',
                    quantity: free.quantity,
                    unit: free.unit?.id ?? '',
                    requiredDate: '',
                  },
                ]),
              ).then((res) => {
                if (!res.ok) {
                  setNote(res.error);
                  return;
                }
                if (!res.data.ok) {
                  setNote(res.data.problems[0]?.message ?? 'That could not be added.');
                  return;
                }
                setNote(`${free.description.trim()} added.`);
                setFree({ description: '', quantity: '1', unit: free.unit });
                after();
              });
            }}
          >
            <div className="sm:col-span-2 xl:col-span-1">
              <label htmlFor={`rfree-d-${id}`} className="mb-1 block text-xs font-semibold text-fg">
                Something that is not a stock item
              </label>
              <input
                id={`rfree-d-${id}`}
                className={fieldClass}
                value={free.description}
                maxLength={300}
                autoComplete="off"
                onChange={(e) => setFree((f) => ({ ...f, description: e.target.value }))}
                placeholder="A service, or something new"
              />
            </div>
            <div>
              <label htmlFor={`rfree-q-${id}`} className="mb-1 block text-xs font-semibold text-fg">
                Quantity
              </label>
              <input
                id={`rfree-q-${id}`}
                className={num}
                inputMode="decimal"
                value={free.quantity}
                autoComplete="off"
                onChange={(e) => setFree((f) => ({ ...f, quantity: e.target.value }))}
              />
            </div>
            <ChoicePicker
              label="Unit"
              source="rfq-units"
              choice={free.unit}
              onChoice={(c) => setFree((f) => ({ ...f, unit: c }))}
              clearable={false}
              placeholder="Unit"
            />
            <button
              type="submit"
              className={`${buttonClass} gap-1.5`}
              disabled={free.description.trim().length < 2 || free.unit === null}
            >
              <Plus className="size-4" aria-hidden />
              Add
            </button>
          </form>
          {note === null ? null : (
            <p role="status" className="text-sm text-fg-muted">
              {note}
            </p>
          )}
        </div>
      )}
      bulk={(reach: Selector, _label, run) => <RfqBulkChanges id={id} reach={reach} run={run} />}
    />
  );
}

function RfqBulkChanges({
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
  const [when, setWhen] = useState('');
  const go = (patch: { unit?: string; requiredDate?: string }) =>
    run(
      attempt(changeRfqLinesAction(id, reach, patch)).then((res) =>
        res.ok ? { ok: true as const, data: { ...res.data, total: '' } } : res,
      ),
    );
  return (
    <div className="grid gap-3 border-t border-line pt-3 sm:grid-cols-2 xl:items-end">
      <div className="flex items-end gap-2">
        <div className="min-w-0 flex-1">
          <ChoicePicker
            label="Count them all in"
            source="rfq-units"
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
          <label htmlFor="rbulk-when" className="mb-1 block text-xs font-semibold text-fg">
            Needed by
          </label>
          <input
            id="rbulk-when"
            type="date"
            className={fieldClass}
            value={when}
            onChange={(e) => setWhen(e.target.value)}
          />
        </div>
        <button
          type="button"
          className={buttonClass}
          disabled={when === ''}
          onClick={() => go({ requiredDate: when })}
        >
          Set
        </button>
      </div>
    </div>
  );
}
