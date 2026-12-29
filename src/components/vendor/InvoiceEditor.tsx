'use client';

import { LiveRegion } from '@/components/feedback/LiveRegion';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { vendorInvoiceAction } from '@/server/domains/vendors/invoice-portal-actions';
import { InlineConfirm } from '@/components/ui/InlineConfirm';
import { INVOICE_STATE } from '@/lib/supplier-invoice';
import { Chip, Field, Message, PageHeader, attempt, buttonClass, cardClass, fieldClass, primaryClass, type Notice } from '@/components/ui/screen-kit';
import { useWhen } from '@/components/business-time';
import { Timeline } from '@/components/ui/Timeline';
import { InvoiceLinesClient, figure, money } from './InvoiceLinesClient';
import type { InvoiceOps } from './invoice-ops';

export type View = Extract<Awaited<ReturnType<typeof vendorInvoiceAction>>, { ok: true }>['data'];

const EVENT_WORDS: Record<string, string> = {
  submitted: 'Sent to us',
  picked_up: 'We started checking it',
  linked: 'Linked to what we received',
  matched: 'Checked against the order',
  approved: 'Approved',
  posted: 'Booked for payment',
  returned: 'Returned to you',
  rejected: 'Refused',
  recalled: 'You took it back',
  closed: 'You closed it',
};

interface NoteRow {
  k: string;
  noteNo: string;
  noteDate: string;
  fileId: string;
  fileName: string;
}

type Summary = Extract<Awaited<ReturnType<InvoiceOps['summary']>>, { ok: true }>['data'];
type Reply = Awaited<ReturnType<InvoiceOps['close']>>;
/** The invoice as the editor reads it: the vendor's own view, or a staff member's with the vendor's name. */
export type EditorView = View & { vendorName?: string };
export type EditorMode = 'vendor' | 'staff';

/** A file is chosen with a button that says what it will do, and the name of what is attached is shown; the browser's own file box is hidden. */
function FileChoice({ id, label, name, href, accept, busy, error, onFile }: { id: string; label: string; name: string; href: string; accept: string; busy: boolean; error: string; onFile: (file: File | undefined) => void }) {
  return (
    <div className="space-y-1">
      {name === '' ? null : <p className="text-sm text-fg">Attached: <a className="font-semibold underline" href={href} target="_blank" rel="noreferrer">{name}</a></p>}
      <input id={id} type="file" accept={accept} className="sr-only" disabled={busy} onChange={(e) => { const input = e.currentTarget; onFile(input.files?.[0]); input.value = ''; }} />
      <label htmlFor={id} className={`${buttonClass} ${busy ? 'pointer-events-none opacity-60' : 'cursor-pointer'} inline-flex`}>{label}</label>
      {error === '' ? null : <p className="text-xs text-red-600">{error}</p>}
    </div>
  );
}

const BAD = ['rejected', 'returned'];
const GOOD = ['approved', 'posted'];
const toneOf = (event: string): 'bad' | 'good' | 'neutral' => {
  if (BAD.includes(event)) return 'bad';
  return GOOD.includes(event) ? 'good' : 'neutral';
};

const ACCEPT = 'application/pdf,image/jpeg,image/png,image/webp';

