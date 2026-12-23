'use client';

import { shrinkImage } from '@/components/ui/shrinkImage';
import Link from 'next/link';
import { use, useEffect, useId, useImperativeHandle, useRef, useState, type Dispatch, type Ref, type SetStateAction } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { approveRgnAction, cancelRgnDraftAction, fillRgnFromNoticeAction, postDeliveryAction, postRgnAction, removeRgnFileAction, reverseRgnAction, rgnSummaryAction, saveRgnHeaderAction, sendBackRgnAction, type rgnAction } from '@/server/domains/vendors/rgn-actions';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import { InlineConfirm } from '@/components/ui/InlineConfirm';
import { SegmentedChoice } from '@/components/ui/SegmentedChoice';
import { LANDED_KINDS, LANDED_METHODS, LANDED_STATUS } from '@/lib/landed-cost';
import { RGN_STATUS, type RgnHeaderForm } from '@/lib/rgn';
import { reviewDelivery, type Finding } from '@/lib/rgn-review';
import { RgnLinesClient } from './RgnLinesClient';
import type { Choice } from '@/lib/payment-options';
import { Chip, Field, LoadFailed, Message, PageHeader, attempt, buttonClass, cardClass, dangerClass, fieldClass, primaryClass, type Notice } from '@/components/ui/screen-kit';

const FINDING_TONE: Record<Finding['level'], string> = { blocked: 'text-red-600 dark:text-red-400', approval: 'text-amber-700 dark:text-amber-400', note: 'text-fg' };
interface Review {
  counted: number;
  refused: number;
  attention: number;
  findings: { text: string; level: Finding['level'] }[];
}

type View = Extract<Awaited<ReturnType<typeof rgnAction>>, { ok: true }>['data'];
type Result = { ok: true } | { ok: false; error: string };

export function RgnEditorClient({ viewPromise }: { viewPromise: ReturnType<typeof rgnAction> }) {
  const res = use(viewPromise);
  return res.ok ? <Editor view={res.data} /> : <LoadFailed error={res.error} />;
}

/** The shared parts of one delivery written for several orders on one worksheet: one header, one place, and a way for the worksheet to save each order's note. */
export interface EditorHandle {
  save: (root: string | null) => Promise<{ id: string } | null>;
}
export interface EditorGroup {
  header: RgnHeaderForm;
  setHeader: Dispatch<SetStateAction<RgnHeaderForm>>;
  place: Choice | null;
  setPlace: (c: Choice | null) => void;
  showHeader: boolean;
  handle: Ref<EditorHandle>;
}

export type RgnView = View;

export function RgnEditor({ view, group }: { view: View; group?: EditorGroup }) {
  return <Editor view={view} group={group} />;
}

