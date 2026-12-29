'use client';

import { Tell } from '@/components/feedback/Tell';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { use, useId, useState } from 'react';
import {
  cancelVoucherAction,
  paymentCandidatesAction,
  saveVoucherAction,
  submitVoucherAction,
  type paymentAction,
} from '@/server/domains/vendors/payment-actions';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import { InlineConfirm } from '@/components/ui/InlineConfirm';
import { PAYEE_TYPE, VOUCHER_KIND, fromCents, needsThreePeople, toCents } from '@/lib/vendor-payment';
import type { Choice } from '@/lib/payment-options';
import { Field, LoadFailed, Message, PageHeader, attempt, buttonClass, cardClass, fieldClass, money, primaryClass, type Notice } from '@/components/ui/screen-kit';
import { DuplicatePanel } from '@/components/admin/vendors/DuplicatePanel';
import { VoucherDocuments } from '@/components/admin/vendors/VoucherDocuments';
import { PayeeVoucherEditor, OTHER_PAYEES, type OtherPayee } from '@/components/admin/vendors/PayeeVoucherEditor';
import { SegmentedChoice } from '@/components/ui/SegmentedChoice';
import { PaymentVoucherReader } from '@/components/admin/vendors/PaymentVoucherReader';

type View = Extract<Awaited<ReturnType<typeof paymentAction>>, { ok: true }>['data'];
type Candidates = Extract<Awaited<ReturnType<typeof paymentCandidatesAction>>, { ok: true }>['data'];

export function PaymentVoucherClient({ viewPromise }: { viewPromise: ReturnType<typeof paymentAction> }) {
  const res = use(viewPromise);
  return res.ok ? <Voucher key={res.data.found?.voucher.updatedAt ?? 'new'} view={res.data} /> : <LoadFailed error={res.error} />;
}

/** The advance a payment pays, when it pays one: the one it was started from, or the one a saved draft already holds. */
function fixedAdvanceOf(view: View): { id: string; number: string | null; amount: string; currency: string; reason: string; orderNumber: string | null; vendorName: string } | null {
  const found = view.found;
  if (found === null) {
    const a = view.advancePrefill;
    return a === null ? null : { id: a.advanceId, number: a.number, amount: a.amount, currency: a.currency, reason: a.reason, orderNumber: a.orderNumber, vendorName: a.vendorName };
  }
  if (found.voucher.kind !== 'advance' || found.advance === null) return null;
  return { id: found.advance.id, number: found.advance.number, amount: found.advance.amount, currency: found.voucher.currency, reason: found.advance.reason, orderNumber: found.advance.orderNumber === '' ? null : found.advance.orderNumber, vendorName: found.vendorName };
}

function Voucher({ view }: { view: View }) {
  const found = view.found;
  const editing = view.can.create && (found === null || found.voucher.status === 'draft');
  const [who, setWho] = useState<'vendor' | OtherPayee>('vendor');
  const isPayee = found !== null && found.voucher.kind === 'source';
  return (
    <div className="w-full space-y-5">
      {found === null ? <PageHeader title="New payment" intro={view.advancePrefill === null ? 'Choose who is paid and what for. Another person will approve it before it can be paid.' : 'Choose how the advance will be paid. Another person will approve it before it can be paid.'} actions={<Link href="/admin/vendors/payments" className={buttonClass}>Cancel</Link>} /> : null}
      {editing && found === null && view.advancePrefill === null ? <WhoIsPaid value={who} onChange={setWho} /> : null}
      {editing && !isPayee && who === 'vendor' ? <Editor view={view} /> : null}
      {editing && found === null && who !== 'vendor' ? <PayeeVoucherEditor view={view} type={who} /> : null}
      {editing && isPayee ? <PayeeVoucherEditor view={view} type={found.payee.type === 'vendor' || found.payee.type === 'custodian' ? 'other' : found.payee.type} /> : null}
      {!editing && found === null ? <p className="text-sm text-fg-muted">You are not allowed to prepare payments.</p> : null}
      {!editing && found !== null ? <PaymentVoucherReader view={view} found={found} /> : null}
    </div>
  );
}

