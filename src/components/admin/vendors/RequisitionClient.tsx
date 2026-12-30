'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { use, useId, useState } from 'react';
import {
  approveRequisitionAction,
  recallRequisitionAction,
  cancelRequisitionAction,
  convertToOrderAction,
  convertToRfqAction,
  rejectRequisitionAction,
  saveRequisitionHeaderAction,
  submitRequisitionAction,
  type requisitionAction,
} from '@/server/domains/vendors/requisition-actions';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import { REQUISITION_STATUS } from '@/lib/purchase-requisition';
import type { Choice } from '@/lib/payment-options';
import { RequisitionLines } from '@/components/admin/vendors/RequisitionLines';
import { SeparationNote } from '@/components/ui/SeparationNote';
import { separationState } from '@/lib/separation';
import { ApproverStanding } from '@/components/ui/ApproverStanding';
import { Chip, Field, LoadFailed, Message, PageHeader, attempt, buttonClass, cardClass, fieldClass, primaryClass, type Notice } from '@/components/ui/screen-kit';
import { useWhen } from '@/components/business-time';

type Data = Extract<Awaited<ReturnType<typeof requisitionAction>>, { ok: true }>['data'];
type Result = { ok: true; data?: unknown } | { ok: false; error: string };
const EVENT_WORDS: Record<string, string> = { created: 'Written', submitted: 'Sent for approval', approved: 'Approved', sent_back: 'Sent back', rejected: 'Refused', cancelled: 'Cancelled', converted: 'Turned into a document' };

export function RequisitionClient({ viewPromise }: { viewPromise: ReturnType<typeof requisitionAction> }) {
  const res = use(viewPromise);
  return res.ok ? <View key={res.data.found?.req.id ?? 'new'} data={res.data} /> : <LoadFailed error={res.error} />;
}

