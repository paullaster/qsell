'use client';

import { use, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Pencil, Plus, Search } from 'lucide-react';
import type { CurrencyConfig } from '@/types/index';
import type { FinanceLink } from '@/server/domains/currencies/service';
import { createCurrencyAction, updateCurrencyAction, deleteCurrencyAction } from '@/server/actions';
import { isoCurrency } from '@/lib/iso-currencies';
import { has } from '@/lib/values';
import { formatPriceWithCurrency } from '@/lib/currency';
import { DataList, type Column } from '@/components/ui/data-list/DataList';
import { Modal } from '@/components/ui/Modal';
import { InlineConfirm } from '@/components/ui/InlineConfirm';
import { SegmentedChoice } from '@/components/ui/SegmentedChoice';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import type { Choice } from '@/lib/payment-options';
import { Chip, Field, PageHeader, buttonClass, cardClass, fieldClass, primaryClass } from '@/components/ui/screen-kit';
import { CountryCurrencies } from '@/components/admin/CountryCurrencies';

const FINANCE_RATES = '/admin/finance/exchange-rates';
const FINANCE_SETUP = '/admin/finance';

interface AdminCurrenciesProps {
  currenciesPromise: Promise<CurrencyConfig[]>;
  /** The company's own currency: the one source (rule 29), null until the books are set up. */
  linkPromise: Promise<FinanceLink>;
  onRefreshAll: () => void;
}

interface Draft {
  code: Choice | null;
  name: string;
  symbol: string;
  decimals: string;
  /** How many of the company's currency one of this currency is worth; typed, so it is kept as text. */
  worth: string;
  placement: 'prefix' | 'suffix';
  enabled: boolean;
}

const EMPTY: Draft = { code: null, name: '', symbol: '', decimals: '', worth: '', placement: 'prefix', enabled: true };

const asDraft = (c: CurrencyConfig): Draft => ({
  code: { id: c.code, label: c.code },
  name: c.name,
  symbol: c.symbol,
  decimals: String(c.decimalDigits),
  worth: c.exchangeRate > 0 ? String(Number((1 / c.exchangeRate).toFixed(6))) : '',
  placement: c.symbolPosition,
  enabled: c.isEnabled,
});

/** Under a currency's rate: whether the books' rate decides it (and links to it) or it is typed on this screen. */
function RateSource({ currency, base }: { currency: CurrencyConfig; base: string | null }) {
  if (currency.isBaseCurrency) return null;
  if (currency.financeRate == null) {
    return <p className="mt-0.5 text-xs text-fg-subtle">Typed here. No rate in Finance yet, so documents in {currency.code} cannot be booked.</p>;
  }
  return (
    <p className="mt-0.5 text-xs text-fg-muted">
      <Link href={FINANCE_RATES} className="font-semibold text-indigo-600 hover:underline focus-visible:outline-2 focus-visible:outline-indigo-500" aria-label={`The rate of ${currency.code} comes from Finance, exchange rates`}>
        From Finance
      </Link>
      : 1 {currency.code} = {Number(currency.financeRate.rate)} {base ?? ''} since {currency.financeRate.since}
    </p>
  );
}

