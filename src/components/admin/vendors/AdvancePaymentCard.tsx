'use client';

import Link from 'next/link';
import { useId, useState } from 'react';
import { Check, Clock } from 'lucide-react';
import { approveAdvanceAction, cancelAdvanceAction, createAdvanceAction, rejectAdvanceAction, submitAdvanceAction, type poAction } from '@/server/domains/vendors/po-actions';
import { amountChoices, isLive, isOverdue, leftToUse, shareOfOrder, stepsOf, usedPercent, type AdvanceStatus } from '@/lib/advance-flow';
import { advanceCeiling } from '@/lib/purchase-order';
import { dayOf } from '@/lib/business-time-format';
import { useDate } from '@/components/business-time';
import { Chip, Field, cardClass, fieldClass, money, primaryClass } from '@/components/ui/screen-kit';
import { ReasonAction } from '@/components/ui/ReasonAction';

type Poview = Extract<Awaited<ReturnType<typeof poAction>>, { ok: true }>['data'];
type Advance = Poview['advances'][number];
type Result = { ok: true } | { ok: false; error: string };

const STATUS: Record<AdvanceStatus, { label: string; tone: 'green' | 'amber' | 'red' | 'sky' | 'gray' }> = {
  draft: { label: 'Not sent yet', tone: 'gray' },
  pending_approval: { label: 'Waiting for approval', tone: 'amber' },
  approved: { label: 'Approved, to be paid', tone: 'sky' },
  paid: { label: 'Paid', tone: 'green' },
  applied: { label: 'Used up', tone: 'gray' },
  refunded: { label: 'Refunded by the vendor', tone: 'gray' },
  written_off: { label: 'Written off', tone: 'red' },
  cancelled: { label: 'Cancelled', tone: 'gray' },
};

const REASONS = ['The vendor asks to be paid before delivery', 'A deposit to hold the stock', 'Made to order or imported'];

const DOT: Record<'done' | 'current' | 'waiting', string> = {
  done: 'border-emerald-600 bg-emerald-600 text-white',
  current: 'border-indigo-600 bg-indigo-600/10 text-indigo-600 dark:text-indigo-400',
  waiting: 'border-line-strong text-fg-subtle',
};

