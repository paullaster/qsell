'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { use, useId, useState } from 'react';
import { Check, Clock } from 'lucide-react';
import { payAdvanceAction, recoverAdvanceAction, writeOffAdvanceAction, type advanceAction } from '@/server/domains/finance/advances/advance-actions';
import { ADVANCE_KIND, RECOVERY_KIND, advanceSteps, instalmentOf, isLate, isStaffKind, leftOf, recoveredPercent, statusWords } from '@/lib/advance-payment';
import type { Choice } from '@/lib/payment-options';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import { SegmentedChoice } from '@/components/ui/SegmentedChoice';
import { DataList } from '@/components/ui/data-list/DataList';
import { Chip, Field, LoadFailed, Message, PageHeader, attempt, buttonClass, cardClass, fieldClass, money, primaryClass, type Notice } from '@/components/ui/screen-kit';
import { dayOf } from '@/lib/business-time-format';
import { useWhen } from '@/components/business-time';
import { AdvanceSteps, STEP_DONE, runStep, type TakeStep } from './AdvanceSteps';

type Answer = Awaited<ReturnType<typeof advanceAction>>;
type View = Extract<Answer, { ok: true }>['data'];
type Panel = 'pay' | 'recover' | 'write_off' | null;

export function AdvanceReader({ viewPromise, openPromise, today }: { viewPromise: Promise<Answer>; openPromise: Promise<string | null>; today: string }) {
  const res = use(viewPromise);
  const open = use(openPromise);
  if (!res.ok) return <LoadFailed error={res.error} />;
  return <Reader view={res.data} first={open === 'pay' || open === 'recover' || open === 'write_off' ? open : null} today={today} />;
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs font-semibold text-fg-subtle">{label}</dt>
      <dd className="mt-0.5 text-sm text-fg">{children}</dd>
    </div>
  );
}

const DOT = {
  done: 'border-emerald-600 bg-emerald-600 text-white',
  current: 'border-indigo-600 bg-indigo-600/10 text-indigo-600 dark:text-indigo-400',
  waiting: 'border-line-strong text-fg-subtle',
} as const;