function View({ data }: { data: Data }) {
  const when = useWhen();
  const uid = useId();
  const router = useRouter();
  const found = data.found;
  const r = found?.req ?? null;
  const mine = r === null || r.requesterId === data.me;
  const editing = data.can.create && mine && (r === null || r.status === 'draft');
  const [title, setTitle] = useState(r?.title ?? '');
  const [purpose, setPurpose] = useState(r?.purpose ?? '');
  const [category, setCategory] = useState<Choice | null>(r === null ? null : { id: r.categoryId, label: r.category });
  const [currency, setCurrency] = useState<Choice | null>(r === null ? null : { id: r.currency, label: r.currency });
  const [neededBy, setNeededBy] = useState(r?.neededBy ?? '');
  const [branch, setBranch] = useState<Choice | null>(r?.branchId == null ? null : { id: r.branchId, label: r.branch ?? '' });
  const [text, setText] = useState('');
  const [deadline, setDeadline] = useState('');
  const [vendor, setVendor] = useState<Choice | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const act = async (call: Promise<Result>, done: string, to?: (data: unknown) => string) => {
    setBusy(true);
    setNotice(null);
    const res = await attempt(call);
    setBusy(false);
    if (!res.ok) {
      setNotice({ kind: 'error', text: res.error });
      return;
    }
    setNotice({ kind: 'ok', text: done });
    if (to !== undefined) router.push(to(res.data));
    else router.refresh();
  };
  const form = () => ({ title, purpose, categoryId: category?.id ?? '', currency: currency?.id ?? '', neededBy, branchId: branch?.id ?? '' });
  const [total, setTotal] = useState(r?.estimatedTotal ?? '0');
  // The details are saved on their own; the items were saved as they were written. A new requisition is made as a draft first, then opens ready for items.
  const save = async (andSend: boolean) => {
    setBusy(true);
    setNotice(null);
    const res = await attempt(saveRequisitionHeaderAction(r?.id ?? null, form()));
    if (!res.ok) {
      setBusy(false);
      setNotice({ kind: 'error', text: res.error });
      return;
    }
    if (andSend) {
      const sent = await attempt(submitRequisitionAction(res.data.id));
      if (!sent.ok) {
        setBusy(false);
        setNotice({ kind: 'error', text: sent.error });
        if (r === null) router.push(`/admin/vendors/requisitions/${res.data.id}`);
        return;
      }
    } else if (r !== null) setNotice({ kind: 'ok', text: 'The details are saved.' });
    setBusy(false);
    if (r === null) router.push(`/admin/vendors/requisitions/${res.data.id}`);
    else if (andSend) router.refresh();
  };
  const status = r === null ? null : REQUISITION_STATUS[r.status];
  const iWrote = r !== null && r.requesterId === data.me;
  return (
    <div className="w-full space-y-5">
      <PageHeader title={r === null ? 'New purchase requisition' : `Requisition ${r.number ?? '(draft)'}`} intro={<span className="flex flex-wrap items-center gap-2">{status === null ? null : <Chip tone={status.tone}>{status.label}</Chip>}{found === null ? null : <span>Asked by {found.requesterName ?? 'someone'}</span>}</span>} actions={<Link href="/admin/vendors/requisitions" className={buttonClass}>All requisitions</Link>} />
      <Message notice={notice} />
      {r?.rejectReason == null ? null : <p role="status" className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-fg">{r.status === 'rejected' ? 'Refused' : 'Sent back'}: {r.rejectReason}</p>}
      <section className={`${cardClass} space-y-4`} aria-label="Requisition">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <Field id={`${uid}-t`} label="What is it for (a short title)"><input id={`${uid}-t`} value={title} maxLength={150} disabled={!editing} onChange={(e) => setTitle(e.target.value)} className={fieldClass} autoComplete="off" /></Field>
          <ChoicePicker label="Kind of purchase" source="procurement-categories" choice={category} onChoice={setCategory} disabled={!editing} required clearable={false} placeholder="Choose the category…" />
          <ChoicePicker label="Currency" source="rfq-currencies" choice={currency} onChoice={setCurrency} disabled={!editing} required clearable={false} placeholder="Choose the currency…" />
          <Field id={`${uid}-n`} label="Needed by (optional)"><input id={`${uid}-n`} type="date" value={neededBy} disabled={!editing} onChange={(e) => setNeededBy(e.target.value)} className={fieldClass} /></Field>
          <ChoicePicker label="For which branch (optional)" source="requisition-branches" choice={branch} onChoice={setBranch} disabled={!editing} placeholder="The whole company" clearable />
          <div className="sm:col-span-2 xl:col-span-3">
            <Field id={`${uid}-p`} label="Why it is needed"><textarea id={`${uid}-p`} value={purpose} maxLength={1000} rows={2} disabled={!editing} onChange={(e) => setPurpose(e.target.value)} className={`${fieldClass} min-h-[2.75rem] resize-y`} /></Field>
          </div>
        </div>

        <section className="space-y-3" aria-label="What is wanted">
          <h3 className="text-sm font-bold text-fg-strong">What is wanted</h3>
          {r === null ? (
            <p className="rounded-xl border border-dashed border-line p-4 text-sm text-fg-muted">Save the details first. The items are added next, and each is kept as it is written, so nothing is lost and a very long list is no trouble.</p>
          ) : (
            <RequisitionLines id={r.id} editable={editing} money={(t) => t} onTotal={(t) => setTotal(t)} />
          )}
        </section>

        <div className="sticky bottom-0 z-20 -mx-4 -mb-4 flex flex-wrap items-center justify-between gap-3 rounded-b-xl border-t border-line bg-surface-raised/95 px-4 py-3 backdrop-blur sm:-mx-5 sm:-mb-5 sm:px-5" data-testid="requisition-footer">
          <p className="text-sm text-fg" aria-live="polite">Estimated total <span className="ml-1 font-mono text-xl font-bold tabular-nums text-fg-strong">{Number(total).toLocaleString('en', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span> <span className="text-fg-muted">{currency?.id ?? ''}</span></p>
          {editing ? (
            <div className="flex flex-wrap items-center gap-3">
              <p className="max-w-sm text-xs text-fg-muted">Someone other than you approves it before it can become a request for quotation or an order.</p>
              {r === null ? null : <button type="button" className={buttonClass} disabled={busy} onClick={() => void save(false)}>Save the details</button>}
              {r === null ? (
                <button type="button" className={`${primaryClass} min-h-11 px-6`} disabled={busy} onClick={() => void save(false)}>{busy ? 'Saving…' : 'Save and add items'}</button>
              ) : (
                <button type="button" className={`${primaryClass} min-h-11 px-6`} disabled={busy} onClick={() => void save(true)}>{busy ? 'Saving…' : 'Send for approval'}</button>
              )}
            </div>
          ) : null}
        </div>
      </section>

      {r?.status === 'submitted' && data.standing !== null ? (
        <section className={`${cardClass} space-y-2`} aria-label="Waiting for approval">
          <ApproverStanding standing={data.standing} canRecall={data.can.create && iWrote} recall={() => recallRequisitionAction(r.id)} />
        </section>
      ) : null}

      {r?.status === 'submitted' && data.can.approve && data.standing?.state !== 'waiting' ? (
        <section className={`${cardClass} space-y-2`} aria-label="Decide">
          {data.separation === null ? null : <SeparationNote sep={data.separation} did="wrote this requisition" verb="decide" />}
          {data.separation === null || separationState(data.separation) !== 'button' ? null : <button type="button" className={primaryClass} disabled={busy} onClick={() => void act(approveRequisitionAction(r.id), 'Approved.')}>Approve</button>}
          {data.separation === null || (data.separation.own && !data.separation.allowed) || separationState(data.separation) === 'waiting' ? null : (
            <div className="flex flex-wrap items-end gap-2">
              <Field id={`${uid}-why`} label="Or send it back or refuse it, saying why"><input id={`${uid}-why`} value={text} maxLength={400} onChange={(e) => setText(e.target.value)} className={fieldClass} autoComplete="off" /></Field>
              <button type="button" className={buttonClass} disabled={busy || text.trim() === ''} onClick={() => void act(rejectRequisitionAction(r.id, text, true), 'Sent back.')}>Send back</button>
              <button type="button" className={buttonClass} disabled={busy || text.trim() === ''} onClick={() => void act(rejectRequisitionAction(r.id, text, false), 'Refused.')}>Refuse</button>
            </div>
          )}
        </section>
      ) : null}

      {r?.status === 'approved' && data.can.convert ? (
        <section className={`${cardClass} space-y-3`} aria-label="Turn it into">
          <h2 className="text-sm font-bold text-fg-strong">Turn it into</h2>
          {data.can.toRfq ? (
            <div className="flex flex-wrap items-end gap-2">
              <Field id={`${uid}-dl`} label="Quotes due by (business time)"><input id={`${uid}-dl`} type="datetime-local" value={deadline} onChange={(e) => setDeadline(e.target.value)} className={fieldClass} /></Field>
              <button type="button" className={primaryClass} disabled={busy || deadline === ''} onClick={() => void act(convertToRfqAction(r.id, deadline), 'The request for quotation is written as a draft.', (d) => `/admin/vendors/rfqs/${(d as { rfqId: string }).rfqId}`)}>A request for quotation</button>
            </div>
          ) : null}
          {data.can.toOrder ? (
            <div className="flex flex-wrap items-end gap-2">
              <div className="min-w-64"><ChoicePicker label="Order from" source="vendors" createHref="/admin/vendors/new" createdKind="vendor" createLabel="Add a vendor" listHref="/admin/vendors/browse" listLabel="View all vendors" choice={vendor} onChoice={setVendor} placeholder="Search by name or number" /></div>
              <button type="button" className={buttonClass} disabled={busy || vendor === null} onClick={() => void act(convertToOrderAction(r.id, vendor?.id ?? ''), 'The order is written as a draft.', (d) => `/admin/vendors/orders/${(d as { orderId: string }).orderId}`)}>An order</button>
            </div>
          ) : null}
        </section>
      ) : null}
      {r?.status === 'converted' ? <p className="text-sm text-fg">It became {r.convertedType === 'rfq' ? 'a request for quotation' : 'an order'}: <Link className="font-semibold underline" href={r.convertedType === 'rfq' ? `/admin/vendors/rfqs/${r.convertedId ?? ''}` : `/admin/vendors/orders/${r.convertedId ?? ''}`}>open it</Link>.</p> : null}

      {r !== null && ['draft', 'submitted', 'approved'].includes(r.status) && ((data.can.create && iWrote) || r.status === 'approved') && data.can.create ? (
        <section className={`${cardClass} flex flex-wrap items-end gap-2`} aria-label="Cancel the requisition">
          <Field id={`${uid}-cx`} label="Why cancel it?"><input id={`${uid}-cx`} value={text} maxLength={400} onChange={(e) => setText(e.target.value)} className={fieldClass} autoComplete="off" /></Field>
          <button type="button" className={buttonClass} disabled={busy || text.trim() === ''} onClick={() => void act(cancelRequisitionAction(r.id, text), 'Cancelled.')}>Cancel the requisition</button>
        </section>
      ) : null}

      {found === null ? null : (
        <section className={cardClass} aria-label="History">
          <h2 className="text-sm font-bold text-fg-strong">History</h2>
          <ol className="mt-1 space-y-1 text-sm text-fg">{found.events.map((e) => <li key={e.id}>{EVENT_WORDS[e.event] ?? e.event} <span className="text-xs text-fg-muted">· {e.who ?? 'System'} · {when(e.at)}</span>{e.reason === null || e.reason === '' ? null : <span className="block text-xs text-fg-muted">{e.reason}</span>}</li>)}</ol>
        </section>
      )}
    </div>
  );
}
