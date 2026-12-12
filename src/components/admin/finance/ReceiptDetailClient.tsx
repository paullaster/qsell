'use client';

import Link from 'next/link';
import { use, useId, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { moveReceiptToWalletAction } from '@/server/domains/finance/wallet-actions';
import {
  applyReceiptAction,
  bounceChequeAction,
  cancelReceiptAction,
  clearChequeAction,
  depositChequeAction,
  postReceiptAction,
  reverseReceiptAction,
  unapplyReceiptAction,
  type receiptDetailAction,
} from '@/server/domains/finance/receivables/actions';
import { InvoiceAllocator } from './InvoiceAllocator';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import { ReceiptPdfActions } from './ReceiptPdfActions';
import { CHEQUE_STATUS, RECEIPT_STATUS, statusInfo } from '@/lib/finance-statuses';
import { has, plain, recordValue } from '@/lib/finance-history';
import { invoiceHref, orderHref } from '@/lib/order-links';
import { allocationFor, applications, canApply, fromCents, groupApplications, needsComment, postedMessage } from '@/lib/receipt-detail';
import type { Choice } from '@/lib/payment-options';
import { Chip, Field, LoadFailed, Message, PageHeader, buttonClass, cardClass, dangerClass, fieldClass, money, primaryClass, today, type Notice, attempt } from './ui';
import { useDate, useWhen } from '@/components/business-time';
import { DocumentLines } from '@/components/ui/DocumentLines';

type View = Extract<Awaited<ReturnType<typeof receiptDetailAction>>, { ok: true }>['data'];

interface ReasonState {
  choice: Choice | null;
  text: string;
}
const NO_REASON: ReasonState = { choice: null, text: '' };
const OLDEST_FIRST: Choice = { id: 'oldest_first', label: 'Apply to oldest invoices' };

/** A reason from the company's list, with the comment box shown when that reason demands one. */
function ReasonPicker({ id, value, onChange }: { id: string; value: ReasonState; onChange: (v: ReasonState) => void }) {
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <ChoicePicker label="Reason" source="receipt-reasons" choice={value.choice} onChoice={(choice) => onChange({ ...value, choice })} clearable={false} required placeholder="Choose a reason…" />
      <Field id={`${id}-text`} label={needsComment(value.choice?.meta) ? 'Explain (required)' : 'Comment (optional)'} hint="Kept with your name, the time and where you did this from.">
        <input id={`${id}-text`} value={value.text} onChange={(e) => onChange({ ...value, text: e.target.value })} className={fieldClass} required={needsComment(value.choice?.meta)} maxLength={300} autoComplete="off" />
      </Field>
    </div>
  );
}

type Panel = null | 'cancel' | 'reverse' | 'bounce' | 'apply' | 'deposit' | { unapply: string };

export function ReceiptDetailClient({ viewPromise, postingFailedPromise }: { viewPromise: ReturnType<typeof receiptDetailAction>; postingFailedPromise: Promise<string | undefined> }) {
  const res = use(viewPromise);
  const postingFailed = use(postingFailedPromise);
  return res.ok ? <ReceiptDetailView view={res.data} postingFailed={postingFailed} /> : <LoadFailed error={res.error} />;
}

