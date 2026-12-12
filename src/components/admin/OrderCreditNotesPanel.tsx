'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { SegmentedChoice } from '@/components/ui/SegmentedChoice';
import { orderBillingViewAction } from '@/server/domains/selling/partial-billing-actions';
import type { PartInvoiceRow } from '@/server/domains/selling/partial-billing-service';
import {
  getOrderCreditableAction,
  issueDeliveryCreditNoteAction,
  issueOrderCreditNoteAction,
  listOrderCreditNotesAction,
  retryCreditNoteSigningAction,
  type CreditNoteView,
} from '@/server/domains/credit-notes/actions';
import { PdfActions } from '@/components/admin/finance/PdfActions';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import { anythingLeft, chosenLines, creditStep, creditUnitName, creditEstimate, inCreditUnit, creditNoteRequest, formatMoney, noteMissing, perUnit, reasonLabel } from '@/lib/credit-note-form';
import type { Choice } from '@/lib/payment-options';
import type { CreditNoteReason } from '@/server/domains/credit-notes/reasons';

type Creditable = NonNullable<
  Awaited<ReturnType<typeof getOrderCreditableAction>> extends infer R
    ? R extends { ok: true; data: infer D }
      ? D
      : never
    : never
>;

const STATUS: Record<string, { label: string; style: string }> = {
  transmitted: {
    label: 'Signed with KRA',
    style: 'border-emerald-500/20 bg-emerald-500/10 text-emerald-700',
  },
  skipped: { label: 'Not signed', style: 'border-line bg-surface-sunken text-fg-muted' },
  failed: { label: 'Signing failed', style: 'border-red-500/20 bg-red-500/10 text-red-700' },
  deferred: {
    label: 'Waiting for the invoice to be signed',
    style: 'border-amber-500/20 bg-amber-500/10 text-amber-700',
  },
  pending: { label: 'Signing…', style: 'border-amber-500/20 bg-amber-500/10 text-amber-700' },
};

const fieldClass =
  'min-h-10 w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm text-fg-strong focus:border-indigo-500 focus:outline-none';
const buttonClass =
  'min-h-10 cursor-pointer rounded-lg border border-line-strong bg-surface-sunken px-3 py-2 text-xs font-semibold text-fg hover:bg-hover disabled:opacity-50';
const money = formatMoney;
const RETURNED_GOODS: Choice = { id: 'returned_goods', label: reasonLabel('returned_goods') };

/**
 * Credit notes for one order: what exists, and a form to issue another against the order's
 * tax invoice. Hidden entirely for people without the credit-note permission.
 */
