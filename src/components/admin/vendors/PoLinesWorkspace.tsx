'use client';

import { useMemo, useState } from 'react';
import { Plus } from 'lucide-react';
import {
  addPoItemsAction,
  changePoLinesAction,
  importPoRowsAction,
  poLinesAction,
  removePoLinesAction,
  savePoLinesAction,
} from '@/server/domains/vendors/po-actions';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import {
  LinesWorkspace,
  type LineBase,
  type LinesApi,
  type Selector,
} from '@/components/ui/lines/LinesWorkspace';
import { attempt, buttonClass, fieldClass } from '@/components/ui/screen-kit';
import type { Choice } from '@/lib/payment-options';

export interface PoLine extends LineBase {
  productId: string;
  productLabel: string;
  description: string;
  specification: string;
  quantity: string;
  unit: string;
  unitPrice: string;
  discountPercent: string;
  discountAmount: string;
  taxCategoryId: string;
  taxName: string;
  taxRate: string;
  unitSize: string;
  expectedDate: string;
  amount: string;
  received: string;
  invoiced: string;
}

const num = `${fieldClass} h-11 text-right font-mono tabular-nums`;
const headCell =
  'border-b border-line bg-surface-sunken px-2 py-2.5 text-xs font-bold tracking-wider text-fg-subtle uppercase';
