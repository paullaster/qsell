'use client';

import Link from 'next/link';
import { RecallPanel } from '@/components/ui/RecallPanel';
import { useRouter } from 'next/navigation';
import { useId, useState } from 'react';
import { Check, Clock, Printer, X } from 'lucide-react';
import {
  approveVoucherAction,
  cancelVoucherAction,
  payVoucherAction,
  payVoucherThroughMpesaAction,
  reverseVoucherAction,
  sendBackVoucherAction,
  type paymentAction,
} from '@/server/domains/vendors/payment-actions';
import { PAYEE_TYPE, VOUCHER_KIND, VOUCHER_STATUS } from '@/lib/vendor-payment';
import { nextStepOf, stepsOf, type StepState } from '@/lib/voucher-flow';
import { dayOf } from '@/lib/business-time-format';
import { ReasonAction } from '@/components/ui/ReasonAction';
import { Chip, Field, Message, PageHeader, attempt, buttonClass, cardClass, fieldClass, money, primaryClass, type Notice } from '@/components/ui/screen-kit';
import { useWhen } from '@/components/business-time';
import { VoucherDocuments } from '@/components/admin/vendors/VoucherDocuments';

type View = Extract<Awaited<ReturnType<typeof paymentAction>>, { ok: true }>['data'];
type Found = NonNullable<View['found']>;
type Result = { ok: true; data?: unknown } | { ok: false; error: string };

const EVENT_WORDS: Record<string, string> = { created: 'Prepared', submitted: 'Sent for approval', approved: 'Approved', sent_back: 'Sent back', cancelled: 'Cancelled', paid: 'Paid', reversed: 'Reversed', advance_applied: 'Advance set against an invoice', document_added: 'Document added', document_removed: 'Document taken off' };

const DOT: Record<StepState, string> = {
  done: 'border-emerald-600 bg-emerald-600 text-white',
  current: 'border-indigo-600 bg-indigo-600/10 text-indigo-600 dark:text-indigo-400',
  waiting: 'border-line-strong text-fg-subtle',
  stopped: 'border-red-500/50 bg-red-500/10 text-red-600 dark:text-red-400',
};

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs font-semibold text-fg-subtle">{label}</dt>
      <dd className="mt-0.5 text-sm text-fg">{children}</dd>
    </div>
  );
}

function Section({ title, children, className = '' }: { title: string; children: React.ReactNode; className?: string }) {
  return (
    <section className={`${cardClass} space-y-3 ${className}`} aria-label={title}>
      <h3 className="text-sm font-bold text-fg-strong">{title}</h3>
      {children}
    </section>
  );
}

function Steps({ found }: { found: Found }) {
  const when = useWhen();
  const v = found.voucher;
  const steps = stepsOf({ status: v.status, createdAt: v.createdAt, approvedAt: v.approvedAt, paidAt: v.paidAt, createdName: found.createdName, approvedName: found.approvedName, paidName: found.paidName });
  return (
    <ol className="grid grid-cols-3 gap-3" aria-label="Where the payment stands">
      {steps.map((s) => (
        <li key={s.id} aria-current={s.state === 'current' ? 'step' : undefined} className="flex gap-2.5">
          <span className={`mt-0.5 grid size-6 shrink-0 place-items-center rounded-full border text-xs ${DOT[s.state]}`}>
            {s.state === 'done' ? <Check className="size-3.5" aria-hidden /> : null}
            {s.state === 'current' ? <Clock className="size-3.5" aria-hidden /> : null}
            {s.state === 'stopped' ? <X className="size-3.5" aria-hidden /> : null}
          </span>
          <span className="min-w-0">
            <span className={`block text-sm ${s.state === 'waiting' || s.state === 'stopped' ? 'text-fg-subtle' : 'font-semibold text-fg-strong'}`}>{s.label}</span>
            {s.at === null || s.state === 'waiting' || s.state === 'stopped' ? null : <span className="block text-xs text-fg-muted">{when(s.at)}</span>}
            {s.by === null || s.state === 'waiting' || s.state === 'stopped' ? null : <span className="block truncate text-xs text-fg-muted">{s.by}</span>}
          </span>
        </li>
      ))}
    </ol>
  );
}

