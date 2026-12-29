'use client';

import { useCurrencyNote } from '@/components/company-currency';
import { useState } from 'react';
import { buttonClass, primaryClass } from '@/components/ui/screen-kit';
import { useMoney } from '@/components/company-currency';
import type { DocBody } from '@/lib/van-sales/offline';
import { collectFormProblem, returnFormProblem, returnLeft, returnLinesOf, returnTotal, type OutboxEntry } from '@/lib/offline-van/outbox';
import type { PackVisit, VanPack } from '@/server/domains/van-sales/offline';

const inputClass = 'min-h-11 w-full rounded-lg border border-line bg-surface px-3 text-sm';
const formClass = 'space-y-3 rounded-lg border border-line bg-surface-sunken p-3';

type Write = (body: DocBody, words: string, total: number) => Promise<void>;

/** A payment from a customer with no signal: how much, and how they paid. The receipt is made when it is sent. */
export function OfflineCollectForm({ pack, owed, customer, onWrite, onCancel }: { pack: VanPack; owed: number; customer: string; onWrite: Write; onCancel: () => void }) {
  const kes = useMoney();
  const currencyNote = useCurrencyNote();
  const [methodId, setMethodId] = useState(pack.methods[0]?.id ?? '');
  const [amount, setAmount] = useState('');
  const [reference, setReference] = useState('');
  const [busy, setBusy] = useState(false);
  const method = pack.methods.find((m) => m.id === methodId);
  const problem = collectFormProblem({ amountText: amount, method, reference });
  const submit = async () => {
    const paid = Math.round(Number(amount) * 100) / 100;
    setBusy(true);
    await onWrite({ kind: 'collect', methodId, amount: paid, reference: reference.trim() }, `Payment from ${customer}, ${kes(paid)}`, paid);
    setBusy(false);
  };
  return (
    <form aria-label={`Take a payment from ${customer}`} className={formClass} onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <p className="text-sm text-fg-muted" data-testid="offline-owed">{customer} owes {kes(owed)}.</p>
      <div role="group" aria-label="Paid by" className="flex flex-wrap gap-2">
        {pack.methods.map((m) => <button key={m.id} type="button" className={methodId === m.id ? primaryClass : buttonClass} aria-pressed={methodId === m.id} onClick={() => setMethodId(m.id)}>{m.name}</button>)}
      </div>
      <label className="block text-xs text-fg-muted">Amount paid{currencyNote}
        <input className={inputClass} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} aria-label="Amount paid" placeholder={String(owed)} />
      </label>
      {method?.requiresReference === true ? (
        <label className="block text-xs text-fg-muted">Reference
          <input className={inputClass} value={reference} onChange={(e) => setReference(e.target.value)} aria-label="Payment reference" autoComplete="off" />
        </label>
      ) : null}
      {method?.kind === 'mobile_money' ? <p className="text-xs text-fg-muted">The code is checked with Safaricom when it is sent. A code that cannot be confirmed is charged to you if the till&apos;s bank statement does not have it.</p> : null}
      {amount.trim() !== '' && problem !== null ? <p role="alert" className="text-sm text-red-700">{problem}</p> : null}
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={`${primaryClass} min-h-11`} disabled={busy || problem !== null}>Take the payment</button>
        <button type="button" className={`${buttonClass} min-h-11`} onClick={onCancel} disabled={busy}>Cancel</button>
      </div>
    </form>
  );
}