const cell = 'border-b border-line px-2 py-2 align-top';
const small = 'text-xs font-semibold text-fg-subtle xl:sr-only';
const money = (n: number): string =>
  n.toLocaleString('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** What a line comes to as it is typed (the server works out the real figure when it saves): quantity times price, less the discount, plus tax. */
const amountOf = (l: PoLine): string => {
  const gross = Math.round(Number(l.unitPrice) * 100) * Number(l.quantity);
  if (!Number.isFinite(gross) || l.unitPrice.trim() === '') return '';
  const off =
    l.discountAmount.trim() !== ''
      ? Math.round(Number(l.discountAmount) * 100)
      : Math.round(gross * (Number(l.discountPercent === '' ? '0' : l.discountPercent) / 100));
  const net = Math.round(gross) - off;
  return money((net + Math.round((net * Number(l.taxRate === '' ? '0' : l.taxRate)) / 100)) / 100);
};

/**
 * The lines of a purchase order, kept on the server as they are written and shown a page at a time, built for orders of ten thousand lines. A
 * draft is edited in place (changes are saved a moment after the last one); a released order is read here with what has come in and been invoiced.
 */
export function PoLinesWorkspace({
  id,
  editable,
  onTotal,
  refreshKey,
}: {
  id: string;
  editable: boolean;
  onTotal?: (total: string) => void;
  refreshKey?: number;
}) {
  const api = useMemo<LinesApi<PoLine>>(
    () => ({
      page: async (q) => await poLinesAction(id, q),
      save: async (lines) => {
        const res = await savePoLinesAction(
          id,
          lines.map(
            ({
              id: lineId,
              productId,
              description,
              specification,
              quantity,
              unit,
              unitSize,
              unitPrice,
              discountPercent,
              discountAmount,
              taxRate,
              taxCategoryId,
              expectedDate,
            }) => ({
              id: lineId,
              productId,
              description,
              specification,
              quantity,
              unit,
              unitSize,
              unitPrice,
              discountPercent,
              discountAmount,
              taxRate,
              taxCategoryId,
              expectedDate,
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
      importRows: async (rows) => await importPoRowsAction(id, rows),
      remove: async (s) => await removePoLinesAction(id, s),
    }),
    [id],
  );
  const [picker, setPicker] = useState(0);
  const [note, setNote] = useState<string | null>(null);
  const [free, setFree] = useState({
    description: '',
    quantity: '1',
    unit: null as Choice | null,
    price: '',
  });

  return (
    <LinesWorkspace<PoLine>
      api={api}
      editable={editable}
      money={(t) => t}
      noun="line"
      refreshKey={refreshKey ?? 0}
      {...(onTotal === undefined ? {} : { onTotal })}
      head={
        <>
          <th scope="col" className={`${headCell} text-left`}>
            Item
          </th>
          <th scope="col" className={`${headCell} w-24 text-right`}>
            Quantity
          </th>
          <th scope="col" className={`${headCell} w-28 text-left`}>
            Unit
          </th>
          <th scope="col" className={`${headCell} w-28 text-right`}>
            Unit price
          </th>
          {editable ? (
            <th scope="col" className={`${headCell} w-24 text-right`}>
              Discount %
            </th>
          ) : null}
          {editable ? (
            <th scope="col" className={`${headCell} w-40 text-left`}>
              Tax
            </th>
          ) : null}
          <th scope="col" className={`${headCell} w-28 text-right`}>
            Line total
          </th>
          {editable ? null : (
            <th scope="col" className={`${headCell} w-24 text-right`}>
              Received
            </th>
          )}
          {editable ? null : (
            <th scope="col" className={`${headCell} w-24 text-right`}>
              Invoiced
            </th>
          )}
        </>
      }
      row={(l, edit, problem) => (
        <>
          <td className={`${cell} col-span-2 min-w-0`}>
            {l.productId === '' ? null : (
              <p className="mb-1 text-xs font-semibold text-fg-muted">
                Stock item
                {l.productLabel !== '' && l.productLabel !== l.description
                  ? `: ${l.productLabel}`
                  : ''}
              </p>
            )}
            <label htmlFor={`d-${l.id}`} className="sr-only">
              What line {l.no} is
            </label>
            <input
              id={`d-${l.id}`}
              value={l.description}
              maxLength={400}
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
                source={l.productId === '' ? 'po-units' : 'po-item-units'}
                {...(l.productId === '' ? {} : { filters: { product: l.productId } })}
                choice={l.unit === '' ? null : { id: l.unit, label: l.unit }}
                onChoice={(c) =>
                  c !== null && edit({ unit: c.id, unitSize: c.meta?.perBase ?? '1' })
                }
                disabled={!editable}
                required
                clearable={false}
                placeholder="Unit"
              />
            </div>
          </td>
          <td className={`${cell} min-w-0`}>
            <label className="flex flex-col gap-1">
              <span className={small}>Unit price</span>
              <input
                inputMode="decimal"
                value={l.unitPrice}
                disabled={!editable}
                onChange={(e) => edit({ unitPrice: e.target.value })}
                className={num}
                autoComplete="off"
                aria-label={`Unit price of line ${String(l.no)}, before discount and tax`}
                onFocus={(e) => e.currentTarget.select()}
              />
            </label>
          </td>
          {editable ? (
            <td className={`${cell} min-w-0`}>
              <label className="flex flex-col gap-1">
                <span className={small}>Discount %</span>
                <input
                  inputMode="decimal"
                  value={l.discountAmount === '' ? String(Number(l.discountPercent)) : ''}
                  placeholder={l.discountAmount === '' ? '0' : `${l.discountAmount} off`}
                  onChange={(e) => edit({ discountPercent: e.target.value, discountAmount: '' })}
                  className={num}
                  autoComplete="off"
                  aria-label={`Discount percentage on line ${String(l.no)}`}
                />
              </label>
            </td>
          ) : null}
          {editable ? (
            <td className={`${cell} min-w-0`}>
              <div className="flex flex-col gap-1">
                <span className={small}>Tax</span>
                <ChoicePicker
                  label={`Tax of line ${String(l.no)}`}
                  hideLabel
                  source="po-taxes"
                  choice={
                    l.taxCategoryId === ''
                      ? null
                      : {
                          id: l.taxCategoryId,
                          label:
                            l.taxName === ''
                              ? `${String(Number(l.taxRate))}%`
                              : `${l.taxName} (${String(Number(l.taxRate))}%)`,
                        }
                  }
                  onChoice={(c) =>
                    edit({
                      taxCategoryId: c?.id ?? '',
                      taxName: c?.label ?? '',
                      taxRate: c?.meta?.rate ?? '0',
                    })
                  }
                  placeholder="Tax"
                  clearable={false}
                />
              </div>
            </td>
          ) : null}
          <td className={`${cell} min-w-0`}>
            <div className="flex flex-col gap-1" aria-live="polite">
              <span className={small}>Line total</span>
              <p className="flex h-11 items-center justify-end font-mono font-bold text-fg-strong tabular-nums">
                {editable ? amountOf(l) : money(Number(l.amount))}
              </p>
            </div>
          </td>
          {editable ? null : (
            <td className={`${cell} min-w-0 text-right font-mono tabular-nums`}>
              <span className={small}>Received</span>
              <span
                className={`mt-2 block ${Number(l.received) >= Number(l.quantity) ? 'font-semibold text-emerald-700' : ''}`}
              >
                {Number(l.received)}
              </span>
            </td>
          )}
          {editable ? null : (
            <td className={`${cell} min-w-0 text-right font-mono tabular-nums`}>
              <span className={small}>Invoiced</span>
              <span
                className={`mt-2 block ${Number(l.invoiced) >= Number(l.quantity) ? 'font-semibold text-emerald-700' : ''}`}
              >
                {Number(l.invoiced)}
              </span>
            </td>
          )}
        </>
      )}
      adders={(after) => (
        <div className="space-y-2 rounded-xl border border-line bg-surface p-3">
          <ChoicePicker
            key={picker}
            label="Add a stock item"
            source="po-products"
            choice={null}
            onChoice={(c) => {
              if (c === null) return;
              void attempt(addPoItemsAction(id, [{ productId: c.id, quantity: '1' }])).then(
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
                  setNote(
                    `${c.label} added with its unit, the price last paid to this vendor and its tax.`,
                  );
                  onTotal?.(res.data.total);
                  after();
                },
              );
            }}
            placeholder="Search by name or code"
          />
          <form
            className="grid gap-2 sm:grid-cols-2 xl:grid-cols-[minmax(0,1fr)_7rem_9rem_9rem_auto] xl:items-end"
            aria-label="Add a line that is not a stock item"
            onSubmit={(e) => {
              e.preventDefault();
              void attempt(
                savePoLinesAction(id, [
                  {
                    productId: '',
                    description: free.description,
                    specification: '',
                    quantity: free.quantity,
                    unit: free.unit?.id ?? '',
                    unitSize: '1',
                    unitPrice: free.price,
                    discountPercent: '0',
                    discountAmount: '',
                    taxRate: '0',
                    taxCategoryId: '',
                    expectedDate: '',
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
                setNote(`${free.description.trim()} added. Choose its tax on the line.`);
                setFree({ description: '', quantity: '1', unit: free.unit, price: '' });
                onTotal?.(res.data.total);
                after();
              });
            }}
          >
            <div className="sm:col-span-2 xl:col-span-1">
              <label htmlFor={`pfree-d-${id}`} className="mb-1 block text-xs font-semibold text-fg">
                A line that is not a stock item
              </label>
              <input
                id={`pfree-d-${id}`}
                className={fieldClass}
                value={free.description}
                maxLength={300}
                autoComplete="off"
                onChange={(e) => setFree((f) => ({ ...f, description: e.target.value }))}
                placeholder="A service, delivery or anything not kept in stock"
              />
            </div>
            <div>
              <label htmlFor={`pfree-q-${id}`} className="mb-1 block text-xs font-semibold text-fg">
                Quantity
              </label>
              <input
                id={`pfree-q-${id}`}
                className={num}
                inputMode="decimal"
                value={free.quantity}
                autoComplete="off"
                onChange={(e) => setFree((f) => ({ ...f, quantity: e.target.value }))}
              />
            </div>
            <ChoicePicker
              label="Unit"
              source="po-units"
              choice={free.unit}
              onChoice={(c) => setFree((f) => ({ ...f, unit: c }))}
              clearable={false}
              placeholder="Unit"
            />
            <div>
              <label htmlFor={`pfree-p-${id}`} className="mb-1 block text-xs font-semibold text-fg">
                Unit price
              </label>
              <input
                id={`pfree-p-${id}`}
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
              disabled={
                free.description.trim().length < 2 || free.unit === null || free.price.trim() === ''
              }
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
      bulk={(reach: Selector, _label, run) => <PoBulkChanges id={id} reach={reach} run={run} />}
    />
  );
}

function PoBulkChanges({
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
  const [tax, setTax] = useState<Choice | null>(null);
  const [discount, setDiscount] = useState('');
  const [percent, setPercent] = useState('');
  const [when, setWhen] = useState('');
  const go = (patch: Record<string, string>) => run(attempt(changePoLinesAction(id, reach, patch)));
  return (
    <div className="grid gap-3 border-t border-line pt-3 sm:grid-cols-2 xl:grid-cols-4 xl:items-end">
      <div className="flex items-end gap-2">
        <div className="min-w-0 flex-1">
          <ChoicePicker
            label="Set the tax to"
            source="po-taxes"
            choice={tax}
            onChoice={setTax}
            clearable={false}
            placeholder="Choose a tax"
          />
        </div>
        <button
          type="button"
          className={buttonClass}
          disabled={tax === null}
          onClick={() => tax !== null && go({ taxCategoryId: tax.id })}
        >
          Set
        </button>
      </div>
      <div className="flex items-end gap-2">
        <div className="min-w-0 flex-1">
          <label htmlFor="pbulk-disc" className="mb-1 block text-xs font-semibold text-fg">
            Give a discount of (%)
          </label>
          <input
            id="pbulk-disc"
            className={num}
            inputMode="decimal"
            value={discount}
            autoComplete="off"
            onChange={(e) => setDiscount(e.target.value.replace(/[^\d.]/g, ''))}
          />
        </div>
        <button
          type="button"
          className={buttonClass}
          disabled={discount === ''}
          onClick={() => go({ discountPercent: discount })}
        >
          Set
        </button>
      </div>
      <div className="flex items-end gap-2">
        <div className="min-w-0 flex-1">
          <label htmlFor="pbulk-pct" className="mb-1 block text-xs font-semibold text-fg">
            Raise or lower the price by (%)
          </label>
          <input
            id="pbulk-pct"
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
      <div className="flex items-end gap-2">
        <div className="min-w-0 flex-1">
          <label htmlFor="pbulk-when" className="mb-1 block text-xs font-semibold text-fg">
            Goods wanted by
          </label>
          <input
            id="pbulk-when"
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
          onClick={() => go({ expectedDate: when })}
        >
          Set
        </button>
      </div>
    </div>
  );
}