function Editor({ view, group }: { view: View; group?: EditorGroup }) {
  const uid = useId();
  const router = useRouter();
  const draft = view.status === 'draft';
  const [ownHeader, setOwnHeader] = useState<RgnHeaderForm>(view.form);
  const f = group?.header ?? ownHeader;
  const setF = group === undefined ? setOwnHeader : group.setHeader;
  // The place the goods go into: the one chosen here, else the company's usual one. Its bin mode decides whether a bin and a batch are asked for.
  const [ownPlace, setOwnPlace] = useState<Choice | null>(() => (view.form.locationId === '' || view.place === null ? null : { id: view.place.id, label: view.place.label, meta: { binMode: view.place.binMode } }));
  const place = group === undefined ? ownPlace : group.place;
  const setPlace = group === undefined ? setOwnPlace : group.setPlace;
  const placeId = place?.id ?? view.place?.id ?? '';
  const [counted, setCounted] = useState(0);
  const [review, setReview] = useState<Review | null>(null);
  const [linesKey, setLinesKey] = useState(0);
  const binsOn = view.ledgerOn && (place === null ? view.place?.binMode : place.meta?.binMode) !== undefined && (place === null ? view.place?.binMode : place.meta?.binMode) !== 'off';
  const [busy, setBusy] = useState(false);
  const posted = useSearchParams().get('posted') === '1';
  const [own, setNotice] = useState<Notice>(null);
  // The address's search part can be known only after the first draw, so the note for a note just posted is worked out here, not kept as the first state.
  const notice: Notice = own ?? (posted ? { kind: 'ok', text: 'Posted. The accepted goods are in stock.' } : null);
  // A note that was saved on this screen keeps its id, so trying again updates it instead of writing another draft.
  const [noteId, setNoteId] = useState<string | null>(view.id);
  const [reversing, setReversing] = useState(false);
  const [reason, setReason] = useState('');
  const state = RGN_STATUS[view.status] ?? { label: view.status, tone: 'gray' as const };
  const [charges, setCharges] = useState(() => view.charges.listed.map((c, n) => ({ ...c, key: n })));
  const [nextCharge, setNextCharge] = useState(view.charges.listed.length);
  const patchCharge = (key: number, p: Partial<(typeof charges)[number]>) => setCharges((all) => all.map((c) => (c.key === key ? { ...c, ...p } : c)));
  const [sendingBack, setSendingBack] = useState(false);
  const [why, setWhy] = useState('');
  // What the company's rules say about the delivery as it stands; the lines are checked on the server, a page at a time, and summed up here.
  const delivery = reviewDelivery({ temperatureC: f.temperatureC === undefined || f.temperatureC.trim() === '' || !Number.isFinite(Number(f.temperatureC)) ? null : Number(f.temperatureC), temperatureLimitC: view.rules.temperatureLimitC, anyRefused: (review?.refused ?? 0) > 0, photoRequired: view.rules.photoRequired, attachments: view.attachments.length });
  const findings: Finding[] = (review?.findings ?? []).map((x) => ({ kind: 'over', level: x.level, text: x.text }));
  useEffect(() => {
    if (noteId === null || !draft) return undefined;
    let current = true;
    void rgnSummaryAction(noteId).then((r) => { if (current && r.ok) setReview(r.data as Review); });
    return () => { current = false; };
  }, [noteId, draft, counted]);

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
  const flushLines = useRef<(() => Promise<boolean>) | null>(null);
  const save = async (leave: boolean): Promise<string | null> => {
    setBusy(true);
    setNotice(null);
    // A count typed a moment ago is saved on its own after a short wait; the note must not be saved or posted without it.
    if (flushLines.current !== null && !(await flushLines.current())) {
      setBusy(false);
      setNotice({ kind: 'error', text: 'Some counts could not be kept. Fix the lines marked and try again.' });
      return null;
    }
    const res = await attempt(saveRgnHeaderAction(noteId, view.po.id, { ...f, locationId: place?.id ?? '' }, noteId === null ? view.groupId : null, charges.map((c) => ({ kind: c.kind, description: c.description, reference: c.reference, amount: c.amount, method: c.method }))));
    setBusy(false);
    if (!res.ok) {
      setNotice({ kind: 'error', text: res.error });
      return null;
    }
    setNoteId(res.data.id);
    setNotice({ kind: 'ok', text: 'Saved.' });
    if (leave && view.id === null) window.location.assign(`/admin/vendors/receipts/${res.data.id}`);
    else if (leave) router.refresh();
    return res.data.id;
  };
  useImperativeHandle(group?.handle, () => ({
    save: async (root: string | null) => {
      setBusy(true);
      setNotice(null);
      const res = await attempt(saveRgnHeaderAction(noteId, view.po.id, { ...f, locationId: place?.id ?? '' }, noteId === null ? root : null, charges.map((c) => ({ kind: c.kind, description: c.description, reference: c.reference, amount: c.amount, method: c.method }))));
      setBusy(false);
      if (!res.ok) {
        setNotice({ kind: 'error', text: res.error });
        return null;
      }
      setNoteId(res.data.id);
      return { id: res.data.id };
    },
  }));
  const post = async () => {
    const saved = await save(false);
    if (saved === null) return;
    setBusy(true);
    const res = await attempt(postRgnAction(saved));
    setBusy(false);
    if (!res.ok) {
      setNotice({ kind: 'error', text: res.error });
      return;
    }
    if (res.data.waiting === true) {
      if (view.id === null) window.location.assign(`/admin/vendors/receipts/${saved}`);
      else router.refresh();
      return;
    }
    if (view.id === null) window.location.assign(`/admin/vendors/receipts/${saved}?posted=1`);
    else {
      setNotice({ kind: 'ok', text: 'Posted. The accepted goods are in stock.' });
      router.refresh();
    }
  };

  const approvalControls = sendingBack ? (
    <form className="space-y-2" aria-label="Send the note back" onSubmit={(e) => { e.preventDefault(); void act(sendBackRgnAction(view.id ?? '', why), 'Sent back to its writer.'); }}>
      <Field id={`${uid}-sb`} label="What has to change?"><input id={`${uid}-sb`} value={why} onChange={(e) => setWhy(e.target.value)} className={fieldClass} required maxLength={500} autoComplete="off" /></Field>
      <div className="flex gap-2"><button type="submit" className={dangerClass} disabled={busy}>Send it back</button><button type="button" className={buttonClass} onClick={() => setSendingBack(false)}>Back</button></div>
    </form>
  ) : (
    <div className="flex flex-wrap gap-2">
      <button type="button" className={primaryClass} disabled={busy} onClick={() => void act(approveRgnAction(view.id ?? '').then((r) => (r.ok ? { ok: true as const } : r)), 'Agreed and posted. The accepted goods are in stock.')}>Agree and post</button>
      <button type="button" className={buttonClass} disabled={busy} onClick={() => setSendingBack(true)}>Send back…</button>
    </div>
  );

  return (
    <div className="w-full space-y-5">
      {group === undefined ? <PageHeader title={view.number ?? 'New received goods note'} intro={<span className="flex flex-wrap items-center gap-2">Order {view.po.number ?? ''}{view.vendorName === null ? '' : ` · ${view.vendorName}`}<Chip tone={state.tone}>{state.label}</Chip></span>} actions={<Link href="/admin/vendors/receipts" className={buttonClass}>All received goods</Link>} /> : <h2 className="text-base font-bold text-fg-strong">Order {view.po.number ?? ''}{view.vendorName === null ? '' : ` · ${view.vendorName}`}</h2>}
      <Message notice={notice} />
      {view.sameDelivery.length === 0 ? null : (
        <p className="text-sm text-fg-muted">Same delivery, other orders: {view.sameDelivery.map((n, i) => (
          <span key={n.id}>{i === 0 ? '' : ', '}{n.id === view.id ? (n.number ?? 'a draft') : <Link className="font-semibold text-indigo-700 hover:underline dark:text-indigo-300" href={`/admin/vendors/receipts/${n.id}`}>{n.number ?? 'a draft note'}{n.poNumber === null ? '' : ` (${n.poNumber})`}</Link>}</span>
        ))}</p>
      )}
      {draft && view.asns.length > 0 ? (
        <section className={`${cardClass} space-y-2`} aria-label="What the vendor says is on its way">
          <h3 className="text-sm font-bold text-fg-strong">The vendor says this is on its way</h3>
          <ul className="space-y-1 text-sm text-fg">
            {view.asns.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center justify-between gap-2">
                <span>Delivery note {a.deliveryNoteNo}{a.expectedOn === null ? '' : `, expected ${a.expectedOn}`}{a.vehicle === null ? '' : `, ${a.vehicle}`}</span>
                <button type="button" className={buttonClass} disabled={busy} onClick={() => {
                  setF((p) => ({ ...p, deliveryNoteNo: a.deliveryNoteNo, vehicle: a.vehicle ?? p.vehicle }));
                  if (view.blind || noteId === null) return;
                  setBusy(true);
                  void attempt(fillRgnFromNoticeAction(noteId, a.id)).then((r) => {
                    setBusy(false);
                    if (!r.ok) setNotice({ kind: 'error', text: r.error });
                    else {
                      setNotice({ kind: 'ok', text: `${String(r.data.filled)} lines filled in from the notice.` });
                      setLinesKey((n) => n + 1);
                    }
                  });
                }}>{view.blind || noteId === null ? 'Use its delivery note number' : 'Fill in from this notice'}</button>
              </li>
            ))}
          </ul>
          <p className="text-xs text-fg-muted">A notice is what the vendor says, not what arrived. Count the goods and correct anything that differs.</p>
        </section>
      ) : null}
      {view.sentBack === null ? null : <p role="status" className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-fg">Sent back: {view.sentBack}</p>}
      {view.waiting === null ? null : (
        <section className={`${cardClass} space-y-3`} aria-label="Waiting for a second person">
          <h3 className="text-sm font-bold text-fg-strong">Waiting for a second person</h3>
          <ul className="list-disc space-y-1 pl-5 text-sm text-fg">{view.waiting.reasons.map((x) => <li key={x}>{x}</li>)}</ul>
          {view.waiting.mayApprove ? approvalControls : <p className="text-xs text-fg-muted">Someone who may agree to received goods notes has to open it and post it.</p>}
        </section>
      )}
      {view.reverseReason === null ? null : <p role="status" className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-fg">Reversed: {view.reverseReason}</p>}
      {group !== undefined && !group.showHeader ? null : <form onSubmit={(e) => { e.preventDefault(); void save(true); }} className={`${cardClass} space-y-3`} aria-label="Delivery details">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field id={`${uid}-dn`} label="Vendor’s delivery note number" hint="The number printed on the paper the driver brought."><input id={`${uid}-dn`} value={f.deliveryNoteNo} onChange={(e) => setF((p) => ({ ...p, deliveryNoteNo: e.target.value }))} className={fieldClass} disabled={!draft} required maxLength={60} autoComplete="off" /></Field>
          <Field id={`${uid}-rd`} label="Date received"><input id={`${uid}-rd`} type="date" value={f.receivedDate} onChange={(e) => setF((p) => ({ ...p, receivedDate: e.target.value }))} className={fieldClass} disabled={!draft} required /></Field>
          <Field id={`${uid}-vh`} label="Vehicle or driver (optional)"><input id={`${uid}-vh`} value={f.vehicle} onChange={(e) => setF((p) => ({ ...p, vehicle: e.target.value }))} className={fieldClass} disabled={!draft} maxLength={80} autoComplete="off" /></Field>
          {view.ledgerOn ? (
            <div className="sm:col-span-2">
              <ChoicePicker label="Goods go into" source="receiving-locations" choice={place} onChoice={(c) => setPlace(c)} placeholder={view.place === null ? 'The usual place' : `${view.place.label} (the usual place)`} clearable disabled={!draft} />
            </div>
          ) : null}
          {view.rules.coldChain || (f.temperatureC ?? '') !== '' || (f.sealNo ?? '') !== '' ? (
            <>
              <Field id={`${uid}-tc`} label="Temperature on arrival (°C)" hint={view.rules.temperatureLimitC === null ? undefined : `Warmer than ${String(view.rules.temperatureLimitC)}°C needs a second person.`}><input id={`${uid}-tc`} inputMode="decimal" value={f.temperatureC ?? ''} onChange={(e) => setF((p) => ({ ...p, temperatureC: e.target.value }))} className={fieldClass} disabled={!draft} maxLength={6} autoComplete="off" /></Field>
              <Field id={`${uid}-sl`} label="Seal number (optional)"><input id={`${uid}-sl`} value={f.sealNo ?? ''} onChange={(e) => setF((p) => ({ ...p, sealNo: e.target.value }))} className={fieldClass} disabled={!draft} maxLength={40} autoComplete="off" /></Field>
            </>
          ) : null}
          <Field id={`${uid}-nt`} label="Notes (optional)"><input id={`${uid}-nt`} value={f.notes} onChange={(e) => setF((p) => ({ ...p, notes: e.target.value }))} className={fieldClass} disabled={!draft} maxLength={2000} autoComplete="off" /></Field>
        </div>
      </form>}

      <section className={`${cardClass} space-y-3`} aria-label="What arrived">
        <h3 className="text-sm font-bold text-fg-strong">What arrived</h3>
        {noteId === null ? (
          <p className="text-sm text-fg-muted">{group === undefined ? 'Write the delivery note number above and start counting. The lines of the order come next, and every count is kept as it is typed.' : `${view.openLines.toLocaleString('en-KE')} lines of this order expect goods. They are listed once the delivery is started.`}</p>
        ) : (
          <>
            {draft ? <p className="text-xs text-fg-muted">Count only the lines that arrived. What you refuse does not go into stock; say why.</p> : null}
            <RgnLinesClient ctx={{ noteId, editable: draft, blind: view.blind, reasons: view.reasons.map((r) => ({ code: r.code, name: r.name })), binsOn, placeId, canHold: view.rules.canHold, bonded: view.rules.bonded, refreshKey: linesKey, onCounted: (n) => setCounted(Number(n)), onFlush: (flush) => { flushLines.current = flush; } }} />
          </>
        )}
      </section>

      {view.id === null && !view.rules.photoRequired ? null : (
        <FilesSection view={view} draft={draft} act={act} />
      )}

      {draft || view.charges.made.length > 0 ? (
        <section className={`${cardClass} space-y-3`} aria-label="Charges on this delivery">
          <h3 className="text-sm font-bold text-fg-strong">Charges on this delivery</h3>
          {draft ? <p className="text-xs text-fg-muted">Freight, duty or excise that came with the goods. When the note is posted each becomes a charge for another person to post, which adds it to what the goods cost.</p> : null}
          {draft ? charges.map((c, n) => (
            <fieldset key={c.key} className="grid grid-cols-2 gap-3 rounded-lg border border-line p-3 sm:grid-cols-4">
              <legend className="px-1 text-sm font-semibold text-fg-strong">Charge {n + 1}</legend>
              <div className="col-span-2"><ChoicePicker label="Kind" source="receiving-charge-kinds" choice={LANDED_KINDS.some((k) => k.id === c.kind) ? { id: c.kind, label: LANDED_KINDS.find((k) => k.id === c.kind)?.label ?? c.kind } : null} onChoice={(x) => patchCharge(c.key, { kind: x?.id ?? '' })} placeholder="Freight, duty…" clearable={false} /></div>
              <Field id={`${uid}-ca${String(c.key)}`} label="Amount"><input id={`${uid}-ca${String(c.key)}`} inputMode="decimal" value={c.amount} onChange={(e) => patchCharge(c.key, { amount: e.target.value })} className={fieldClass} /></Field>
              <Field id={`${uid}-cr${String(c.key)}`} label="Invoice or document number"><input id={`${uid}-cr${String(c.key)}`} value={c.reference} onChange={(e) => patchCharge(c.key, { reference: e.target.value })} className={fieldClass} maxLength={80} autoComplete="off" /></Field>
              <div className="col-span-2"><Field id={`${uid}-cd${String(c.key)}`} label="What it is for"><input id={`${uid}-cd${String(c.key)}`} value={c.description} onChange={(e) => patchCharge(c.key, { description: e.target.value })} className={fieldClass} maxLength={200} autoComplete="off" /></Field></div>
              <div className="col-span-2"><SegmentedChoice label="Spread over the goods by" value={c.method} options={LANDED_METHODS.map((m) => ({ value: m.id, label: m.short }))} onChange={(method) => patchCharge(c.key, { method })} /></div>
              <div className="col-span-2 sm:col-span-4"><button type="button" className={buttonClass} onClick={() => setCharges((all) => all.filter((x) => x.key !== c.key))}>Remove charge {n + 1}</button></div>
            </fieldset>
          )) : null}
          {draft ? <button type="button" className={buttonClass} onClick={() => { setCharges((all) => [...all, { key: nextCharge, kind: 'freight', description: '', reference: '', amount: '', method: 'value' }]); setNextCharge((k) => k + 1); }}>Add a charge</button> : null}
          {!draft && view.charges.made.length > 0 ? (
            <ul className="space-y-1 text-sm text-fg">
              {view.charges.made.map((m) => (
                <li key={m.id}><Link className="font-semibold text-indigo-700 hover:underline dark:text-indigo-300" href={`/admin/vendors/landed-costs/${m.id}`}>{m.number ?? m.reference}</Link> · {LANDED_KINDS.find((k) => k.id === m.kind)?.label ?? m.kind} {m.amount} · {LANDED_STATUS[m.status as keyof typeof LANDED_STATUS].label}</li>
              ))}
            </ul>
          ) : null}
        </section>
      ) : null}

      {draft && (findings.length > 0 || delivery.length > 0) ? (
        <section className={`${cardClass} space-y-2`} aria-label="Before you post">
          <h3 className="text-sm font-bold text-fg-strong">Before you post</h3>
          <ul className="space-y-1 text-sm">
            {[...findings, ...delivery].map((x) => <li key={x.text} className={FINDING_TONE[x.level]}>{x.text}</li>)}
          </ul>
        </section>
      ) : null}

      {group !== undefined ? null : <section className={`${cardClass} space-y-2`} aria-label="Actions">
        {draft ? (
          <div className="flex flex-wrap gap-2">
            {view.can.create ? <button type="button" className={buttonClass} disabled={busy} onClick={() => void save(true)}>{noteId === null ? 'Start counting' : 'Save draft'}</button> : null}
            {view.can.post && noteId !== null && view.sameDelivery.length > 0 && view.groupId !== null ? <button type="button" className={buttonClass} disabled={busy} onClick={() => void act(postDeliveryAction(view.groupId ?? '').then((r) => (r.ok ? { ok: true as const } : r)), 'The whole delivery is posted.')}>Post the whole delivery</button> : null}
            {view.can.post && noteId !== null ? <button type="button" className={primaryClass} disabled={busy} onClick={() => void post()}>Post the note</button> : null}
            {view.id !== null && view.can.create ? <InlineConfirm label="Cancel this draft note" action="Cancel the draft" confirm="Yes, cancel it" busy={busy} onConfirm={() => void act(cancelRgnDraftAction(view.id ?? ''), 'The draft is cancelled.').then((ok) => { if (ok) router.push('/admin/vendors/receipts'); })} /> : null}
          </div>
        ) : null}
        {view.status === 'awaiting_approval' && view.id !== null && view.can.create ? <InlineConfirm label="Cancel this note" action="Cancel the note" confirm="Yes, cancel it" busy={busy} onConfirm={() => void act(cancelRgnDraftAction(view.id ?? ''), 'The note is cancelled.').then((ok) => { if (ok) router.push('/admin/vendors/receipts'); })} /> : null}
        {view.status === 'posted' && view.can.reverse && reversing ? (
            <form className="space-y-2 rounded-lg border border-line p-3" aria-label="Reverse the note" onSubmit={(e) => { e.preventDefault(); void act(reverseRgnAction(view.id ?? '', reason).then((r) => (r.ok ? { ok: true as const } : r)), 'Reversed. The stock is taken out again.'); }}>
              <Field id={`${uid}-rv`} label="Why is it reversed?" hint="The stock comes out again and the order’s received quantities go back. Not possible once invoiced."><input id={`${uid}-rv`} value={reason} onChange={(e) => setReason(e.target.value)} className={fieldClass} required maxLength={500} autoComplete="off" /></Field>
              <div className="flex gap-2"><button type="submit" className={dangerClass} disabled={busy}>Reverse the note</button><button type="button" className={buttonClass} onClick={() => setReversing(false)}>Back</button></div>
            </form>
        ) : null}
        {view.status === 'posted' && view.can.reverse && !reversing ? <button type="button" className={dangerClass} onClick={() => setReversing(true)}>Reverse this note…</button> : null}
        {view.id !== null && (view.status === 'posted' || view.status === 'reversed') ? <a href={`/api/admin/vendors/receipts/${view.id}/note?inline=1`} target="_blank" rel="noreferrer" className={buttonClass}>Print the note</a> : null}
        {view.id !== null && view.status !== 'cancelled' && view.status !== 'reversed' ? <Link href={`/admin/vendors/receipts/new?group=${view.groupId ?? view.id}`} className={buttonClass}>Another order on this delivery…</Link> : null}
        {view.status === 'posted' && view.id !== null ? <Link href={`/admin/vendors/landed-costs/new?rgn=${view.id}`} className={buttonClass}>Add a freight, duty or other charge…</Link> : null}
        {view.status === 'posted' && view.id !== null ? <Link href={`/admin/vendors/returns/new?rgn=${view.id}`} className={buttonClass}>Send goods back to the vendor…</Link> : null}
        {view.status === 'posted' ? <p className="text-xs text-fg-muted">A posted note cannot be edited. Stock went in at the order’s cost, and the stock accounts follow from it.</p> : null}
      </section>}
    </div>
  );
}

