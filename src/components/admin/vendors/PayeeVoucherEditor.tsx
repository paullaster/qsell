'use client';

import { useRouter } from 'next/navigation';
import { useId, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { savePayeeVoucherAction, submitVoucherAction, type paymentAction } from '@/server/domains/vendors/payment-actions';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import { DuplicatePanel } from '@/components/admin/vendors/DuplicatePanel';
import { VoucherDocuments } from '@/components/admin/vendors/VoucherDocuments';
import { SegmentedChoice } from '@/components/ui/SegmentedChoice';
import { Field, Message, attempt, buttonClass, cardClass, fieldClass, money, primaryClass, type Notice } from '@/components/ui/screen-kit';
import { needsThreePeople, toCents, fromCents, PAYEE_TYPE, type PayeeType } from '@/lib/vendor-payment';
import type { Choice } from '@/lib/payment-options';

type View = Extract<Awaited<ReturnType<typeof paymentAction>>, { ok: true }>['data'];
export type OtherPayee = Exclude<PayeeType, 'vendor' | 'custodian'>;
export const OTHER_PAYEES: readonly { value: OtherPayee; label: string }[] = [
  { value: 'employee', label: PAYEE_TYPE.employee },
  { value: 'authority', label: PAYEE_TYPE.authority },
  { value: 'other', label: PAYEE_TYPE.other },
];

interface Line {
  key: string;
  description: string;
  account: Choice | null;
  amount: string;
}
let counter = 0;
const blank = (): Line => ({ key: `n${String(++counter)}`, description: '', account: null, amount: '' });

/** A payment to someone who is not a supplier: who, how it is paid, and the lines, each with the account it is charged to. Another person approves it before it can be paid. */
export function PayeeVoucherEditor({ view, type, onType }: { view: View; type: OtherPayee; onType?: (t: OtherPayee) => void }) {
  const uid = useId();
  const router = useRouter();
  const found = view.found;
  const [notice, setNotice] = useState<Notice>(null);
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState(found?.payee.name ?? '');
  const [method, setMethod] = useState<Choice | null>(found === null ? null : { id: found.voucher.methodId, label: found.methodName });
  const [destination, setDestination] = useState(found?.voucher.destination ?? '');
  const [narration, setNarration] = useState(found?.voucher.narration ?? '');
  const [lines, setLines] = useState<Line[]>(() => (found === null || found.payeeLines.length === 0 ? [blank()] : found.payeeLines.map((l) => ({ key: l.id, description: l.description, account: { id: l.glAccountId, label: l.account }, amount: l.amount }))));
  const total = lines.reduce((n, l) => n + (/^\d+(\.\d{1,2})?$/.test(l.amount.trim()) ? toCents(l.amount) : 0), 0);
  const patch = (key: string, p: Partial<Line>) => setLines((x) => x.map((l) => (l.key === key ? { ...l, ...p } : l)));

  const save = async (): Promise<string | null> => {
    const res = await attempt(savePayeeVoucherAction(found?.voucher.id ?? null, { payeeType: type, payeeName: name, methodId: method?.id ?? '', destination, narration }, lines.map((l) => ({ description: l.description, glAccountId: l.account?.id ?? '', amount: l.amount }))));
    if (!res.ok) {
      setNotice({ kind: 'error', text: res.error });
      return null;
    }
    return res.data.id;
  };
  const [lookAlike, setLookAlike] = useState<{ id: string; message: string } | null>(null);
  const run = async (send: boolean, reason?: string) => {
    setBusy(true);
    setNotice(null);
    setLookAlike(null);
    const id = lookAlike === null ? await save() : lookAlike.id;
    if (id !== null && send) {
      const sent = await attempt(submitVoucherAction(id, reason));
      if (!sent.ok) {
        if ('code' in sent && sent.code === 'DUPLICATE') setLookAlike({ id, message: sent.error });
        else setNotice({ kind: 'error', text: sent.error });
        setBusy(false);
        if (found === null && !('code' in sent && sent.code === 'DUPLICATE')) router.push(`/admin/vendors/payments/${id}`);
        return;
      }
    }
    setBusy(false);
    if (id === null) return;
    if (found === null || send) router.push(`/admin/vendors/payments/${id}`);
    else setNotice({ kind: 'ok', text: 'Saved.' });
  };
  const ready = name.trim().length >= 2 && method !== null && lines.every((l) => l.description.trim().length >= 3 && l.account !== null && toCents(l.amount) > 0);

  return (
    <section className="space-y-4" aria-label="Payment to a payee">
      <Message notice={notice} />
      {lookAlike === null ? null : <DuplicatePanel message={lookAlike.message} canOverride={view.can.overrideDuplicate} busy={busy} onSend={(reason) => void run(true, reason)} onKeep={() => setLookAlike(null)} />}
      <div className={`${cardClass} space-y-3`}>
        {onType === undefined ? null : <SegmentedChoice label="Who is paid" value={type} options={OTHER_PAYEES} onChange={onType} />}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <Field id={`${uid}-name`} label="Paid to" hint={type === 'employee' ? 'The employee’s name' : 'The name of the person or body'}><input id={`${uid}-name`} value={name} maxLength={120} onChange={(e) => setName(e.target.value)} className={fieldClass} autoComplete="off" /></Field>
          <ChoicePicker label="How it will be paid" emptyMessage="No way of paying is set up for staff yet. Switch on paying staff for a payment method that has an open bank account." listHref="/admin/settings/payments" listLabel="Open payment methods" source="staff-payment-methods" choice={method} onChoice={setMethod} placeholder="Choose a way of paying" />
          <Field id={`${uid}-dest`} label="Paid into (optional)" hint="The account or reference the approver can check"><input id={`${uid}-dest`} value={destination} maxLength={300} onChange={(e) => setDestination(e.target.value)} className={fieldClass} autoComplete="off" /></Field>
          <Field id={`${uid}-note`} label="Note (optional)"><input id={`${uid}-note`} value={narration} maxLength={500} onChange={(e) => setNarration(e.target.value)} className={fieldClass} autoComplete="off" /></Field>
        </div>
      </div>

      <div className={`${cardClass} space-y-3`}>
        <h2 className="text-sm font-bold text-fg-strong">What is paid</h2>
        <ul className="space-y-2" aria-label="Lines">
          {lines.map((l, i) => (
            <li key={l.key} className="grid grid-cols-1 items-end gap-2 rounded-lg border border-line p-3 md:grid-cols-[minmax(0,2fr)_minmax(0,1.4fr)_9rem_auto]">
              <Field id={`${uid}-d${String(i)}`} label={`Line ${String(i + 1)}: what it is for`}><input id={`${uid}-d${String(i)}`} value={l.description} maxLength={300} onChange={(e) => patch(l.key, { description: e.target.value })} className={fieldClass} autoComplete="off" /></Field>
              <ChoicePicker label="Charged to" source="payable-gl-accounts" choice={l.account} onChoice={(c) => patch(l.key, { account: c })} placeholder="Search accounts" />
              <Field id={`${uid}-a${String(i)}`} label="Amount"><input id={`${uid}-a${String(i)}`} inputMode="decimal" value={l.amount} onChange={(e) => patch(l.key, { amount: e.target.value })} className={`${fieldClass} text-right tabular-nums`} autoComplete="off" /></Field>
              <button type="button" className={`${buttonClass} h-10 w-10 px-0`} disabled={lines.length === 1} aria-label={`Remove line ${String(i + 1)}`} onClick={() => setLines((x) => x.filter((y) => y.key !== l.key))}><Trash2 className="size-4" aria-hidden /></button>
            </li>
          ))}
        </ul>
        <button type="button" className={`${buttonClass} gap-1.5`} onClick={() => setLines((x) => [...x, blank()])}><Plus className="size-4" aria-hidden />Add a line</button>
      </div>

      {found === null ? null : <VoucherDocuments voucherId={found.voucher.id} documents={view.documents} canAdd canRemove />}
      <div className={`${cardClass} flex flex-wrap items-center justify-between gap-3`}>
        <p className="text-sm text-fg" aria-live="polite">Total to pay: <span className="text-lg font-bold tabular-nums">{money(fromCents(total))}</span>{needsThreePeople(total, view.thresholdCents) ? <span className="block text-xs text-amber-700">This is large enough that a third person, who neither prepares nor approves it, has to pay it.</span> : null}</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={primaryClass} disabled={busy || !ready} onClick={() => void run(true)}>Send for approval</button>
          <button type="button" className={buttonClass} disabled={busy} onClick={() => void run(false)}>Save as a draft</button>
        </div>
      </div>
    </section>
  );
}