export function OrderCreditNotesPanel({ orderId }: { orderId: string }) {
  const uid = useId();
  const [data, setData] = useState<Creditable | null>(null);
  const [notes, setNotes] = useState<CreditNoteView[]>([]);
  const [hidden, setHidden] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [qty, setQty] = useState<Record<string, string>>({});
  const [reason, setReason] = useState<Choice | null>(RETURNED_GOODS);
  const [note, setNote] = useState('');
  const [restock, setRestock] = useState(false);
  // Plain busy state, deliberately not a transition: the actions revalidate the orders page,
  // and a transition would keep the buttons disabled until that refresh lands.
  const [issuing, setIssuing] = useState(false);
  const [retrying, setRetrying] = useState<string | null>(null);
  // An order invoiced in parts is credited against one of its part invoices.
  const [parts, setParts] = useState<PartInvoiceRow[]>([]);
  const [billingId, setBillingId] = useState<string | null>(null);
  // The order this panel is showing right now, and follow-up refreshes still waiting to run.
  // Both exist so a slow response or a timer from a previous order can never write its data
  // into the panel after another order has been opened.
  const currentOrder = useRef(orderId);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);

  const load = useCallback(async () => {
    const billing = await orderBillingViewAction(orderId);
    const partInvoices = billing.ok && billing.data !== null ? billing.data.invoices : [];
    const part = partInvoices.length === 0 ? undefined : (partInvoices.find((i) => i.id === billingId) ?? partInvoices[partInvoices.length - 1]);
    const [c, n] = await Promise.all([
      getOrderCreditableAction(orderId, part?.id),
      listOrderCreditNotesAction(orderId),
    ]);
    if (currentOrder.current !== orderId) return;
    setParts(partInvoices);
    if (part !== undefined && part.id !== billingId) setBillingId(part.id);
    if ((!c.ok && c.forbidden) || (!n.ok && n.forbidden)) { setHidden(true); return; }
    if (c.ok) setData(c.data);
    else setError(c.error);
    if (n.ok) setNotes(n.data);
  }, [orderId, billingId]);

  useEffect(() => {
    // The panel is keyed by order, so each order starts with fresh state; this only fetches.
    currentOrder.current = orderId;
    const waiting = timers.current;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on mount: state is set when the answer arrives
    void load();
    return () => {
      for (const t of waiting) clearTimeout(t);
      waiting.length = 0;
    };
  }, [load, orderId]);

  const lines = data?.lines ?? [];
  const chosen = chosenLines(lines, qty);
  const estimate = creditEstimate(chosen);
  const problems = new Map(chosen.flatMap((c) => (c.problem === null ? [] : [[c.line.productId, c.problem] as const])));
  const missingNote = noteMissing(reason?.id ?? null, note);

  if (hidden) return null;

  const submit = (e: React.SyntheticEvent) => {
    e.preventDefault();
    void (async () => {
      setIssuing(true);
      setError(null);
      setNotice(null);
      try {
        const res = await issueOrderCreditNoteAction({ ...creditNoteRequest(orderId, chosen, reason?.id ?? '', note, restock, data?.canRestock === true), ...(billingId === null ? {} : { billingId }) } as never);
        if (!res.ok) {
          setError(res.error);
          return;
        }
        setNotice(
          res.data.status === 'pending_approval'
            ? res.data.message
            : `Credit note ${res.data.creditNote.creditNoteNo} issued. Signing with KRA continues in the background.`,
        );
        setOpen(false);
        setQty({});
        setNote('');
        setRestock(false);
        await load();
        // The signing result arrives a moment later; look again.
        timers.current.push(
          setTimeout(() => void load(), 2500),
          setTimeout(() => void load(), 7000),
        );
      } finally {
        setIssuing(false);
      }
    })();
  };

  // Delivery billed on its own invoice is credited against that invoice, in a credit note of its own.
  const creditDelivery = () => {
    void (async () => {
      setIssuing(true);
      setError(null);
      setNotice(null);
      try {
        const res = await issueDeliveryCreditNoteAction({ orderId, reasonCode: reason?.id as CreditNoteReason, reasonNote: note.trim() === '' ? undefined : note.trim() });
        if (!res.ok) {
          setError(res.error);
          return;
        }
        setNotice(
          res.data.status === 'pending_approval'
            ? res.data.message
            : `Credit note ${res.data.creditNote.creditNoteNo} issued for the delivery. Signing with KRA continues in the background.`,
        );
        setNote('');
        await load();
        timers.current.push(setTimeout(() => void load(), 2500), setTimeout(() => void load(), 7000));
      } finally {
        setIssuing(false);
      }
    })();
  };

  const retry = (id: string) => {
    void (async () => {
      setRetrying(id);
      setError(null);
      try {
        const res = await retryCreditNoteSigningAction(id);
        if (!res.ok) setError(res.error);
        await load();
      } finally {
        setRetrying(null);
      }
    })();
  };

  return (
    <section
      aria-labelledby={`${uid}-h`}
      className="space-y-3 rounded-xl border border-line bg-surface p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 id={`${uid}-h`} className="text-xs font-bold tracking-wider text-fg-strong uppercase">
          Credit notes
        </h4>
        {data?.hasTaxInvoice === true && (anythingLeft(lines) || (data.deliveryInvoice?.remaining ?? 0) > 0) && !open ? (
          <button type="button" className={buttonClass} onClick={() => setOpen(true)}>
            Issue credit note
          </button>
        ) : null}
      </div>

      <div aria-live="polite" className="space-y-1">
        {error !== null ? (
          <p
            role="alert"
            className="rounded-lg border border-red-500/20 bg-red-500/10 p-3 text-red-700"
          >
            {error}
          </p>
        ) : null}
        {notice !== null ? (
          <p role="status" className="text-emerald-700">
            {notice}
          </p>
        ) : null}
      </div>

      {data !== null && !data.hasTaxInvoice ? (
        <p className="text-fg-muted">
          A credit note reverses a tax invoice. Generate this order&apos;s tax invoice first.
        </p>
      ) : null}

      {data?.hasTaxInvoice === true && !anythingLeft(lines) && (data.deliveryInvoice?.remaining ?? 0) <= 0 ? (
        <p className="text-fg-muted">Everything on this invoice has been credited.</p>
      ) : null}

      {notes.length > 0 ? (
        <ul className="divide-y divide-line/60">
          {notes.map((n) => {
            const status = STATUS[n.kraStatus] ?? STATUS.pending;
            return (
              <li key={n.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span>
                  <span className="font-mono font-semibold text-fg-strong">{n.creditNoteNo}</span>{' '}
                  <span className="text-fg-muted">
                    {money(n.totalAmount, n.currency)} ·{' '}
                    {reasonLabel(n.reasonCode)}
                  </span>
                  {n.accounting ? (
                    <span className="block text-xs text-fg-muted">
                      {n.accounting.applied > 0 ? `${money(n.accounting.applied, n.currency)} taken off what the customer owed. ` : ''}
                      {n.accounting.toWallet > 0 ? `${money(n.accounting.toWallet, n.currency)} put in their wallet. ` : ''}
                      {n.accounting.toInvoices > 0 ? `${money(n.accounting.toInvoices, n.currency)} used on other invoices. ` : ''}
                      {n.accounting.excessOpen > 0 ? (
                        <strong className="text-amber-700">{money(n.accounting.excessOpen, n.currency)} is owed to the customer and waits for a decision (Finance → Credit note excess).</strong>
                      ) : null}
                    </span>
                  ) : null}
                  <span className="mt-1 block">
                    <PdfActions url={`/api/admin/finance/credit-notes/${encodeURIComponent(n.id)}/pdf`} noun="credit note" number={n.creditNoteNo} compact />
                  </span>
                  {n.returnReceipt ? (
                    <span className="block text-xs text-fg-muted">
                      Goods expected back: <a className="font-semibold text-indigo-600 hover:underline" href={`/admin/finance/receivables/returns/${n.returnReceipt.id}`}>{n.returnReceipt.number}</a> ({n.returnReceipt.status.replace('_', ' ')}).
                    </span>
                  ) : null}
                </span>
                <span className="flex items-center gap-2">
                  <span
                    className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${status.style}`}
                  >
                    {status.label}
                  </span>
                  {n.kraStatus === 'failed' || n.kraStatus === 'deferred' ? (
                    <button
                      type="button"
                      className={buttonClass}
                      disabled={retrying === n.id}
                      onClick={() => retry(n.id)}
                    >
                      Retry signing
                    </button>
                  ) : null}
                </span>
              </li>
            );
          })}
        </ul>
      ) : null}
      {notes.length === 0 && data?.hasTaxInvoice === true ? <p className="text-fg-muted">No credit notes yet.</p> : null}

      {parts.length === 0 ? null : (
        <div className="space-y-1" data-testid="credit-which-invoice">
          <p className="text-sm text-fg-muted">This order was invoiced in parts. Credit notes are raised against one part invoice.</p>
          <SegmentedChoice
            label="Credit which invoice"
            value={billingId ?? ''}
            options={parts.map((i) => ({ value: i.id, label: `${i.invoiceNumber} (part ${String(i.sequence)})` }))}
            onChange={(value) => { setBillingId(value); setOpen(false); setQty({}); }}
          />
        </div>
      )}

      {open && data !== null ? (
        <form
          onSubmit={submit}
          className="space-y-4 border-t border-line pt-4"
          aria-label="Issue credit note"
        >
          <p className="text-fg-muted">
            Invoice total {money(data.invoiceTotal, data.currency)}; already credited{' '}
            {money(data.creditedTotal, data.currency)}. Lines are credited at the price they were
            sold at.
          </p>
          <div role="table" aria-label="Lines to credit" className="overflow-hidden rounded-xl border border-line bg-surface">
            <div role="row" className="hidden grid-cols-[minmax(0,1fr)_4.5rem_4.5rem_4.5rem_4rem_6.5rem_7rem] items-center gap-x-3 border-b border-line bg-surface-sunken/60 px-3 py-2 text-[11px] font-semibold tracking-wide text-fg-subtle uppercase lg:grid">
              <span role="columnheader">Item</span>
              <span role="columnheader" className="text-right">Sold</span>
              <span role="columnheader" className="text-right">Credited</span>
              <span role="columnheader" className="text-right">Left</span>
              <span role="columnheader">Unit</span>
              <span role="columnheader" className="text-right">Unit price</span>
              <span role="columnheader" className="text-right">Credit</span>
            </div>
            <div role="rowgroup" className="divide-y divide-line">
              {lines.map((l) => (
                <div key={l.productId} role="row" className="grid grid-cols-2 items-center gap-x-3 gap-y-1 px-3 py-3 lg:grid-cols-[minmax(0,1fr)_4.5rem_4.5rem_4.5rem_4rem_6.5rem_7rem]">
                  <div role="cell" className="col-span-2 min-w-0 lg:col-span-1">
                    <p className="font-semibold break-words text-fg-strong">{l.description}</p>
                    {problems.has(l.productId) ? <p role="alert" className="text-red-700">{problems.get(l.productId)}</p> : null}
                  </div>
                  <span role="cell" className="tabular-nums text-fg-muted lg:text-right"><span className="text-xs lg:hidden">Sold </span>{inCreditUnit(l, l.soldQuantity)}</span>
                  <span role="cell" className="tabular-nums text-fg-muted lg:text-right"><span className="text-xs lg:hidden">Credited </span>{inCreditUnit(l, l.creditedQuantity)}</span>
                  <span role="cell" className="tabular-nums text-fg-strong lg:text-right"><span className="text-xs lg:hidden">Left </span>{inCreditUnit(l, l.remainingQuantity)}</span>
                  <span role="cell" className="text-fg-muted"><span className="text-xs lg:hidden">Unit </span>{creditUnitName(l)}</span>
                  <span role="cell" className="tabular-nums text-fg-muted lg:text-right"><span className="text-xs lg:hidden">Price </span>{money(l.unitPrice * perUnit(l), data.currency)}</span>
                  <div role="cell" className="col-span-2 flex items-center gap-2 lg:col-span-1 lg:justify-end">
                    <label htmlFor={`${uid}-q-${l.productId}`} className="text-fg-muted lg:sr-only">
                      Credit{creditUnitName(l) === '' ? '' : ` (${creditUnitName(l)})`}
                    </label>
                    <input
                      id={`${uid}-q-${l.productId}`}
                      type="number"
                      min={0}
                      max={inCreditUnit(l, l.remainingQuantity)}
                      step={creditStep(l)}
                      inputMode="decimal"
                      disabled={l.remainingQuantity === 0}
                      value={qty[l.productId] ?? ''}
                      placeholder="0"
                      onChange={(e) => setQty((p) => ({ ...p, [l.productId]: e.target.value }))}
                      className={`${fieldClass} w-24`}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <ChoicePicker label="Reason" source="credit-note-reasons" choice={reason} onChoice={setReason} clearable={false} required />
            </div>
            <div>
              <label htmlFor={`${uid}-n`} className="mb-1 block font-semibold text-fg">
                Note{reason?.id === 'other' ? ' (required)' : ''}
              </label>
              <input
                id={`${uid}-n`}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                className={fieldClass}
                required={reason?.id === 'other'}
              />
            </div>
          </div>

          <div>
            <label className="flex min-h-10 cursor-pointer items-center gap-2 text-fg">
              <input
                type="checkbox"
                className="h-5 w-5"
                checked={restock && data.canRestock}
                disabled={!data.canRestock}
                onChange={(e) => setRestock(e.target.checked)}
              />
              Expect the credited units back (stock is added only when someone confirms they arrived)
            </label>
            {!data.canRestock ? (
              <p className="text-fg-muted">
                Not available: stock was never taken for this order (it has not been fulfilled). To
                release its reserved stock, cancel the order instead.
              </p>
            ) : null}
          </div>

          {data.deliveryInvoice !== null ? (
            <div className="space-y-2 rounded-lg bg-surface-sunken/60 p-3">
              <p className="font-semibold text-fg-strong">{data.deliveryInvoice.description} (invoiced on its own)</p>
              <p className="text-fg-muted">
                {money(data.deliveryInvoice.amount, data.currency)} invoiced · {money(data.deliveryInvoice.credited, data.currency)} credited ·{' '}
                {money(data.deliveryInvoice.remaining, data.currency)} left. It has its own credit note, with the reason and note above.
              </p>
              <button
                type="button"
                className={buttonClass}
                disabled={issuing || data.deliveryInvoice.remaining <= 0 || reason === null || missingNote}
                onClick={creditDelivery}
              >
                Credit the delivery invoice
              </button>
            </div>
          ) : null}

          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="font-semibold text-fg-strong">
              Credit total: {money(estimate, data.currency)}
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                className={buttonClass}
                onClick={() => setOpen(false)}
                disabled={issuing}
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={issuing || chosen.length === 0 || problems.size > 0 || missingNote || reason === null}
                className="min-h-10 cursor-pointer rounded-lg bg-indigo-600 px-5 py-2 text-xs font-bold text-white hover:bg-indigo-500 disabled:opacity-50"
              >
                {issuing ? 'Issuing…' : 'Issue credit note'}
              </button>
            </div>
          </div>
        </form>
      ) : null}
    </section>
  );
}
