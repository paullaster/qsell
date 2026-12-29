'use client';

import { useCurrencyNote } from '@/components/company-currency';
import { useState } from 'react';
import { checkVanMpesaCodeAction, collectAction, receivedVanMpesaAction, type DayScreen } from '@/server/domains/van-sales/actions';
import { ReceivedPayments, type PickedPayment } from '@/components/admin/cash-sales/till/ReceivedPayments';
import type { OwingView } from '@/server/domains/van-sales/collections';
import { buttonClass, primaryClass } from '@/components/ui/screen-kit';
import { useMoney } from '@/components/company-currency';
import type { DayCall } from './call';

const inputClass = 'min-h-10 w-full rounded-lg border border-line bg-surface px-3 text-sm';

/** What the customer owes (the open invoices, oldest first) and the form to take a payment against it: cash, M-Pesa or card. */
export function CollectForm({ screen, owing, customer, run, onDone, onCancel }: { screen: DayScreen; owing: OwingView; customer: string; run: DayCall; onDone: () => void; onCancel: () => void }) {
  const kes = useMoney();
  const currencyNote = useCurrencyNote();
  const [methodId, setMethodId] = useState(screen.tenders[0]?.id ?? '');
  const [amount, setAmount] = useState('');
  const [reference, setReference] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [key] = useState(() => crypto.randomUUID());
  const [picked, setPicked] = useState<PickedPayment | null>(null);
  const [unverified, setUnverified] = useState<string | null>(null);
  const method = screen.tenders.find((m) => m.id === methodId);
  const checked = method?.verifiedPayments === true;
  const money = Number(amount);
  const settled = !checked || picked !== null || unverified !== null;
  const submit = async () => {
    setBusy(true);
    setProblem(null);
    const answer = await run(collectAction({ dayId: screen.detail.day.id, visitId: owing.visitId, methodId, amount, reference: unverified ?? reference, key, ...(picked === null ? {} : { paymentId: picked.paymentId }), ...(unverified === null ? {} : { unverified: true }) }), `${kes(Number(amount))} was collected from ${customer}.`);
    setBusy(false);
    if (answer === null) onDone();
    else setProblem(answer);
  };
  return (
    <form aria-label={`Collect from ${customer}`} className="space-y-3 rounded-lg border border-line bg-surface-sunken p-3" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <div className="space-y-1">
        <p className="text-sm font-semibold text-fg-strong" data-testid="owing-total">{customer} owes {kes(owing.total)}</p>
        <ul className="space-y-1 text-xs text-fg-muted" aria-label="What is owed">
          {owing.items.map((i) => <li key={i.documentNo} className="flex justify-between gap-3"><span>{i.documentNo}{i.dueDate === null ? '' : ` · due ${i.dueDate}`}</span><span className="font-mono">{kes(i.remaining)}</span></li>)}
        </ul>
      </div>
      <div role="group" aria-label="Paid by" className="flex flex-wrap gap-2">
        {screen.tenders.map((m) => <button key={m.id} type="button" className={methodId === m.id ? primaryClass : buttonClass} aria-pressed={methodId === m.id} onClick={() => { setMethodId(m.id); setPicked(null); setUnverified(null); }}>{m.name}</button>)}
      </div>
      <label className="block text-xs text-fg-muted">Amount paid{currencyNote}
        <input className={inputClass} inputMode="decimal" value={amount} onChange={(e) => { setAmount(e.target.value); setPicked(null); setUnverified(null); }} aria-label="Amount collected" />
      </label>
      {checked ? (
        <div className="space-y-2">
          {picked === null && unverified === null && Number.isFinite(money) && money > 0 ? (
            <ReceivedPayments orMore methodId={methodId} amount={money} taken={[]} kit={{ received: (q) => receivedVanMpesaAction({ dayId: screen.detail.day.id, purpose: 'collect', ...q }), check: (q) => checkVanMpesaCodeAction({ dayId: screen.detail.day.id, purpose: 'collect', ...q }) }} onPick={setPicked} {...(screen.canCloseUnverified ? { onUnverified: setUnverified } : {})} />
          ) : null}
          {picked === null ? null : <p className="text-sm text-fg-strong" data-testid="collect-picked">M-Pesa payment from {picked.name ?? 'the customer'}, {kes(picked.amount)}.</p>}
          {unverified === null ? null : <p className="text-sm text-amber-800" data-testid="collect-unverified">Code {unverified} is not confirmed. The day cannot close until the till&apos;s bank statement settles it.</p>}
        </div>
      ) : null}
      {!checked && method?.requiresReference === true ? (
        <label className="block text-xs text-fg-muted">Reference (M-Pesa code or slip number)
          <input className={inputClass} value={reference} onChange={(e) => setReference(e.target.value)} aria-label="Payment reference" autoComplete="off" />
        </label>
      ) : null}
      {problem === null ? null : <p role="alert" className="text-sm text-red-700">{problem}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={primaryClass} disabled={busy || amount.trim() === '' || !settled}>{busy ? 'Saving…' : 'Collect'}</button>
        <button type="button" className={buttonClass} onClick={onCancel} disabled={busy}>Cancel</button>
      </div>
    </form>
  );
}
