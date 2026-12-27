'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import type { Choice } from '@/lib/payment-options';
import { REQUEST_STATUS_WORDS } from '@/lib/returns/return-request';
import {
  returnFormForOrderAction,
  startReturnAction,
} from '@/server/domains/returns/return-request-actions';

type Form = Extract<Awaited<ReturnType<typeof returnFormForOrderAction>>, { ok: true }>['data'];

const fieldClass =
  'min-h-10 w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm text-fg-strong focus:border-indigo-500 focus:outline-none';
const buttonClass =
  'min-h-10 cursor-pointer rounded-lg border border-line-strong bg-surface-sunken px-3 py-2 text-xs font-semibold text-fg hover:bg-hover disabled:opacity-50';

/** What the person is told once a return is accepted: the credit note, the approval it waits for, or the goods it waits for. */
function acceptedWords(done: { status: 'issued' | 'pending_approval' | 'awaiting_goods'; creditNoteNo: string | null; message: string | null; owedBack?: string }): string {
  if (done.status === 'issued') return [`Return accepted. Credit note ${done.creditNoteNo ?? ''} issued, and the goods are expected back.`.replace('  ', ' '), done.owedBack].filter((t): t is string => t !== undefined).join(' ');
  return done.message ?? (done.status === 'pending_approval' ? 'Sent for approval.' : 'Accepted. The credit note is issued once the goods are counted back in.');
}

/**
 * Send goods back from an order, for the customer. Only what has left the store and has not been credited is offered; the credit note
 * follows from the return and goes through the credit-note approval. Hidden for people without the credit-note permission.
 */
