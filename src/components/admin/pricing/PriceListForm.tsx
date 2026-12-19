'use client';

import { useId, useState } from 'react';
import { type PriceListFormInput, type PriceListView, type PricingLookups } from '@/server/domains/pricing/actions';
import { ReasonField, type ReasonValue } from '../settings/numbering/ReasonField';
import { Notice, buttonClass, fieldClass, labelClass, primaryButtonClass, type Message } from '../approvals/shared';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import { SegmentedChoice } from '@/components/ui/SegmentedChoice';
import { useBusinessTimeZone } from '@/components/business-time';
import { fromBusinessInput, toBusinessInput } from '@/lib/visit';
import { ScopeEditor } from './ScopeEditor';
import type { Choice } from '@/lib/payment-options';

/** ISO time → the value a datetime-local input wants: the wall clock of the business's time zone, no seconds. */
export const toLocalInput = (iso: string | null | undefined, timeZone: string) => (iso === null || iso === undefined || iso === '' ? '' : toBusinessInput(iso, timeZone));
/** What was typed in a datetime-local input, read on the business's clock (not the browser's), as an instant. */
export const fromLocalInput = (v: string, timeZone: string) => (v === '' ? null : fromBusinessInput(v, timeZone));

export interface FormResult {
  ok: boolean;
  error?: string;
  issues?: { message: string }[];
}

/** A code made from a name: capitals and digits joined by hyphens, as typed names rarely are. */
export function codeFromName(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toUpperCase()
    .slice(0, 40);
}

const KINDS = [
  { value: 'list' as const, title: 'Price list', text: 'Prices for a customer, a group, a branch or a channel. The most specific list wins.' },
  { value: 'contract' as const, title: 'Contract price', text: 'Agreed with one customer. It outranks every ordinary list.' },
];

