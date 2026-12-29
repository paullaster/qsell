'use client';

import { useCompanyCurrency, useCurrencyNote } from '@/components/company-currency';
import { use, useId, useState } from 'react';
import { useRouter } from 'next/navigation';
import { assignStaffGroupAction, repayStaffAction, settleUnverifiedAction, staffEntriesAction, type staffDebtorsOverviewAction } from '@/server/domains/finance/staff-debtor-actions';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import { useWhen } from '@/components/business-time';
import type { Choice } from '@/lib/payment-options';
import { Chip, Field, LoadFailed, Message, PageHeader, attempt, buttonClass, cardClass, fieldClass, money, primaryClass, type Notice } from './ui';

type View = Extract<Awaited<ReturnType<typeof staffDebtorsOverviewAction>>, { ok: true }>['data'];
type Entries = Extract<Awaited<ReturnType<typeof staffEntriesAction>>, { ok: true }>['data'];

export function StaffDebtorsClient({ viewPromise }: { viewPromise: ReturnType<typeof staffDebtorsOverviewAction> }) {
  const res = use(viewPromise);
  return res.ok ? <StaffDebtorsView view={res.data} /> : <LoadFailed error={res.error} />;
}

function StaffDebtorsView({ view }: { view: View }) {
  const companyCurrency = useCompanyCurrency() ?? '';
  const [notice, setNotice] = useState<Notice>(null);
  const [busy, setBusy] = useState(false);
  const router = useRouter();
  const when = useWhen();

  const settle = async () => {
    setBusy(true);
    const r = await attempt(settleUnverifiedAction());
    setBusy(false);
    if (!r.ok) { setNotice({ kind: 'error', text: r.error }); return; }
    const { verified, debited, waiting } = r.data;
    setNotice({ kind: 'ok', text: `${String(verified)} verified, ${String(debited)} charged to the cashier, ${String(waiting)} still waiting.` });
    router.refresh();
  };

  return (
    <div className="w-full space-y-6">
      <PageHeader title="Staff debtors" intro="What staff owe the business. A debt starts when a till payment closed on an M-Pesa code could not be verified from the till's bank statement." />
      <Message notice={notice} />

      <section className={`${cardClass} space-y-3`} aria-labelledby="unverified-title">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="unverified-title" className="text-base font-bold text-fg-strong">M-Pesa not yet verified</h2>
          {view.canManage ? <button type="button" className={primaryClass} disabled={busy} onClick={() => void settle()}>{busy ? 'Checking…' : 'Check against the statements'}</button> : null}
        </div>
        {view.open.length === 0 ? <p className="text-sm text-fg-muted">Nothing is waiting.</p> : (
          <ul className="space-y-2" aria-label="Unverified M-Pesa payments">
            {view.open.map((u) => (
              <li key={u.id} className="rounded-lg border border-line p-3 text-sm" data-testid="unverified-row">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-fg-strong">{u.code} · {companyCurrency} {money(String(u.amount))}</span>
                  <Chip tone="amber">Waiting</Chip>
                </div>
                <p className="text-fg-muted">Sale {u.orderNumber}, closed by {u.cashier}, {when(u.closedAt)}</p>
                {u.note === null ? null : <p className="text-fg-muted">{u.note}</p>}
              </li>
            ))}
          </ul>
        )}
        {view.settled.length === 0 ? null : (
          <details>
            <summary className="min-h-10 cursor-pointer text-sm font-semibold text-fg-strong">Settled</summary>
            <ul className="mt-2 space-y-2">
              {view.settled.map((u) => (
                <li key={u.id} className="rounded-lg border border-line p-3 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-fg-strong">{u.code} · {companyCurrency} {money(String(u.amount))}</span>
                    <Chip tone={u.state === 'verified' ? 'green' : 'red'}>{u.state === 'verified' ? 'Verified' : `Charged to ${u.cashier}`}</Chip>
                  </div>
                  <p className="text-fg-muted">Sale {u.orderNumber}, {when(u.closedAt)}</p>
                </li>
              ))}
            </ul>
          </details>
        )}
      </section>

      <section className={`${cardClass} space-y-3`} aria-labelledby="owed-title">
        <h2 id="owed-title" className="text-base font-bold text-fg-strong">What staff owe</h2>
        {view.balances.length === 0 ? <p className="text-sm text-fg-muted">Nobody owes anything.</p> : (
          <ul className="space-y-3" aria-label="Staff balances">
            {view.balances.map((b) => (
              <li key={b.userId}><OwedCard balance={b} canManage={view.canManage} onDone={(text) => { setNotice({ kind: 'ok', text }); router.refresh(); }} /></li>
            ))}
          </ul>
        )}
      </section>

      <section className={`${cardClass} space-y-3`} aria-labelledby="groups-title">
        <h2 id="groups-title" className="text-base font-bold text-fg-strong">Staff posting groups</h2>
        <p className="text-sm text-fg-muted">A group decides which account its members&apos; debts post to. A person in no group is in the default one.</p>
        <ul className="space-y-1 text-sm" aria-label="Groups">
          {view.groups.map((g) => <li key={g.id}><b>{g.code}</b> · {g.name}{g.isDefault ? ' (default)' : ''}</li>)}
        </ul>
        {view.canManage ? <AssignForm onDone={(text) => { setNotice({ kind: 'ok', text }); router.refresh(); }} onError={(text) => setNotice({ kind: 'error', text })} /> : null}
      </section>
    </div>
  );
}