export function OrderReturnPanel({ orderId, onDone }: { orderId: string; onDone?: () => void }) {
  const uid = useId();
  const [form, setForm] = useState<Form | null>(null);
  const [hidden, setHidden] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [qty, setQty] = useState<Record<string, string>>({});
  const [reason, setReason] = useState<Choice | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const current = useRef(orderId);

  const load = useCallback(async () => {
    const res = await returnFormForOrderAction(orderId).catch(() => null);
    if (current.current !== orderId) return;
    if (res === null) return;
    if (res.ok) setForm(res.data);
    else setHidden(true);
  }, [orderId]);

  useEffect(() => {
    current.current = orderId;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on mount: state is set when the answer arrives
    void load();
  }, [load, orderId]);

  if (hidden || form === null) return null;
  if (!form.eligible && form.requests.length === 0 && form.why === null) return null;

  const chosen = form.lines.flatMap((l) => {
    const n = Number(qty[l.productId]);
    return Number.isFinite(n) && n > 0 ? [{ line: l, quantity: n }] : [];
  });
  const over = chosen.find((c) => c.quantity > c.line.remaining);

  const submit = (e: React.SyntheticEvent) => {
    e.preventDefault();
    void (async () => {
      setBusy(true);
      setError(null);
      setNotice(null);
      try {
        const res = await startReturnAction({
          orderId,
          lines: chosen.map((c) => ({ productId: c.line.productId, quantity: c.quantity })),
          reason: reason?.id ?? '',
          note,
        });
        if (!res.ok) {
          setError(res.error);
          return;
        }
        setNotice(acceptedWords(res.data));
        setOpen(false);
        setQty({});
        setNote('');
        setReason(null);
        await load();
        onDone?.();
      } finally {
        setBusy(false);
      }
    })();
  };

  return (
    <section
      aria-labelledby={`${uid}-t`}
      className="space-y-3 rounded-xl border border-line bg-surface p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id={`${uid}-t`} className="text-base font-bold text-fg-strong">
          Returns
        </h3>
        {form.eligible && !open ? (
          <button type="button" className={buttonClass} onClick={() => setOpen(true)}>
            Return goods
          </button>
        ) : null}
      </div>
      {error === null ? null : (
        <p
          role="alert"
          className="rounded-lg border border-red-500/20 bg-red-500/10 px-3 py-2 text-sm text-red-700"
        >
          {error}
        </p>
      )}
      {notice === null ? null : (
        <p
          role="status"
          className="rounded-lg border border-line bg-surface-sunken px-3 py-2 text-sm text-fg"
        >
          {notice}
        </p>
      )}
      {!form.eligible && form.why !== null ? (
        <p className="text-sm text-fg-muted">{form.why}</p>
      ) : null}

      {open ? (
        <form onSubmit={submit} className="space-y-3 text-sm">
          <div
            role="table"
            aria-label="Goods to return"
            className="divide-y divide-line rounded-lg border border-line"
          >
            <div
              role="row"
              className="hidden grid-cols-[minmax(0,1fr)_7rem_6rem_7rem] gap-3 bg-surface-sunken px-3 py-2 text-xs font-semibold text-fg-muted lg:grid"
            >
              <span role="columnheader">Item</span>
              <span role="columnheader" className="text-right">
                Can come back
              </span>
              <span role="columnheader">Unit</span>
              <span role="columnheader" className="text-right">
                Returning
              </span>
            </div>
            {form.lines.map((l) => (
              <div
                key={l.productId}
                role="row"
                className="grid grid-cols-2 items-center gap-2 px-3 py-2 lg:grid-cols-[minmax(0,1fr)_7rem_6rem_7rem] lg:gap-3"
              >
                <span role="cell" className="col-span-2 font-medium text-fg-strong lg:col-span-1">
                  {l.description}
                </span>
                <span role="cell" className="text-fg-muted tabular-nums lg:text-right">
                  <span className="text-xs lg:hidden">Can come back </span>
                  {l.remaining}
                </span>
                <span role="cell" className="text-fg-muted">
                  {l.unit === '' ? null : <span className="text-xs lg:hidden">Unit </span>}
                  {l.unit}
                </span>
                <span role="cell" className="col-span-2 lg:col-span-1">
                  <input
                    type="number"
                    inputMode="decimal"
                    min={0}
                    max={l.remaining}
                    step="any"
                    aria-label={`${l.description}: how many come back`}
                    value={qty[l.productId] ?? ''}
                    onChange={(e) => setQty({ ...qty, [l.productId]: e.target.value })}
                    className={`${fieldClass} text-right tabular-nums`}
                  />
                </span>
              </div>
            ))}
          </div>
          <div className="grid gap-3 md:grid-cols-2">
            <ChoicePicker
              label="Reason"
              source="sales-return-reasons"
              choice={reason}
              onChoice={setReason}
              clearable={false}
              required
            />
            <div>
              <label htmlFor={`${uid}-n`} className="mb-1 block font-semibold text-fg">
                Note{reason?.id === 'other' ? ' (required)' : ''}
              </label>
              <input
                id={`${uid}-n`}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                maxLength={500}
                className={fieldClass}
                required={reason?.id === 'other'}
              />
            </div>
          </div>
          {over === undefined ? null : (
            <p role="alert" className="text-sm text-red-700">
              {over.line.description}: at most {over.line.remaining} can come back.
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <button
              type="submit"
              disabled={busy || chosen.length === 0 || over !== undefined || reason === null}
              className={buttonClass}
            >
              {busy ? 'Sending…' : 'Accept the return'}
            </button>
            <button type="button" className={buttonClass} onClick={() => setOpen(false)}>
              Cancel
            </button>
          </div>
        </form>
      ) : null}

      {form.requests.length > 0 ? (
        <ul className="divide-y divide-line text-sm">
          {form.requests.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span className="text-fg">
                {r.lines
                  .map((l) =>
                    `${l.quantity} ${l.unit} ${l.description}`.replace(/\s+/g, ' ').trim(),
                  )
                  .join(', ')}
              </span>
              <span className="text-fg-muted">
                {REQUEST_STATUS_WORDS[r.status] ?? r.status}
                {r.creditNoteNo === null ? '' : ` · ${r.creditNoteNo}`}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