export function AdminCurrencies({ currenciesPromise, linkPromise, onRefreshAll }: AdminCurrenciesProps) {
  const loaded = use(currenciesPromise);
  const { financeBase: base } = use(linkPromise);
  const [currencies, setCurrencies] = useState<CurrencyConfig[]>(loaded);
  useEffect(() => setCurrencies(loaded), [loaded]);
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<CurrencyConfig | 'new' | null>(null);
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [amount, setAmount] = useState('1000');

  const own = currencies.find((c) => c.code === base);
  const shown = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return currencies.filter((c) => needle === '' || c.code.toLowerCase().includes(needle) || c.name.toLowerCase().includes(needle) || c.symbol.toLowerCase().includes(needle));
  }, [currencies, query]);

  const open = (target: CurrencyConfig | 'new') => {
    setError(null);
    setNote(null);
    setDraft(target === 'new' ? EMPTY : asDraft(target));
    setEditing(target);
  };
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft((prev) => ({ ...prev, [key]: value }));
  const pick = (choice: Choice | null) => {
    const known = choice === null ? undefined : isoCurrency(choice.id);
    setDraft((prev) => ({ ...prev, code: choice, ...(known === undefined ? {} : { name: known.name, symbol: known.symbol, decimals: String(known.decimals) }) }));
  };

  const current = editing !== null && editing !== 'new' ? editing : null;
  const decided = current?.financeRate != null;
  const worth = Number(draft.worth);

  const save = async (event: React.SyntheticEvent) => {
    event.preventDefault();
    if (editing === null || draft.code === null) {
      setError('Choose the currency from the list.');
      return;
    }
    const isOwn = editing !== 'new' && editing.code === base;
    if (!isOwn && !decided && !(worth > 0)) {
      setError(`Enter how many ${base ?? 'of the company’s currency'} one ${draft.code.id} is worth.`);
      return;
    }
    setBusy(true);
    setError(null);
    const rate = isOwn || decided ? undefined : 1 / worth;
    const decimalDigits = Number(draft.decimals);
    const fields = { name: draft.name.trim(), symbol: draft.symbol.trim(), decimalDigits, symbolPosition: draft.placement, isEnabled: draft.enabled };
    const result =
      editing === 'new'
        ? await createCurrencyAction({ ...fields, code: draft.code.id, exchangeRate: rate ?? 1, isBaseCurrency: false, updatedAt: '' })
        : await updateCurrencyAction(editing.code, { ...fields, ...(rate === undefined ? {} : { exchangeRate: rate }) });
    setBusy(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setEditing(null);
    setNote(editing === 'new' ? `${draft.code.id} is on the list.` : `${draft.code.id} is saved.`);
    onRefreshAll();
  };

  const remove = async (code: string) => {
    setBusy(true);
    const result = await deleteCurrencyAction(code);
    setBusy(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setError(null);
    setNote(`${code} is removed from the list.`);
    onRefreshAll();
  };

  const columns: Column<CurrencyConfig>[] = [
    {
      id: 'currency',
      header: 'Currency',
      card: 'title',
      cell: (c) => (
        <span>
          <span className="font-bold text-fg-strong">{c.code}</span> <span className="text-fg-muted">{c.name}</span>
          {c.code === base ? <span className="ml-2 align-middle"><Chip tone="amber">The company’s currency</Chip></span> : null}
        </span>
      ),
    },
    { id: 'symbol', header: 'Symbol', cell: (c) => c.symbol, width: 'w-24' },
    {
      id: 'rate',
      header: 'Rate',
      card: 'detail',
      cell: (c) =>
        c.code === base ? (
          'Always 1'
        ) : (
          <div>
            <p className="tabular-nums text-fg-strong">
              1 {c.code} = {c.exchangeRate > 0 ? Number((1 / c.exchangeRate).toFixed(6)) : 0} {base ?? ''}
            </p>
            <RateSource currency={c} base={base} />
          </div>
        ),
    },
    { id: 'status', header: 'Use', card: 'status', cell: (c) => <Chip tone={c.isEnabled ? 'green' : 'gray'}>{c.isEnabled ? 'Switched on' : 'Switched off'}</Chip>, width: 'w-36' },
    {
      id: 'actions',
      header: 'Actions',
      card: 'end',
      width: 'w-48',
      cell: (c) => (
        <span className="relative z-10 flex items-center gap-2">
          <button type="button" title="Edit currency" aria-label={`Edit ${c.code}`} onClick={() => open(c)} className={`${buttonClass} min-h-10 gap-1`}>
            <Pencil className="size-4" aria-hidden /> Edit
          </button>
          {c.code === base ? null : <InlineConfirm label={`Remove ${c.code} from the list`} action="Remove" confirm="Remove it" busy={busy} onConfirm={() => void remove(c.code)} />}
        </span>
      ),
    },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Currencies and exchange rates"
        intro={base === null ? undefined : 'Documents use the company’s currency unless they are given another one from this list.'}
        actions={
          base === null ? undefined : (
            <button type="button" id="btn-add-currency" onClick={() => open('new')} className={`${primaryClass} gap-2`}>
              <Plus className="size-4" aria-hidden /> Add a currency
            </button>
          )
        }
      />

      {note === null ? null : <p role="status" className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-700 dark:text-emerald-300">{note}</p>}
      {error !== null && editing === null ? <p role="alert" className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-700 dark:text-red-300">{error}</p> : null}

      {base === null ? (
        <section className={cardClass} aria-label="The company’s currency">
          <h2 className="text-base font-bold text-fg-strong">The company’s currency has not been chosen</h2>
          <p className="mt-1 text-sm text-fg-muted">
            Choose it once, when you set up the books. Every document without a currency of its own uses it, and other currencies are added here afterwards.
          </p>
          <Link href={FINANCE_SETUP} className={`${primaryClass} mt-3 inline-flex`}>Set up the books</Link>
        </section>
      ) : (
        <section className={cardClass} aria-label="The company’s currency">
          <p className="text-xs font-semibold tracking-wide text-fg-subtle uppercase">The company’s currency</p>
          <p className="mt-1 text-2xl font-bold text-fg-strong">
            {base} <span className="text-base font-medium text-fg-muted">{own?.name ?? ''}</span>
          </p>
          <p className="mt-1 text-sm text-fg-muted">Chosen once, when the books were set up.</p>
        </section>
      )}

      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-fg-subtle" aria-hidden />
        <input type="search" aria-label="Search currencies" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search by code, name or symbol" className={`${fieldClass} pl-9`} />
      </div>

      <DataList
        label="Currencies"
        rowTestId="currency-row"
        rows={shown}
        rowKey={(c) => c.code}
        columns={columns}
        empty={currencies.length === 0 ? 'No currency is on the list yet.' : 'No currency matches your search.'}
      />

      {own === undefined || shown.length < 2 ? null : (
        <section className={cardClass} aria-label="Check a conversion">
          <h2 className="text-base font-bold text-fg-strong">Check a conversion</h2>
          <div className="mt-2 max-w-xs">
            <Field id="convert-amount" label={`Amount in ${own.code}`}>
              <input id="convert-amount" type="number" min={0} value={amount} onChange={(e) => setAmount(e.target.value)} className={fieldClass} />
            </Field>
          </div>
          <ul className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-4">
            {currencies.filter((c) => c.isEnabled && c.code !== own.code).map((c) => (
              <li key={c.code} className="rounded-lg border border-line bg-surface-sunken px-3 py-2 text-sm">
                <span className="text-fg-muted">{c.code}</span> <span className="font-semibold tabular-nums text-fg-strong">{formatPriceWithCurrency(Number(amount) || 0, c, [])}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {base === null ? null : <CountryCurrencies base={base} currencies={currencies.filter((c) => c.isEnabled)} />}

      {editing === null ? null : (
        <Modal title={current === null ? 'Add a currency' : `Change ${current.code}`} onClose={() => setEditing(null)} wide>
          <form onSubmit={(event) => void save(event)} noValidate className="space-y-4" aria-label={editing === 'new' ? 'Add a currency' : 'Change a currency'}>
            {error === null ? null : <p role="alert" className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-700 dark:text-red-300">{error}</p>}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {editing === 'new' ? (
                <ChoicePicker label="Currency" source="standard-currencies" choice={draft.code} onChoice={pick} placeholder="Search by code or name…" clearable={false} />
              ) : (
                <Field id="cur-code" label="Currency"><input id="cur-code" value={current?.code ?? ''} readOnly className={fieldClass} /></Field>
              )}
              <Field id="cur-name" label="Name"><input id="cur-name" value={draft.name} onChange={(e) => set('name', e.target.value)} className={fieldClass} required /></Field>
              <Field id="cur-symbol" label="Symbol"><input id="cur-symbol" value={draft.symbol} onChange={(e) => set('symbol', e.target.value)} className={fieldClass} required /></Field>
              <Field id="cur-decimals" label="Digits after the point"><input id="cur-decimals" type="number" min={0} max={3} value={draft.decimals} onChange={(e) => set('decimals', e.target.value)} className={fieldClass} required /></Field>
            </div>

            {current !== null && current.code === base ? (
              <p className="rounded-xl border border-line bg-surface/70 p-4 text-sm text-fg-muted">{current.code} is the company’s own currency. Its rate is always 1 and it stays switched on.</p>
            ) : current !== null && current.financeRate != null ? (
              <div className="space-y-1 rounded-xl border border-line bg-surface/70 p-4 text-sm" role="note" aria-label="Where this rate comes from">
                <p className="font-semibold text-fg-strong">The rate comes from Finance</p>
                <p className="text-fg-muted">1 {current.code} = {Number(current.financeRate.rate)} {base ?? ''}, from {current.financeRate.since}. The shop follows it.</p>
                <Link href={FINANCE_RATES} className="font-semibold text-indigo-600 hover:underline">Finance, exchange rates</Link>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field id="cur-worth" label={`${base ?? ''} for one ${draft.code?.id ?? 'unit'}`} hint={worth > 0 ? `So 1 ${base ?? ''} = ${Number((1 / worth).toFixed(8))} ${draft.code?.id ?? ''}.` : undefined}>
                  <input id="cur-worth" type="number" min={0} step="any" inputMode="decimal" value={draft.worth} onChange={(e) => set('worth', e.target.value)} className={fieldClass} placeholder="0.00" required />
                </Field>
              </div>
            )}

            <div className="flex flex-wrap items-end gap-6">
              <SegmentedChoice label="Symbol goes" value={draft.placement} onChange={(v) => set('placement', v)} options={[{ value: 'prefix', label: 'Before the amount' }, { value: 'suffix', label: 'After the amount' }]} />
              <label className="flex min-h-10 items-center gap-2 text-sm font-medium text-fg">
                <input type="checkbox" className="size-5" checked={draft.enabled} disabled={current !== null && current.code === base} onChange={(e) => set('enabled', e.target.checked)} />
                Switched on, so it can be chosen on documents
              </label>
            </div>
            <div className="flex flex-wrap gap-3">
              <button type="submit" disabled={busy || !has(draft.name)} className={primaryClass}>{busy ? 'Saving…' : editing === 'new' ? 'Add currency' : 'Save'}</button>
              <button type="button" onClick={() => setEditing(null)} className={buttonClass}>Cancel</button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