export function InvoiceEditor({ view, ops, mode }: { view: EditorView; ops: InvoiceOps; mode: EditorMode }) {
  const staff = mode === 'staff';
  const sendWords = staff ? 'Record the invoice' : 'Send invoice';
  const when = useWhen();
  const router = useRouter();
  const uid = useId();
  const state = INVOICE_STATE[view.state];
  const [notice, setNotice] = useState<Notice>(null);
  const [problems, setProblems] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [header, setHeader] = useState({ vendorInvoiceNo: view.vendorInvoiceNo, invoiceDate: view.invoiceDate, dueDate: view.dueDate, notes: view.notes, declaration: view.declaration, etimsInvoiceNo: view.etimsInvoiceNo, etimsVerificationUrl: view.etimsVerificationUrl });
  const [notes, setNotes] = useState<NoteRow[]>(view.deliveryNotes.map((n) => ({ k: n.id, noteNo: n.noteNo, noteDate: n.noteDate, fileId: n.fileId, fileName: n.fileName })));
  const [scan, setScan] = useState<{ id: string; name: string } | null>(view.invoiceFile);
  const [closing, setClosing] = useState('');
  const [summary, setSummary] = useState<Summary | null>(null);
  const [linesKey, setLinesKey] = useState(0);
  const [totalKey, setTotalKey] = useState(0);
  const flushRef = useRef<(() => Promise<boolean>) | null>(null);
  const onFlush = useCallback((flush: () => Promise<boolean>) => { flushRef.current = flush; }, []);
  const editor = view.editable && view.canWrite;
  const err = (key: string): string => problems[key] ?? '';

  useEffect(() => {
    let current = true;
    void ops.summary().then((res) => {
      if (current && res.ok) setSummary(res.data);
    });
    return () => { current = false; };
  }, [ops, totalKey, linesKey]);
  const onTotal = useCallback(() => setTotalKey((n) => n + 1), []);
  const onAdded = useCallback(() => setLinesKey((n) => n + 1), []);

  const payload = () => ({ header, deliveryNotes: notes.map((n) => ({ noteNo: n.noteNo, noteDate: n.noteDate, fileId: n.fileId })), invoiceFileId: scan?.id ?? '' });
  const saveDetails = async (): Promise<boolean> => {
    const saved = flushRef.current === null ? true : await flushRef.current();
    if (!saved) {
      setNotice({ kind: 'error', text: 'Some lines could not be saved. Correct the lines marked in the table.' });
      return false;
    }
    const res = await attempt(ops.saveDetails(payload()));
    if (!res.ok) {
      setProblems('problems' in res ? (res.problems ?? {}) : {});
      setNotice({ kind: 'error', text: res.error });
      return false;
    }
    setProblems({});
    return true;
  };
  const saveOnly = async () => {
    setBusy(true);
    setNotice(null);
    if (await saveDetails()) setNotice({ kind: 'ok', text: 'Saved. You can come back and finish later.' });
    setBusy(false);
  };
  const send = async () => {
    setBusy(true);
    setNotice(null);
    if (await saveDetails()) {
      const res = await attempt(ops.submit());
      if (res.ok) {
        if (staff) {
          router.push(`/admin/vendors/invoices/${view.id}`);
          return;
        }
        router.refresh();
        setNotice({ kind: 'ok', text: `Sent. Our number for it is ${res.data.number}.` });
      } else {
        setProblems('problems' in res ? (res.problems ?? {}) : {});
        setNotice({ kind: 'error', text: res.error });
      }
    }
    setBusy(false);
  };
  const act = async (call: Promise<Reply>, okText: string) => {
    setBusy(true);
    setNotice(null);
    const res = await attempt(call);
    setBusy(false);
    if (!res.ok) {
      setNotice({ kind: 'error', text: res.error });
      setProblems('problems' in res ? (res.problems ?? {}) : {});
      return;
    }
    if (staff) {
      router.push('/admin/vendors/invoices');
      return;
    }
    setNotice({ kind: 'ok', text: okText });
    router.refresh();
  };
  const pickScan = async (file: File | undefined) => {
    if (file === undefined) return;
    setBusy(true);
    const out = await ops.upload(file);
    setBusy(false);
    if (typeof out === 'string') setNotice({ kind: 'error', text: out });
    else setScan(out);
  };
  const pickNote = async (i: number, file: File | undefined) => {
    if (file === undefined) return;
    setBusy(true);
    const out = await ops.upload(file);
    setBusy(false);
    if (typeof out === 'string') setNotice({ kind: 'error', text: out });
    else setNotes((p) => p.map((n, k) => (k === i ? { ...n, fileId: out.id, fileName: out.name } : n)));
  };
  const messages = Object.values(problems);
  const lines = (
    <InvoiceLinesClient ctx={{ ops, staff, editable: editor, currency: view.currency, refreshKey: linesKey, onTotal, notOnIt: summary?.notOnIt ?? 0, onAdded, onFlush }} />
  );
  const totals = summary === null ? null : (
    <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4 xl:grid-cols-5" aria-label="What the invoice comes to">
      <div><dt className="text-xs text-fg-muted">Lines</dt><dd className="font-mono text-base font-semibold tabular-nums text-fg-strong">{figure(String(summary.lines))}</dd></div>
      <div><dt className="text-xs text-fg-muted">Amount exclusive of VAT</dt><dd className="font-mono text-base font-semibold tabular-nums text-fg-strong">{money(summary.subtotal)}</dd></div>
      <div><dt className="text-xs text-fg-muted">VAT amount</dt><dd className="font-mono text-base font-semibold tabular-nums text-fg-strong">{money(summary.tax)}</dd></div>
      <div><dt className="text-xs text-fg-muted">Amount inclusive of VAT ({view.currency})</dt><dd className="font-mono text-lg font-bold tabular-nums text-fg-strong">{money(summary.total)}</dd></div>
      {header.etimsInvoiceNo.trim() === '' ? null : <div><dt className="text-xs text-fg-muted">CU invoice number</dt><dd className="font-mono text-base font-semibold tabular-nums text-fg-strong">{header.etimsInvoiceNo.trim()}</dd></div>}
    </dl>
  );

  return (
    <div className="w-full space-y-5">
      <PageHeader
        title={staff ? `Record invoice ${view.vendorInvoiceNo}` : `Invoice ${view.vendorInvoiceNo}`}
        intro={<span className="flex flex-wrap items-center gap-2"><Chip tone={state.tone}>{state.label}</Chip>{view.number === null ? null : <span>Our number {view.number}</span>}{staff && view.vendorName !== undefined ? <span>From {view.vendorName}</span> : null}<span>Order {view.orderNumber}</span>{view.revision > 1 ? <span>Version {view.revision}</span> : null}</span>}
        actions={<Link href={staff ? '/admin/vendors/invoices' : '/vendor/invoices'} className={buttonClass}>All invoices</Link>}
      />
      <Message notice={notice} />
      <p className="text-sm text-fg">{staff ? 'Write down what the vendor’s own invoice says. When you record it, it goes to the queue as Submitted, and another person picks it up, links the goods and checks it.' : view.stateWords}</p>
      {!staff && view.recordedByStaff ? <LiveRegion as="p" kind="status" className="text-sm text-fg-muted">Our team recorded this invoice for you from the one you sent. It cannot be changed or taken back here; ask us if something is wrong.</LiveRegion> : null}
      {view.returnReason === null ? null : <LiveRegion as="section" kind="status" className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-fg"><p className="font-semibold">We sent this back: {view.returnReason.label}</p><p className="whitespace-pre-line">{view.returnReason.note}</p></LiveRegion>}
      {view.rejectReason === null ? null : <LiveRegion as="section" kind="status" className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-fg"><p className="font-semibold">We cannot accept this invoice: {view.rejectReason.label}</p>{view.rejectReason.note === '' ? null : <p className="whitespace-pre-line">{view.rejectReason.note}</p>}</LiveRegion>}
      {messages.length > 0 ? <LiveRegion as="ul" kind="alert" className="list-disc space-y-1 rounded-lg border border-red-500/30 bg-red-500/10 p-3 pl-7 text-sm text-fg">{messages.map((m, i) => <li key={`${m}-${String(i)}`}>{m}</li>)}</LiveRegion> : null}

      {editor ? (
        <form className="space-y-5" aria-label="Invoice" onSubmit={(e) => e.preventDefault()}>
          <section className={`${cardClass} grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4`} aria-label="About your invoice">
            <Field id={`${uid}-no`} label={staff ? 'The vendor’s invoice number' : 'Your invoice number'} hint={err('vendorInvoiceNo')}><input id={`${uid}-no`} value={header.vendorInvoiceNo} maxLength={60} onChange={(e) => setHeader((h) => ({ ...h, vendorInvoiceNo: e.target.value }))} className={fieldClass} autoComplete="off" aria-invalid={err('vendorInvoiceNo') !== ''} /></Field>
            <Field id={`${uid}-d`} label="Invoice date" hint={err('invoiceDate')}><input id={`${uid}-d`} type="date" value={header.invoiceDate} onChange={(e) => setHeader((h) => ({ ...h, invoiceDate: e.target.value }))} className={fieldClass} aria-invalid={err('invoiceDate') !== ''} /></Field>
            <Field id={`${uid}-due`} label="Payment due (optional)" hint={err('dueDate')}><input id={`${uid}-due`} type="date" value={header.dueDate} onChange={(e) => setHeader((h) => ({ ...h, dueDate: e.target.value }))} className={fieldClass} aria-invalid={err('dueDate') !== ''} /></Field>
            <Field id={`${uid}-n`} label="Notes (optional)" hint={err('notes')}><input id={`${uid}-n`} maxLength={1000} value={header.notes} onChange={(e) => setHeader((h) => ({ ...h, notes: e.target.value }))} className={fieldClass} autoComplete="off" /></Field>
          </section>

          <section className={`${cardClass} space-y-4`} aria-label="What you are charging for">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <h2 className="text-sm font-bold text-fg-strong">What you are charging for</h2>
              {totals}
            </div>
            {err('lines') === '' ? null : <LiveRegion as="p" kind="alert" className="text-xs text-red-600">{err('lines')}</LiveRegion>}
            {lines}
          </section>

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            <section className={`${cardClass} space-y-3`} aria-label="Your own invoice">
              <h2 className="text-sm font-bold text-fg-strong">{staff ? 'The vendor’s own invoice' : 'Your own invoice'}</h2>
              <p className="text-xs text-fg-muted">{staff ? 'Attach the invoice the vendor sent, as a PDF or a picture. It is needed to record this one.' : 'Attach the invoice you printed or exported, as a PDF or a picture. We need it to accept this one.'}</p>
              <FileChoice id={`${uid}-scan`} label={scan === null ? 'Choose the file' : 'Replace the file'} name={scan?.name ?? ''} href={ops.fileHref(scan?.id ?? '')} accept={ACCEPT} busy={busy} error={err('invoiceFile')} onFile={(f) => void pickScan(f)} />
            </section>
            <section className={`${cardClass} space-y-3`} aria-label="CU invoice number">
              <h2 className="text-sm font-bold text-fg-strong">CU invoice number</h2>
              <p className="text-xs text-fg-muted">If your invoice has tax on it, KRA needs its CU invoice number for us to claim the input tax. Enter the number printed on it, and the verification link if it shows one.</p>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Field id={`${uid}-en`} label="CU invoice number" hint={err('etimsInvoiceNo') === '' ? undefined : err('etimsInvoiceNo')}><input id={`${uid}-en`} value={header.etimsInvoiceNo} maxLength={60} disabled={busy} onChange={(e) => setHeader((h) => ({ ...h, etimsInvoiceNo: e.target.value }))} className={fieldClass} autoComplete="off" /></Field>
                <Field id={`${uid}-eu`} label="Verification link (optional)" hint={err('etimsVerificationUrl') === '' ? undefined : err('etimsVerificationUrl')}><input id={`${uid}-eu`} value={header.etimsVerificationUrl} maxLength={320} disabled={busy} onChange={(e) => setHeader((h) => ({ ...h, etimsVerificationUrl: e.target.value }))} className={fieldClass} autoComplete="off" /></Field>
              </div>
            </section>
          </div>

          <section className={`${cardClass} space-y-3`} aria-label="Delivery notes">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-fg-strong">Delivery notes</h2>
              <button type="button" className={buttonClass} onClick={() => setNotes((p) => [...p, { k: crypto.randomUUID(), noteNo: '', noteDate: view.invoiceDate, fileId: '', fileName: '' }])}>Add a delivery note</button>
            </div>
            <p className="text-xs text-fg-muted">The delivery note of each delivery this invoice is for, with the signed copy.</p>
            {notes.length === 0 && view.noteRuleReason !== '' ? <p className="text-xs text-amber-700">{view.noteRuleReason}</p> : null}
            {err('notes') === '' ? null : <p className="text-xs text-red-600">{err('notes')}</p>}
            <ul className="grid grid-cols-1 gap-3 lg:grid-cols-2">
              {notes.map((n, i) => (
                <li key={n.k} className="space-y-3 rounded-lg border border-line p-3">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <Field id={`${uid}-dn${String(i)}`} label="Delivery note number" hint={err(`note.${String(i)}.noteNo`)}><input id={`${uid}-dn${String(i)}`} value={n.noteNo} maxLength={60} onChange={(e) => setNotes((p) => p.map((x, k) => (k === i ? { ...x, noteNo: e.target.value } : x)))} className={fieldClass} autoComplete="off" /></Field>
                    <Field id={`${uid}-dd${String(i)}`} label="Date on the delivery note" hint={err(`note.${String(i)}.noteDate`)}><input id={`${uid}-dd${String(i)}`} type="date" value={n.noteDate} onChange={(e) => setNotes((p) => p.map((x, k) => (k === i ? { ...x, noteDate: e.target.value } : x)))} className={fieldClass} /></Field>
                  </div>
                  <FileChoice id={`${uid}-df${String(i)}`} label={n.fileId === '' ? 'Choose the signed copy' : 'Replace the signed copy'} name={n.fileName} href={ops.fileHref(n.fileId)} accept={ACCEPT} busy={busy} error={err(`note.${String(i)}.fileId`)} onFile={(f) => void pickNote(i, f)} />
                  <button type="button" className={buttonClass} onClick={() => setNotes((p) => p.filter((_, k) => k !== i))} aria-label={`Remove delivery note ${n.noteNo === '' ? String(i + 1) : n.noteNo}`}>Remove</button>
                </li>
              ))}
            </ul>
          </section>

          <section className={`${cardClass} space-y-3`} aria-label="Send">
            <label className="flex items-start gap-2 text-sm text-fg">
              <input type="checkbox" className="mt-1 h-4 w-4" checked={header.declaration} onChange={(e) => setHeader((h) => ({ ...h, declaration: e.target.checked }))} />
              <span>{staff ? 'I confirm that this matches the invoice the vendor sent, and that it is for goods and services that were delivered.' : 'I confirm that this invoice is for goods and services that were delivered.'}</span>
            </label>
            {err('declaration') === '' ? null : <p className="text-xs text-red-600">{err('declaration')}</p>}
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" className={primaryClass} disabled={busy} onClick={() => void send()}>{busy ? 'Working…' : sendWords}</button>
              <button type="button" className={buttonClass} disabled={busy} onClick={() => void saveOnly()}>Save for later</button>
            </div>
          </section>

          <section className={`${cardClass} grid grid-cols-1 items-end gap-3 lg:grid-cols-[1fr_auto]`} aria-label="Close this invoice">
            <Field id={`${uid}-cr`} label={staff ? 'Discard this draft: why?' : 'Close this invoice: why?'} hint={staff ? 'It stays on record and the number can be used again.' : 'We keep it on record and you can use the number again.'}><input id={`${uid}-cr`} value={closing} maxLength={500} onChange={(e) => setClosing(e.target.value)} className={fieldClass} autoComplete="off" /></Field>
            <InlineConfirm label={`Close invoice ${view.vendorInvoiceNo}`} action={staff ? 'Discard this draft' : 'Close this invoice'} confirm={staff ? 'Yes, discard it' : 'Yes, close it'} busy={busy || closing.trim() === ''} onConfirm={() => void act(ops.close(closing), 'The invoice is closed.')} />
          </section>
        </form>
      ) : (
        <section className={`${cardClass} space-y-4`} aria-label="The invoice">
          <dl className="grid grid-cols-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-2 xl:grid-cols-4">
            <div><dt className="text-xs text-fg-muted">Invoice date</dt><dd className="font-medium text-fg-strong">{view.invoiceDate}</dd></div>
            {view.dueDate === '' ? null : <div><dt className="text-xs text-fg-muted">Payment due</dt><dd className="font-medium text-fg-strong">{view.dueDate}</dd></div>}
          </dl>
          {totals}
          {lines}
          {view.invoiceFile === null ? null : <p className="text-sm text-fg">Your invoice: <a className="font-semibold underline" href={ops.fileHref(view.invoiceFile.id)} target="_blank" rel="noreferrer">{view.invoiceFile.name}</a></p>}
          {view.deliveryNotes.length === 0 ? null : <ul className="text-sm text-fg" aria-label="Delivery notes">{view.deliveryNotes.map((n) => <li key={n.id}>Delivery note {n.noteNo} ({n.noteDate}): <a className="font-semibold underline" href={ops.fileHref(n.fileId)} target="_blank" rel="noreferrer">{n.fileName}</a></li>)}</ul>}
          {view.canRecall ? <div className="space-y-1"><p className="text-xs text-fg-muted">Nobody has opened this invoice yet, so you can take it back, change it and send it again.</p><InlineConfirm label={`Take back invoice ${view.vendorInvoiceNo}`} action="Take it back" confirm="Yes, take it back" busy={busy} onConfirm={() => void act(ops.recall?.() ?? Promise.resolve({ ok: false, error: 'This invoice cannot be taken back.' }), 'You took the invoice back. It is a draft again.')} /></div> : null}
        </section>
      )}

      {view.timeline.length === 0 ? null : (
        <section className={cardClass} aria-label="Progress">
          <h2 className="mb-2 text-sm font-bold text-fg-strong">Progress</h2>
          <Timeline label="Progress of the invoice" items={view.timeline.map((e, i) => ({ id: String(i), at: e.at, when: when(e.at), title: EVENT_WORDS[e.event] ?? e.event, tone: toneOf(e.event), detail: e.note === '' ? null : e.note }))} />
        </section>
      )}
    </div>
  );
}
