'use client';

import { Suspense, use, useEffect, useId, useState } from 'react';
import { bankGroupsAction, changeBankGroupAccountsAction, createBankGroupAction } from '@/server/domains/finance/posting-group-actions';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import type { Choice } from '@/lib/payment-options';
import { Chip, LoadFailed, attempt, buttonClass, cardClass, fieldClass, primaryClass, today } from './ui';

type Loaded = Extract<Awaited<ReturnType<typeof bankGroupsAction>>, { ok: true }>['data'];
type Group = Loaded['groups'][number];

const ACCOUNTS = [
  { key: 'bankGlAccountId', shown: 'bank', label: 'Cash or bank account', short: 'Cash or bank' },
  { key: 'feeGlAccountId', shown: 'fee', label: 'Charges account', short: 'Charges' },
  { key: 'varianceGlAccountId', shown: 'variance', label: 'Count differences account', short: 'Differences' },
  { key: 'clearingGlAccountId', shown: 'clearing', label: 'Cheques in clearing account', short: 'Cheques in clearing' },
  { key: 'unreconciledGlAccountId', shown: 'unreconciled', label: 'Unreconciled receipts account', short: 'Unreconciled receipts' },
  { key: 'exchangeGlAccountId', shown: 'exchange', label: 'Exchange differences account', short: 'Exchange differences' },
] as const;
type AccountKey = (typeof ACCOUNTS)[number]['key'];
type Picks = Record<AccountKey, Choice | null>;
const none: Picks = { bankGlAccountId: null, feeGlAccountId: null, varianceGlAccountId: null, clearingGlAccountId: null, unreconciledGlAccountId: null, exchangeGlAccountId: null };

/** The bank groups: their accounts, who is in each, and making one or changing its accounts from a date. */
export function BankGroupsPanel({ onDone }: { onDone: (text: string) => void }) {
  // Read after the panel is on the screen: a server function may not be called while a page is first drawn.
  const [promise, setPromise] = useState<ReturnType<typeof bankGroupsAction> | null>(null);
  useEffect(() => {
    const t = window.setTimeout(() => setPromise(bankGroupsAction()), 0);
    return () => window.clearTimeout(t);
  }, []);
  return (
    <Suspense fallback={<p className="text-sm text-fg-muted">Loading the groups…</p>}>
      {promise === null ? null : <Body promise={promise} reload={() => setPromise(bankGroupsAction())} onDone={onDone} />}
    </Suspense>
  );
}

function Body({ promise, reload, onDone }: { promise: ReturnType<typeof bankGroupsAction>; reload: () => void; onDone: (text: string) => void }) {
  const res = use(promise);
  const [editing, setEditing] = useState<string | null>(null);
  if (!res.ok) return <LoadFailed error={res.error} />;
  const data: Loaded = res.data;
  const finish = (text: string) => {
    setEditing(null);
    onDone(text);
    reload();
  };
  return (
    <section className={`${cardClass} space-y-3`} aria-label="Bank groups">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-bold text-fg-strong">Groups</h2>
        {data.canManage && editing === null ? <button type="button" className={buttonClass} onClick={() => setEditing('new')}>New group</button> : null}
      </div>
      <p className="text-sm text-fg-muted">A group names the accounts its bank accounts and payment methods post to. An account left empty changes nothing for them. With an unreconciled receipts account, money received into a bank or mobile-money account waits there until its bank statement line is matched. With an exchange differences account, money held in another currency that clears at a different rate from the one it came in at books the difference there. A payment method with no group follows the group of the bank account it pays into.</p>
      <ul className="space-y-2">
        {data.groups.map((g) => (
          <li key={g.id} className="space-y-2 rounded-lg border border-line p-3 text-sm" data-testid="pg-group">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="min-w-0"><span className="font-semibold text-fg-strong">{g.name}</span> <span className="text-fg-muted">{g.code}</span></span>
              <span className="flex flex-wrap items-center gap-2">
                {g.isDefault ? <Chip tone="gray">Default</Chip> : null}
                <span className="text-fg-muted">{`${String(g.bankAccounts)} ${g.bankAccounts === 1 ? 'bank account' : 'bank accounts'}, ${String(g.methods)} ${g.methods === 1 ? 'method' : 'methods'} chosen`}</span>
              </span>
            </div>
            <dl className="grid grid-cols-1 gap-x-4 gap-y-1 sm:grid-cols-2">
              {ACCOUNTS.map((a) => {
                const shown = g.accounts[a.shown];
                return shown === null ? null : (
                  <div key={a.key} className="flex gap-2"><dt className="text-fg-muted">{a.short}</dt><dd className="min-w-0 truncate font-medium text-fg-strong">{shown}</dd></div>
                );
              })}
            </dl>
            {g.planned.map((p) => <p key={p.id} className="text-xs text-fg-muted">{p.waiting ? 'Waiting to be carried out' : `New accounts from ${p.effectiveFrom}`}</p>)}
            {data.canManage && editing !== g.id ? <button type="button" className={buttonClass} onClick={() => setEditing(g.id)}>Change accounts</button> : null}
            {editing === g.id ? <GroupForm group={g} onCancel={() => setEditing(null)} onDone={finish} /> : null}
          </li>
        ))}
      </ul>
      {editing === 'new' ? <GroupForm group={null} onCancel={() => setEditing(null)} onDone={finish} /> : null}
    </section>
  );
}

