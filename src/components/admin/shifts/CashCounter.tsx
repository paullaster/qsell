'use client';

import { useId, useState } from 'react';
import { Plus, X } from 'lucide-react';
import { totalOf } from '@/server/domains/selling/shifts/shift-rules';
import { useCurrencyNote, useMoney } from '@/components/company-currency';
import { buttonClass, fieldClass } from '@/components/ui/screen-kit';

/** What the screen sends for a count: the notes and coins, or a quick total. */
export type CountValue = { counted: { value: number; count: number }[] } | { total: number };

interface Row {
  value: string;
  count: string;
}

const EMPTY: Row = { value: '', count: '' };

/** The kinds of note and coin typed so far, each kind once (two rows of the same value are added together). */
function counted(rows: readonly Row[]): { value: number; count: number }[] {
  const byValue = new Map<number, number>();
  for (const row of rows) {
    const value = Number(row.value);
    const count = Number(row.count);
    if (row.value.trim() === '' || !Number.isFinite(value) || value <= 0 || !Number.isInteger(count) || count <= 0) continue;
    byValue.set(value, (byValue.get(value) ?? 0) + count);
  }
  return [...byValue].map(([value, count]) => ({ value, count })).sort((a, b) => b.value - a.value);
}

/**
 * Counting cash: the person enters each kind of note and coin in the drawer with how many there are, and the total grows; or, for a quick
 * count, just a total. The notes and coins are not a list in code: they are whatever the company's currency has. The server checks the
 * count again; this only makes it easy and shows the sum.
 */
export function CashCounter({ label, onChange }: { label: string; onChange: (value: CountValue | null) => void }) {
  const id = useId();
  const money = useMoney();
  const currencyNote = useCurrencyNote();
  const [rows, setRows] = useState<Row[]>([EMPTY]);
  const [quick, setQuick] = useState(false);
  const [total, setTotal] = useState('');
  const sum = totalOf(counted(rows));
  let summary = `Counted: ${money(sum)}`;
  if (quick) summary = total.trim() === '' ? 'Enter the total' : money(Number.isFinite(Number(total)) ? Number(total) : 0);
  const emit = (nextRows: readonly Row[], nextQuick: boolean, nextTotal: string) => {
    if (nextQuick) {
      const t = Number(nextTotal);
      onChange(nextTotal.trim() !== '' && Number.isFinite(t) && t >= 0 ? { total: t } : null);
      return;
    }
    onChange({ counted: counted(nextRows) });
  };
  const change = (next: Row[]) => {
    setRows(next);
    emit(next, false, total);
  };
  return (
    <fieldset className="space-y-2 rounded-lg border border-line p-3">
      <legend className="px-1 text-sm font-medium text-fg">{label}</legend>
      <label className="flex min-h-10 cursor-pointer items-center gap-2 text-sm">
        <input type="checkbox" className="size-4" checked={quick} onChange={(e) => { setQuick(e.target.checked); emit(rows, e.target.checked, total); }} />
        I only have a total
      </label>
      {quick ? (
        <div>
          <label htmlFor={`${id}-total`} className="mb-1 block text-sm text-fg-muted">{`Total counted${currencyNote}`}</label>
          <input id={`${id}-total`} type="number" min={0} step="0.01" className={`${fieldClass} w-48`} value={total} onChange={(e) => { setTotal(e.target.value); emit(rows, true, e.target.value); }} />
        </div>
      ) : (
        <div className="space-y-2">
          {rows.map((row, n) => (
            <div key={n} className="flex flex-wrap items-end gap-2">
              <div>
                <label htmlFor={`${id}-v${String(n)}`} className="mb-1 block text-xs text-fg-muted">Note or coin</label>
                <input id={`${id}-v${String(n)}`} type="number" inputMode="decimal" min={0} step="any" className={`${fieldClass} w-32`} value={row.value} onChange={(e) => change(rows.map((r, i) => (i === n ? { ...r, value: e.target.value } : r)))} />
              </div>
              <div>
                <label htmlFor={`${id}-c${String(n)}`} className="mb-1 block text-xs text-fg-muted">How many</label>
                <input id={`${id}-c${String(n)}`} type="number" inputMode="numeric" min={0} step={1} className={`${fieldClass} w-28`} value={row.count} onChange={(e) => change(rows.map((r, i) => (i === n ? { ...r, count: e.target.value } : r)))} />
              </div>
              {rows.length > 1 ? (
                <button type="button" aria-label={`Remove kind ${String(n + 1)}`} onClick={() => change(rows.filter((_, i) => i !== n))} className={`${buttonClass} min-h-10`}>
                  <X className="size-4" aria-hidden />
                </button>
              ) : null}
            </div>
          ))}
          <button type="button" onClick={() => change([...rows, EMPTY])} className={`${buttonClass} min-h-10 gap-1`}>
            <Plus className="size-4" aria-hidden /> Add another kind
          </button>
        </div>
      )}
      <p className="text-sm font-semibold text-fg-strong" data-testid="counted-total" aria-live="polite">{summary}</p>
    </fieldset>
  );
}
