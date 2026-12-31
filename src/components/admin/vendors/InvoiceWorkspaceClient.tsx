'use client';

import Link from 'next/link';
import { RecallPanel } from '@/components/ui/RecallPanel';
import { useRouter } from 'next/navigation';
import { use, useCallback, useEffect, useId, useRef, useState } from 'react';
import {
  approveInvoiceAction,
  autoLinkLinesAction,
  matchInvoiceAction,
  overrideInvoiceMatchAction,
  pickUpInvoiceAction,
  postInvoiceAction,
  rejectInvoiceAction,
  returnInvoiceAction,
  matchDeliveryNotesAction,
  processingSummaryAction,
  sendInvoiceForApprovalAction,
  sendInvoiceToApproversAction,
  type invoiceAction,
} from '@/server/domains/vendors/invoice-actions';
import { applyAdvanceAction, applyCreditAction } from '@/server/domains/vendors/payment-actions';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import { InlineConfirm } from '@/components/ui/InlineConfirm';
import { INVOICE_STATE, STAFF_RETURNABLE, invoiceSteps, joinParts, reasonLabel, type InvoiceState } from '@/lib/supplier-invoice';
import { Timeline, type TimelineItem } from '@/components/ui/Timeline';
import { InvoiceAttachmentsDialog } from './InvoiceAttachmentsDialog';
import { InvoiceProcessingLinesClient } from './InvoiceProcessingLinesClient';
import type { Choice } from '@/lib/payment-options';
import { Chip, Field, LoadFailed, Message, PageHeader, attempt, buttonClass, cardClass, fieldClass, primaryClass, type Notice } from '@/components/ui/screen-kit';
import { useDate, useWhen } from '@/components/business-time';

type View = Extract<Awaited<ReturnType<typeof invoiceAction>>, { ok: true }>['data'];
type Result = { ok: true; data?: unknown } | { ok: false; error: string };

const EVENT_WORDS: Record<string, string> = {
  picked_up: 'Picked up',
  linked: 'Goods linked',
  matched: 'Checked: no differences',
  match_exceptions: 'Checked: differences found',
  match_overridden: 'Differences accepted',
  sent_for_approval: 'Sent for approval',
  approved: 'Approved',
  posted: 'Booked',
  returned: 'Returned to the vendor',
  rejected: 'Refused',
  submitted: 'Sent by the vendor',
  recalled: 'Taken back by the vendor',
  file_opened: 'A file was opened',
  created: 'Started by the vendor',
  closed: 'Closed by the vendor',
  workflow_returned: 'Sent back by the approval workflow',
};

type Panel = 'override' | 'return' | 'reject' | null;
/** What the person is in the middle of writing: it is kept here so that fresh data from the server, which draws the workspace again, does not close the panel or lose the words. */
type Draft = { panel: Panel; setPanel: (p: Panel) => void; reason: Choice | null; setReason: (c: Choice | null) => void; text: string; setText: (t: string) => void };

export function InvoiceWorkspaceClient({ viewPromise }: { viewPromise: ReturnType<typeof invoiceAction> }) {
  const res = use(viewPromise);
  const [panel, setPanel] = useState<Panel>(null);
  const [reason, setReason] = useState<Choice | null>(null);
  const [text, setText] = useState('');
  const draft: Draft = { panel, setPanel, reason, setReason, text, setText };
  return res.ok ? <Workspace key={`${res.data.invoice.updatedAt}-${String(res.data.events.length)}`} view={res.data} draft={draft} /> : <LoadFailed error={res.error} />;
}

type Summary = Extract<Awaited<ReturnType<typeof processingSummaryAction>>, { ok: true }>['data'];

const STEP_DOT = { done: 'bg-emerald-600 text-white', current: 'bg-indigo-600 text-white', next: 'bg-surface-sunken text-fg-muted ring-1 ring-line' } as const;
const BAD_EVENTS = ['returned', 'rejected', 'match_exceptions'];
const GOOD_EVENTS = ['approved', 'posted', 'matched', 'linked'];
const eventTone = (event: string): TimelineItem['tone'] => {
  if (BAD_EVENTS.includes(event)) return 'bad';
  return GOOD_EVENTS.includes(event) ? 'good' : 'neutral';
};