function Reader({ view, first, today }: { view: View; first: Panel; today: string }) {
  const router = useRouter();
  const when = useWhen();
  const a = view.advance;
  const staff = isStaffKind(a.kind);
  const [panel, setPanel] = useState<Panel>(first);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const [newest, setNewest] = useState(true);
  const words = statusWords(a);
  const late = isLate(a, today);
  const left = leftOf(a);

  const take: TakeStep = async (id, step, reason) => {
    setBusy(true);
    const res = await attempt(runStep(id, step, reason));
    setBusy(false);
    if (!res.ok) {
      setNotice({ kind: 'error', text: res.error });
      return false;
    }
    setNotice({ kind: 'ok', text: STEP_DONE[step] });
    router.refresh();
    return true;
  };
  const done = (text: string) => {
    setPanel(null);
    setNotice({ kind: 'ok', text });
    router.refresh();
  };

  const events = [
    { key: 'written', at: a.createdAt, words: 'Written' },
    ...(a.approvedAt === null ? [] : [{ key: 'approved', at: a.approvedAt, words: 'Approved' }]),
    ...(a.paidAt === null ? [] : [{ key: 'paid', at: a.paidAt, words: view.voucherNumber === null ? 'Paid' : `Paid by voucher ${view.voucherNumber}` }]),
    ...view.recoveries.map((r) => ({ key: r.id, at: r.at, words: `${RECOVERY_KIND[r.kind].label}: ${a.currency} ${money(r.amount)}, ${r.description}` })),
  ].sort((x, y) => (newest ? y.at.localeCompare(x.at) : x.at.localeCompare(y.at)));

  return (
    <div className="w-full space-y-4">
      <PageHeader title={a.number ?? `Advance on order ${view.order ?? ''}`} actions={<Link href="/admin/finance/advances" className={buttonClass}>All advances</Link>} />
      <section className={`${cardClass} space-y-4`} aria-label="Summary">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-3xl font-bold tabular-nums text-fg-strong">{a.currency} {money(a.amount)}</p>
            <p className="mt-1 text-sm text-fg-muted">{ADVANCE_KIND[a.kind]} to {view.payee}</p>
          </div>
          <Chip tone={late ? 'red' : words.tone}>{late ? 'Overdue' : words.label}</Chip>
        </div>
        <ol className="grid grid-cols-2 gap-3 sm:grid-cols-4" aria-label="Where the advance payment stands">
          {advanceSteps(a).map((s) => (
            <li key={s.id} aria-current={s.state === 'current' ? 'step' : undefined} className="flex gap-2.5">
              <span className={`mt-0.5 grid size-6 shrink-0 place-items-center rounded-full border text-xs ${DOT[s.state]}`}>
                {s.state === 'done' ? <Check className="size-3.5" aria-hidden /> : null}
                {s.state === 'current' ? <Clock className="size-3.5" aria-hidden /> : null}
              </span>
              <span className="min-w-0">
                <span className={`block text-sm ${s.state === 'waiting' ? 'text-fg-subtle' : 'font-semibold text-fg-strong'}`}>{s.label}</span>
                {s.at === null ? null : <span className="block text-xs text-fg-muted">{when(s.at)}</span>}
              </span>
            </li>
          ))}
        </ol>
        <div className="flex flex-wrap items-center gap-2">
          <AdvanceSteps id={a.id} facts={a} can={view.can} me={view.me} busy={busy} onStep={take} onPage />
          {staff && a.status === 'approved' && view.can.pay && view.onVoucher === null ? <button type="button" className={primaryClass} onClick={() => setPanel('pay')}>Pay</button> : null}
          {staff && a.status === 'paid' && Number(left) > 0 && view.can.recover ? <button type="button" className={primaryClass} onClick={() => setPanel('recover')}>Record recovery</button> : null}
          {staff && a.status === 'paid' && Number(left) > 0 && view.can.writeOff ? <button type="button" className={buttonClass} onClick={() => setPanel('write_off')}>Write off what is left</button> : null}
          {!staff && a.status === 'approved' && view.can.pay ? <Link href={`/admin/vendors/payments/new?advance=${a.id}`} className={primaryClass}>Pay with a voucher</Link> : null}
          {!staff && a.status === 'paid' ? <p className="text-sm text-fg-muted">It is set against the supplier’s invoice when that invoice is booked.</p> : null}
          {view.onVoucher === null ? null : <Link href={`/admin/vendors/payments/${view.onVoucher.id}`} className={buttonClass}>Open payment voucher {view.onVoucher.number ?? ''}</Link>}
        </div>
        {a.decisionNote !== null && (a.status === 'draft' || a.status === 'approved') ? <p className="text-sm text-fg-muted">Note: {a.decisionNote}</p> : null}
      </section>
      <Message notice={notice} />
      {panel === 'pay' ? <PayPanel id={a.id} onClose={() => setPanel(null)} /> : null}
      {panel === 'recover' ? <RecoverPanel view={view} today={today} onClose={() => setPanel(null)} onDone={done} /> : null}
      {panel === 'write_off' ? <WriteOffPanel id={a.id} left={left} currency={a.currency} onClose={() => setPanel(null)} onDone={done} /> : null}

      <div className="grid gap-4 xl:grid-cols-2">
        <section className={`${cardClass} space-y-3`} aria-label="Details">
          <h3 className="text-sm font-bold text-fg-strong">What it is</h3>
          <dl className="grid grid-cols-2 gap-3 md:grid-cols-3">
            <Fact label="For">{a.reason}</Fact>
            <Fact label="Paid to">{view.payee}</Fact>
            {view.order === null ? null : <Fact label="Order">{view.order}</Fact>}
            {a.dueDate === null ? null : <Fact label="Needed by">{dayOf(a.dueDate)}</Fact>}
            {a.instalments === null ? null : <Fact label="Taken back over">{`${String(a.instalments)} pay periods, ${instalmentOf(a.amount, a.instalments)} each`}</Fact>}
            {a.deadline === null ? null : <Fact label="Account for by">{dayOf(a.deadline)}</Fact>}
            {view.voucherNumber === null ? null : <Fact label="Paid by voucher">{view.voucherNumber}</Fact>}
          </dl>
        </section>
        {staff && (a.status === 'paid' || a.status === 'applied' || a.status === 'written_off') ? (
          <section className={`${cardClass} space-y-3`} aria-label="Recovery">
            <h3 className="text-sm font-bold text-fg-strong">Cleared so far</h3>
            <div className="h-2.5 overflow-hidden rounded-full bg-surface-sunken" role="progressbar" aria-valuenow={recoveredPercent(a)} aria-valuemin={0} aria-valuemax={100} aria-label="Cleared so far">
              <div className="h-full rounded-full bg-emerald-600" style={{ width: `${String(recoveredPercent(a))}%` }} />
            </div>
            <dl className="grid grid-cols-3 gap-3">
              <Fact label="Cleared"><span className="font-mono tabular-nums">{money(a.recovered)}</span></Fact>
              <Fact label="Left"><span className="font-mono tabular-nums">{money(left)}</span></Fact>
              <Fact label="Share cleared">{String(recoveredPercent(a))}%</Fact>
            </dl>
          </section>
        ) : null}
      </div>

      {view.recoveries.length === 0 ? null : (
        <DataList
          label="What cleared this advance"
          rows={view.recoveries}
          rowKey={(r) => r.id}
          empty="Nothing has cleared this advance yet."
          columns={[
            { id: 'on', header: 'Day', width: 'w-[14%]', card: 'title', cell: (r) => dayOf(r.on) },
            { id: 'kind', header: 'How', width: 'w-[18%]', card: 'subtitle', cell: (r) => RECOVERY_KIND[r.kind].label },
            { id: 'what', header: 'What', cell: (r) => r.description },
            { id: 'account', header: 'Account', width: 'w-[18%]', cell: (r) => r.account },
            { id: 'ref', header: 'Reference', width: 'w-[14%]', cell: (r) => r.reference },
            { id: 'amount', header: 'Amount', width: 'w-[14%]', align: 'right', card: 'end', cell: (r) => <span className="font-mono tabular-nums">{a.currency} {money(r.amount)}</span> },
          ]}
        />
      )}

      <section className={`${cardClass} space-y-3`} aria-label="History">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-fg-strong">History</h3>
          <button type="button" className={buttonClass} onClick={() => setNewest((n) => !n)}>{newest ? 'Newest first' : 'Oldest first'}</button>
        </div>
        <ol className="space-y-2">
          {events.map((e) => (
            <li key={e.key} className="flex flex-wrap items-baseline gap-x-3 text-sm">
              <span className="w-44 shrink-0 text-xs text-fg-muted">{when(e.at)}</span>
              <span className="text-fg">{e.words}</span>
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}

/** The first instalment of a salary advance, or what is left if that is less; nothing for an expense advance, whose receipts vary. */
function firstAmount(a: { kind: string; amount: string; instalments: number | null }, left: string): string {
  if (a.kind !== 'salary' || a.instalments === null) return '';
  const one = instalmentOf(a.amount, a.instalments);
  return Number(one) < Number(left) ? one : left;
}

const panelClass = `${cardClass} space-y-3`;

function PayPanel({ id, onClose }: { id: string; onClose: () => void }) {
  const router = useRouter();
  const [method, setMethod] = useState<Choice | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  return (
    <section className={panelClass} aria-label="Pay this advance">
      <h3 className="text-sm font-bold text-fg-strong">Pay this advance</h3>
      <p className="text-sm text-fg-muted">A payment voucher to the person is written. It is approved and released there like any other payment.</p>
      <div className="max-w-md"><ChoicePicker label="How it will be paid" source="vendor-payment-methods" choice={method} onChoice={setMethod} placeholder="Choose a way of paying" /></div>
      <Message notice={notice} />
      <div className="flex flex-wrap gap-2">
        <button type="button" className={primaryClass} disabled={busy || method === null} onClick={async () => {
          if (method === null) return;
          setBusy(true);
          const res = await attempt(payAdvanceAction(id, method.id));
          setBusy(false);
          if (!res.ok) { setNotice({ kind: 'error', text: res.error }); return; }
          router.push(`/admin/vendors/payments/${res.data.voucherId}`);
        }}>Write the payment voucher</button>
        <button type="button" className={buttonClass} onClick={onClose}>Not now</button>
      </div>
    </section>
  );
}

function RecoverPanel({ view, today, onClose, onDone }: { view: View; today: string; onClose: () => void; onDone: (text: string) => void }) {
  const uid = useId();
  const a = view.advance;
  const kinds: { value: 'instalment' | 'receipt' | 'cash'; label: string }[] = [
    ...(a.kind === 'salary' ? [{ value: 'instalment' as const, label: RECOVERY_KIND.instalment.label }] : [{ value: 'receipt' as const, label: RECOVERY_KIND.receipt.label }]),
    { value: 'cash', label: RECOVERY_KIND.cash.label },
  ];
  const left = leftOf(a);
  const firstKind = kinds[0]?.value ?? 'cash';
  const [kind, setKind] = useState<'instalment' | 'receipt' | 'cash'>(firstKind);
  const [amount, setAmount] = useState(firstAmount(a, left));
  const [account, setAccount] = useState<Choice | null>(null);
  const [method, setMethod] = useState<Choice | null>(null);
  const [description, setDescription] = useState('');
  const [reference, setReference] = useState('');
  const [on, setOn] = useState(today);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const ready = Number(amount) > 0 && description.trim().length >= 3 && (kind === 'cash' ? method !== null && reference.trim().length >= 2 : account !== null && (kind === 'instalment' || reference.trim().length >= 2));
  return (
    <form
      className={panelClass}
      aria-label="Record recovery"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!ready) return;
        setBusy(true);
        const res = await attempt(recoverAdvanceAction(a.id, { kind, amount, accountId: account?.id ?? '', methodId: method?.id ?? '', description, reference, on }));
        setBusy(false);
        if (!res.ok) { setNotice({ kind: 'error', text: res.error }); return; }
        onDone(res.data.cleared ? 'Recorded. The advance is cleared.' : `Recorded. ${money(res.data.left)} is left.`);
      }}
    >
      <h3 className="text-sm font-bold text-fg-strong">Record recovery</h3>
      <SegmentedChoice label="How it was cleared" value={kind} options={kinds} onChange={setKind} />
      <p className="text-sm text-fg-muted">{RECOVERY_KIND[kind].hint}</p>
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <Field id={`${uid}-amt`} label="Amount" hint={`${money(left)} is left`}><input id={`${uid}-amt`} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} className={`${fieldClass} text-right font-mono`} autoComplete="off" /></Field>
        <Field id={`${uid}-on`} label="Day it happened"><input id={`${uid}-on`} type="date" max={today} value={on} onChange={(e) => setOn(e.target.value)} className={fieldClass} /></Field>
        {kind === 'cash' ? <ChoicePicker label="Received by" source="advance-return-methods" choice={method} onChoice={setMethod} placeholder="Choose how it came back" /> : <ChoicePicker label={RECOVERY_KIND[kind].account} source="advance-recovery-accounts" choice={account} onChoice={setAccount} placeholder="Search accounts" />}
        {kind === 'instalment' ? null : <Field id={`${uid}-ref`} label={kind === 'receipt' ? 'Receipt number' : 'Reference'}><input id={`${uid}-ref`} value={reference} maxLength={120} onChange={(e) => setReference(e.target.value)} className={fieldClass} autoComplete="off" /></Field>}
        <div className="md:col-span-2 xl:col-span-4"><Field id={`${uid}-what`} label="What it was"><input id={`${uid}-what`} value={description} maxLength={300} onChange={(e) => setDescription(e.target.value)} className={fieldClass} autoComplete="off" /></Field></div>
      </div>
      <Message notice={notice} />
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={primaryClass} disabled={busy || !ready}>Record it</button>
        <button type="button" className={buttonClass} onClick={onClose}>Close</button>
      </div>
    </form>
  );
}