function Flow({ a }: { a: Advance }) {
  const when = useDate();
  const steps = stepsOf({ status: a.status, amount: a.amount, used: a.used, dueDate: a.dueDate, createdAt: a.createdAt, approvedAt: a.approvedAt, paidAt: a.paidAt });
  const by: Record<string, string | null> = { written: a.writtenBy, approved: a.approvedBy };
  return (
    <ol className="grid grid-cols-2 gap-3 sm:grid-cols-4" aria-label="Where the advance payment stands">
      {steps.map((s) => (
        <li key={s.id} aria-current={s.state === 'current' ? 'step' : undefined} className="flex gap-2.5">
          <span className={`mt-0.5 grid size-6 shrink-0 place-items-center rounded-full border text-xs ${DOT[s.state]}`}>
            {s.state === 'done' ? <Check className="size-3.5" aria-hidden /> : null}{s.state === 'current' ? <Clock className="size-3.5" aria-hidden /> : null}
          </span>
          <span className="min-w-0">
            <span className={`block text-sm ${s.state === 'waiting' ? 'text-fg-subtle' : 'font-semibold text-fg-strong'}`}>{s.label}</span>
            {s.at === null ? null : <span className="block text-xs text-fg-muted">{when(s.at)}</span>}
            {by[s.id] === null || by[s.id] === undefined ? null : <span className="block truncate text-xs text-fg-muted">{by[s.id]}</span>}
          </span>
        </li>
      ))}
    </ol>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return <div className="min-w-0"><dt className="text-xs font-semibold text-fg-subtle">{label}</dt><dd className="mt-0.5 text-sm text-fg">{children}</dd></div>;
}

function Live({ a, orderTotal, today, can, busy, act }: { a: Advance; orderTotal: string; today: string; can: Poview['can']; busy: boolean; act: (call: Promise<Result>, done: string) => Promise<boolean> }) {
  const status = a.status;
  const s = STATUS[status];
  const share = shareOfOrder(a.amount, orderTotal);
  const late = isOverdue({ status, dueDate: a.dueDate }, today);
  const paid = status === 'paid' || status === 'applied';
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-2xl font-bold tracking-tight text-fg-strong">{a.currency} {money(a.amount)}</p>
          <p className="mt-0.5 text-sm text-fg-muted">
            {share > 0 ? `${String(share)}% of the order` : null}
            {share > 0 && a.dueDate !== null ? ' · ' : null}
            {a.dueDate === null ? null : `due ${dayOf(a.dueDate)}`}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">{late ? <Chip tone="red">Overdue</Chip> : null}<Chip tone={s.tone}>{s.label}</Chip></div>
      </div>

      <Flow a={a} />

      {paid ? (
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
            <span className="font-semibold text-fg-strong">{a.currency} {money(a.used)} used against invoices</span>
            <span className="text-fg-muted">{a.currency} {money(leftToUse({ amount: a.amount, used: a.used }))} left</span>
          </div>
          <div role="progressbar" aria-label="Used against invoices" aria-valuemin={0} aria-valuemax={100} aria-valuenow={usedPercent({ amount: a.amount, used: a.used })} className="h-2 overflow-hidden rounded-full bg-surface-sunken">
            <div className="h-full rounded-full bg-emerald-600" style={{ width: `${String(usedPercent({ amount: a.amount, used: a.used }))}%` }} />
          </div>
        </div>
      ) : null}

      <dl className="grid grid-cols-1 gap-x-6 gap-y-3 border-t border-line pt-4 sm:grid-cols-2 xl:grid-cols-4">
        <Fact label="Why">{a.reason}</Fact>
        {a.payTo === null ? null : <Fact label="Paid into">{a.payTo.bankName} · {a.payTo.accountName}<span className="text-fg-muted"> ending {a.payTo.last4}</span></Fact>}
        {a.voucher === null ? null : <Fact label="Payment voucher"><Link href={`/admin/vendors/payments/${a.voucher.id}`} className="font-semibold text-indigo-600 hover:underline dark:text-indigo-400">{a.voucher.number ?? 'Open the voucher'}</Link></Fact>}
      </dl>

      {a.decisionNote === null ? null : <p role="note" className="rounded-lg border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-sm text-fg"><span className="font-semibold">Sent back: </span>{a.decisionNote}</p>}

      <div className="flex flex-wrap items-center gap-2">
        {status === 'draft' && can.advanceCreate && a.mine ? <button type="button" className={primaryClass} disabled={busy} onClick={() => void act(submitAdvanceAction(a.id), 'Sent for approval.')}>Send for approval</button> : null}
        {status === 'pending_approval' && a.inWorkflow ? <p role="status" className="text-sm text-fg-muted">An approval workflow covers this, so it is decided in the Approvals inbox.</p> : null}
        {status === 'pending_approval' && !a.inWorkflow && a.mine ? <p className="text-sm text-fg-muted">You wrote it, so another person approves it.</p> : null}
        {status === 'pending_approval' && !a.inWorkflow && !a.mine && can.advanceApprove ? (
          <>
            <button type="button" className={primaryClass} disabled={busy} onClick={() => void act(approveAdvanceAction(a.id), 'The advance payment is approved.')}>Approve the advance</button>
            <ReasonAction label="Send back" ask="What needs to change?" confirm="Send it back" tone="quiet" busy={busy} onDo={(r) => act(rejectAdvanceAction(a.id, r), 'Sent back to the writer.')} />
          </>
        ) : null}
        {status === 'approved' ? <Link href={`/admin/vendors/payments/new?advance=${a.id}`} className={primaryClass}>Pay with a voucher</Link> : null}
        {status === 'paid' ? <p className="text-sm text-fg-muted">It is set against the vendor&apos;s invoice when that invoice is booked.</p> : null}
        {(status === 'draft' || status === 'pending_approval' || status === 'approved') && can.advanceCreate && !a.inWorkflow ? <ReasonAction label="Cancel it" ask="Why is it cancelled?" confirm="Cancel the advance" tone="danger" busy={busy} onDo={(r) => act(cancelAdvanceAction(a.id, r), 'Cancelled.')} /> : null}
      </div>
    </div>
  );
}

