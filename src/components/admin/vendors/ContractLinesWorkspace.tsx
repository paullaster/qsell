'use client';

import { Tell } from '@/components/feedback/Tell';
import { useMemo, useState } from 'react';
import { Plus } from 'lucide-react';
import {
  addContractItemsAction,
  changeContractLinesAction,
  contractLinesAction,
  importContractRowsAction,
  removeContractLinesAction,
  saveContractLinesAction,
} from '@/server/domains/vendors/contract-actions';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import { LinesWorkspace, type LineBase, type LinesApi, type Selector } from '@/components/ui/lines/LinesWorkspace';
import { attempt, buttonClass, fieldClass } from '@/components/ui/screen-kit';
import type { Choice } from '@/lib/payment-options';

export interface ContractLine extends LineBase {
  productId: string;
  description: string;
  specification: string;
  unit: string;
  unitPrice: string;
  discountPercent: string;
  taxRate: string;
  maxQuantity: string;
  used: string;
  left: string;
}

const num = `${fieldClass} h-11 text-right font-mono tabular-nums`;
const headCell = 'border-b border-line bg-surface-sunken px-2 py-2.5 text-xs font-bold tracking-wider text-fg-subtle uppercase';
const cell = 'border-b border-line px-2 py-2 align-top';
const small = 'text-xs font-semibold text-fg-subtle 2xl:sr-only';

const IMPORT_WORDS = {
  title: 'Paste or import the items covered',
  help: (
    <>
      One item a row: <strong>code, most to order, agreed price, unit</strong>. The code is the item&apos;s SKU or stock code. Leave the most to order empty for no limit on that item; the unit is
      optional and is the item&apos;s own when empty. Tabs, commas and semicolons all work, so a spreadsheet can be pasted as it is.
    </>
  ),
  done: 'added',
  verb: 'Add',
  busy: 'Adding…',
  blankQuantity: '',
};

/**
 * What a vendor contract agrees, item by item: kept on the server as it is written and shown a page at a time, built for contracts that cover ten
 * thousand items or more. A draft is edited in place (changes are saved a moment after the last one); a contract waiting for approval or in force is read
 * here, with what has been ordered on each line.
 */