/** The same form creates a list and changes one; the code, currency and kind are fixed after creation. */
export function PriceListForm({
  mode,
  initial,
  lookups,
  names,
  submitLabel,
  onSubmit,
  onCancel,
}: {
  mode: 'create' | 'edit';
  initial?: PriceListView;
  lookups: PricingLookups;
  names: Partial<Record<string, Record<string, string>>>;
  submitLabel: string;
  onSubmit: (values: PriceListFormInput, reason: ReasonValue) => Promise<FormResult>;
  onCancel?: () => void;
}) {
  const uid = useId();
  const timeZone = useBusinessTimeZone();
  const [v, setV] = useState({
    code: initial?.code ?? '',
    name: initial?.name ?? '',
    description: initial?.description ?? '',
    kind: initial?.kind ?? ('list' as const),
    taxInclusive: initial?.taxInclusive ?? true,
    quantityMode: initial?.quantityMode ?? ('all_units' as const),
    priority: initial?.priority ?? 0,
    validFrom: toLocalInput(initial?.validFrom, timeZone),
    validTo: toLocalInput(initial?.validTo, timeZone),
    scopes: initial?.scopes ?? {},
  });
  // The currency starts as the company's base currency, and says so; nothing is chosen for a company that has not set one.
  const startCurrency = initial?.currency ?? lookups.baseCurrency;
  const [currency, setCurrency] = useState<Choice | null>(startCurrency === '' ? null : { id: startCurrency, label: startCurrency });
  const [codeTouched, setCodeTouched] = useState(false);
  const [reason, setReason] = useState<ReasonValue>({ code: '', text: '' });
  const [message, setMessage] = useState<Message>(null);
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof typeof v>(k: K, val: (typeof v)[K]) => setV((s) => ({ ...s, [k]: val }));

  const submit = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    setMessage(null);
    if (mode === 'create' && currency === null) {
      setMessage({ kind: 'error', text: 'Choose the currency this list is priced in.' });
      return;
    }
    if (reason.code === '') {
      setMessage({ kind: 'error', text: 'Choose a reason for this change before saving.' });
      return;
    }
    setBusy(true);
    const r = await onSubmit(
      {
        code: v.code,
        name: v.name,
        description: v.description === '' ? null : v.description,
        kind: v.kind,
        currency: currency?.id ?? '',
        taxInclusive: v.taxInclusive,
        quantityMode: v.quantityMode,
        priority: Number.isFinite(v.priority) ? v.priority : 0,
        validFrom: fromLocalInput(v.validFrom, timeZone),
        validTo: fromLocalInput(v.validTo, timeZone),
        scopes: v.scopes,
      },
      reason,
    );
    setBusy(false);
    if (!r.ok) {
      const more = r.issues && r.issues.length > 1 ? ` (${String(r.issues.length)} problems)` : '';
      setMessage({ kind: 'error', text: `${r.error ?? 'That did not work.'}${more}` });
    }
  };

  const panel = 'space-y-3 rounded-xl border border-line bg-surface-raised p-4';
  const panelTitle = 'text-sm font-bold text-fg-strong';
  const hint = 'mt-1 text-xs text-fg-muted';

  return (
    <form onSubmit={submit} className="space-y-4">
      {mode === 'create' ? (
        <fieldset className="grid gap-3 md:grid-cols-2">
          <legend className="sr-only">What kind of price list</legend>
          {KINDS.map((k) => (
            <label key={k.value} className={`flex min-h-16 cursor-pointer items-start gap-3 rounded-xl border p-4 focus-within:outline-2 focus-within:outline-indigo-500 ${v.kind === k.value ? 'border-indigo-500 bg-indigo-500/5' : 'border-line bg-surface-raised hover:bg-hover'}`}>
              <input type="radio" name={`${uid}-kind`} className="mt-1 size-4" checked={v.kind === k.value} onChange={() => set('kind', k.value)} />
              <span>
                <span className="block text-sm font-bold text-fg-strong">{k.title}</span>
                <span className="block text-xs text-fg-muted">{k.text}</span>
              </span>
            </label>
          ))}
        </fieldset>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-3">
        <section className={panel} aria-label="The list">
          <h3 className={panelTitle}>The list</h3>
          <div>
            <label htmlFor={`${uid}-name`} className={labelClass}>
              Name
            </label>
            <input
              id={`${uid}-name`}
              className={fieldClass}
              value={v.name}
              onChange={(e) => {
                set('name', e.target.value);
                if (mode === 'create' && !codeTouched) set('code', codeFromName(e.target.value));
              }}
              placeholder="Wholesale, Nairobi"
              required
              maxLength={120}
              autoComplete="off"
            />
          </div>
          {mode === 'create' ? (
            <div>
              <label htmlFor={`${uid}-code`} className={labelClass}>
                Code
              </label>
              <input
                id={`${uid}-code`}
                className={`${fieldClass} font-mono`}
                value={v.code}
                onChange={(e) => {
                  setCodeTouched(true);
                  set('code', e.target.value.toUpperCase());
                }}
                placeholder="WHOLESALE-NAIROBI"
                required
                maxLength={40}
                autoComplete="off"
              />
              <p className={hint}>Made from the name; change it if you like. It cannot be changed after the list is saved.</p>
            </div>
          ) : null}
          <div>
            <label htmlFor={`${uid}-desc`} className={labelClass}>
              Description
            </label>
            <input id={`${uid}-desc`} className={fieldClass} value={v.description} onChange={(e) => set('description', e.target.value)} placeholder="Optional" autoComplete="off" />
          </div>
        </section>

        <section className={panel} aria-label="The prices">
          <h3 className={panelTitle}>The prices</h3>
          {mode === 'create' ? (
            <div>
              <ChoicePicker
                label="Currency"
                source="price-list-currencies"
                choice={currency}
                onChoice={setCurrency}
                placeholder="Choose a currency"
                required
                clearable={false}
              />
              <p className={hint}>
                {lookups.baseCurrency === ''
                  ? 'No base currency is set for the company yet. Set it under Currencies & FX, then come back; until then choose the currency this list is in.'
                  : `Your company’s base currency is ${lookups.baseCurrency}, so it is offered first. Other currencies are the ones switched on under Currencies & FX. It cannot be changed after the list is saved.`}
              </p>
            </div>
          ) : null}
          <div>
            <SegmentedChoice
              label="Prices in this list"
              value={v.taxInclusive ? 'in' : 'ex'}
              options={[
                { value: 'in', label: 'Include tax' },
                { value: 'ex', label: 'Exclude tax' },
              ]}
              onChange={(x) => set('taxInclusive', x === 'in')}
            />
          </div>
          <div>
            <SegmentedChoice
              label="Quantity breaks work"
              value={v.quantityMode}
              options={[
                { value: 'all_units', label: 'On every unit' },
                { value: 'incremental', label: 'Step by step' },
              ]}
              onChange={(x) => set('quantityMode', x)}
            />
            <p className={hint}>{v.quantityMode === 'all_units' ? 'Buy 100 or more and all of them are at the lower price.' : 'Only the units beyond each break get the lower price.'}</p>
          </div>
        </section>

        <section className={panel} aria-label="When it applies">
          <h3 className={panelTitle}>When it applies</h3>
          <div>
            <label htmlFor={`${uid}-from`} className={labelClass}>
              In force from
            </label>
            <input id={`${uid}-from`} type="datetime-local" className={fieldClass} value={v.validFrom} onChange={(e) => set('validFrom', e.target.value)} />
            <p className={hint}>Business time. Empty means from the moment it is put in force.</p>
          </div>
          <div>
            <label htmlFor={`${uid}-to`} className={labelClass}>
              Until
            </label>
            <input id={`${uid}-to`} type="datetime-local" className={fieldClass} value={v.validTo} onChange={(e) => set('validTo', e.target.value)} />
            <p className={hint}>Leave empty for no end.</p>
          </div>
          <div>
            <label htmlFor={`${uid}-prio`} className={labelClass}>
              Priority
            </label>
            <input id={`${uid}-prio`} type="number" className={fieldClass} value={v.priority} onChange={(e) => set('priority', Number(e.target.value))} />
            <p className={hint}>When two lists tie, the higher number wins.</p>
          </div>
        </section>
      </div>

      <ScopeEditor value={v.scopes} onChange={(s) => set('scopes', s)} lookups={lookups} names={names} />

      <div className="sticky bottom-0 z-10 space-y-3 rounded-xl border border-line bg-surface-raised p-4 shadow-lg">
        <ReasonField
          value={reason}
          onChange={(next) => {
            setReason(next);
            setMessage(null);
          }}
          source="pricing-reasons"
        />
        <Notice message={message} />
        <div className="flex flex-wrap items-center gap-2">
          <button type="submit" className={primaryButtonClass} disabled={busy}>
            {busy ? 'Saving…' : submitLabel}
          </button>
          {onCancel ? (
            <button type="button" className={buttonClass} onClick={onCancel}>
              Cancel
            </button>
          ) : null}
          {mode === 'create' ? <span className="text-xs text-fg-muted">It is saved as a draft that prices nothing until you put it in force.</span> : null}
        </div>
      </div>
    </form>
  );
}