function OwedCard({ balance, canManage, onDone }: { balance: View['balances'][number]; canManage: boolean; onDone: (text: string) => void }) {
  const companyCurrency = useCompanyCurrency() ?? '';
  const [entries, setEntries] = useState<Entries | null>(null);
  const [paying, setPaying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const when = useWhen();
  const toggle = async () => {
    if (entries !== null) { setEntries(null); return; }
    const r = await attempt(staffEntriesAction(balance.userId));
    if (r.ok) setEntries(r.data); else setError(r.error);
  };
  return (
    <div className="rounded-lg border border-line p-3 text-sm" data-testid="owed-row">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span><b className="text-fg-strong">{balance.name}</b> <span className="text-fg-muted">({balance.groupCode})</span></span>
        <b className="font-mono">{companyCurrency} {money(String(balance.balance))}</b>
      </div>
      <div className="mt-2 flex flex-wrap gap-2">
        <button type="button" className={buttonClass} aria-expanded={entries !== null} onClick={() => void toggle()}>Entries</button>
        {canManage ? <button type="button" className={buttonClass} aria-expanded={paying} onClick={() => setPaying(!paying)}>Record a repayment</button> : null}
      </div>
      {error === null ? null : <p role="alert" className="mt-2 text-red-700">{error}</p>}
      {entries === null ? null : (
        <ul className="mt-2 space-y-1" aria-label={`Entries of ${balance.name}`}>
          {entries.map((e) => <li key={e.id} className="flex flex-wrap justify-between gap-2"><span>{e.description} <span className="text-fg-muted">{when(e.createdAt)}</span></span><span className="font-mono">{e.amount < 0 ? '−' : ''}{money(String(Math.abs(e.amount)))}</span></li>)}
        </ul>
      )}
      {paying ? <RepayForm userId={balance.userId} owed={balance.balance} onDone={(text) => { setPaying(false); onDone(text); }} /> : null}
    </div>
  );
}

function RepayForm({ userId, owed, onDone }: { userId: string; owed: number; onDone: (text: string) => void }) {
  const currencyNote = useCurrencyNote();
  const id = useId();
  const [amount, setAmount] = useState(String(owed));
  const [method, setMethod] = useState<Choice | null>(null);
  const [reference, setReference] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (method === null) { setError('Choose how it was paid back.'); return; }
    setBusy(true);
    const r = await attempt(repayStaffAction({ userId, amount, methodId: method.id, reference }));
    setBusy(false);
    if (r.ok) onDone('The repayment is recorded.'); else setError(r.error);
  };
  return (
    <div className="mt-3 space-y-3 rounded-lg bg-hover p-3">
      <Field id={`${id}-amount`} label={`Amount${currencyNote}`}><input id={`${id}-amount`} inputMode="decimal" className={fieldClass} value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
      <ChoicePicker label="Paid back through" source="staff-repay-methods" choice={method} onChoice={setMethod} clearable={false} required placeholder="Which way of paying?" />
      <Field id={`${id}-ref`} label="Reference (optional)"><input id={`${id}-ref`} className={fieldClass} value={reference} maxLength={60} onChange={(e) => setReference(e.target.value)} /></Field>
      {error === null ? null : <p role="alert" className="text-sm text-red-700">{error}</p>}
      <button type="button" className={primaryClass} disabled={busy} onClick={() => void save()}>{busy ? 'Saving…' : 'Record the repayment'}</button>
    </div>
  );
}

function AssignForm({ onDone, onError }: { onDone: (text: string) => void; onError: (text: string) => void }) {
  const [person, setPerson] = useState<Choice | null>(null);
  const [group, setGroup] = useState<Choice | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (person === null) return;
    setBusy(true);
    const r = await attempt(assignStaffGroupAction({ userId: person.id, groupId: group?.id ?? null }));
    setBusy(false);
    if (r.ok) onDone(group === null ? `${person.label} is in the default group.` : `${person.label} is in ${group.label}.`); else onError(r.error);
  };
  return (
    <div className="space-y-3 rounded-lg bg-hover p-3">
      <ChoicePicker label="Staff member" source="staff-members" choice={person} onChoice={setPerson} clearable={false} required placeholder="Who?" />
      <ChoicePicker label="Group" source="staff-posting-groups" choice={group} onChoice={setGroup} placeholder="The default group" />
      <button type="button" className={primaryClass} disabled={busy || person === null} onClick={() => void save()}>{busy ? 'Saving…' : 'Put in this group'}</button>
    </div>
  );
}