function WriteOffPanel({ id, left, currency, onClose, onDone }: { id: string; left: string; currency: string; onClose: () => void; onDone: (text: string) => void }) {
  const uid = useId();
  const [account, setAccount] = useState<Choice | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const ready = account !== null && reason.trim().length >= 5;
  return (
    <form
      className={panelClass}
      aria-label="Write off what is left"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!ready) return;
        setBusy(true);
        const res = await attempt(writeOffAdvanceAction(id, { accountId: account.id, reason }));
        setBusy(false);
        if (!res.ok) { setNotice({ kind: 'error', text: res.error }); return; }
        onDone('Written off.');
      }}
    >
      <h3 className="text-sm font-bold text-fg-strong">Write off what is left</h3>
      <p className="text-sm text-fg-muted">{currency} {money(left)} is charged to an expense and the advance is closed. It cannot be undone here.</p>
      <div className="grid gap-4 md:grid-cols-2">
        <ChoicePicker label="Charged to" source="advance-recovery-accounts" choice={account} onChoice={setAccount} placeholder="Search accounts" />
        <Field id={`${uid}-why`} label="Why it is written off"><input id={`${uid}-why`} value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} className={fieldClass} autoComplete="off" /></Field>
      </div>
      <Message notice={notice} />
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={primaryClass} disabled={busy || !ready}>Write it off</button>
        <button type="button" className={buttonClass} onClick={onClose}>Keep it open</button>
      </div>
    </form>
  );
}