export function PaymentVoucherReader({ view, found }: { view: View; found: Found }) {
  const uid = useId();
  const router = useRouter();
  const v = found.voucher;
  const status = VOUCHER_STATUS[v.status];
  const [notice, setNotice] = useState<Notice>(null);
  const [busy, setBusy] = useState(false);
  const [reference, setReference] = useState('');
  const [paidOn, setPaidOn] = useState(view.today);
  const act = async (call: Promise<Result>, done: string): Promise<boolean> => {
    setBusy(true);
    setNotice(null);
    const res = await attempt(call);
    setBusy(false);
    if (!res.ok) {
      setNotice({ kind: 'error', text: res.error });
      return false;
    }
    setNotice({ kind: 'ok', text: done });
    router.refresh();
    return true;
  };
  const step = nextStepOf({ status: v.status, createdBy: v.createdBy, inWorkflow: view.inWorkflow, me: view.me, can: { approve: view.can.approve, release: view.can.release, approveOwn: view.can.approveOwn } });
  const mobile = found.methodKind === 'mobile_money';
  const open = v.status === 'pending_approval' || v.status === 'approved';

  return (
    <section className="space-y-4" aria-label="Payment voucher">
      <PageHeader title={v.number === null ? 'Payment voucher' : `Payment voucher ${v.number}`} actions={<>{v.number === null ? null : <a href={`/api/admin/payment-vouchers/${v.id}/print?inline=1`} target="_blank" rel="noreferrer" className={`${buttonClass} gap-1.5`}><Printer className="size-4" aria-hidden />Print voucher</a>}{v.status === 'paid' ? <a href={`/api/admin/payment-vouchers/${v.id}/print?mode=remittance&inline=1`} target="_blank" rel="noreferrer" className={buttonClass}>Remittance advice</a> : null}<Link href="/admin/vendors/payments" className={buttonClass}>All payments</Link></>} />
      <Message notice={notice} />

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,28rem)]">
        <div className={`${cardClass} space-y-4`}>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-3xl font-bold tracking-tight text-fg-strong tabular-nums">{v.currency} {money(v.amount)}</p>
              <p className="mt-1 truncate text-sm text-fg">to {v.vendorId === null ? <span className="font-semibold text-fg-strong">{found.vendorName}</span> : <Link href={`/admin/vendors/${v.vendorId}`} className="font-semibold text-indigo-600 hover:underline dark:text-indigo-400">{found.vendorName}</Link>}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Chip tone={status.tone}>{status.label}</Chip>
              <Chip tone="gray">{v.kind === 'source' ? PAYEE_TYPE[v.payeeType] : VOUCHER_KIND[v.kind]}</Chip>
              {v.needsThree ? <Chip tone="amber">Three people</Chip> : null}
            </div>
          </div>
          <Steps found={found} />
          {v.sendBackReason === null || v.status !== 'draft' ? null : <p role="note" className="rounded-lg border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-sm text-fg"><span className="font-semibold">Sent back: </span>{v.sendBackReason}</p>}
        </div>

        <section className={`${cardClass} space-y-3`} aria-label="Next step">
          <h3 className="text-sm font-bold text-fg-strong">
            {step === 'approve' ? 'Needs your approval' : null}
            {step === 'wait_other_approver' || step === 'wait_permission_to_approve' || step === 'wait_workflow' ? 'Waiting for approval' : null}
            {step === 'pay' ? 'Ready to pay' : null}
            {step === 'wait_payer' ? 'Approved' : null}
            {step === 'paid' ? 'Paid' : null}
            {step === 'reversed' ? 'Reversed' : null}
            {step === 'cancelled' ? 'Cancelled' : null}
            {step === 'draft' ? 'Draft' : null}
          </h3>
          {step === 'wait_other_approver' || step === 'wait_permission_to_approve' || step === 'wait_workflow' ? <RecallPanel kind="vendor_payment" documentId={v.id} /> : null}
          {step === 'approve' ? (
            <>
              <p className="text-sm text-fg-muted">Prepared by {found.createdName ?? 'a colleague'}. Check the vendor, the amount and what it pays, then approve.</p>
              <div className="flex flex-wrap items-center gap-2">
                <button type="button" className={primaryClass} disabled={busy} onClick={() => void act(approveVoucherAction(v.id), 'Approved. It can be paid now.')}>Approve</button>
                <ReasonAction label="Send back" ask="What needs to change?" confirm="Send it back" busy={busy} onDo={(r) => act(sendBackVoucherAction(v.id, r), 'Sent back to the person who prepared it.')} />
              </div>
            </>
          ) : null}
          {step === 'wait_other_approver' ? <p className="text-sm text-fg-muted">You prepared this payment, so another person approves it. To approve your own, turn that on under <Link href="/admin/settings/finance/payment-voucher" className="font-medium text-fg underline">Settings, Payment Voucher</Link>, or set up an <Link href="/admin/settings/approvals/workflows" className="font-medium text-fg underline">approval workflow</Link> whose step lets people approve their own requests.</p> : null}
          {step === 'wait_permission_to_approve' ? <p className="text-sm text-fg-muted">Someone allowed to approve payments will review it.</p> : null}
          {step === 'wait_workflow' ? <p role="status" className="text-sm text-fg-muted">An approval workflow covers this, so it is decided in the Approvals inbox.</p> : null}
          {step === 'pay' && mobile ? (
            <>
              <p className="text-sm text-fg-muted">Sends {v.currency} {money(v.cashAmount)} to {v.destination ?? 'the vendor’s M-Pesa destination'} now. It is recorded as paid when Safaricom confirms, with its receipt.</p>
              <button type="button" className={primaryClass} disabled={busy} onClick={() => void act(payVoucherThroughMpesaAction(v.id), 'Sent to M-Pesa. It is recorded as paid when Safaricom confirms; see Payment activity.')}>Pay {v.currency} {money(v.cashAmount)} through M-Pesa</button>
            </>
          ) : null}
          {step === 'pay' ? (
            <details open={!mobile} className="space-y-3">
              {mobile ? <summary className="cursor-pointer text-sm font-semibold text-fg">Paid another way already</summary> : null}
              <form className="mt-2 space-y-3" aria-label="Record the payment" onSubmit={(e) => { e.preventDefault(); void act(payVoucherAction(v.id, reference, paidOn), 'Paid. The payment is booked and the vendor has its remittance.'); }}>
                {mobile ? null : <p className="text-sm text-fg-muted">Pay the money by {found.methodName}, then record it here with the reference you were given.</p>}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <Field id={`${uid}-ref`} label="Payment reference"><input id={`${uid}-ref`} value={reference} maxLength={120} onChange={(e) => setReference(e.target.value)} className={fieldClass} autoComplete="off" /></Field>
                  <Field id={`${uid}-on`} label="Date paid"><input id={`${uid}-on`} type="date" value={paidOn} max={view.today} onChange={(e) => setPaidOn(e.target.value)} className={fieldClass} /></Field>
                </div>
                <button type="submit" className={primaryClass} disabled={busy || reference.trim() === ''}>Record the payment</button>
              </form>
            </details>
          ) : null}
          {step === 'wait_payer' ? <p className="text-sm text-fg-muted">Waiting for the person who pays to release it.</p> : null}
          {step === 'paid' ? (
            <>
              <p className="text-sm text-fg-muted">Paid {v.paidOn === null ? '' : `on ${dayOf(v.paidOn)}`}{v.paymentReference === null ? '' : `, reference ${v.paymentReference}`}.</p>
              {view.can.reverse ? <ReasonAction label="Reverse this payment" ask="Why is it reversed?" confirm="Reverse the payment" tone="danger" busy={busy} onDo={(r) => act(reverseVoucherAction(v.id, r), 'Reversed. The invoices are open again.')} /> : null}
            </>
          ) : null}
          {step === 'reversed' ? <p className="text-sm text-fg-muted">{v.reverseReason ?? ''}</p> : null}
          {step === 'cancelled' ? <p className="text-sm text-fg-muted">{v.cancelReason ?? ''}</p> : null}
          {step === 'draft' ? <p className="text-sm text-fg-muted">A draft. The person who wrote it sends it for approval.</p> : null}
          {open && view.can.create && !view.inWorkflow ? <ReasonAction label="Cancel this voucher" ask="Why is it cancelled?" confirm="Cancel the voucher" tone="danger" busy={busy} onDo={(r) => act(cancelVoucherAction(v.id, r), 'Cancelled.')} /> : null}
        </section>
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <Section title="What is paid">
          {found.advance === null ? null : <p className="text-sm text-fg">{found.advance.number === null ? 'Advance' : <Link href={`/admin/finance/advances/${found.advance.id}`} className="font-semibold underline underline-offset-2">Advance {found.advance.number}</Link>} for order <span className="font-semibold">{found.advance.orderNumber}</span>: {found.advance.reason}</p>}
          {found.lines.length === 0 ? null : (
            <ul className="divide-y divide-line text-sm" aria-label="Invoices paid">
              {found.lines.map((l) => (
                <li key={l.purchaseInvoiceId} className="flex flex-wrap items-baseline justify-between gap-2 py-2">
                  <span className="min-w-0"><span className="font-semibold text-fg-strong">{l.vendorInvoiceNo}</span> <span className="text-xs text-fg-muted">{l.number}, total {money(l.invoiceTotal)}</span></span>
                  <span className="font-semibold tabular-nums">{money(l.amount)}</span>
                </li>
              ))}
            </ul>
          )}
          {found.payeeLines.length === 0 ? null : (
            <ul className="divide-y divide-line text-sm" aria-label="Lines paid">
              {found.payeeLines.map((l) => (
                <li key={l.id} className="flex flex-wrap items-baseline justify-between gap-2 py-2">
                  <span className="min-w-0"><span className="font-semibold text-fg-strong">{l.sourceType === 'advance_payment' && l.sourceId !== null ? <Link href={`/admin/finance/advances/${l.sourceId}`} className="underline underline-offset-2">{l.description}</Link> : l.description}</span> <span className="text-xs text-fg-muted">charged to {l.account}</span></span>
                  <span className="font-semibold tabular-nums">{money(l.amount)}</span>
                </li>
              ))}
            </ul>
          )}
          {found.advance === null && found.lines.length === 0 && found.payeeLines.length === 0 ? <p className="text-sm text-fg-muted">A payment on account, with no invoice behind it yet.</p> : null}
          {v.narration === null ? null : <p className="text-sm text-fg-muted">{v.narration}</p>}
        </Section>

        <Section title="Settlement">
          <dl className="grid grid-cols-2 gap-x-6 gap-y-3">
            <Fact label="Amount"><span className="tabular-nums">{money(v.amount)}</span></Fact>
            {Number(v.discountAmount) === 0 ? null : <Fact label="Early-payment discount"><span className="tabular-nums">{money(v.discountAmount)}</span></Fact>}
            {Number(v.withholdingAmount) === 0 ? null : <Fact label="Tax withheld"><span className="tabular-nums">{money(v.withholdingAmount)}</span></Fact>}
            {Number(v.toleranceAmount) === 0 ? null : <Fact label="Leftover closed"><span className="tabular-nums">{money(v.toleranceAmount)}</span></Fact>}
            <Fact label="Cash out"><span className="font-bold tabular-nums">{v.currency} {money(v.cashAmount)}</span></Fact>
          </dl>
          {v.status === 'paid' && Number(v.rate) !== 1 ? <p className="text-sm text-fg-muted">Valued at {Number(v.rate).toString()} to the shilling on the day it was paid.{Number(v.fxDifference) === 0 ? '' : ` Exchange ${Number(v.fxDifference) > 0 ? 'gain' : 'loss'}: ${money(Math.abs(Number(v.fxDifference)).toFixed(2))}.`}</p> : null}
        </Section>

        <Section title="Payment">
          <dl className="grid grid-cols-2 gap-x-6 gap-y-3">
            <Fact label="Paid by">{found.methodName}</Fact>
            {v.destination === null ? null : <Fact label="Goes to">{v.destination}</Fact>}
            {v.chequeNo === null ? null : <Fact label="Cheque number">{v.chequeNo}</Fact>}
            {v.paymentReference === null ? null : <Fact label="Reference">{v.paymentReference}</Fact>}
            {v.paidOn === null ? null : <Fact label="Date paid">{dayOf(v.paidOn)}</Fact>}
            {found.createdName === null ? null : <Fact label="Prepared by">{found.createdName}</Fact>}
            {found.approvedName === null ? null : <Fact label="Approved by">{found.approvedName}</Fact>}
            {found.paidName === null ? null : <Fact label="Paid out by">{found.paidName}</Fact>}
          </dl>
        </Section>
      </div>

      <VoucherDocuments voucherId={v.id} documents={view.documents} canAdd={view.can.create && v.status !== 'cancelled' && v.status !== 'reversed'} canRemove={view.can.create && (v.status === 'draft' || v.status === 'pending_approval')} />

      <Timeline found={found} />
    </section>
  );
}

function Timeline({ found }: { found: Found }) {
  const when = useWhen();
  const [newestFirst, setNewestFirst] = useState(true);
  const events = newestFirst ? found.events : [...found.events].reverse();
  return (
    <section className={`${cardClass} space-y-2`} aria-label="History">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-bold text-fg-strong">History</h3>
        <button type="button" className={`${buttonClass} min-h-9 text-xs`} onClick={() => setNewestFirst((x) => !x)}>{newestFirst ? 'Newest first' : 'Oldest first'}</button>
      </div>
      <ol className="divide-y divide-line text-sm text-fg">
        {events.map((e) => (
          <li key={e.id} className="flex flex-wrap items-baseline justify-between gap-2 py-2">
            <span><span className="font-semibold text-fg-strong">{EVENT_WORDS[e.event] ?? e.event}</span>{e.reason === null || e.reason === '' ? null : <span className="text-fg-muted"> · {e.reason}</span>}</span>
            <span className="text-xs text-fg-muted">{e.who ?? 'System'} · {when(e.at)}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}