/** The first choice on a new payment: a supplier is paid for its invoices; anyone else is paid by lines charged to an account. */
function WhoIsPaid({ value, onChange }: { value: 'vendor' | OtherPayee; onChange: (v: 'vendor' | OtherPayee) => void }) {
  return (
    <div className={cardClass}>
      <SegmentedChoice label="Who is paid" value={value} options={[{ value: 'vendor', label: PAYEE_TYPE.vendor }, ...OTHER_PAYEES]} onChange={onChange} />
    </div>
  );
}

function Editor({ view }: { view: View }) {
  const uid = useId();
  const router = useRouter();
  const found = view.found;
  const [notice, setNotice] = useState<Notice>(null);
  const [busy, setBusy] = useState(false);
  const [kind, setKind] = useState<'invoices' | 'advance' | 'on_account'>(supplierKind(found?.voucher.kind) ?? (view.advancePrefill === null ? 'invoices' : 'advance'));
  const [onAccountAmount, setOnAccountAmount] = useState(found?.voucher.kind === 'on_account' ? found.voucher.amount : '');
  const [vendor, setVendor] = useState<Choice | null>(() => {
    if (found !== null && found.voucher.vendorId !== null) return { id: found.voucher.vendorId, label: found.vendorName };
    if (view.advancePrefill !== null) return { id: view.advancePrefill.vendorId, label: view.advancePrefill.vendorName };
    return view.prefill === null ? null : { id: view.prefill.vendorId, label: view.prefill.vendorName };
  });
  const [method, setMethod] = useState<Choice | null>(found === null ? null : { id: found.voucher.methodId, label: found.methodName });
  const [narration, setNarration] = useState(found?.voucher.narration ?? '');
  const [cand, setCand] = useState<Candidates>({ items: view.candidates.items, advances: view.candidates.advances });
  const [amounts, setAmounts] = useState<Record<string, string>>(() => {
    if (found !== null) return Object.fromEntries(found.lines.map((l) => [l.purchaseInvoiceId, l.amount]));
    const wanted = view.candidates.items.find((i) => i.purchaseInvoiceId === view.prefill?.purchaseInvoiceId);
    return wanted === undefined ? {} : { [wanted.purchaseInvoiceId]: wanted.available };
  });
  const [closing, setClosing] = useState<Record<string, boolean>>(() => Object.fromEntries((found?.lines ?? []).map((l) => [l.purchaseInvoiceId, l.closeRemainder])));
  const [advanceId, setAdvanceId] = useState(found?.voucher.advanceId ?? view.advancePrefill?.advanceId ?? '');
  // Started from an advance: what is paid, and to whom, is already settled, so only how it will be paid is asked.
  const fixed = fixedAdvanceOf(view);
  const locked = fixed !== null;

  const loadCandidates = async (v: Choice | null) => {
    if (v === null) return;
    const res = await attempt(paymentCandidatesAction(v.id, found?.voucher.id ?? null));
    if (!res.ok) {
      setNotice({ kind: 'error', text: res.error });
      return;
    }
    setCand(res.data);
  };
  const chosen = Object.entries(amounts).filter(([, a]) => a.trim() !== '');
  const total = chosen.reduce((s, [, a]) => s + (Number.isFinite(Number(a)) ? toCents(a) : 0), 0);
  const advance = cand.advances.find((a) => a.id === advanceId);
  const chosenAdvance = fixed ?? advance;
  const advanceCents = chosenAdvance === undefined ? 0 : toCents(chosenAdvance.amount);
  const typedCents = Number.isFinite(Number(onAccountAmount)) && onAccountAmount !== '' ? toCents(onAccountAmount) : 0;
  const amountByKind = { invoices: total, advance: advanceCents, on_account: typedCents };
  const amountCents = amountByKind[kind];

  const save = async (): Promise<string | null> => {
    const header = { kind, vendorId: vendor?.id ?? '', methodId: method?.id ?? '', narration, advanceId: kind === 'advance' ? advanceId : '', amount: onAccountAmount };
    const res = await attempt(saveVoucherAction(found?.voucher.id ?? null, header, kind === 'invoices' ? chosen.map(([purchaseInvoiceId, amount]) => ({ purchaseInvoiceId, amount, closeRemainder: closing[purchaseInvoiceId] === true })) : []));
    if (!res.ok) {
      setNotice({ kind: 'error', text: res.error });
      return null;
    }
    return res.data.id;
  };
  const saveOnly = async () => {
    setBusy(true);
    setNotice(null);
    const id = await save();
    setBusy(false);
    if (id === null) return;
    if (found === null) router.push(`/admin/vendors/payments/${id}`);
    else setNotice({ kind: 'ok', text: 'Saved.' });
  };
  const [lookAlike, setLookAlike] = useState<{ id: string; message: string } | null>(null);
  const send = async (reason?: string) => {
    setBusy(true);
    setNotice(null);
    setLookAlike(null);
    const id = lookAlike === null ? await save() : lookAlike.id;
    if (id !== null) {
      const res = await attempt(submitVoucherAction(id, reason));
      if (res.ok) {
        if (found === null) router.push(`/admin/vendors/payments/${id}`);
        else router.refresh();
      } else if ('code' in res && res.code === 'DUPLICATE') {
        setLookAlike({ id, message: res.error });
      } else {
        setNotice({ kind: 'error', text: res.error });
        if (found === null && 'code' in res && res.code === 'EVIDENCE_REQUIRED') router.push(`/admin/vendors/payments/${id}`);
      }
    }
    setBusy(false);
  };
  return (
    <section className="space-y-4" aria-label="Payment voucher">
      {found === null ? null : <PageHeader title="Payment voucher (draft)" intro={found.voucher.sendBackReason === null ? undefined : `Sent back: ${found.voucher.sendBackReason}`} actions={<Link href="/admin/vendors/payments" className={buttonClass}>All payments</Link>} />}
      <Message notice={notice} />
      {lookAlike === null ? null : <DuplicatePanel message={lookAlike.message} canOverride={view.can.overrideDuplicate} busy={busy} onSend={(reason) => void send(reason)} onKeep={() => setLookAlike(null)} />}
      <div className={`${cardClass} space-y-3`}>
        {locked ? null : <div role="group" aria-label="What to pay" className="flex flex-wrap gap-2">
          {kindsOf(view.can.onAccount).map((k) => (
            <button key={k} type="button" aria-pressed={kind === k} disabled={found !== null} className={`${buttonClass} ${kind === k ? 'ring-2 ring-indigo-500' : ''}`} onClick={() => setKind(k)}>{VOUCHER_KIND[k]}</button>
          ))}
        </div>}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {fixed !== null ? <div className="min-w-0"><p className="text-xs font-semibold text-fg-subtle">Supplier</p><p className="mt-1 text-sm font-semibold text-fg-strong">{fixed.vendorName}</p></div> : (
          <ChoicePicker label="Vendor" source="vendors" createHref="/admin/vendors/new" createdKind="vendor" createLabel="Add a vendor" listHref="/admin/vendors/browse" listLabel="View all vendors" choice={vendor} onChoice={(c) => { setVendor(c); setAmounts({}); setAdvanceId(''); setCand({ items: [], advances: [] }); void loadCandidates(c); }} placeholder="Search by name or number" disabled={found !== null} />
          )}
          <ChoicePicker label="How it will be paid" emptyMessage="No way of paying is set up for vendors yet. Switch on paying vendors for a payment method that has an open bank account." listHref="/admin/settings/payments" listLabel="Open payment methods" source="vendor-payment-methods" choice={method} onChoice={setMethod} placeholder="Choose a way of paying" />
        </div>
        <Field id={`${uid}-n`} label="Note (optional)"><input id={`${uid}-n`} value={narration} maxLength={500} onChange={(e) => setNarration(e.target.value)} className={fieldClass} autoComplete="off" /></Field>
      </div>

      {vendor !== null && kind === 'invoices' ? (
        <div className={`${cardClass} space-y-2`} aria-label="Invoices to pay">
          <h2 className="text-sm font-bold text-fg-strong">Invoices to pay</h2>
          {cand.items.length === 0 ? <p className="text-sm text-fg-muted">This vendor has no booked invoice waiting to be paid.</p> : (
            <ul className="space-y-2">
              {cand.items.map((i) => (
                <li key={i.purchaseInvoiceId} className="grid grid-cols-1 items-end gap-2 rounded-lg border border-line p-3 sm:grid-cols-[1fr_10rem]">
                  <span className="text-sm text-fg"><span className="font-semibold">{i.vendorInvoiceNo}</span> ({i.number}) · due {i.dueDate ?? 'on receipt'} · open {i.remaining}{Number(i.held) > 0 ? ` · held by other vouchers ${i.held}` : ''} · <span className="font-semibold">available {i.available}</span></span>
                  <Field id={`${uid}-a-${i.purchaseInvoiceId}`} label="Amount to pay"><input id={`${uid}-a-${i.purchaseInvoiceId}`} inputMode="decimal" value={amounts[i.purchaseInvoiceId] ?? ''} disabled={i.availableCents === 0} onChange={(e) => setAmounts((p) => ({ ...p, [i.purchaseInvoiceId]: e.target.value }))} className={fieldClass} autoComplete="off" /></Field>
                  <label className="flex items-center gap-2 text-xs text-fg sm:col-span-2"><input type="checkbox" className="h-4 w-4" checked={closing[i.purchaseInvoiceId] === true} onChange={(e) => setClosing((p) => ({ ...p, [i.purchaseInvoiceId]: e.target.checked }))} />Close what is left of this invoice as tolerance, if it is small enough</label>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}
      {vendor !== null && kind === 'on_account' ? (
        <div className={`${cardClass} space-y-2`} aria-label="Payment on account">
          <h2 className="text-sm font-bold text-fg-strong">Payment on account</h2>
          <p className="text-xs text-fg-muted">Money paid to the vendor with no invoice yet. It waits on the vendor’s account and is set against an invoice when one is booked. Say in the note what it is for.</p>
          <Field id={`${uid}-oa`} label="Amount to pay"><input id={`${uid}-oa`} inputMode="decimal" value={onAccountAmount} onChange={(e) => setOnAccountAmount(e.target.value)} className={fieldClass} autoComplete="off" /></Field>
        </div>
      ) : null}
      {fixed === null ? null : (
        <section className={`${cardClass} space-y-1`} aria-label="Advance to pay">
          <h2 className="text-sm font-bold text-fg-strong">{fixed.number === null ? 'Paying the advance' : `Paying advance ${fixed.number}`}</h2>
          <p className="text-2xl font-bold tabular-nums text-fg-strong">{fixed.currency} {money(fixed.amount)}</p>
          <p className="text-sm text-fg-muted">To {fixed.vendorName}{fixed.orderNumber === null ? '' : `, on order ${fixed.orderNumber}`}. {fixed.reason}</p>
          <Link href={`/admin/finance/advances/${fixed.id}`} className="text-sm font-semibold underline underline-offset-2">Open the advance</Link>
        </section>
      )}
      {!locked && vendor !== null && kind === 'advance' ? (
        <div className={`${cardClass} space-y-2`} aria-label="Advance to pay">
          <h2 className="text-sm font-bold text-fg-strong">Advance payment to pay</h2>
          {cand.advances.length === 0 ? <p className="text-sm text-fg-muted">This vendor has no approved advance payment waiting to be paid.</p> : (
            <div role="group" aria-label="Advance payments" className="space-y-2">
              {cand.advances.map((a) => (
                <button key={a.id} type="button" aria-pressed={advanceId === a.id} onClick={() => setAdvanceId(a.id)} className={`${buttonClass} w-full justify-start text-left ${advanceId === a.id ? 'ring-2 ring-indigo-500' : ''}`}>{a.number === null ? '' : `${a.number} · `}Order {a.orderNumber} · {a.amount} {a.currency} · {a.reason}</button>
              ))}
            </div>
          )}
        </div>
      ) : null}
      {found === null ? null : <VoucherDocuments voucherId={found.voucher.id} documents={view.documents} canAdd canRemove />}
      <div className={`${cardClass} space-y-2`}>
        {found === null ? null : <Settlement v={found.voucher} />}
        <p className="text-sm text-fg" aria-live="polite">Total to pay: <span className="font-semibold">{fromCents(amountCents)}</span>{needsThreePeople(amountCents, view.thresholdCents) ? <span className="block text-xs text-amber-700">This is large enough that a third person, who neither prepares nor approves it, has to pay it.</span> : null}</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={primaryClass} disabled={busy} onClick={() => void send()}>Send for approval</button>
          <button type="button" className={buttonClass} disabled={busy} onClick={() => void saveOnly()}>Save as a draft</button>
          {found === null ? null : <CancelBox id={found.voucher.id} />}
        </div>
      </div>
    </section>
  );
}

function CancelBox({ id }: { id: string }) {
  const router = useRouter();
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  return (
    <span className="flex flex-wrap items-center gap-2">
      <input aria-label="Why cancel it?" placeholder="Why cancel it?" value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} className={`${fieldClass} w-48`} autoComplete="off" />
      <InlineConfirm label="Cancel this payment voucher" action="Cancel voucher" confirm="Yes, cancel it" busy={reason.trim() === ''} onConfirm={() => void attempt(cancelVoucherAction(id, reason)).then((r) => { if (r.ok) router.push('/admin/vendors/payments'); else setError(r.error); })} />
      {error === '' ? null : <Tell kind="error" title={error} />}
    </span>
  );
}

/** The kind of a supplier payment; a payment to any other payee has none of these. */
function supplierKind(kind: string | undefined): 'invoices' | 'advance' | 'on_account' | undefined {
  return kind === 'invoices' || kind === 'advance' || kind === 'on_account' ? kind : undefined;
}

/** The kinds of payment a person may start: a payment with no invoice behind it needs a permission of its own. */
function kindsOf(onAccount: boolean): ('invoices' | 'advance' | 'on_account')[] {
  return onAccount ? ['invoices', 'advance', 'on_account'] : ['invoices', 'advance'];
}

/** What paying the voucher settles: the invoices cleared, less discount and tax withheld, is the cash that goes out. Shown only when something besides cash is in it. */
function Settlement({ v }: { v: { amount: string; discountAmount: string; withholdingAmount: string; toleranceAmount: string; cashAmount: string; currency: string } }) {
  const extra = Number(v.discountAmount) + Number(v.withholdingAmount) + Number(v.toleranceAmount);
  if (extra === 0) return null;
  return (
    <dl className="grid grid-cols-2 gap-x-6 gap-y-1 rounded-lg border border-line p-3 text-sm sm:grid-cols-5" aria-label="What this payment settles">
      <div><dt className="text-xs text-fg-muted">Invoices cleared</dt><dd className="font-medium tabular-nums text-fg-strong">{v.amount}</dd></div>
      <div><dt className="text-xs text-fg-muted">Early-payment discount</dt><dd className="font-medium tabular-nums text-fg-strong">{v.discountAmount}</dd></div>
      <div><dt className="text-xs text-fg-muted">Tax withheld</dt><dd className="font-medium tabular-nums text-fg-strong">{v.withholdingAmount}</dd></div>
      <div><dt className="text-xs text-fg-muted">Leftover closed</dt><dd className="font-medium tabular-nums text-fg-strong">{v.toleranceAmount}</dd></div>
      <div><dt className="text-xs text-fg-muted">Cash paid out</dt><dd className="font-bold tabular-nums text-fg-strong">{v.cashAmount} {v.currency}</dd></div>
    </dl>
  );
}