function ReceiptDetailView({ view, postingFailed }: { view: View; postingFailed?: string }) {
  const when = useWhen();
  const date = useDate();
  const uid = useId();
  const router = useRouter();
  const r = view.receipt;
  const [panel, setPanel] = useState<Panel>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(postingFailed !== undefined && postingFailed !== '' ? { kind: 'error', text: `It was saved as a draft but could not be posted: ${postingFailed}` } : null);
  const [reason, setReason] = useState<ReasonState>(NO_REASON);
  const [allocate, setAllocate] = useState<Choice | null>(OLDEST_FIRST);
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const [chosenDraft, setChosenDraft] = useState<Record<string, string>>({});
  const [bank, setBank] = useState<Choice | null>(null);
  const [paidOn, setPaidOn] = useState(today());
  const fileRef = useRef<HTMLInputElement>(null);

  const finish = (res: { ok: true } | { ok: false; error: string }, okText: string) => {
    setBusy(false);
    if (!res.ok) { setNotice({ kind: 'error', text: res.error }); return; }
    setNotice({ kind: 'ok', text: okText });
    setPanel(null);
    setReason(NO_REASON);
    router.refresh();
  };
  const close = () => { setPanel(null); setReason(NO_REASON); };

  const post = async () => {
    setBusy(true);
    setNotice(null);
    const mode = allocate?.id;
    if (mode === 'choose' && !canApply(chosenDraft, r.amount)) {
      setBusy(false);
      setNotice({ kind: 'error', text: 'Type an amount against at least one invoice, up to the receipt amount, or choose another way to apply it.' });
      return;
    }
    const res = await attempt(postReceiptAction(r.id, allocationFor(mode, chosenDraft)));
    finish(res, res.ok ? postedMessage(res.data.applied, res.data.glPosted, money) : '');
  };
  const submitReason = (fn: (reason: { code: string; text?: string }) => Promise<{ ok: true } | { ok: false; error: string }>, okText: string) => async (e: React.SyntheticEvent) => {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    const text = reason.text.trim();
    finish(await fn({ code: reason.choice?.id ?? '', text: text === '' ? undefined : text }), okText);
  };

  const openApply = () => {
    setAmounts({});
    setPanel('apply');
  };
  const applyNow = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    setBusy(true);
    finish(await attempt(applyReceiptAction(r.id, applications(amounts))), 'Applied.');
  };

  const upload = async (file: File) => {
    setBusy(true);
    setNotice(null);
    const body = new FormData();
    body.set('file', file);
    body.set('receiptId', r.id);
    try {
      const res = await fetch('/api/admin/finance/receipt-evidence', { method: 'POST', body });
      const json = (await res.json()) as { ok: boolean; error?: string };
      setBusy(false);
      if (!json.ok) { setNotice({ kind: 'error', text: json.error ?? 'The file could not be saved.' }); return; }
      setNotice({ kind: 'ok', text: 'Evidence attached.' });
      router.refresh();
    } catch {
      setBusy(false);
      setNotice({ kind: 'error', text: 'The file could not be sent. Check your connection and try again.' });
    } finally {
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const isCheque = r.chequeStatus !== null;
  const state = statusInfo(RECEIPT_STATUS, r.status);
  const cheque = statusInfo(CHEQUE_STATUS, r.chequeStatus);
  const activeApplications = view.applications.filter((a) => !a.undone);
  const groups = groupApplications(view.applications);

  return (
    <div className="max-w-5xl space-y-5">
      <PageHeader
        title={`Receipt ${r.number}`}
        intro={
          <span className="flex flex-wrap items-center gap-2">
            <Chip tone={state.tone}>{state.label}</Chip>
            {r.chequeStatus !== null ? <Chip tone={cheque.tone}>{cheque.label}</Chip> : null}
            {view.isDeposit ? <Chip tone="sky">Advance deposit</Chip> : null}
            <span>from <Link className="font-semibold text-indigo-600 hover:underline" href={`/admin/finance/receivables/customer/${view.customer.id}`}>{view.customer.name}</Link> ({view.customer.number})</span>
          </span>
        }
        actions={<><ReceiptPdfActions receiptId={r.id} status={r.status} number={r.number} /><Link href="/admin/finance/receipts" className={buttonClass}>All receipts</Link></>}
      />
      <Message notice={notice} />

      <section className={`${cardClass} grid grid-cols-2 gap-x-4 gap-y-3 text-sm md:grid-cols-4`} aria-label="Receipt details">
        {([
          ['Amount', `${r.currency} ${money(r.amount)}`],
          ['Method', view.method.name],
          ['Paid into', `${view.bank.code} — ${view.bank.name}`],
          ['Date paid', r.paymentDate],
          ['Posting date', r.postingDate],
          ['Reference', r.reference ?? '—'],
          ['Paid by', r.payerName ?? '—'],
          ['Source', r.source.replace('_', ' ')],
          ...(r.status === 'posted' ? [['Not yet applied', `${r.currency} ${money(view.unapplied)}`] as [string, string]] : []),
          ...(has(view.depositedInto) ? ([['Deposited into', view.depositedInto]] as [string, string][]) : []),
          ...(isCheque ? ([['Cheque no.', recordValue(r.counterparty, 'chequeNo')], ["Drawer's bank", recordValue(r.counterparty, 'bank')], ['Drawer', recordValue(r.counterparty, 'drawer')]] as [string, string][]) : []),
        ] as [string, string][]).map(([k, v]) => (
          <div key={k} className="min-w-0"><dt className="text-xs text-fg-muted">{k}</dt><dd className="break-words font-semibold text-fg-strong tabular-nums">{v}</dd></div>
        ))}
        {r.narration !== null && r.narration !== '' ? <div className="col-span-full"><dt className="text-xs text-fg-muted">Notes</dt><dd className="text-fg">{r.narration}</dd></div> : null}
        {r.registerId !== null ? <div className="col-span-full text-xs text-fg-muted">In the general ledger as document {r.number}; see it under <Link className="text-indigo-600 hover:underline" href="/admin/finance/registers">Postings</Link>.</div> : null}
      </section>

      {r.status === 'draft' && view.can.post && allocate?.id === 'choose' ? (
        <section className={`${cardClass} space-y-2`} aria-label="Choose the invoices to apply to">
          <h3 className="text-sm font-bold text-fg-strong">Which invoices should this payment go to?</h3>
          <InvoiceAllocator customerId={view.customer.id} available={r.amount} currency={r.currency} amounts={chosenDraft} onAmounts={setChosenDraft} />
        </section>
      ) : null}

      {/* Actions the person may take now */}
      <div className="flex flex-wrap gap-2" role="group" aria-label="Receipt actions">
        {r.status === 'draft' && view.can.post ? (
          <>
            <div className="min-w-56"><ChoicePicker label="When posting" hideLabel source="allocation-modes" choice={allocate} onChoice={setAllocate} clearable={false} required /></div>
            <button type="button" className={primaryClass} disabled={busy || (view.method.requiresEvidence && view.attachments.length === 0)} onClick={() => void post()}>Post receipt</button>
          </>
        ) : null}
        {r.status === 'draft' && view.can.cancel ? <button type="button" className={buttonClass} disabled={busy} onClick={() => setPanel('cancel')}>Cancel draft</button> : null}
        {r.status === 'posted' && view.can.apply && Number(view.unapplied) > 0 ? <button type="button" className={primaryClass} disabled={busy} onClick={openApply}>Apply to invoices</button> : null}
        {r.status === 'posted' && view.wallet.enabled && view.can.moveToWallet && Number(view.unapplied) > 0 ? (
          <button type="button" className={buttonClass} disabled={busy} onClick={async () => { setBusy(true); setNotice(null); const res = await attempt(moveReceiptToWalletAction(r.id)); finish(res, res.ok ? `${money(res.data.moved)} moved to the ${view.wallet.label.toLowerCase()}.` : ''); }}>
            Move the unapplied {money(view.unapplied)} to the {view.wallet.label.toLowerCase()}
          </button>
        ) : null}
        {r.status === 'posted' && Number(view.unapplied) > 0 ? <Link href={`/admin/finance/refunds/new?customer=${view.customer.id}&source=receipt_unapplied:${r.id}`} className={buttonClass}>Refund the unapplied {money(view.unapplied)}</Link> : null}
        {r.status === 'posted' && Number(view.unapplied) > 0 && view.can.giveUpCredit ? <Link href={`/admin/finance/receivables/credit-adjustments/new?customer=${view.customer.id}&source=receipt_unapplied:${r.id}`} className={buttonClass}>Give up the unapplied {money(view.unapplied)}</Link> : null}
        {r.status === 'posted' && r.chequeStatus === 'received' && view.can.deposit ? <button type="button" className={buttonClass} disabled={busy} onClick={() => setPanel('deposit')}>Record deposit</button> : null}
        {r.status === 'posted' && r.chequeStatus === 'deposited' && view.can.clear ? (
          <button type="button" className={buttonClass} disabled={busy} onClick={async () => { setBusy(true); finish(await attempt(clearChequeAction(r.id)), 'Cheque marked as cleared.'); }}>Mark cleared</button>
        ) : null}
        {r.status === 'posted' && isCheque && r.chequeStatus !== 'bounced' && view.can.bounce ? <button type="button" className={dangerClass} disabled={busy} onClick={() => setPanel('bounce')}>Cheque bounced</button> : null}
        {r.status === 'posted' && view.can.reverse ? <button type="button" className={`${dangerClass} sm:ml-auto`} disabled={busy} onClick={() => setPanel('reverse')}>Reverse receipt</button> : null}
      </div>
      {r.status === 'draft' && view.method.requiresEvidence && view.attachments.length === 0 ? (
        <p className="text-sm text-amber-700">This method needs evidence. Attach it below, then post.</p>
      ) : null}

      {panel === 'cancel' ? (
        <form onSubmit={submitReason((x) => cancelReceiptAction(r.id, x), 'Draft cancelled.')} className={`${cardClass} space-y-3`} aria-label="Cancel this draft">
          <ReasonPicker id={uid} value={reason} onChange={setReason} />
          <div className="flex gap-2"><button type="submit" className={dangerClass} disabled={busy || reason.choice === null}>Cancel the draft</button><button type="button" className={buttonClass} onClick={close}>Keep it</button></div>
        </form>
      ) : null}
      {panel === 'reverse' ? (
        <form onSubmit={submitReason((x) => reverseReceiptAction(r.id, x), 'Receipt reversed.')} className={`${cardClass} space-y-3`} aria-label="Reverse this receipt">
          <p className="text-sm text-fg">The money is taken back out of {view.bank.code} and the customer&apos;s account. {activeApplications.length > 0 ? 'Undo its applications to invoices first.' : ''}</p>
          <ReasonPicker id={uid} value={reason} onChange={setReason} />
          <div className="flex gap-2"><button type="submit" className={dangerClass} disabled={busy || reason.choice === null}>Reverse the receipt</button><button type="button" className={buttonClass} onClick={close}>Keep it</button></div>
        </form>
      ) : null}
      {panel === 'bounce' ? (
        <form onSubmit={submitReason((x) => bounceChequeAction(r.id, x), 'Cheque marked as bounced. The invoices it paid are open again.')} className={`${cardClass} space-y-3`} aria-label="Cheque bounced">
          <p className="text-sm text-fg">The receipt is reversed, every application to invoices is undone and those invoices become unpaid again.</p>
          <ReasonPicker id={uid} value={reason} onChange={setReason} />
          <div className="flex gap-2"><button type="submit" className={dangerClass} disabled={busy || reason.choice === null}>Record the bounce</button><button type="button" className={buttonClass} onClick={close}>Cancel</button></div>
        </form>
      ) : null}
      {panel === 'deposit' ? (
        <form onSubmit={async (e) => { e.preventDefault(); setBusy(true); finish(await attempt(depositChequeAction(r.id, bank?.id ?? '', paidOn)), 'Deposit recorded.'); }} className={`${cardClass} grid grid-cols-1 gap-3 sm:grid-cols-3`} aria-label="Record the deposit">
          <ChoicePicker label="Deposited into" source="cheque-deposit-methods" choice={bank} onChoice={setBank} clearable={false} required placeholder="Choose the bank…" />
          <Field id={`${uid}-when`} label="Date deposited"><input id={`${uid}-when`} type="date" value={paidOn} max={today()} onChange={(e) => setPaidOn(e.target.value)} className={fieldClass} required /></Field>
          <div className="flex items-end gap-2"><button type="submit" className={primaryClass} disabled={busy || bank === null}>Save</button><button type="button" className={buttonClass} onClick={close}>Cancel</button></div>
        </form>
      ) : null}
      {panel === 'apply' ? (
        <form onSubmit={applyNow} className={`${cardClass} space-y-3`} aria-label="Apply to invoices">
          <p className="text-sm text-fg">Available to apply: <strong className="tabular-nums">{r.currency} {money(view.unapplied)}</strong></p>
          <InvoiceAllocator customerId={view.customer.id} available={view.unapplied} currency={r.currency} amounts={amounts} onAmounts={setAmounts} />
          <div className="flex gap-2"><button type="submit" className={primaryClass} disabled={busy || !canApply(amounts, view.unapplied)}>Apply</button><button type="button" className={buttonClass} onClick={close}>Cancel</button></div>
        </form>
      ) : null}
      {typeof panel === 'object' && panel !== null ? (
        <form onSubmit={submitReason((x) => unapplyReceiptAction(r.id, panel.unapply, x), 'Application undone. The invoices are unpaid again.')} className={`${cardClass} space-y-3`} aria-label="Undo this application">
          <ReasonPicker id={uid} value={reason} onChange={setReason} />
          <div className="flex gap-2"><button type="submit" className={dangerClass} disabled={busy || reason.choice === null}>Undo the application</button><button type="button" className={buttonClass} onClick={close}>Keep it</button></div>
        </form>
      ) : null}

      {view.applications.length > 0 ? (
        <section className="space-y-3" aria-labelledby={`${uid}-apps`}>
          <h3 id={`${uid}-apps`} className="text-base font-bold text-fg-strong">Applied to invoices</h3>
          {groups.map((g) => (
            <article key={g.applicationId} className={`${cardClass} space-y-4`} aria-label={`Application of ${date(g.at)}`}>
              <header className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-2 text-sm text-fg-muted">
                    <span>{date(g.at)}</span>
                    {g.undone ? <Chip tone="gray">Undone</Chip> : <Chip tone="green">In force</Chip>}
                  </p>
                  <p className="mt-1 text-2xl font-semibold tabular-nums text-fg-strong">{r.currency} {money(fromCents(g.totalCents))}</p>
                  <p className="text-xs text-fg-muted">across {g.rows.length} {g.rows.length === 1 ? 'invoice' : 'invoices'}</p>
                </div>
                {!g.undone && r.status === 'posted' && view.can.unapply ? (
                  <button type="button" className={buttonClass} disabled={busy} onClick={() => setPanel({ unapply: g.applicationId })} aria-label={`Undo the application of ${g.at.slice(0, 10)} to ${g.rows.map((x) => x.invoiceNo).join(', ')}`}>
                    Undo this application
                  </button>
                ) : null}
              </header>
              <ul className="divide-y divide-line rounded-xl border border-line bg-surface">
                {g.rows.map((x) => (
                  <li key={x.invoiceNo} className="p-3 sm:p-4">
                    <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                      <p className="min-w-0 text-sm">
                        {x.orderId === null ? (
                          <>
                            <span className="font-semibold text-fg-strong">{x.invoiceNo}</span>
                            {x.order !== null ? <span className="ml-2 text-fg-muted">{x.order}</span> : null}
                          </>
                        ) : (
                          <>
                            {/* The invoice opens that invoice, the order opens that order; an order with no invoice yet is named as the order. */}
                            <Link href={x.invoiceIssued ? invoiceHref(x.orderId) : orderHref(x.orderId)} className="font-semibold text-indigo-600 underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-indigo-500" aria-label={`Open ${x.invoiceNo}`}>{x.invoiceNo}</Link>
                            {x.order !== null ? <Link href={orderHref(x.orderId)} className="ml-3 text-fg-muted underline-offset-2 hover:text-indigo-600 hover:underline focus-visible:outline-2 focus-visible:outline-indigo-500" aria-label={`Open ${x.order}`}>{x.order}</Link> : null}
                          </>
                        )}
                      </p>
                      <p className="font-semibold tabular-nums text-fg-strong">{r.currency} {money(x.amount)}</p>
                    </div>
                    {x.lines.length > 0 ? (
                      <details className="group mt-3" open>
                        <summary className="inline-flex min-h-8 cursor-pointer list-none items-center gap-1.5 rounded-md text-xs font-medium text-fg-muted hover:text-fg focus-visible:outline-2 focus-visible:outline-indigo-500 [&::-webkit-details-marker]:hidden">
                          <span aria-hidden className="transition-transform group-open:rotate-90">›</span>
                          What it covers ({x.lines.length + x.moreLines} {x.lines.length + x.moreLines === 1 ? 'line' : 'lines'})
                        </summary>
                        <div className="mt-3">
                          <DocumentLines
                            label={`Lines of ${x.invoiceNo}`}
                            money={(n) => `${r.currency} ${money(n.toFixed(2))}`}
                            moreLines={x.moreLines}
                            lines={x.lines.map((l) => ({ name: l.name, sku: l.sku, quantity: l.quantity, unit: l.unit, unitPrice: Number(l.unitPrice), total: Number(l.total), gift: l.gift }))}
                          />
                        </div>
                      </details>
                    ) : null}
                  </li>
                ))}
              </ul>
            </article>
          ))}
        </section>
      ) : null}

      <section className={`${cardClass} space-y-3`} aria-labelledby={`${uid}-ev`}>
        <h3 id={`${uid}-ev`} className="text-base font-bold text-fg-strong">Evidence</h3>
        {view.attachments.length === 0 ? <p className="text-sm text-fg-muted">Nothing attached.</p> : (
          <ul className="space-y-1">
            {view.attachments.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center gap-2 text-sm">
                {has(a.url) ? <a href={a.url} target="_blank" rel="noopener noreferrer" className="font-semibold text-indigo-600 hover:underline">{a.fileName}</a> : <span>{a.fileName}</span>}
                <span className="text-xs text-fg-muted">added {a.createdAt.slice(0, 10)}</span>
              </li>
            ))}
          </ul>
        )}
        {view.can.attach && r.status !== 'cancelled' ? (
          <div>
            <label htmlFor={`${uid}-file`} className="mb-1 block text-xs font-semibold text-fg">Attach a photo (deposit slip, screenshot, cheque)</label>
            <input
              id={`${uid}-file`}
              ref={fileRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,image/gif,image/avif"
              disabled={busy}
              onChange={(e) => { const f = e.target.files?.[0]; if (f) void upload(f); }}
              className="block min-h-10 w-full text-sm text-fg file:mr-3 file:min-h-10 file:rounded-lg file:border file:border-line-strong file:bg-surface-sunken file:px-4 file:text-xs file:font-semibold"
            />
            <p className="mt-1 text-[11px] text-fg-muted">Images only (JPEG, PNG, WebP, GIF, AVIF). Kept privately with this receipt.</p>
          </div>
        ) : null}
      </section>

      <section className="space-y-2" aria-labelledby={`${uid}-tl`}>
        <h3 id={`${uid}-tl`} className="text-sm font-bold text-fg-strong">History</h3>
        <ol className="space-y-2">
          {view.events.map((e) => (
            <li key={e.id} className="rounded-lg border border-line bg-surface-raised p-3 text-xs">
              <p className="font-semibold text-fg-strong">{plain(e.event)}{has(e.toStatus) && e.fromStatus !== e.toStatus ? ` · ${e.fromStatus ?? 'new'} → ${e.toStatus}` : ''}</p>
              <p className="text-fg-muted">
                {when(e.at)} · by {e.actorId ?? e.actorType}{has(e.surface) ? ` · from ${e.surface}` : ''}{has(e.permission) ? ` · allowed by ${e.permission}` : ''}
              </p>
              {has(e.reasonCode) ? <p className="mt-0.5 text-fg">Reason: {e.reasonCode}{has(e.reasonText) ? ` — ${e.reasonText}` : ''}</p> : null}
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}