const FILE_KINDS = [
  { value: 'delivery_note', label: 'Delivery note' },
  { value: 'damage', label: 'Damage' },
  { value: 'temperature', label: 'Temperature' },
  { value: 'other', label: 'Other' },
] as const;

/** Photographs and papers kept with the note. A note must be saved before anything can be attached to it. */
function FilesSection({ view, draft, act }: { view: View; draft: boolean; act: (call: Promise<Result>, done: string) => Promise<boolean> }) {
  const uid = useId();
  const router = useRouter();
  const [kind, setKind] = useState<(typeof FILE_KINDS)[number]['value']>('damage');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const upload = async (file: File | undefined) => {
    if (file === undefined || view.id === null) return;
    setBusy(true);
    setProblem(null);
    const body = new FormData();
    body.set('file', await shrinkImage(file));
    body.set('kind', kind);
    try {
      const res = await fetch(`/api/admin/vendors/receipts/${view.id}/files`, { method: 'POST', body });
      const json = (await res.json()) as { ok: boolean; error?: string };
      if (json.ok) router.refresh();
      else setProblem(json.error ?? 'The file could not be kept.');
    } catch {
      setProblem('The file could not be sent. Check the connection and try again.');
    }
    setBusy(false);
  };
  return (
    <section className={`${cardClass} space-y-3`} aria-label="Photographs and papers">
      <h3 className="text-sm font-bold text-fg-strong">Photographs and papers</h3>
      {view.id === null ? <p className="text-xs text-fg-muted">Save the draft first, then attach what shows the damage or the vendor’s delivery note.</p> : null}
      {view.attachments.length > 0 ? (
        <ul className="space-y-1 text-sm text-fg">
          {view.attachments.map((a) => (
            <li key={a.id} className="flex flex-wrap items-center justify-between gap-2">
              <a className="font-semibold text-indigo-700 hover:underline dark:text-indigo-300" href={`/api/admin/vendors/receipts/${view.id ?? ''}/files/${a.fileId}`} target="_blank" rel="noreferrer">{a.name}</a>
              <span className="text-xs text-fg-muted">{FILE_KINDS.find((k) => k.value === a.kind)?.label ?? a.kind}</span>
              {draft ? <button type="button" className={buttonClass} onClick={() => void act(removeRgnFileAction(view.id ?? '', a.id), 'Taken off the note.')}>Remove {a.name}</button> : null}
            </li>
          ))}
        </ul>
      ) : null}
      {view.id !== null ? (
        <div className="space-y-2">
          <SegmentedChoice label="What it shows" value={kind} options={FILE_KINDS} onChange={setKind} />
          <label htmlFor={`${uid}-f`} className="block text-sm font-medium text-fg">Attach a photograph or PDF</label>
          <input id={`${uid}-f`} type="file" accept="image/jpeg,image/png,image/webp,application/pdf" capture="environment" disabled={busy} onChange={(e) => { const input = e.target; void upload(input.files?.[0]).then(() => { input.value = ''; }); }} className="block w-full text-sm" />
          {problem === null ? null : <p role="alert" className="text-sm text-red-700">{problem}</p>}
        </div>
      ) : null}
    </section>
  );
}