export function ContractLinesWorkspace({ id, editable, refreshKey, currency }: { id: string; editable: boolean; refreshKey?: number; currency: string }) {
  const api = useMemo<LinesApi<ContractLine>>(
    () => ({
      page: async (q) => {
        const res = await contractLinesAction(id, q);
        return res.ok ? { ok: true, data: { ...res.data, total: '' } } : res;
      },
      save: async (lines) => {
        const res = await saveContractLinesAction(
          id,
          lines.map(({ id: lineId, productId, description, specification, unit, unitPrice, discountPercent, taxRate, maxQuantity }) => ({ id: lineId, productId, description, specification, unit, unitPrice, discountPercent, taxRate, maxQuantity })),
        );
        return res.ok ? { ok: true, data: res.data.ok ? { ok: true as const, total: '' } : { ok: false as const, problems: res.data.problems } } : res;
      },
      importRows: async (rows) => {
        const res = await importContractRowsAction(id, rows);
        return res.ok ? { ok: true, data: { ...res.data, total: '' } } : res;
      },
      remove: async (s) => {
        const res = await removeContractLinesAction(id, s);
        return res.ok ? { ok: true, data: { ...res.data, total: '' } } : res;
      },
    }),
    [id],
  );
  const [picker, setPicker] = useState(0);
  const [note, setNote] = useState<string | null>(null);
  const [item, setItem] = useState<Choice | null>(null);
  const [price, setPrice] = useState('');
  const [limit, setLimit] = useState('');
  const [free, setFree] = useState({ description: '', unit: null as Choice | null, price: '' });

  const addItem = (after: () => void) => {
    if (item === null) return;
    void attempt(addContractItemsAction(id, [{ productId: item.id, unitPrice: price, maxQuantity: limit }])).then((res) => {
      if (!res.ok) {
        setNote(res.error);
        return;
      }
      if (!res.data.ok) {
        setNote(res.data.problems[0]?.message ?? 'That item could not be added.');
        return;
      }
      setNote(`${item.label} added.`);
      setItem(null);
      setPrice('');
      setLimit('');
      setPicker((n) => n + 1);
      after();
    });
  };

  return (
    <LinesWorkspace<ContractLine>
      api={api}
      editable={editable}
      money={(t) => t}
      noun="item"
      refreshKey={refreshKey ?? 0}
      importWords={IMPORT_WORDS}
      tableFrom="2xl"
      head={
        <>
          <th scope="col" className={`${headCell} text-left`}>Item</th>
          <th scope="col" className={`${headCell} w-36 text-left`}>Unit</th>
          <th scope="col" className={`${headCell} w-32 text-right`}>Agreed price{currency === '' ? '' : ` (${currency})`}</th>
          <th scope="col" className={`${headCell} w-24 text-right`}>Discount %</th>
          <th scope="col" className={`${headCell} w-24 text-right`}>Tax %</th>
          <th scope="col" className={`${headCell} w-32 text-right`}>Most to order</th>
          {editable ? null : <th scope="col" className={`${headCell} w-32 text-right`}>Ordered</th>}
          {editable ? null : <th scope="col" className={`${headCell} w-32 text-right`}>Left</th>}
        </>
      }
      row={(l, edit, problem) => (
        <>
          <td className={`${cell} col-span-2 min-w-0`}>
            {l.productId === '' ? null : <p className="mb-1 text-xs font-semibold text-fg-muted">Stock item</p>}
            <label htmlFor={`cd-${l.id}`} className="sr-only">What line {l.no} is</label>
            <input id={`cd-${l.id}`} value={l.description} maxLength={300} disabled={!editable} onChange={(e) => edit({ description: e.target.value })} className={`${fieldClass} h-11`} autoComplete="off" aria-invalid={problem !== null} />
            <label htmlFor={`cs-${l.id}`} className="sr-only">Specification of line {l.no}</label>
            <input id={`cs-${l.id}`} value={l.specification} maxLength={800} disabled={!editable} onChange={(e) => edit({ specification: e.target.value })} className={`${fieldClass} mt-1.5 h-10 text-xs`} autoComplete="off" placeholder={editable ? 'Specification (optional)' : ''} />
            {problem === null ? null : <p className="mt-1 text-xs text-red-700">{problem}</p>}
          </td>
          <td className={`${cell} min-w-0`}>
            <div className="flex flex-col gap-1">
              <span className={small}>Unit</span>
              <ChoicePicker
                label={`Unit of line ${String(l.no)}`}
                hideLabel
                source={l.productId === '' ? 'contract-units' : 'contract-item-units'}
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
          {(
            [
              ['unitPrice', 'Agreed price', l.unitPrice],
              ['discountPercent', 'Discount %', l.discountPercent],
              ['taxRate', 'Tax %', l.taxRate],
              ['maxQuantity', 'Most to order', l.maxQuantity],
            ] as const
          ).map(([key, label, value]) => (
            <td key={key} className={`${cell} min-w-0`}>
              <label className="flex flex-col gap-1">
                <span className={small}>{label}</span>
                <input
                  inputMode="decimal"
                  value={value}
                  disabled={!editable}
                  onChange={(e) => edit({ [key]: e.target.value })}
                  className={num}
                  autoComplete="off"
                  aria-label={`${label} of line ${String(l.no)}`}
                  placeholder={key === 'maxQuantity' && editable ? 'No limit' : ''}
                  onFocus={(e) => e.currentTarget.select()}
                />
              </label>
            </td>
          ))}
          {editable ? null : (
            <td className={`${cell} text-right font-mono tabular-nums`}>
              <span className={small}>Ordered</span>
              {l.used}
            </td>
          )}
          {editable ? null : (
            <td className={`${cell} text-right font-mono tabular-nums`}>
              <span className={small}>Left</span>
              {l.left}
            </td>
          )}
        </>
      )}
      adders={(after) => (
        <div className="space-y-2 rounded-xl border border-line bg-surface p-3">
          <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-[minmax(0,1fr)_9rem_9rem_auto] xl:items-end">
            <ChoicePicker key={picker} label="Add a stock item" source="contract-products" choice={item} onChoice={setItem} placeholder="Search by name or code" />
            <div>
              <label htmlFor={`cadd-p-${id}`} className="mb-1 block text-xs font-semibold text-fg">Agreed price</label>
              <input id={`cadd-p-${id}`} className={num} inputMode="decimal" value={price} autoComplete="off" onChange={(e) => setPrice(e.target.value)} />
            </div>
            <div>
              <label htmlFor={`cadd-l-${id}`} className="mb-1 block text-xs font-semibold text-fg">Most to order</label>
              <input id={`cadd-l-${id}`} className={num} inputMode="decimal" value={limit} placeholder="No limit" autoComplete="off" onChange={(e) => setLimit(e.target.value)} />
            </div>
            <button
              type="button"
              className={`${buttonClass} gap-1.5`}
              disabled={item === null || price.trim() === ''}
              onClick={() => addItem(after)}
            >
              <Plus className="size-4" aria-hidden />
              Add
            </button>
          </div>
          <form
            className="grid gap-2 sm:grid-cols-2 xl:grid-cols-[minmax(0,1fr)_9rem_9rem_auto] xl:items-end"
            aria-label="Add something that is not a stock item"
            onSubmit={(e) => {
              e.preventDefault();
              void attempt(saveContractLinesAction(id, [{ productId: '', description: free.description, specification: '', unit: free.unit?.id ?? '', unitPrice: free.price, discountPercent: '0', taxRate: '0', maxQuantity: '' }])).then((res) => {
                if (!res.ok) {
                  setNote(res.error);
                  return;
                }
                if (!res.data.ok) {
                  setNote(res.data.problems[0]?.message ?? 'That could not be added.');
                  return;
                }
                setNote(`${free.description.trim()} added.`);
                setFree({ description: '', unit: free.unit, price: '' });
                after();
              });
            }}
          >
            <div className="sm:col-span-2 xl:col-span-1">
              <label htmlFor={`cfree-d-${id}`} className="mb-1 block text-xs font-semibold text-fg">Something that is not a stock item</label>
              <input id={`cfree-d-${id}`} className={fieldClass} value={free.description} maxLength={300} autoComplete="off" onChange={(e) => setFree((f) => ({ ...f, description: e.target.value }))} placeholder="A service, or something new" />
            </div>
            <ChoicePicker label="Unit" source="contract-units" choice={free.unit} onChoice={(c) => setFree((f) => ({ ...f, unit: c }))} clearable={false} placeholder="Unit" />
            <div>
              <label htmlFor={`cfree-p-${id}`} className="mb-1 block text-xs font-semibold text-fg">Agreed price</label>
              <input id={`cfree-p-${id}`} className={num} inputMode="decimal" value={free.price} autoComplete="off" onChange={(e) => setFree((f) => ({ ...f, price: e.target.value }))} />
            </div>
            <button type="submit" className={`${buttonClass} gap-1.5`} disabled={free.description.trim().length < 2 || free.unit === null || free.price.trim() === ''}>
              <Plus className="size-4" aria-hidden />
              Add
            </button>
          </form>
          {note === null ? null : <Tell kind="info" title={note} />}
        </div>
      )}
      bulk={(reach: Selector, _label, run) => <ContractBulkChanges id={id} reach={reach} run={run} />}
    />
  );
}

