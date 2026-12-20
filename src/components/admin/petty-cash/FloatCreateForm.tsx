'use client';

import { useId, useState } from 'react';
import { saveFloatAction } from '@/server/domains/petty-cash/actions';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import type { Choice } from '@/lib/payment-options';
import { Field, Message, attempt, buttonClass, fieldClass, primaryClass, type Notice } from '@/components/ui/screen-kit';

const EMPTY = { code: '', name: '', floatAmount: '', perVoucherLimit: '', dailyLimit: '', minimumBalance: '' };

/** The fields of a new float, in columns so the form and its save button are seen together. Used by the page and by the window over the list. */
export function FloatCreateForm({ onSaved, onCancel }: { onSaved: (id: string) => void; onCancel: () => void }) {
  const uid = useId();
  const [f, setF] = useState(EMPTY);
  const [bank, setBank] = useState<Choice | null>(null);
  const [gl, setGl] = useState<Choice | null>(null);
  const [who, setWho] = useState<Choice | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const set = (k: keyof typeof EMPTY) => (e: React.ChangeEvent<HTMLInputElement>) => setF((p) => ({ ...p, [k]: e.target.value }));
  const save = async () => {
    setBusy(true);
    setNotice(null);
    const res = await attempt(saveFloatAction(null, { ...f, bankAccountId: bank?.id ?? '', glAccountId: gl?.id ?? '', custodianId: who?.id ?? '' }));
    setBusy(false);
    if (!res.ok) setNotice({ kind: 'error', text: res.error });
    else onSaved(res.data.id);
  };
  return (
    <form className="space-y-4" aria-label="New float" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <Message notice={notice} />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Field id={`${uid}-c`} label="Code"><input id={`${uid}-c`} value={f.code} maxLength={20} onChange={(e) => setF((p) => ({ ...p, code: e.target.value.toUpperCase() }))} className={`${fieldClass} uppercase`} autoComplete="off" /></Field>
        <Field id={`${uid}-n`} label="Name"><input id={`${uid}-n`} value={f.name} maxLength={120} onChange={set('name')} className={fieldClass} autoComplete="off" /></Field>
        <ChoicePicker label="Looked after by" source="petty-custodians" choice={who} onChoice={setWho} placeholder="Search staff" />
        <Field id={`${uid}-fa`} label="Topped up to"><input id={`${uid}-fa`} inputMode="decimal" value={f.floatAmount} onChange={set('floatAmount')} className={fieldClass} autoComplete="off" /></Field>
        <ChoicePicker label="Cash account the float is kept in" source="petty-cash-accounts" choice={bank} onChoice={setBank} placeholder="A cash account of its own" />
        <ChoicePicker label="Ledger account for the cash" source="petty-cash-gl-accounts" choice={gl} onChoice={setGl} placeholder="Search by number or name" />
        <Field id={`${uid}-pv`} label="Most one voucher may pay"><input id={`${uid}-pv`} inputMode="decimal" value={f.perVoucherLimit} onChange={set('perVoucherLimit')} className={fieldClass} autoComplete="off" /></Field>
        <Field id={`${uid}-dl`} label="Most that may be paid in a day"><input id={`${uid}-dl`} inputMode="decimal" value={f.dailyLimit} onChange={set('dailyLimit')} className={fieldClass} autoComplete="off" /></Field>
        <Field id={`${uid}-mb`} label="Minimum balance" hint="Below it, no new voucher can be written. Leave empty for none."><input id={`${uid}-mb`} inputMode="decimal" value={f.minimumBalance} onChange={set('minimumBalance')} className={fieldClass} autoComplete="off" /></Field>
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={primaryClass} disabled={busy}>{busy ? 'Saving…' : 'Save the float'}</button>
        <button type="button" className={buttonClass} onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}
