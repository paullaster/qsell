'use client';

import { useEffect, useId, useState } from 'react';
import { myReturnFormAction, requestReturnAction, withdrawReturnRequestAction, type AccountResult } from '@/server/domains/customers/actions';
import { CUSTOMER_RETURN_REASONS, REQUEST_STATUS_WORDS } from '@/lib/returns/return-request';
import { Chip } from '@/components/ui/screen-kit';
import { DocumentLines } from '@/components/ui/DocumentLines';

type Form = Extract<Awaited<ReturnType<typeof myReturnFormAction>>, { ok: true }>['data'];
const TONE: Record<string, 'green' | 'amber' | 'red' | 'sky' | 'gray'> = { requested: 'amber', approved: 'green', declined: 'red', cancelled: 'gray' };

/** Lets the shopper ask to send goods back from their own order, and shows how each request stands. Nothing is drawn until the order is known to allow it. */
export function ReturnRequestPanel({ orderId }: { orderId: string }) {
  const uid = useId();
  const [form, setForm] = useState<Form | null>(null);
  const [qty, setQty] = useState<Record<string, string>>({});
  const [reason, setReason] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const load = async () => {
    const r: AccountResult<Form> = await myReturnFormAction(orderId);
    if (r.ok) setForm(r.data);
  };
  useEffect(() => {
    let live = true;
    void myReturnFormAction(orderId).then((r) => {
      if (live && r.ok) setForm(r.data);
    });
    return () => {
      live = false;
    };
  }, [orderId]);
  if (form === null || (!form.eligible && form.requests.length === 0 && form.lines.length === 0)) return null;
  const chosen = form.lines.filter((l) => Number(qty[l.productId] ?? '') > 0);
  const send = async () => {
    setBusy(true);
    setMessage(null);
    const r = await requestReturnAction({ orderId, lines: chosen.map((l) => ({ productId: l.productId, quantity: Number(qty[l.productId]) })), reason: reason ?? '', note });
    setBusy(false);
    if (!r.ok) setMessage({ kind: 'error', text: r.error });
    else {
      setMessage({ kind: 'ok', text: 'Your request has been sent. The shop will answer it here.' });
      setOpen(false);
      setQty({});
      setReason(null);
      setNote('');
      await load();
    }
  };
  const withdraw = async (id: string) => {
    setBusy(true);
    const r = await withdrawReturnRequestAction(orderId, id);
    setBusy(false);
    setMessage(r.ok ? { kind: 'ok', text: 'Your request was withdrawn.' } : { kind: 'error', text: r.error });
    await load();
  };
  return (
    <section aria-label="Sending goods back" className="space-y-3 rounded-xl border border-line bg-surface-raised p-4 sm:p-5">
      <h2 className="text-lg font-semibold text-fg-strong">Sending goods back</h2>
      {message === null ? null : <p role={message.kind === 'error' ? 'alert' : 'status'} className={`rounded-lg border p-3 text-sm ${message.kind === 'error' ? 'border-red-500/30 bg-red-500/10 text-red-700' : 'border-emerald-500/30 bg-emerald-500/10 text-fg'}`}>{message.text}</p>}
      {form.requests.length === 0 ? null : (
        <ul className="space-y-2" aria-label="Your requests">
          {form.requests.map((r) => (
            <li key={r.id} className="space-y-1 rounded-lg border border-line p-3 text-sm" data-testid="my-return-request">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="w-full"><DocumentLines label="Items in this request" numbered={false} money={(n) => String(n)} lines={r.lines.map((l) => ({ name: l.description, quantity: String(l.quantity), unit: l.unit }))} /></div>
                <Chip tone={TONE[r.status] ?? 'gray'}>{REQUEST_STATUS_WORDS[r.status] ?? r.status}</Chip>
              </div>
              {r.status === 'declined' && r.decisionNote !== null ? <p className="text-fg-muted">The shop says: {r.decisionNote}</p> : null}
              {r.status === 'approved' ? <p className="text-fg-muted">Accepted. Bring or send the goods back as the shop tells you; your refund follows once they arrive.</p> : null}
              {r.status === 'requested' ? <button type="button" className="min-h-10 rounded-lg border border-line px-3 text-sm font-medium text-fg" disabled={busy} onClick={() => void withdraw(r.id)}>Withdraw the request</button> : null}
            </li>
          ))}
        </ul>
      )}
      {form.eligible && !open ? <button type="button" className="min-h-10 rounded-lg bg-indigo-600 px-4 text-sm font-semibold text-white" onClick={() => setOpen(true)}>Send something back</button> : null}
      {!form.eligible && form.why !== null ? <p className="text-sm text-fg-muted">{form.why}</p> : null}
      {form.eligible && open ? (
        <form className="space-y-3" aria-label="Request to send goods back" onSubmit={(e) => { e.preventDefault(); void send(); }}>
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium text-fg">How many of each are you sending back?</legend>
            {form.lines.map((l) => (
              <div key={l.productId} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line p-2">
                <label htmlFor={`${uid}-${l.productId}`} className="min-w-0 text-sm text-fg">{l.description}<span className="block text-xs text-fg-muted">Up to {l.remaining}{l.unit === '' ? '' : ` ${l.unit}`}</span></label>
                <input id={`${uid}-${l.productId}`} inputMode="decimal" className="min-h-10 w-24 rounded-lg border border-line bg-surface px-3 text-sm" value={qty[l.productId] ?? ''} onChange={(e) => setQty((p) => ({ ...p, [l.productId]: e.target.value }))} aria-label={`Quantity of ${l.description}`} autoComplete="off" />
              </div>
            ))}
          </fieldset>
          <fieldset className="space-y-1">
            <legend className="text-sm font-medium text-fg">Why are you sending it back?</legend>
            {CUSTOMER_RETURN_REASONS.map((r) => (
              <label key={r.id} className="flex min-h-10 cursor-pointer items-center gap-2 text-sm text-fg">
                <input type="radio" name={`${uid}-why`} className="h-5 w-5" checked={reason === r.id} onChange={() => setReason(r.id)} />
                {r.label}
              </label>
            ))}
          </fieldset>
          <div>
            <label htmlFor={`${uid}-note`} className="mb-1 block text-sm font-medium text-fg">Anything the shop should know (optional)</label>
            <textarea id={`${uid}-note`} className="min-h-20 w-full rounded-lg border border-line bg-surface p-3 text-sm" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="submit" className="min-h-10 rounded-lg bg-indigo-600 px-4 text-sm font-semibold text-white disabled:opacity-60" disabled={busy || chosen.length === 0 || reason === null}>{busy ? 'Sending…' : 'Send the request'}</button>
            <button type="button" className="min-h-10 rounded-lg border border-line px-4 text-sm font-medium text-fg" onClick={() => setOpen(false)}>Not now</button>
          </div>
        </form>
      ) : null}
    </section>
  );
}