type Run = (call: Promise<{ ok: true; data: { changed: number; skipped: number; total: string } } | { ok: false; error: string }>) => void;

function ContractBulkChanges({ id, reach, run }: { id: string; reach: Selector; run: Run }) {
  const [unit, setUnit] = useState<Choice | null>(null);
  const [values, setValues] = useState({ unitPrice: '', priceChangePercent: '', discountPercent: '', taxRate: '', maxQuantity: '' });
  const go = (patch: Parameters<typeof changeContractLinesAction>[2]) => run(attempt(changeContractLinesAction(id, reach, patch)).then((res) => (res.ok ? { ok: true as const, data: { ...res.data, total: '' } } : res)));
  const one = (key: keyof typeof values, label: string, hint?: string) => (
    <div className="flex items-end gap-2">
      <div className="min-w-0 flex-1">
        <label htmlFor={`cbulk-${key}`} className="mb-1 block text-xs font-semibold text-fg">{label}</label>
        <input id={`cbulk-${key}`} className={num} inputMode="decimal" value={values[key]} placeholder={hint} autoComplete="off" onChange={(e) => setValues((v) => ({ ...v, [key]: e.target.value }))} />
      </div>
      <button type="button" className={buttonClass} disabled={values[key].trim() === '' && key !== 'maxQuantity'} onClick={() => go({ [key]: values[key] })}>Set</button>
    </div>
  );
  return (
    <div className="grid gap-3 border-t border-line pt-3 sm:grid-cols-2 xl:grid-cols-3 xl:items-end">
      <div className="flex items-end gap-2">
        <div className="min-w-0 flex-1">
          <ChoicePicker label="Count them all in" source="contract-units" choice={unit} onChoice={setUnit} clearable={false} placeholder="Choose a unit" />
        </div>
        <button type="button" className={buttonClass} disabled={unit === null} onClick={() => unit !== null && go({ unit: unit.id })}>Set</button>
      </div>
      {one('priceChangePercent', 'Raise or lower the price by %', 'Like 5 or -5')}
      {one('unitPrice', 'Set one agreed price')}
      {one('discountPercent', 'Discount %')}
      {one('taxRate', 'Tax %')}
      {one('maxQuantity', 'Most to order (empty: no limit)')}
    </div>
  );
}
