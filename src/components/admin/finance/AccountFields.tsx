'use client';

import type { Dispatch, RefObject, SetStateAction } from 'react';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import { draftIsTotal, type AccountDraft } from '@/lib/ledger-forms';
import { Field, fieldClass } from './ui';

/** The fields of an account, the same whether it is being made on its own screen or changed in the list. */
export function AccountFields({ uid, draft, setDraft, firstField }: { uid: string; draft: AccountDraft; setDraft: Dispatch<SetStateAction<AccountDraft | null>>; firstField?: RefObject<HTMLInputElement | null> }) {
  const set = <K extends keyof AccountDraft>(k: K, v: AccountDraft[K]) => setDraft((d) => (d === null ? d : { ...d, [k]: v }));
  const posting = draft.type.id === 'posting';
  const currency = draft.currencyPolicy === 'any' ? null : { id: draft.currencyPolicy, label: draft.currencyPolicy };
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
      <Field id={`${uid}-no`} label="Account number">
        <input ref={firstField} id={`${uid}-no`} value={draft.no} onChange={(e) => set('no', e.target.value)} className={`${fieldClass} font-mono`} disabled={draft.used} required autoFocus autoComplete="off" />
      </Field>
      <div className="sm:col-span-1 xl:col-span-3">
        <Field id={`${uid}-name`} label="Name">
          <input id={`${uid}-name`} value={draft.name} onChange={(e) => set('name', e.target.value)} className={fieldClass} required autoComplete="off" />
        </Field>
      </div>
      <ChoicePicker label="Type" source="gl-account-types" choice={draft.type} onChoice={(c) => set('type', c ?? draft.type)} clearable={false} required disabled={draft.used} />
      {posting ? <ChoicePicker label="Category" source="gl-account-categories" choice={draft.category} onChoice={(c) => set('category', c ?? draft.category)} clearable={false} required /> : null}
      <ChoicePicker label="Normal balance" source="gl-normal-balances" choice={draft.normalBalance} onChoice={(c) => set('normalBalance', c ?? draft.normalBalance)} clearable={false} required disabled={draft.used} />
      {posting ? <ChoicePicker label="Currency" source="gl-account-currencies" choice={currency} onChoice={(c) => set('currencyPolicy', c?.id ?? 'any')} placeholder="Any currency" disabled={draft.used} /> : null}
      {draftIsTotal(draft) ? (
        <div className="sm:col-span-2 xl:col-span-4">
          <Field id={`${uid}-tot`} label="Adds up" hint="Account numbers or ranges, like 1000..1999|2100">
            <input id={`${uid}-tot`} value={draft.totaling} onChange={(e) => set('totaling', e.target.value)} className={`${fieldClass} font-mono`} autoComplete="off" />
          </Field>
        </div>
      ) : null}
      {posting ? (
        <>
          <ChoicePicker label="Dimensions on lines" source="gl-dimension-rules" choice={draft.dimensionRule} onChoice={(c) => set('dimensionRule', c ?? draft.dimensionRule)} clearable={false} required />
          <div className="flex flex-col justify-end gap-1 pb-1 sm:col-span-2">
            <label className="flex min-h-10 items-center gap-2 text-sm text-fg">
              <input type="checkbox" checked={draft.directPosting} onChange={(e) => set('directPosting', e.target.checked)} /> Allow direct posting
            </label>
            <label className="flex min-h-10 items-center gap-2 text-sm text-fg">
              <input type="checkbox" checked={draft.control} onChange={(e) => set('control', e.target.checked)} /> Control account (sub-ledger only)
            </label>
          </div>
        </>
      ) : null}
    </div>
  );
}