function GroupForm({ group, onCancel, onDone }: { group: Group | null; onCancel: () => void; onDone: (text: string) => void }) {
  const uid = useId();
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [picks, setPicks] = useState<Picks>(() => (group === null ? none : {
    bankGlAccountId: group.bankGlAccountId === null ? null : { id: group.bankGlAccountId, label: group.accounts.bank ?? '' },
    feeGlAccountId: group.feeGlAccountId === null ? null : { id: group.feeGlAccountId, label: group.accounts.fee ?? '' },
    varianceGlAccountId: group.varianceGlAccountId === null ? null : { id: group.varianceGlAccountId, label: group.accounts.variance ?? '' },
    clearingGlAccountId: group.clearingGlAccountId === null ? null : { id: group.clearingGlAccountId, label: group.accounts.clearing ?? '' },
    unreconciledGlAccountId: group.unreconciledGlAccountId === null ? null : { id: group.unreconciledGlAccountId, label: group.accounts.unreconciled ?? '' },
    exchangeGlAccountId: group.exchangeGlAccountId === null ? null : { id: group.exchangeGlAccountId, label: group.accounts.exchange ?? '' },
  }));
  const [from, setFrom] = useState(today());
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const save = async () => {
    setBusy(true);
    const accounts = { bankGlAccountId: picks.bankGlAccountId?.id ?? '', feeGlAccountId: picks.feeGlAccountId?.id ?? '', varianceGlAccountId: picks.varianceGlAccountId?.id ?? '', clearingGlAccountId: picks.clearingGlAccountId?.id ?? '', unreconciledGlAccountId: picks.unreconciledGlAccountId?.id ?? '', exchangeGlAccountId: picks.exchangeGlAccountId?.id ?? '' };
    const r = group === null ? await attempt(createBankGroupAction({ code, name, ...accounts })) : await attempt(changeBankGroupAccountsAction({ groupId: group.id, effectiveFrom: from, ...accounts }));
    setBusy(false);
    if (!r.ok) { setProblem(r.error); return; }
    if (group === null) onDone(`${name.trim()} was made.`);
    else onDone('appliedNow' in r.data && r.data.appliedNow ? `The accounts of ${group.name} were changed.` : `The accounts of ${group.name} will change on ${from}.`);
  };

  return (
    <form className="space-y-3 rounded-lg bg-surface-2 p-3" onSubmit={(e) => { e.preventDefault(); void save(); }} aria-label={group === null ? 'New bank group' : `Change the accounts of ${group.name}`}>
      {problem === null ? null : <p role="alert" className="rounded-lg border border-red-500/20 bg-red-500/10 p-3 text-xs text-red-600">{problem}</p>}
      {group === null ? (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="block text-xs font-medium text-fg-muted" htmlFor={`${uid}-code`}>Code
            <input id={`${uid}-code`} className={`${fieldClass} mt-1`} value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} maxLength={20} autoComplete="off" required />
          </label>
          <label className="block text-xs font-medium text-fg-muted" htmlFor={`${uid}-name`}>Name
            <input id={`${uid}-name`} className={`${fieldClass} mt-1`} value={name} onChange={(e) => setName(e.target.value)} maxLength={80} autoComplete="off" required />
          </label>
        </div>
      ) : null}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {ACCOUNTS.map((a) => (
          <ChoicePicker key={a.key} label={a.label} source="pg-gl-accounts" choice={picks[a.key]} onChoice={(c) => setPicks((p) => ({ ...p, [a.key]: c }))} placeholder="Leave as it is" />
        ))}
      </div>
      {group === null ? null : (
        <label className="block text-xs font-medium text-fg-muted" htmlFor={`${uid}-from`}>From
          <input id={`${uid}-from`} type="date" min={today()} className={`${fieldClass} mt-1`} value={from} onChange={(e) => setFrom(e.target.value)} />
        </label>
      )}
      <p className="text-xs text-fg-muted">What was posted before keeps the accounts it was posted to.</p>
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={primaryClass} disabled={busy || (group === null && (code.trim() === '' || name.trim() === ''))}>{busy ? 'Saving…' : 'Save'}</button>
        <button type="button" className={buttonClass} onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}