function Workspace({ view, draft }: { view: View; draft: Draft }) {
  const when = useWhen();
  const date = useDate();
  const uid = useId();
  const router = useRouter();
  const inv = view.invoice;
  const etimsOwed = inv.etimsInvoiceNo === null && Number(inv.taxTotal) > 0;
  const money = (v: string): string => Number(v).toLocaleString('en', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const [notice, setNotice] = useState<Notice>(null);
  const [busy, setBusy] = useState(false);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [changed, setChanged] = useState(0);
  const [linesKey, setLinesKey] = useState(0);
  const flushRef = useRef<(() => Promise<boolean>) | null>(null);
  const onFlush = useCallback((flush: () => Promise<boolean>) => { flushRef.current = flush; }, []);
  const onChanged = useCallback(() => setChanged((n) => n + 1), []);
  const [noteRgn, setNoteRgn] = useState<Record<string, string | null>>(() => Object.fromEntries(view.deliveryNotes.map((n) => [n.id, n.matchedRgnId])));
  const [showFiles, setShowFiles] = useState(false);
  const { panel, setPanel, reason, setReason, text, setText } = draft;

  useEffect(() => {
    let current = true;
    const wait = setTimeout(() => {
      void processingSummaryAction(inv.id).then((res) => {
        if (current && res.ok) setSummary(res.data);
      });
    }, 200);
    return () => {
      current = false;
      clearTimeout(wait);
    };
  }, [inv.id, changed]);

  // The invoice's stage as the database has it now: linking moves it between "picked up" and "goods linked" without the screen being reloaded.
  const stage: InvoiceState = summary?.state ?? inv.state;
  const state = INVOICE_STATE[stage];
  const linkable = view.can.process && ['received', 'rgn_linked', 'matched'].includes(stage) && !inv.advanceBasis;
  const returnable = (STAFF_RETURNABLE as readonly string[]).includes(stage);
  const steps = invoiceSteps(stage);
  const exceptions = summary?.exceptions ?? 0;

  const act = async (call: Promise<Result>, done: string | ((data: unknown) => string)): Promise<boolean> => {
    setBusy(true);
    setNotice(null);
    if (flushRef.current !== null && !(await flushRef.current())) {
      setBusy(false);
      setNotice({ kind: 'error', text: 'Some lines could not be saved. Correct the lines marked in the table first.' });
      return false;
    }
    const res = await attempt(call);
    setBusy(false);
    if (!res.ok) {
      setNotice({ kind: 'error', text: res.error });
      return false;
    }
    setNotice({ kind: 'ok', text: typeof done === 'string' ? done : done(res.data) });
    router.refresh();
    return true;
  };
  const linkAll = async () => {
    setBusy(true);
    setNotice(null);
    const res = await attempt(autoLinkLinesAction(inv.id, { all: true }));
    setBusy(false);
    if (!res.ok) {
      setNotice({ kind: 'error', text: res.error });
      return;
    }
    setNotice({ kind: 'ok', text: res.data.skipped > 0 ? `Linked ${String(res.data.changed)} lines. ${String(res.data.skipped)} lines are not stock and are booked to an account instead.` : `Linked ${String(res.data.changed)} lines, oldest delivery first.` });
    setLinesKey((n) => n + 1);
    onChanged();
  };
  const matchNotes = async () => {
    setBusy(true);
    setNotice(null);
    const res = await attempt(matchDeliveryNotesAction(inv.id, view.deliveryNotes.map((n) => ({ noteId: n.id, rgnId: noteRgn[n.id] ?? null }))));
    setBusy(false);
    if (!res.ok) {
      setNotice({ kind: 'error', text: res.error });
      return;
    }
    setNotice({ kind: 'ok', text: res.data.complete ? 'The delivery notes are matched. The goods and delivery notes are complete.' : 'Saved. There are still lines or delivery notes without goods.' });
    onChanged();
  };
  const done = (): void => { setPanel(null); setReason(null); setText(''); };

  const next = ((): { words: React.ReactNode; action: React.ReactNode } | null => {
    if (stage === 'submitted') return { words: 'This invoice is waiting in the queue. Picking it up makes it yours and stops the vendor taking it back.', action: view.can.process ? <button type="button" className={primaryClass} disabled={busy} onClick={() => void act(pickUpInvoiceAction(inv.id), 'Picked up. Link the received goods next.')}>Pick up this invoice</button> : <span className="text-xs text-fg-muted">You are not allowed to process invoices.</span> };
    if (stage === 'received' && !inv.advanceBasis) {
      const parts = [summary !== null && summary.unlinked > 0 ? `${summary.unlinked.toLocaleString('en')} of ${summary.lines.toLocaleString('en')} lines have no goods linked.` : null, summary !== null && summary.notesUnmatched > 0 ? `${summary.notesUnmatched.toLocaleString('en')} delivery ${summary.notesUnmatched === 1 ? 'note is' : 'notes are'} not matched to a received goods note.` : null].filter((x): x is string => x !== null);
      return { words: parts.length === 0 ? 'Link the received goods to the lines.' : parts.join(' '), action: linkable && summary !== null && summary.unlinked > 0 ? <button type="button" className={primaryClass} disabled={busy} onClick={() => void linkAll()}>Link the goods that arrived</button> : null };
    }
    if (stage === 'rgn_linked' && view.can.process) {
      const unchecked = summary?.unchecked ?? 0;
      if (exceptions > 0 && unchecked === 0) return { words: `${exceptions.toLocaleString('en')} ${exceptions === 1 ? 'line has' : 'lines have'} a difference from the order or the goods.`, action: view.can.override ? <button type="button" className={buttonClass} onClick={() => setPanel('override')}>Accept the differences…</button> : <span className="text-xs text-fg-muted">The differences can be accepted only by someone allowed to, or the invoice can be returned to the vendor.</span> };
      return { words: unchecked === 0 ? 'Every line has been checked.' : `${unchecked.toLocaleString('en')} ${unchecked === 1 ? 'line is' : 'lines are'} waiting to be checked against the order and the goods linked.`, action: <button type="button" className={primaryClass} disabled={busy} onClick={() => void act(matchInvoiceAction(inv.id), (d) => ((d as { ok?: boolean }).ok === true ? 'Checked. No differences.' : 'Checked. There are differences to look at.'))}>Run the check</button> };
    }
    if (stage === 'matched' && view.can.process) return { words: 'Checked with no differences.', action: <><button type="button" className={primaryClass} disabled={busy} onClick={() => void act(sendInvoiceForApprovalAction(inv.id), 'Sent for approval.')}>Send for approval</button><button type="button" className={buttonClass} disabled={busy} onClick={() => void act(matchInvoiceAction(inv.id, true), 'Checked again, every line.')}>Check every line again</button></> };
    if (stage === 'pending_approval') {
      if (view.workflowCovers && !view.inWorkflow) return { words: 'An approval workflow is set up for supplier invoices, but this invoice was sent for approval before it existed, so nothing is holding it. Send it to the approvers.', action: view.can.process ? <button type="button" className={primaryClass} disabled={busy} onClick={() => void act(sendInvoiceToApproversAction(inv.id).then((r) => (r.ok ? { ok: true as const, data: r.data } : r)), (d) => ((d as { held?: boolean }).held === true ? 'Sent to the approvers. They decide it in the Approvals inbox.' : 'No workflow applies to this invoice, so it is decided here under the company’s own rule.'))}>Send to the approvers</button> : <span className="text-xs text-fg-muted">A person who may process invoices sends it to the approvers.</span> };
      if (view.inWorkflow) return { words: 'Waiting in the Approvals inbox: an approval workflow covers this, so it is approved there.', action: null };
      return { words: view.can.approveBlockedBySeparation ? <>You {joinParts(view.separation)} this invoice, so another person decides it. To decide it yourself, turn that on under <Link href="/admin/settings/purchases/approval" className="font-semibold underline">Settings, Purchases, Approval</Link>, or set up who approves supplier invoices under <Link href="/admin/settings/approvals/workflows" className="font-semibold underline">Approval workflows</Link>.</> : 'Waiting for approval.', action: view.can.approve ? <button type="button" className={primaryClass} disabled={busy} onClick={() => void act(approveInvoiceAction(inv.id), 'Approved.')}>Approve</button> : null };
    }
    if (stage === 'approved' && view.can.post) return { words: 'Approved. It can be booked.', action: <button type="button" className={primaryClass} disabled={busy} onClick={() => void act(postInvoiceAction(inv.id), (d) => `Booked as ${(d as { number: string }).number}.`)}>Book this invoice</button> };
    return null;
  })();

  return (
    <div className="w-full space-y-5">
      <PageHeader
        title={`Invoice ${inv.number ?? ''} from ${view.vendorName}`}
        intro={<span className="flex flex-wrap items-center gap-2"><Chip tone={state.tone}>{state.label}</Chip><span>Their number {inv.vendorInvoiceNo}</span><span>Order {view.order.number}</span>{inv.revision > 1 ? <span>Version {inv.revision}</span> : null}{view.assignedName === null ? null : <span>With {view.assignedName}</span>}{inv.enteredBy === null ? null : <span>Recorded by staff</span>}</span>}
        actions={<Link href="/admin/vendors/invoices" className={buttonClass}>All invoices</Link>}
      />
      <Message notice={notice} />
      {inv.advanceBasis ? <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-fg">This invoice has no delivery note. It was accepted because the order is set up for an advance payment and one was approved. It is checked against the advance. It is not booked: the advance is paid with an advance payment voucher, and set against the final invoice when that is booked.</p> : null}
      {inv.matchOverrideReason === null ? null : <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-fg">Differences were accepted{view.matchedName === null ? '' : ` by ${view.matchedName}`}: {inv.matchOverrideReason}</p>}

      {steps === null ? null : (
        <ol className="flex flex-wrap items-center gap-x-5 gap-y-2" aria-label="Where the invoice stands">
          {steps.map((s, i) => (
            <li key={s.label} className="flex items-center gap-2 text-sm" {...(s.state === 'current' ? { 'aria-current': 'step' as const } : {})}>
              <span className={`flex size-6 items-center justify-center rounded-full text-xs font-bold ${STEP_DOT[s.state]}`} aria-hidden>{s.state === 'done' ? '✓' : i + 1}</span>
              <span className={s.state === 'next' ? 'text-fg-muted' : 'font-semibold text-fg-strong'}>{s.label}</span>
            </li>
          ))}
        </ol>
      )}

      <section className={`${cardClass} space-y-2`} aria-label="The invoice">
        <dl className="grid grid-cols-2 gap-x-6 gap-y-3 text-sm sm:grid-cols-3 xl:grid-cols-6">
          <div><dt className="text-xs text-fg-muted">Invoice date</dt><dd className="font-medium text-fg-strong">{inv.invoiceDate}</dd></div>
          {inv.dueDate === null ? null : <div><dt className="text-xs text-fg-muted">Due</dt><dd className="font-medium text-fg-strong">{inv.dueDate}</dd></div>}
          <div><dt className="text-xs text-fg-muted">Amount exclusive of VAT</dt><dd className="font-mono font-medium tabular-nums text-fg-strong">{money(inv.subtotal)} {inv.currency}</dd></div>
          <div><dt className="text-xs text-fg-muted">VAT amount</dt><dd className="font-mono font-medium tabular-nums text-fg-strong">{money(inv.taxTotal)} {inv.currency}</dd></div>
          <div><dt className="text-xs text-fg-muted">Amount inclusive of VAT</dt><dd className="font-mono text-base font-bold tabular-nums text-fg-strong">{money(inv.total)} {inv.currency}</dd></div>
          {inv.etimsInvoiceNo === null ? null : <div><dt className="text-xs text-fg-muted">CU invoice number</dt><dd className="font-medium text-fg-strong">{inv.etimsInvoiceNo}{inv.etimsVerificationUrl === null ? null : <> · <a className="underline" href={inv.etimsVerificationUrl} target="_blank" rel="noreferrer noopener">Verify</a></>}</dd></div>}
        </dl>
        {etimsOwed ? <p className="text-xs text-amber-700">The vendor gave no CU invoice number, and this invoice has VAT on it. KRA needs it for the input tax to be claimed.</p> : null}
        {view.invoiceFile === null && view.deliveryNotes.length === 0 ? null : <div><button type="button" className={buttonClass} onClick={() => setShowFiles(true)}>View attachments ({(view.invoiceFile === null ? 0 : 1) + view.deliveryNotes.length})</button></div>}
        {inv.notes === null ? null : <p className="whitespace-pre-line text-sm text-fg">{inv.notes}</p>}
      </section>

      {next === null ? null : (
        <section className={`${cardClass} flex flex-wrap items-center justify-between gap-3`} aria-label="What to do next">
          <div className="min-w-0 space-y-1">
            <h2 className="text-sm font-bold text-fg-strong">What to do next</h2>
            <p className="text-sm text-fg">{next.words}</p>
            {summary === null || summary.lines === 0 ? null : (
              <p className="text-xs text-fg-muted">
                {summary.lines.toLocaleString('en')} lines · {summary.linked.toLocaleString('en')} linked · {summary.checked.toLocaleString('en')} checked{summary.exceptions > 0 ? ` · ${summary.exceptions.toLocaleString('en')} with differences` : ''}
              </p>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">{next.action}{stage === 'pending_approval' ? <RecallPanel kind="supplier_invoice" documentId={inv.id} /> : null}</div>
        </section>
      )}

      <section className={`${cardClass} space-y-3`} aria-label="Lines and received goods">
        <h2 className="text-sm font-bold text-fg-strong">Lines</h2>
        {inv.advanceBasis ? <p className="text-xs text-fg-muted">No goods to link: this invoice is for the advance.</p> : null}
        <InvoiceProcessingLinesClient ctx={{ invoiceId: inv.id, linkable, currency: inv.currency, refreshKey: linesKey, onChanged, onFlush }} />
      </section>

      {view.deliveryNotes.length === 0 ? null : (
        <section className={`${cardClass} space-y-3`} aria-label="Delivery notes">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-fg-strong">The vendor’s delivery notes</h2>
            {linkable ? <button type="button" className={buttonClass} disabled={busy} onClick={() => void matchNotes()}>Save the matches</button> : null}
          </div>
          <ul className="grid grid-cols-1 gap-3 lg:grid-cols-2" aria-label="Delivery notes">
            {view.deliveryNotes.map((n) => (
              <li key={n.id} className="rounded-lg border border-line p-3 text-sm text-fg">
                <p>Delivery note <span className="font-semibold">{n.noteNo}</span> ({n.noteDate}) · <a className="font-semibold underline" href={`/api/admin/vendors/invoice-files/${n.fileId}`} target="_blank" rel="noreferrer">{n.fileName}</a></p>
                <div role="group" aria-label={`Received goods note for delivery note ${n.noteNo}`} className="mt-2 flex flex-wrap items-center gap-2">
                  {view.receipts.length === 0 ? <span className="text-xs text-amber-700">No goods have been received for this order yet.</span> : view.receipts.map((r) => (
                    <button key={r.rgnId} type="button" disabled={!linkable} aria-pressed={noteRgn[n.id] === r.rgnId} onClick={() => setNoteRgn((p) => ({ ...p, [n.id]: p[n.id] === r.rgnId ? null : r.rgnId }))} className={`${buttonClass} ${noteRgn[n.id] === r.rgnId ? 'ring-2 ring-indigo-500' : ''}`}>{r.rgnNumber} (note {r.noteNo})</button>
                  ))}
                  {noteRgn[n.id] === null || noteRgn[n.id] === undefined ? <Chip tone="amber">Not matched</Chip> : <Chip tone="green">Matched</Chip>}
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className={`${cardClass} space-y-3`} aria-label="Check and approve">
        <h2 className="text-sm font-bold text-fg-strong">Check, approve and book</h2>
        <p className="text-xs text-fg-muted">The check compares each line with the order and the goods linked. A price may be above the order by up to {view.tolerances.pricePercent}% or {(view.tolerances.priceAmountCents / 100).toFixed(2)} on the line; quantities may be {view.tolerances.quantityPercent}% above what is linked. A change to a link clears the check of that line only.</p>
        {inv.linkedBy === null ? null : <p className="text-xs text-fg-muted">Linked by {view.linkedName ?? 'someone'}{view.matchedName === null ? '' : `, checked by ${view.matchedName}`}{view.approvedName === null ? '' : `, approved by ${view.approvedName}`}.</p>}

        {panel === 'override' ? (
          <div className="space-y-2 rounded-lg border border-line p-3" role="group" aria-label="Accept the differences">
            <Field id={`${uid}-ov`} label="Why are the differences accepted?"><input id={`${uid}-ov`} value={text} maxLength={500} onChange={(e) => setText(e.target.value)} className={fieldClass} autoComplete="off" /></Field>
            <div className="flex gap-2"><button type="button" className={primaryClass} disabled={busy || text.trim() === ''} onClick={() => void act(overrideInvoiceMatchAction(inv.id, text), 'The differences are accepted.').then((ok) => { if (ok) done(); })}>Accept them</button><button type="button" className={buttonClass} onClick={done}>Cancel</button></div>
          </div>
        ) : null}

        {returnable && (view.can.return || view.can.reject) ? (
          <div className="flex flex-wrap gap-2 border-t border-line pt-3">
            {view.can.return ? <button type="button" className={buttonClass} onClick={() => setPanel('return')}>{inv.enteredBy === null ? 'Return to the vendor…' : 'Return to the desk that recorded it…'}</button> : null}
            {view.can.reject ? <button type="button" className={buttonClass} onClick={() => setPanel('reject')}>Refuse this invoice…</button> : null}
          </div>
        ) : null}
        {panel === 'return' || panel === 'reject' ? (
          <div className="space-y-2 rounded-lg border border-line p-3" role="group" aria-label={panel === 'return' ? 'Return to the vendor' : 'Refuse this invoice'}>
            <ChoicePicker label="Reason" source="invoice-reasons" choice={reason} onChoice={setReason} placeholder="Choose a reason" />
            <Field id={`${uid}-note`} label={panel === 'return' ? 'What has to be fixed?' : 'Note (needed for “Something else”)'}><textarea id={`${uid}-note`} rows={2} maxLength={500} value={text} onChange={(e) => setText(e.target.value)} className={fieldClass} /></Field>
            <div className="flex flex-wrap items-center gap-2">
              {panel === 'return'
                ? <button type="button" className={primaryClass} disabled={busy || reason === null || text.trim() === ''} onClick={() => void act(returnInvoiceAction(inv.id, reason?.id ?? '', text), 'Returned.').then((ok) => { if (ok) done(); })}>Return it</button>
                : <InlineConfirm label={`Refuse invoice ${inv.number ?? ''}`} action="Refuse it" confirm="Yes, refuse it" busy={busy || reason === null} onConfirm={() => void act(rejectInvoiceAction(inv.id, reason?.id ?? '', text), 'The invoice is refused.').then((ok) => { if (ok) done(); })} />}
              <button type="button" className={buttonClass} onClick={done}>Cancel</button>
            </div>
          </div>
        ) : null}
        {stage === 'returned' ? <p className="text-sm text-fg">Returned to the vendor: {reasonLabel(inv.returnReasonCode ?? 'other')}. {inv.returnNote}</p> : null}
        {stage === 'rejected' ? <p className="text-sm text-fg">Refused: {reasonLabel(inv.rejectReasonCode ?? 'other')}. {inv.rejectNote}</p> : null}
        {stage === 'posted' ? <p className="text-sm text-fg">Booked{inv.postedAt === null ? '' : ` on ${date(inv.postedAt)}`}. It can no longer be changed. A correction is a credit memo.</p> : null}
        {stage === 'posted' && view.bookedInvoice !== null ? (
          <div className="flex flex-wrap gap-2">
            {view.can.pay ? <Link href={`/admin/vendors/payments/new?invoice=${view.bookedInvoice.id}`} className={primaryClass}>Pay this invoice</Link> : null}
            {view.can.applyAdvance ? <button type="button" className={buttonClass} disabled={busy} onClick={() => void act(applyAdvanceAction(view.bookedInvoice?.id ?? ''), (d) => `The advance is set against this invoice: ${((d as { appliedCents: number }).appliedCents / 100).toFixed(2)}.`)}>Set a paid advance against it</button> : null}
            {view.can.applyAdvance ? <button type="button" className={buttonClass} disabled={busy} onClick={() => void act(applyCreditAction(view.bookedInvoice?.id ?? ''), (d) => `Payments on account are set against this invoice: ${((d as { appliedCents: number }).appliedCents / 100).toFixed(2)}.`)}>Set payments on account against it</button> : null}
          </div>
        ) : null}
      </section>

      {showFiles ? <InvoiceAttachmentsDialog invoiceId={inv.id} title={`Files of invoice ${inv.number ?? inv.vendorInvoiceNo}`} onClose={() => setShowFiles(false)} /> : null}

      {view.events.length === 0 ? null : (
        <section className={cardClass} aria-label="History">
          <h2 className="mb-2 text-sm font-bold text-fg-strong">History</h2>
          <Timeline label="History of the invoice" items={view.events.map((e) => ({ id: String(e.id), at: e.at, when: when(e.at), title: EVENT_WORDS[e.event] ?? e.event, tone: eventTone(e.event), detail: e.reason === null || e.reason === '' ? null : e.reason, by: e.who ?? 'System' }))} />
        </section>
      )}
    </div>
  );
}