function Ask({ poId, orderTotal, currency, expected, other, busy, act }: { poId: string; orderTotal: string; currency: string; expected: string; other: number; busy: boolean; act: (call: Promise<Result>, done: string) => Promise<boolean> }) {
  const uid = useId();
  const ceiling = (advanceCeiling(Math.round(Number(orderTotal) * 100), other) / 100).toFixed(2);
  const [amount, setAmount] = useState('');
  const [due, setDue] = useState(expected);
  const [reason, setReason] = useState('');
  const share = shareOfOrder(amount === '' ? '0' : amount, orderTotal);
  return (
    <form className="space-y-4" aria-label="Ask for an advance payment" onSubmit={(e) => { e.preventDefault(); void act(createAdvanceAction(poId, { amount, dueDate: due, reason }).then((r) => (r.ok ? { ok: true as const } : r)), 'The advance payment is written. Send it for approval when it is ready.'); }}>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,2fr)]">
        <div>
          <Field id={`${uid}-a`} label={`Amount (${currency})`} hint={`Up to ${currency} ${money(ceiling)}, the order total`}>
            <input id={`${uid}-a`} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} className={fieldClass} required autoComplete="off" />
          </Field>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {amountChoices(ceiling).map((c) => <button key={c.label} type="button" onClick={() => setAmount(c.amount)} aria-pressed={amount === c.amount} className={`min-h-9 cursor-pointer rounded-full border px-3 text-xs font-semibold ${amount === c.amount ? 'border-indigo-600 bg-indigo-600 text-white' : 'border-line-strong bg-surface-raised text-fg hover:bg-hover'}`}>{c.label}</button>)}
            {share > 0 ? <span className="text-xs text-fg-muted">{String(share)}% of the order</span> : null}
          </div>
        </div>
        <Field id={`${uid}-d`} label="Due on" hint="The day the vendor needs the money"><input id={`${uid}-d`} type="date" value={due} onChange={(e) => setDue(e.target.value)} className={fieldClass} /></Field>
        <div>
          <Field id={`${uid}-r`} label="Why an advance"><input id={`${uid}-r`} value={reason} onChange={(e) => setReason(e.target.value)} className={fieldClass} required maxLength={500} autoComplete="off" /></Field>
          <div className="mt-2 flex flex-wrap gap-2">
            {REASONS.map((r) => <button key={r} type="button" onClick={() => setReason(r)} className="min-h-9 cursor-pointer rounded-full border border-line-strong bg-surface-raised px-3 text-xs text-fg hover:bg-hover">{r}</button>)}
          </div>
        </div>
      </div>
      <button type="submit" className={primaryClass} disabled={busy}>Write the advance payment</button>
    </form>
  );
}

/** The advance payment of one order, from the ask to the moment it is used up: what it is, where it stands, and the one thing to do next. */
export function AdvancePaymentCard({ view, today, busy, act }: { view: Poview; today: string; busy: boolean; act: (call: Promise<Result>, done: string) => Promise<boolean> }) {
  const live = view.advances.find((a) => isLive(a.status) || a.status === 'applied');
  const earlier = view.advances.filter((a) => a !== live);
  const when = useDate();
  return (
    <section className={`${cardClass} space-y-4`} aria-label="Advance payment">
      <div>
        <h3 className="text-sm font-bold text-fg-strong">Advance payment</h3>
        <p className="mt-0.5 text-sm text-fg-muted">Money paid to the vendor before delivery, then set against their invoices.</p>
      </div>
      {live !== undefined ? <Live a={live} orderTotal={view.totals.total} today={today} can={view.can} busy={busy} act={act} /> : null}
      {live === undefined && view.can.advanceCreate ? <Ask poId={view.id} orderTotal={view.totals.total} currency={view.form.currency} expected={view.form.expectedDate} other={0} busy={busy} act={act} /> : null}
      {live === undefined && !view.can.advanceCreate ? <p className="text-sm text-fg-muted">An advance has not been asked for on this order yet.</p> : null}
      {earlier.length === 0 ? null : (
        <details className="border-t border-line pt-3">
          <summary className="cursor-pointer text-sm font-semibold text-fg">Earlier advances ({earlier.length})</summary>
          <ul className="mt-2 divide-y divide-line text-sm">
            {earlier.map((a) => <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-2"><span><span className="font-semibold text-fg-strong">{a.currency} {money(a.amount)}</span><span className="text-fg-muted"> · {when(a.createdAt)}{a.decisionNote === null ? '' : ` · ${a.decisionNote}`}</span></span><Chip tone={STATUS[a.status].tone}>{STATUS[a.status].label}</Chip></li>)}
          </ul>
        </details>
      )}
    </section>
  );
}
