'use client';

import { useCurrencyNote } from '@/components/company-currency';
import { useState } from 'react';
import { buttonClass, primaryClass } from '@/components/ui/screen-kit';
import { useMoney } from '@/components/company-currency';
import type { DocBody, DocLine, DocTender } from '@/lib/van-sales/offline';
import type { PackVisit, VanPack } from '@/server/domains/van-sales/offline';

const inputClass = 'min-h-11 w-full rounded-lg border border-line bg-surface px-3 text-sm';
const round2 = (n: number): number => Math.round(n * 100) / 100;

/** What was handed over: the total when nothing was typed, what was typed for a sale paid now, and nothing for one on account. */
function amountHanded(kind: 'cash' | 'credit', typed: string, given: number, total: number): number {
  if (kind === 'credit') return 0;
  return typed.trim() === '' ? total : given;
}

/** What the rep types for the lines: only the products on the van with something left and a price for this customer. */
function useLines(pack: VanPack, visit: PackVisit, stock: ReadonlyMap<string, number>) {
  const [counts, setCounts] = useState<Record<string, string>>({});
  const products = pack.products.filter((p) => (stock.get(p.id) ?? 0) > 0 && visit.prices[p.id] !== undefined);
  const lines: DocLine[] = products.flatMap((p) => {
    const q = Number(counts[p.id] ?? '');
    return Number.isFinite(q) && q > 0 ? [{ productId: p.id, quantity: q, unitPrice: visit.prices[p.id] ?? 0 }] : [];
  });
  const total = round2(lines.reduce((n, l) => n + l.quantity * l.unitPrice, 0));
  const over = lines.find((l) => l.quantity > (stock.get(l.productId) ?? 0));
  return { counts, setCounts, products, lines, total, over };
}