/** Goods a customer gives back, from one of the cash sales the phone carries for them; paid back in cash from the van's till. */
export function OfflineReturnForm({ pack, visit, entries, customer, onWrite, onCancel }: { pack: VanPack; visit: PackVisit; entries: readonly OutboxEntry[]; customer: string; onWrite: Write; onCancel: () => void }) {
  const kes = useMoney();
  const sales = visit.returnable.filter((s) => returnLeft(s, entries).length > 0);
  const [orderId, setOrderId] = useState(sales[0]?.orderId ?? '');
  const [counts, setCounts] = useState<Record<string, string>>({});
  const [reasonCode, setReasonCode] = useState('');
  const [comment, setComment] = useState('');
  const [restock, setRestock] = useState(true);
  const [busy, setBusy] = useState(false);
  const sale = sales.find((s) => s.orderId === orderId) ?? sales[0];
  const left = sale === undefined ? [] : returnLeft(sale, entries);
  const typed = returnLinesOf(left, counts);
  const reason = pack.returnReasons.find((r) => r.code === reasonCode);
  const refundMethodId = pack.refundMethods[0]?.id ?? '';
  const total = returnTotal(typed.lines);
  const problem = returnFormProblem({ lines: typed.lines, over: typed.over, reasonCode, comment, reasonNeedsComment: reason?.requiresComment === true, refundMethodId });
  const ready = sale !== undefined && typed.lines.length > 0 && problem === null;
  const submit = async () => {
    if (sale === undefined) return;
    setBusy(true);
    await onWrite({ kind: 'return', orderId: sale.orderId, lines: typed.lines.map((l) => ({ productId: l.productId, quantity: l.quantity })), reasonCode, reasonText: comment.trim(), restock, refundMethodId, total }, `Goods taken back from ${customer}, ${kes(total)} paid back`, total);
    setBusy(false);
  };
  return (
    <form aria-label={`Take goods back from ${customer}`} className={formClass} onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      {sales.length > 1 ? (
        <div role="group" aria-label="Which sale" className="flex flex-wrap gap-2">
          {sales.map((s) => <button key={s.orderId} type="button" className={s.orderId === sale?.orderId ? primaryClass : buttonClass} aria-pressed={s.orderId === sale?.orderId} onClick={() => { setOrderId(s.orderId); setCounts({}); }}>{s.orderNumber}</button>)}
        </div>
      ) : <p className="text-sm text-fg-muted">From sale {sale?.orderNumber}</p>}
      <ul className="space-y-2" aria-label="What can be taken back">
        {left.map((l) => (
          <li key={l.productId} className="flex flex-wrap items-center gap-2 rounded-lg border border-line bg-surface p-2">
            <span className="min-w-0 flex-1 basis-40 text-sm"><span className="font-semibold text-fg-strong">{l.description}</span> <span className="text-xs text-fg-muted">up to {String(l.remaining)} at {kes(l.unitPrice)}</span></span>
            <input className="min-h-11 w-24 rounded-lg border border-line bg-surface px-3 text-sm" inputMode="decimal" value={counts[l.productId] ?? ''} onChange={(e) => setCounts((c) => ({ ...c, [l.productId]: e.target.value }))} aria-label={`Quantity of ${l.description} taken back`} placeholder="0" />
          </li>
        ))}
      </ul>
      <div role="group" aria-label="Why" className="flex flex-wrap gap-2">
        {pack.returnReasons.map((r) => <button key={r.code} type="button" className={reasonCode === r.code ? primaryClass : buttonClass} aria-pressed={reasonCode === r.code} onClick={() => setReasonCode(r.code)}>{r.label}</button>)}
      </div>
      {reason?.requiresComment === true ? (
        <label className="block text-xs text-fg-muted">Comment
          <input className={inputClass} value={comment} onChange={(e) => setComment(e.target.value)} maxLength={200} aria-label="Comment" autoComplete="off" />
        </label>
      ) : null}
      <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm">
        <input type="checkbox" className="size-4" checked={restock} onChange={(e) => setRestock(e.target.checked)} />
        Fit to sell again, so it goes back on the van
      </label>
      {typed.lines.length === 0 ? null : <p className="text-base font-bold text-fg-strong" data-testid="offline-refund">Pay the customer back {kes(total)} in cash</p>}
      {problem === null ? null : <p role="alert" className="text-sm text-red-700">{problem}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={`${primaryClass} min-h-11`} disabled={busy || !ready}>Take the goods back</button>
        <button type="button" className={`${buttonClass} min-h-11`} onClick={onCancel} disabled={busy}>Cancel</button>
      </div>
    </form>
  );
}