function LineInputs({ visit, stock, state }: { visit: PackVisit; stock: ReadonlyMap<string, number>; state: ReturnType<typeof useLines> }) {
  const kes = useMoney();
  if (state.products.length === 0) return <p className="text-sm text-fg-muted">Nothing on the van has a price for this customer.</p>;
  return (
    <ul className="space-y-2" aria-label="What is on the van">
      {state.products.map((p) => (
        <li key={p.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-line bg-surface p-2">
          <span className="min-w-0 flex-1 basis-40 text-sm"><span className="font-semibold text-fg-strong">{p.name}</span> <span className="text-xs text-fg-muted">{String(stock.get(p.id) ?? 0)} left at {kes(visit.prices[p.id] ?? 0)}</span></span>
          <input className="min-h-11 w-24 rounded-lg border border-line bg-surface px-3 text-sm" inputMode="decimal" value={state.counts[p.id] ?? ''} onChange={(e) => state.setCounts((c) => ({ ...c, [p.id]: e.target.value }))} aria-label={`Quantity of ${p.name}`} placeholder="0" />
        </li>
      ))}
    </ul>
  );
}

/** Selling at a customer with no signal: the lines at this customer's prices, paid now (cash with change, M-Pesa or card) or, where allowed, on the customer's account. */
export function OfflineSellForm({ pack, visit, stock, creditRoom, customer, onWrite, onCancel }: { pack: VanPack; visit: PackVisit; stock: ReadonlyMap<string, number>; creditRoom: number; customer: string; onWrite: (body: DocBody, words: string, total: number) => Promise<void>; onCancel: () => void }) {
  const kes = useMoney();
  const currencyNote = useCurrencyNote();
  const state = useLines(pack, visit, stock);
  const mayCredit = pack.maySellOnCredit && visit.credit !== null && !visit.blocked;
  const [kind, setKind] = useState<'cash' | 'credit'>('cash');
  const [methodId, setMethodId] = useState(pack.methods[0]?.id ?? '');
  const [handed, setHanded] = useState('');
  const [reference, setReference] = useState('');
  const [busy, setBusy] = useState(false);
  const method = pack.methods.find((m) => m.id === methodId);
  const given = Number(handed);
  const paid = amountHanded(kind, handed, given, state.total);
  const problem = (() => {
    if (state.lines.length === 0) return null;
    if (state.over !== undefined) return 'There is not that much of one of the products left on the van.';
    if (kind === 'credit') {
      if (visit.credit !== null && state.total > visit.credit.available + 1e-9) return `The customer can be given ${kes(visit.credit.available)} more on account.`;
      return state.total > creditRoom + 1e-9 ? `You may put ${kes(creditRoom)} more on accounts with no signal today.` : null;
    }
    if (!Number.isFinite(paid) || paid < state.total - 1e-9) return 'The amount handed over is less than the total.';
    if (method?.requiresReference === true && reference.trim() === '') return `${method.name} needs its reference.`;
    return null;
  })();
  const ready = state.lines.length > 0 && problem === null && (kind === 'credit' || method !== undefined);
  const submit = async () => {
    const tenders: DocTender[] = kind === 'cash' ? [{ methodId, amount: round2(paid), reference: reference.trim() }] : [];
    setBusy(true);
    await onWrite({ kind: 'sale', sale: kind, lines: state.lines, tenders, total: state.total }, `${kind === 'credit' ? 'Sale on account' : 'Sale'} to ${customer}, ${kes(state.total)}`, state.total);
    setBusy(false);
  };
  return (
    <form aria-label={`Sell to ${customer}`} className="space-y-3 rounded-lg border border-line bg-surface-sunken p-3" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      {mayCredit ? (
        <div role="group" aria-label="How it is paid" className="flex gap-2">
          <button type="button" className={kind === 'cash' ? primaryClass : buttonClass} aria-pressed={kind === 'cash'} onClick={() => setKind('cash')}>Paid now</button>
          <button type="button" className={kind === 'credit' ? primaryClass : buttonClass} aria-pressed={kind === 'credit'} onClick={() => setKind('credit')}>On account</button>
        </div>
      ) : null}
      <LineInputs visit={visit} stock={stock} state={state} />
      {state.lines.length === 0 ? null : <p className="text-base font-bold text-fg-strong" data-testid="offline-total">Total {kes(state.total)}</p>}
      {kind === 'cash' && state.lines.length > 0 ? (
        <div className="space-y-2" role="group" aria-label="Payment">
          <div role="group" aria-label="Paid by" className="flex flex-wrap gap-2">
            {pack.methods.map((m) => <button key={m.id} type="button" className={methodId === m.id ? primaryClass : buttonClass} aria-pressed={methodId === m.id} onClick={() => setMethodId(m.id)}>{m.name}</button>)}
          </div>
          <label className="block text-xs text-fg-muted">Handed over{currencyNote}
            <input className={inputClass} inputMode="decimal" value={handed} placeholder={String(state.total)} onChange={(e) => setHanded(e.target.value)} aria-label="Amount handed over" />
          </label>
          {method?.requiresReference === true ? (
            <label className="block text-xs text-fg-muted">Reference
              <input className={inputClass} value={reference} onChange={(e) => setReference(e.target.value)} aria-label="Payment reference" autoComplete="off" />
            </label>
          ) : null}
          {method?.kind === 'mobile_money' ? <p className="text-xs text-fg-muted">The code is checked with Safaricom when it is sent. A code that cannot be confirmed is charged to you if the till&apos;s bank statement does not have it.</p> : null}
          {Number.isFinite(paid) && paid > state.total ? <p className="text-sm text-fg-muted" data-testid="offline-change">Change to give {kes(round2(paid - state.total))}</p> : null}
        </div>
      ) : null}
      {problem === null ? null : <p role="alert" className="text-sm text-red-700">{problem}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={`${primaryClass} min-h-11`} disabled={busy || !ready}>{kind === 'credit' ? 'Sell on account' : 'Complete the sale'}</button>
        <button type="button" className={`${buttonClass} min-h-11`} onClick={onCancel} disabled={busy}>Cancel</button>
      </div>
    </form>
  );
}

/** Taking an order at a customer with no signal: the lines, at the customer's prices as the phone knows them (the server prices the order when it is sent), and the day it is needed. */
export function OfflineOrderForm({ pack, visit, customer, onWrite, onCancel }: { pack: VanPack; visit: PackVisit; customer: string; onWrite: (body: DocBody, words: string, total: number) => Promise<void>; onCancel: () => void }) {
  const kes = useMoney();
  const full = new Map(pack.products.map((p) => [p.id, Number.MAX_SAFE_INTEGER]));
  const state = useLines(pack, visit, full);
  const [neededOn, setNeededOn] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    await onWrite({ kind: 'order', lines: state.lines, neededOn, total: state.total }, `Order from ${customer}, ${kes(state.total)}`, state.total);
    setBusy(false);
  };
  return (
    <form aria-label={`Take an order from ${customer}`} className="space-y-3 rounded-lg border border-line bg-surface-sunken p-3" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <LineInputs visit={visit} stock={full} state={state} />
      {state.lines.length === 0 ? null : <p className="text-base font-bold text-fg-strong" data-testid="offline-total">About {kes(state.total)}</p>}
      <label className="block text-xs text-fg-muted">Needed on (optional)
        <input type="date" className={inputClass} value={neededOn} onChange={(e) => setNeededOn(e.target.value)} aria-label="Day the customer needs the order" />
      </label>
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={`${primaryClass} min-h-11`} disabled={busy || state.lines.length === 0}>Take the order</button>
        <button type="button" className={`${buttonClass} min-h-11`} onClick={onCancel} disabled={busy}>Cancel</button>
      </div>
    </form>
  );
}
