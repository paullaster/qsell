'use client';

import Link from 'next/link';
import { use, useEffect, useId, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Check as TickIcon, Trash2 } from 'lucide-react';
import { isLate, poSteps, receivedShare } from '@/lib/po-register';
import { PoLinesWorkspace } from '@/components/admin/vendors/PoLinesWorkspace';
import { PoEntry, type PoEntries } from '@/components/admin/vendors/PoEntry';
import {
  amendPoAction, approveAdvanceAction, approvePoAction, cancelAdvanceAction, cancelPoAction, closePoAction, createAdvanceAction, decideAmendmentAction, recordPoConfirmationAction, rejectAdvanceAction, rejectPoAction, reopenPoAction, savePoHeaderAction, sendPoAction, poLineDefaultsAction, poTaxDefaultAction, poVendorDefaultsAction, submitAdvanceAction, submitPoAction, type poAction,
} from '@/server/domains/vendors/po-actions';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import { ADVANCE_STATUS, discountCents, emptyPoHeader, emptyPoLine, grossCents, lineAmounts, orderTotals, percentFromAmount, PO_STATUS, toMoney, type PoHeaderForm, type PoLineForm } from '@/lib/purchase-order';
import { SegmentedChoice } from '@/components/ui/SegmentedChoice';
import type { Choice } from '@/lib/payment-options';
import { Chip, Field, LoadFailed, Message, PageHeader, attempt, buttonClass, cardClass, dangerClass, fieldClass, primaryClass, type Notice } from '@/components/ui/screen-kit';
import { useWhen } from '@/components/business-time';

type View = Extract<Awaited<ReturnType<typeof poAction>>, { ok: true }>['data'];
type Result = { ok: true } | { ok: false; error: string };
type Panel = null | 'reject' | 'reopen' | 'cancel' | 'close' | 'confirm' | 'amend' | 'advance';
/** A line as the screen holds it: the discount is one typed figure with a way of reading it, and the tax carries its words and the rate it showed (the server reads the real rate from the rule). */
type Row = PoLineForm & { k: string; id?: string; productLabel?: string; mode: 'percent' | 'amount'; discount: string; taxLabel: string; taxPercent: string; unitPer: string };
type Cleared = Omit<Row, 'k' | 'id' | 'productLabel' | 'mode' | 'discount' | 'taxLabel' | 'taxPercent' | 'unitPer'>;

const newRow = (tax: Choice | null, taxPercent: string): Row => ({ ...emptyPoLine(), k: crypto.randomUUID(), mode: 'percent', discount: '', taxCategoryId: tax?.id ?? '', taxLabel: tax?.label ?? '', taxPercent, unitPer: '1' });
const rowOf = (l: PoLineForm & { id?: string; productLabel?: string; taxName?: string | null }): Row => {
  const asAmount = (l.discountAmount ?? '') !== '';
  const hasTax = (l.taxCategoryId ?? '') !== '';
  const rate = String(Number(l.taxRate));
  let taxLabel = '';
  if (hasTax) taxLabel = `${l.taxName ?? ''} (${rate}%)`;
  else if (Number(l.taxRate) > 0) taxLabel = `${rate}%, as first written`;
  let discount = '';
  if (asAmount) discount = l.discountAmount ?? '';
  else if (Number(l.discountPercent) > 0) discount = String(Number(l.discountPercent));
  return { ...emptyPoLine(), ...l, k: crypto.randomUUID(), mode: asAmount ? 'amount' : 'percent', discount, taxLabel, taxPercent: l.taxRate, unitPer: String(Number(l.unitSize ?? '1')) };
};
/** The line as it is sent and as its money is worked out. */
const lineOf = (r: Row): Cleared & { id?: string } => {
  const { k: _k, productLabel: _p, mode, discount, taxLabel: _t, taxPercent, unitPer: _u, ...rest } = r;
  return { ...rest, discountPercent: mode === 'percent' && discount.trim() !== '' ? discount.trim() : '0', discountAmount: mode === 'amount' ? discount.trim() : '', taxRate: taxPercent };
};

export function NewPoClient({ today }: { today: string }) {
  return <Editor view={null} today={today} />;
}

export function PoEditorClient({ viewPromise, today }: { viewPromise: ReturnType<typeof poAction>; today: string }) {
  const res = use(viewPromise);
  return res.ok ? <Editor view={res.data} today={today} /> : <LoadFailed error={res.error} />;
}

function Check({ id, label, hint, checked, onChange, disabled }: { id: string; label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <label htmlFor={id} className="flex min-h-10 cursor-pointer items-start gap-2 text-sm text-fg">
      <input id={id} type="checkbox" className="mt-0.5 h-5 w-5" checked={checked} onChange={(e) => onChange(e.target.checked)} disabled={disabled} />
      <span>{label}{hint === undefined ? null : <span className="block text-xs text-fg-muted">{hint}</span>}</span>
    </label>
  );
}

function Editor({ view, today }: { view: View | null; today: string }) {
  const when = useWhen();
  const uid = useId();
  const router = useRouter();
  const draft = view === null || view.status === 'draft';
  const [f, setF] = useState<PoHeaderForm>(view?.form ?? emptyPoHeader(today));
  const [vendor, setVendor] = useState<Choice | null>(view?.vendor ?? null);
  const [category, setCategory] = useState<Choice | null>(view?.category ?? null);
  const [currency, setCurrency] = useState<Choice | null>(view === null || view.form.currency === '' ? null : { id: view.form.currency, label: view.form.currency });
  const [rows, setRows] = useState<Row[]>(() => view === null || view.lines.length === 0 ? [newRow(null, '0')] : view.lines.map(rowOf));
  const [busy, setBusy] = useState(false);
  const [serverTotal, setServerTotal] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [panel, setPanel] = useState<Panel>(null);
  const [text, setText] = useState('');
  const [adv, setAdv] = useState({ amount: '', dueDate: '', reason: '' });
  const [override, setOverride] = useState('');
  const set = <K extends keyof PoHeaderForm>(k: K, v: PoHeaderForm[K]) => setF((p) => ({ ...p, [k]: v }));
  const patch = (k: string, p: Partial<Row>) => setRows((r) => r.map((x) => (x.k === k ? { ...x, ...p } : x)));
  const id = view?.id ?? null;
  const totals = orderTotals(rows.map(lineOf));
  const [defaultTax, setDefaultTax] = useState<(Choice & { rate: string }) | null>(null);
  // A new order starts every line with the company's usual tax, so nothing has to be chosen for the common case.
  useEffect(() => {
    if (!draft) return;
    void attempt(poTaxDefaultAction()).then((res) => {
      if (!res.ok || res.data === null) return;
      const t = { id: res.data.id, label: res.data.label, rate: res.data.rate };
      setDefaultTax(t);
      setRows((all) => all.map((r) => (r.id === undefined && r.taxCategoryId === '' ? { ...r, taxCategoryId: t.id, taxLabel: t.label, taxPercent: t.rate } : r)));
    });
  }, [draft]);
  const amending = panel === 'amend';
  const editableLines = draft || amending;
  // An order that is not a draft is read as a document; it opens into the form again only while a change is being written.
  const viewing = view !== null && !draft && !amending;

  // A vendor brings its currency and payment terms to a new order, where they were left empty.
  const chooseVendor = (c: Choice | null) => {
    setVendor(c);
    if (c === null || !draft) return;
    void attempt(poVendorDefaultsAction(c.id)).then((res) => {
      if (!res.ok) return;
      if (res.data.currency !== null) setCurrency((now) => now ?? { id: res.data.currency ?? '', label: res.data.currency ?? '' });
      setF((p) => (p.paymentTerms.trim() === '' ? { ...p, paymentTerms: res.data.paymentTerms } : p));
    });
  };
  // A stock item brings its name, the unit it is counted in (an order in another unit could not be received) and a price to start from.
  const chooseItem = (l: Row, c: Choice | null) => {
    patch(l.k, { productId: c?.id ?? '', productLabel: c?.label ?? undefined, ...(c !== null && l.description.trim() === '' ? { description: c.label } : {}) });
    if (c === null) return;
    void attempt(poLineDefaultsAction(c.id, vendor?.id ?? '')).then((res) => {
      if (!res.ok) return;
      // The item's usual buying unit, with the price for one of it; a price already typed is carried over to that unit.
      const per = Number(res.data.perBase);
      const typed = l.unitPrice.trim() === '' ? null : convertPrice(l.unitPrice, Number(l.unitPer), per);
      const price = typed ?? res.data.unitPrice;
      patch(l.k, { unit: res.data.unit, unitPer: res.data.perBase, ...(price === null ? {} : { unitPrice: price }), ...(res.data.tax === null ? {} : { taxCategoryId: res.data.tax.id, taxLabel: res.data.tax.label, taxPercent: res.data.tax.rate }) });
    });
  };
  // Items chosen in the quick add or the catalogue become lines: more of an item already on the order, in the same unit and at no price of its own, joins its line.
  const addEntries = (batch: PoEntries) => {
    const fresh: { row: Row; product: string; typedPrice: boolean }[] = [];
    setRows((all) => {
      let next = all.length === 1 && all[0] !== undefined && all[0].productId === '' && all[0].description.trim() === '' && all[0].unitPrice.trim() === '' ? [] : all;
      for (const { entry, product } of batch) {
        const per = entry.unit?.perUnit ?? 1;
        const unit = entry.unit?.code ?? product.baseUnitCode;
        const same = next.findIndex((r) => r.productId === product.id && r.unit === unit && r.id === undefined && entry.unitPrice === null && entry.discountPercent === 0);
        if (same >= 0) {
          next = next.map((r, at) => (at === same ? { ...r, quantity: String(Math.round((Number(r.quantity) + entry.quantity) * 1000) / 1000) } : r));
          continue;
        }
        const price = entry.unitPrice !== null ? String(entry.unitPrice) : product.price === undefined ? '' : (Math.round(product.price * per * 100) / 100).toFixed(2);
        const row: Row = { ...newRow(defaultTax, defaultTax?.rate ?? '0'), productId: product.id, productLabel: product.name, description: product.name, quantity: String(entry.quantity), unit, unitPer: String(per), unitPrice: price, ...(entry.discountPercent > 0 ? { discount: String(entry.discountPercent) } : {}) };
        fresh.push({ row, product: product.id, typedPrice: entry.unitPrice !== null });
        next = [...next, row];
      }
      return next;
    });
    // What was last paid to this vendor, and the item's own tax, are read for each new line; a price the person typed is left as it is.
    for (const { row, product, typedPrice } of fresh) {
      void attempt(poLineDefaultsAction(product, vendor?.id ?? '')).then((res) => {
        if (!res.ok) return;
        const paid = res.data.unitPrice === null ? null : convertPrice(res.data.unitPrice, Number(res.data.perBase), Number(row.unitPer));
        patch(row.k, { ...(typedPrice || paid === null ? {} : { unitPrice: paid }), ...(res.data.tax === null ? {} : { taxCategoryId: res.data.tax.id, taxLabel: res.data.tax.label, taxPercent: res.data.tax.rate }) });
      });
    }
  };
  const heldOf = (productId: string): number | null => {
    const q = rows.filter((r) => r.productId === productId).reduce((n, r) => n + (Number(r.quantity) || 0), 0);
    return q > 0 ? q : null;
  };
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
    setPanel(null);
    setText('');
    router.refresh();
    return true;
  };
  const header = (): PoHeaderForm => ({ ...f, vendorId: vendor?.id ?? '', categoryId: category?.id ?? '', currency: currency?.id ?? '' });
  const lineData = () => rows.map(lineOf);
  // The details are saved on their own; the lines were saved as they were written. A new order is made as a draft first, then opens ready for lines.
  const save = async (): Promise<string | null> => {
    setBusy(true);
    setNotice(null);
    const res = await attempt(savePoHeaderAction(id, header()));
    setBusy(false);
    if (!res.ok) {
      setNotice({ kind: 'error', text: res.error });
      return null;
    }
    setNotice({ kind: 'ok', text: 'The details are saved.' });
    if (id === null) router.push(`/admin/vendors/orders/${res.data.id}`);
    else router.refresh();
    return res.data.id;
  };
  const submit = async () => {
    const saved = await save();
    if (saved !== null) await act(submitPoAction(saved, override), 'Sent for approval.');
  };

  const status = view === null ? PO_STATUS.draft : (PO_STATUS[view.status] ?? { label: view.status, tone: 'gray' as const });
  const released = view !== null && ['approved', 'sent', 'confirmed'].includes(view.status);
  const pendingAmendment = view?.amendments.find((a) => a.status === 'pending_approval');
  const liveAdvance = view?.advances.find((a) => ['draft', 'pending_approval', 'approved', 'paid'].includes(a.status));

  const actionsSection = view === null ? null : (
            <section className={`${cardClass} space-y-3`} aria-label="Actions">
              <h3 className="text-sm font-bold text-fg-strong">What happens next</h3>
              {panel === null ? (
                <div className="flex flex-wrap gap-2">
                  {view.status === 'draft' && view.can.create && view.createdByMe ? (
                    <>
                      {!view.qualified && view.can.overrideQualification ? <Field id={`${uid}-ov`} label="Why this vendor is not qualified (reported)"><input id={`${uid}-ov`} value={override} onChange={(e) => setOverride(e.target.value)} className={fieldClass} maxLength={500} autoComplete="off" /></Field> : null}
                      <button type="button" className={primaryClass} disabled={busy} onClick={() => void submit()}>Save and send for approval</button>
                    </>
                  ) : null}
                  {view.status === 'pending_approval' && view.inWorkflow ? <p role="status" className="text-sm text-fg-muted">Waiting in the Approvals inbox: an approval workflow covers this, so it is approved there.</p> : null}
                  {view.status === 'pending_approval' && view.can.approve && (!view.createdByMe || view.writerMayApprove) && !view.inWorkflow ? (
                    <>
                      <button type="button" className={primaryClass} disabled={busy} onClick={() => void act(approvePoAction(view.id).then((r) => (r.ok ? { ok: true as const } : r)), 'Approved. The order has its number.')}>Approve</button>
                      <button type="button" className={dangerClass} disabled={busy} onClick={() => setPanel('reject')}>Send back…</button>
                    </>
                  ) : null}
                  {view.status === 'pending_approval' && view.createdByMe && !view.writerMayApprove ? <p className="text-sm text-fg-muted">You wrote this order, so someone else must approve it.</p> : null}
                  {['sent', 'confirmed', 'partially_received'].includes(view.status) ? <Link href={`/admin/vendors/receipts/new?po=${view.id}`} className={primaryClass}>Receive goods…</Link> : null}
                  {view.status === 'approved' && view.can.release ? <button type="button" className={primaryClass} disabled={busy} onClick={() => void act(sendPoAction(view.id), 'Sent to the vendor.')}>Send to the vendor</button> : null}
                  {view.status === 'sent' && view.can.release ? <button type="button" className={buttonClass} onClick={() => setPanel('confirm')}>Record the vendor’s confirmation…</button> : null}
                  {released && view.can.amend && view.amendable ? <button type="button" className={buttonClass} onClick={() => { setPanel('amend'); setText(''); }}>Change this order…</button> : null}
                  {released && view.can.amend && !view.amendable ? <p className="max-w-md text-xs text-fg-muted">This order has {view.lineCount.toLocaleString('en-KE')} lines. Changing a released order of more than 500 lines is not done on screen yet: take it back to draft, change it there, and send it for approval again.</p> : null}
                  {(view.status === 'pending_approval' || view.status === 'approved') && view.can.cancel ? <button type="button" className={buttonClass} onClick={() => setPanel('reopen')}>Take back to draft…</button> : null}
                  {view.can.cancel && !['cancelled', 'closed', 'draft'].includes(view.status) ? <button type="button" className={dangerClass} onClick={() => setPanel('cancel')}>Cancel the order…</button> : null}
                  {view.can.cancel && ['confirmed', 'sent'].includes(view.status) ? <button type="button" className={buttonClass} onClick={() => setPanel('close')}>Close the order…</button> : null}
                  {view.status === 'draft' && view.can.cancel && view.number === null ? null : null}
                </div>
              ) : null}
              {panel !== null && panel !== 'amend' && panel !== 'advance' ? (
                <form className="space-y-2 rounded-lg border border-line p-3" aria-label={{ reject: 'Send the order back', reopen: 'Take the order back to draft', cancel: 'Cancel the order', close: 'Close the order', confirm: 'Record the confirmation' }[panel]} onSubmit={(e) => { e.preventDefault(); const calls = { reject: () => rejectPoAction(view.id, text), reopen: () => reopenPoAction(view.id, text), cancel: () => cancelPoAction(view.id, text), close: () => closePoAction(view.id, text), confirm: () => recordPoConfirmationAction(view.id, text) }; void act(calls[panel]().then((r) => (r.ok ? { ok: true as const } : r)), 'Done.'); }}>
                  <Field id={`${uid}-why`} label={panel === 'confirm' ? 'How the vendor confirmed (who, and how)' : 'Why'}><input id={`${uid}-why`} value={text} onChange={(e) => setText(e.target.value)} className={fieldClass} required maxLength={500} autoComplete="off" /></Field>
                  <div className="flex gap-2"><button type="submit" className={primaryClass} disabled={busy}>Confirm</button><button type="button" className={buttonClass} onClick={() => setPanel(null)}>Back</button></div>
                </form>
              ) : null}
              {panel === 'amend' ? (
                <form className="space-y-2 rounded-lg border border-line p-3" aria-label="Change the order" onSubmit={(e) => { e.preventDefault(); void act(amendPoAction(view.id, header(), lineData(), text).then((r) => (r.ok ? { ok: true as const } : r)), 'The change was recorded.'); }}>
                  <p className="text-sm text-fg">Edit the fields and lines above, then say why. A change to any price, or a rise beyond the tolerance, waits for someone else to approve it; otherwise it applies at once and the vendor is asked to confirm again.</p>
                  <Field id={`${uid}-am`} label="Why the order changes"><input id={`${uid}-am`} value={text} onChange={(e) => setText(e.target.value)} className={fieldClass} required maxLength={500} autoComplete="off" /></Field>
                  <div className="flex gap-2"><button type="submit" className={primaryClass} disabled={busy}>Record the change</button><button type="button" className={buttonClass} onClick={() => { setPanel(null); router.refresh(); }}>Back</button></div>
                </form>
              ) : null}
              {pendingAmendment === undefined ? null : (
                <div className="space-y-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3" role="group" aria-label="A change is waiting">
                  <p className="text-sm text-fg">A change is waiting for approval: {pendingAmendment.reason}</p>
                  {view.can.approve && !pendingAmendment.mine ? (
                    <div className="flex flex-wrap gap-2">
                      <button type="button" className={primaryClass} disabled={busy} onClick={() => void act(decideAmendmentAction(pendingAmendment.id, true, ''), 'The change is applied. The vendor was asked to confirm again.')}>Approve the change</button>
                      <button type="button" className={dangerClass} disabled={busy} onClick={() => { setText('Not agreed'); void act(decideAmendmentAction(pendingAmendment.id, false, 'Not agreed'), 'The change is refused.'); }}>Refuse the change</button>
                    </div>
                  ) : <p className="text-xs text-fg-muted">{pendingAmendment.mine ? 'You proposed it, so someone else must decide.' : ''}</p>}
                </div>
              )}
            </section>
          );

  return (
    <div className="w-full space-y-5">
      <PageHeader
        title={view?.number ?? (view === null ? 'New purchase order' : 'Draft order')}
        intro={<span className="flex flex-wrap items-center gap-2">{view === null ? 'Not saved yet' : view.vendor.label}<Chip tone={status.tone}>{status.label}</Chip>{view !== null && view.version > 1 ? <span>Version {view.version}</span> : null}</span>}
        actions={<><Link href="/admin/vendors/orders" className={buttonClass}>All orders</Link>{view?.number != null ? <a href={`/api/admin/vendors/order-xml/${view.id}`} className={buttonClass}>Download as UBL XML</a> : null}</>}
      />
      <Message notice={notice} />
      {view?.cancelReason == null ? null : <p role="status" className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-fg">Cancelled: {view.cancelReason}</p>}
      {view?.rfqNumber == null ? null : <p className="text-sm text-fg">Made from request {view.rfqNumber}.</p>}
      {view !== null && view.noRfq && !draft ? <p className="text-xs text-fg-muted">Not from a request for quotation. {view.form.noRfqReason}</p> : null}
      {view?.qualificationOverrideReason == null ? null : <p role="status" className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-fg">Ordered from a vendor not qualified in this category. Reason: {view.qualificationOverrideReason}</p>}
      {view !== null && view.status === 'draft' && !view.qualified ? <p role="note" className="text-xs text-amber-700 dark:text-amber-400">This vendor is not qualified in the category now. {view.can.overrideQualification ? 'You can send it with a reason.' : 'It cannot be sent for approval until it is.'}</p> : null}

      {viewing && view !== null ? (
        <>
          <PoSummary view={view} currency={currency?.id ?? ''} today={today} />
          {actionsSection}
          <section className={`${cardClass} space-y-3`} aria-label="Lines">
            <h3 className="text-sm font-bold text-fg-strong">What is ordered</h3>
            <PoLinesWorkspace id={view.id} editable={false} />
          </section>
        </>
      ) : (
        <>
      <form onSubmit={(e) => { e.preventDefault(); void save(); }} className={`${cardClass} space-y-3`} aria-label="Order details">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <ChoicePicker label="Vendor" source="vendors" createHref="/admin/vendors/new" createdKind="vendor" createLabel="Add a vendor" listHref="/admin/vendors/browse" listLabel="View all vendors" choice={vendor} onChoice={chooseVendor} disabled={!draft} required clearable={false} placeholder="Choose the vendor…" />
            <ChoicePicker label="Category" source="procurement-categories" choice={category} onChoice={setCategory} disabled={!draft} required clearable={false} placeholder="Choose the category…" />
            <ChoicePicker label="Currency" source="po-currencies" choice={currency} onChoice={setCurrency} disabled={!draft} required clearable={false} placeholder="Choose the currency…" />
            <Field id={`${uid}-od`} label="Order date"><input id={`${uid}-od`} type="date" value={f.orderDate} onChange={(e) => set('orderDate', e.target.value)} className={fieldClass} disabled={!draft} required /></Field>
            <Field id={`${uid}-ed`} label="Expected delivery"><input id={`${uid}-ed`} type="date" value={f.expectedDate} onChange={(e) => set('expectedDate', e.target.value)} className={fieldClass} disabled={!draft && !amending} /></Field>
            <Field id={`${uid}-pt`} label="Payment terms"><input id={`${uid}-pt`} value={f.paymentTerms} onChange={(e) => set('paymentTerms', e.target.value)} className={fieldClass} disabled={!draft && !amending} maxLength={500} autoComplete="off" /></Field>
            <Field id={`${uid}-dt`} label="Delivery terms"><input id={`${uid}-dt`} value={f.deliveryTerms} onChange={(e) => set('deliveryTerms', e.target.value)} className={fieldClass} disabled={!draft && !amending} maxLength={500} autoComplete="off" /></Field>
            <Field id={`${uid}-nv`} label="Notes for the vendor"><input id={`${uid}-nv`} value={f.notesToVendor} onChange={(e) => set('notesToVendor', e.target.value)} className={fieldClass} disabled={!draft && !amending} maxLength={3000} autoComplete="off" /></Field>
            {draft && view?.rfqId == null ? <div className="sm:col-span-2 xl:col-span-4"><Field id={`${uid}-nr`} label="Why this order is not from a request for quotation" hint={view?.rfqRequiredAbove == null ? undefined : `An order above ${view.rfqRequiredAbove} needs a request unless someone allowed to skip it sends it.`}><input id={`${uid}-nr`} value={f.noRfqReason} onChange={(e) => set('noRfqReason', e.target.value)} className={fieldClass} maxLength={500} autoComplete="off" /></Field></div> : null}
          </div>
          {(view === null || view.can.flag) ? <Check id={`${uid}-adv`} label="Requires an advance payment" hint="Only people allowed to flag it can change this. It is approved with the order." checked={f.requiresAdvancePayment} onChange={(v) => set('requiresAdvancePayment', v)} disabled={!draft && !amending} /> : <p className="text-sm text-fg">{f.requiresAdvancePayment ? 'An advance payment is required.' : 'No advance payment is required.'}</p>}
        </form>
      <section className={`${cardClass} space-y-3`} aria-label="Lines">
          <h3 className="text-sm font-bold text-fg-strong">What is ordered</h3>
          {view === null ? (
            <p className="rounded-xl border border-dashed border-line p-4 text-sm text-fg-muted">Save the details first. The lines are added next, and each is kept as it is written, so nothing is lost and a very long order is no trouble.</p>
          ) : amending ? (
            <>
              <PoEntry currency={currency?.id ?? ''} held={heldOf} onEntries={addEntries} onFreeLine={() => setRows((x) => [...x, newRow(defaultTax, defaultTax?.rate ?? '0')])} />
              <PoLines rows={rows} uid={uid} currency={currency?.id ?? ''} editable={editableLines} onPatch={patch} onItem={chooseItem} onRemove={(k) => setRows((x) => x.filter((y) => y.k !== k))} />
            </>
          ) : (
            <PoLinesWorkspace id={view.id} editable={draft} onTotal={(t) => setServerTotal(t)} />
          )}
          <p className="text-sm text-fg" aria-live="polite">Total: <span className="font-semibold">{view === null ? '0.00' : amending ? toMoney(totals.total) : Number(serverTotal ?? view.totals.total).toLocaleString('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} {currency?.id ?? ''}</span></p>
          {draft ? <div className="flex flex-wrap items-center gap-2"><button type="button" className={primaryClass} disabled={busy} onClick={() => void save()}>{busy ? 'Saving…' : view === null ? 'Save and add lines' : 'Save the details'}</button></div> : null}
        </section>
        {actionsSection}
        </>
      )}

      {view !== null && view.form.requiresAdvancePayment && released ? (
        <section className={`${cardClass} space-y-3`} aria-label="Advance payment">
          <h3 className="text-sm font-bold text-fg-strong">Advance payment</h3>
          {view.advances.length === 0 ? <p className="text-sm text-fg-muted">No advance payment document yet.</p> : (
            <ul className="divide-y divide-line text-sm">
              {view.advances.map((a) => {
                const s = ADVANCE_STATUS[a.status] ?? { label: a.status, tone: 'gray' as const };
                return (
                  <li key={a.id} className="space-y-1 py-2">
                    <div className="flex flex-wrap items-center justify-between gap-2"><span className="font-semibold text-fg-strong">{a.amount} {a.currency}{a.dueDate === null ? '' : ` · due ${a.dueDate}`}</span><Chip tone={s.tone}>{s.label}</Chip></div>
                    <p className="text-xs text-fg-muted">{a.reason}{a.decisionNote === null ? '' : ` — ${a.decisionNote}`}</p>
                    <div className="flex flex-wrap gap-2">
                      {a.status === 'draft' && view.can.advanceCreate && a.mine ? <button type="button" className={primaryClass} disabled={busy} onClick={() => void act(submitAdvanceAction(a.id), 'Sent for approval.')}>Send for approval</button> : null}
                      {a.status === 'pending_approval' && a.inWorkflow ? <p role="status" className="text-sm text-fg-muted">Waiting in the Approvals inbox: an approval workflow covers this, so it is approved there.</p> : null}
                      {a.status === 'pending_approval' && view.can.advanceApprove && !a.mine && !a.inWorkflow ? (
                        <>
                          <button type="button" className={primaryClass} disabled={busy} onClick={() => void act(approveAdvanceAction(a.id), 'The advance payment is approved.')}>Approve the advance</button>
                          <button type="button" className={buttonClass} disabled={busy} onClick={() => void act(rejectAdvanceAction(a.id, 'Sent back for changes'), 'Sent back.')}>Send back</button>
                        </>
                      ) : null}
                      {['draft', 'pending_approval', 'approved'].includes(a.status) && view.can.advanceCreate ? <button type="button" className={buttonClass} disabled={busy} onClick={() => void act(cancelAdvanceAction(a.id, 'Not needed'), 'Cancelled.')}>Cancel it</button> : null}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
          {liveAdvance === undefined && view.can.advanceCreate ? (
            <form className="grid grid-cols-1 gap-3 rounded-lg border border-line p-3 sm:grid-cols-3" aria-label="Ask for an advance payment" onSubmit={(e) => { e.preventDefault(); void act(createAdvanceAction(view.id, adv).then((r) => (r.ok ? { ok: true as const } : r)), 'The advance payment document was written.'); }}>
              <Field id={`${uid}-aa`} label="Advance amount"><input id={`${uid}-aa`} inputMode="decimal" value={adv.amount} onChange={(e) => setAdv((p) => ({ ...p, amount: e.target.value }))} className={fieldClass} required autoComplete="off" /></Field>
              <Field id={`${uid}-ad`} label="Due date (optional)"><input id={`${uid}-ad`} type="date" value={adv.dueDate} onChange={(e) => setAdv((p) => ({ ...p, dueDate: e.target.value }))} className={fieldClass} /></Field>
              <Field id={`${uid}-ar`} label="Why an advance"><input id={`${uid}-ar`} value={adv.reason} onChange={(e) => setAdv((p) => ({ ...p, reason: e.target.value }))} className={fieldClass} required maxLength={500} autoComplete="off" /></Field>
              <div className="sm:col-span-3"><button type="submit" className={primaryClass} disabled={busy}>Write the advance payment</button></div>
            </form>
          ) : null}
          <p className="text-xs text-fg-muted">The advance is paid by a payment voucher that names this document. No other way to pay an advance exists.</p>
        </section>
      ) : null}

      {view === null || view.versions.length <= 1 ? null : (
        <section className={cardClass} aria-label="Versions"><h3 className="text-sm font-bold text-fg-strong">Versions</h3><ul className="mt-1 text-sm">{view.versions.map((v) => <li key={v.version}>Version {v.version}: {v.reason ?? ''} <span className="text-xs text-fg-muted">({when(v.at)})</span></li>)}</ul></section>
      )}
      {view === null ? null : (
        <section aria-label="History" className={cardClass}>
          <h3 className="text-sm font-bold text-fg-strong">History</h3>
          <ol className="mt-2 space-y-2 text-xs">
            {view.events.map((e) => <li key={e.id} className="border-t border-line pt-2 first:border-0 first:pt-0"><p className="font-semibold text-fg-strong">{e.event.replace(/_/g, ' ')}</p><p className="text-fg-muted">{when(e.at)} · {e.actor}{e.reason === null ? '' : ` · ${e.reason}`}</p></li>)}
          </ol>
        </section>
      )}
    </div>
  );
}

/** The price for one of a unit, restated for one of another: a case of 12 costs twelve times what one piece does. */
const convertPrice = (price: string, fromPer: number, toPer: number): string | null => {
  const v = Number(price);
  if (!Number.isFinite(v) || !(fromPer > 0) || !(toPer > 0)) return null;
  return ((v * toPer) / fromPer).toFixed(2);
};

const money = (cents: number): string => toMoney(cents).replace(/\B(?=(\d{3})+(?!\d))/g, ',');

/** One line of the order: what, how many, at what price, the discount in whichever way the vendor gave it, the tax, and what the line comes to. */
const cellBase = 'min-w-0 xl:table-cell xl:px-2 xl:py-2 xl:align-top';
const headCell = 'xl:bg-surface-sunken xl:px-2 xl:py-2 xl:text-xs xl:font-bold xl:tracking-wider xl:text-fg-subtle xl:uppercase';
const small = 'text-xs font-semibold text-fg-subtle xl:sr-only';

/**
 * The lines of an order as a table a person reads like the order itself: item, quantity, unit, unit price, discount, tax and line total
 * (unit of measure in its own column). Under a wide screen each line is a card with the same names. Nothing here scrolls.
 */
function PoLines({ rows, uid, currency, editable, onPatch, onItem, onRemove }: { rows: Row[]; uid: string; currency: string; editable: boolean; onPatch: (k: string, p: Partial<Row>) => void; onItem: (row: Row, c: Choice | null) => void; onRemove: (k: string) => void }) {
  const removable = editable && rows.length > 1;
  return (
    <div className="rounded-xl border border-line bg-surface" data-testid="po-lines">
      <table className="block w-full xl:table xl:table-fixed" aria-label="Lines of the order">
        <thead className="hidden xl:table-header-group">
          <tr>
            <th scope="col" className={`${headCell} text-left`}>Item</th>
            <th scope="col" className={`${headCell} w-24 text-right`}>Quantity</th>
            <th scope="col" className={`${headCell} w-32 text-left`}>Unit</th>
            <th scope="col" className={`${headCell} w-28 text-right`}>Unit price</th>
            <th scope="col" className={`${headCell} w-36 text-left`}>Discount</th>
            <th scope="col" className={`${headCell} w-40 text-left`}>Tax</th>
            <th scope="col" className={`${headCell} w-28 text-right`}>Line total</th>
            <th scope="col" className={`${headCell} w-12`}><span className="sr-only">Remove</span></th>
          </tr>
        </thead>
        <tbody className="block xl:table-row-group">
          {rows.map((l, i) => (
            <PoLine key={l.k} row={l} index={i} uid={uid} currency={currency} editable={editable} removable={removable} onPatch={(p) => onPatch(l.k, p)} onItem={(c) => onItem(l, c)} onRemove={() => onRemove(l.k)} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function PoLine({ row: l, index: i, uid, currency, editable, removable, onPatch, onItem, onRemove }: { row: Row; index: number; uid: string; currency: string; editable: boolean; removable: boolean; onPatch: (p: Partial<Row>) => void; onItem: (c: Choice | null) => void; onRemove: () => void }) {
  const id = (suffix: string) => `${uid}-l${String(i)}${suffix}`;
  const line = lineOf(l);
  const gross = grossCents(line);
  const off = discountCents(line);
  const amounts = lineAmounts(line);
  const unitWord = currency === '' ? 'Amount' : currency;
  // A different unit of a stock item changes what one costs: the price follows the sizes of the two units.
  const changeUnit = (c: Choice | null) => {
    if (c === null) return;
    if (l.productId === '') {
      onPatch({ unit: c.id });
      return;
    }
    const per = Number(c.meta?.perBase ?? '1');
    const price = l.unitPrice.trim() === '' ? null : convertPrice(l.unitPrice, Number(l.unitPer), per);
    onPatch({ unit: c.id, unitPer: String(per), ...(price === null ? {} : { unitPrice: price }) });
  };
  const switchMode = (mode: 'percent' | 'amount') => {
    if (mode === l.mode) return;
    // The figure is carried across, so choosing the other way never loses what was typed.
    let carried = '';
    if (l.discount.trim() !== '' && off > 0) carried = mode === 'amount' ? toMoney(off) : String(percentFromAmount(gross, off));
    onPatch({ mode, discount: carried });
  };
  const num = `${fieldClass} h-11 text-right font-mono tabular-nums`;
  return (
    <tr className="grid grid-cols-2 items-start gap-x-3 gap-y-2 border-b border-line p-3 last:border-b-0 xl:table-row xl:p-0" data-testid="po-line">
      <td className={`${cellBase} col-span-2`}>
        <span className="mb-1 block text-xs font-semibold text-fg-subtle xl:hidden">Line {i + 1}</span>
        {l.productId === '' ? null : <p className="mb-1 text-xs font-semibold text-fg-muted">Stock item: {l.productLabel ?? l.description}</p>}
        <label htmlFor={id('d')} className="sr-only">Description of line {i + 1}</label>
        <input id={id('d')} value={l.description} onChange={(e) => onPatch({ description: e.target.value })} className={`${fieldClass} h-11`} maxLength={400} autoComplete="off" placeholder={l.productId === '' ? 'What is being ordered' : ''} disabled={!editable} />
        {l.productId === '' && editable ? (
          <div className="mt-1.5">
            <ChoicePicker label="Link to a stock item" hideLabel source="po-products" choice={null} onChoice={onItem} placeholder="Link to a stock item (optional)" />
          </div>
        ) : null}
      </td>
      <td className={cellBase}>
        <label className="flex flex-col gap-1">
          <span className={small}>Quantity</span>
          <input id={id('q')} inputMode="decimal" value={l.quantity} onChange={(e) => onPatch({ quantity: e.target.value })} className={num} aria-label={`Quantity of line ${i + 1}`} disabled={!editable} onFocus={(e) => e.currentTarget.select()} />
        </label>
      </td>
      <td className={cellBase}>
        <div className="flex flex-col gap-1">
          <span className={small}>Unit</span>
          <ChoicePicker label={`Unit of line ${i + 1}`} hideLabel source={l.productId === '' ? 'po-units' : 'po-item-units'} {...(l.productId === '' ? {} : { filters: { product: l.productId } })} choice={l.unit === '' ? null : { id: l.unit, label: l.unit }} onChoice={changeUnit} placeholder="Unit" disabled={!editable} required clearable={false} />
        </div>
      </td>
      <td className={cellBase}>
        <label className="flex flex-col gap-1">
          <span className={small}>Unit price</span>
          <input id={id('p')} inputMode="decimal" value={l.unitPrice} onChange={(e) => onPatch({ unitPrice: e.target.value })} className={num} aria-label={`Unit price of line ${i + 1}, before discount and tax`} disabled={!editable} onFocus={(e) => e.currentTarget.select()} />
        </label>
      </td>
      <td className={cellBase}>
        <div className="flex flex-col gap-1">
          <span className={small}>Discount</span>
          <div className="flex items-center gap-1.5">
            <input id={id('x')} inputMode="decimal" value={l.discount} onChange={(e) => onPatch({ discount: e.target.value })} className={`${num} min-w-0 flex-1`} placeholder={l.mode === 'percent' ? '0' : '0.00'} aria-label={`Discount on line ${i + 1}`} disabled={!editable} />
            <SegmentedChoice label="How the discount is given" hideLabel value={l.mode} onChange={switchMode} disabled={!editable} options={[{ value: 'percent', label: '%' }, { value: 'amount', label: unitWord }]} />
          </div>
        </div>
      </td>
      <td className={`${cellBase} col-span-2 xl:col-span-1`}>
        <div className="flex flex-col gap-1">
          <span className={small}>Tax</span>
          <ChoicePicker label={`Tax of line ${i + 1}`} hideLabel source="po-taxes" createHref="/admin/taxes/new" createLabel="Add a tax" choice={l.taxLabel === '' ? null : { id: (l.taxCategoryId ?? '') === '' ? 'as-first-written' : (l.taxCategoryId ?? ''), label: l.taxLabel }} onChoice={(c) => onPatch({ taxCategoryId: c?.id ?? '', taxLabel: c?.label ?? '', taxPercent: c?.meta?.rate ?? '0' })} placeholder="Tax" disabled={!editable} required clearable={false} />
        </div>
      </td>
      <td className={cellBase}>
        <div className="flex flex-col gap-1" aria-live="polite">
          <span className={small}>Line total</span>
          <p className="flex h-11 flex-col items-end justify-center font-mono font-bold tabular-nums text-fg-strong">
            <span>{money(amounts.total)}</span>
            {off > 0 ? <span className="text-xs font-normal text-fg-muted">less {money(off)}</span> : null}
          </p>
        </div>
      </td>
      <td className={`${cellBase} flex items-end justify-end xl:table-cell xl:text-right`}>
        {removable ? (
          <button type="button" className="inline-flex size-11 cursor-pointer items-center justify-center rounded-lg text-fg-muted hover:bg-hover hover:text-red-700" onClick={onRemove} aria-label={`Remove line ${String(i + 1)}`} title="Remove this line">
            <Trash2 className="size-4" aria-hidden />
          </button>
        ) : null}
      </td>
    </tr>
  );
}

const dayWords = (iso: string): string => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-KE', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

/** The facts of an order as a document: who, what kind, when, on what terms, and how far it has got. A fact that was not given is left out. */
function PoSummary({ view, currency, today }: { view: View; currency: string; today: string }) {
  const steps = poSteps(view.status);
  const { ordered, received: got, invoiced: billed } = view.progress;
  const gotShare = receivedShare(ordered, 0, got);
  const billedShare = receivedShare(ordered, 0, billed);
  const late = isLate(view.status, view.form.expectedDate === '' ? null : view.form.expectedDate, today);
  const facts: [string, string | null, string | null][] = [
    ['Vendor', view.vendor.label, view.vendorNumber],
    ['Kind of purchase', view.category.label, null],
    ['Order date', dayWords(view.form.orderDate), null],
    ['Expected delivery', view.form.expectedDate === '' ? null : dayWords(view.form.expectedDate), late ? 'Late' : null],
    ['Payment terms', view.form.paymentTerms === '' ? null : view.form.paymentTerms, null],
    ['Delivery terms', view.form.deliveryTerms === '' ? null : view.form.deliveryTerms, null],
    ['Request for quotation', view.rfqNumber, null],
    ['Advance payment', view.form.requiresAdvancePayment ? 'Required before the goods are delivered' : null, null],
  ];
  const Progress = ({ label, percent }: { label: string; percent: number | null }) =>
    percent === null ? null : (
      <div>
        <div className="flex items-baseline justify-between text-xs"><span className="font-semibold text-fg-muted">{label}</span><span className="tabular-nums text-fg-strong">{percent}%</span></div>
        <div className="mt-1 h-2 overflow-hidden rounded-full bg-surface-sunken" aria-hidden><div className={`h-full rounded-full ${percent >= 100 ? 'bg-emerald-500' : 'bg-sky-500'}`} style={{ width: `${String(percent)}%` }} /></div>
      </div>
    );
  return (
    <section className={`${cardClass} space-y-5`} aria-label="Order summary" data-testid="po-summary">
      {steps === null ? null : (
        <ol className="grid grid-cols-7 gap-1" aria-label="Where the order stands">
          {steps.map((st) => (
            <li key={st.label} aria-current={st.state === 'current' ? 'step' : undefined} className="min-w-0 text-center">
              <span className={`mx-auto flex size-7 items-center justify-center rounded-full border text-xs font-bold ${st.state === 'done' ? 'border-emerald-600 bg-emerald-600 text-white' : st.state === 'current' ? 'border-indigo-600 bg-indigo-600 text-white' : 'border-line-strong text-fg-subtle'}`}>
                {st.state === 'done' ? <TickIcon className="size-4" aria-hidden /> : steps.indexOf(st) + 1}
              </span>
              <span className={`mt-1 block truncate text-[11px] ${st.state === 'next' ? 'text-fg-subtle' : 'font-semibold text-fg-strong'}`}>{st.label}</span>
              <span className="sr-only">{st.state === 'done' ? ', done' : st.state === 'current' ? ', now' : ', not yet'}</span>
            </li>
          ))}
        </ol>
      )}
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_20rem]">
        <dl className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2 xl:grid-cols-3">
          {facts.filter(([, v]) => v !== null).map(([k, v, note]) => (
            <div key={k} className="min-w-0">
              <dt className="text-xs font-semibold text-fg-muted">{k}</dt>
              <dd className="font-medium break-words text-fg-strong">{v}{note === null ? null : <span className={`ml-2 text-xs ${note === 'Late' ? 'font-bold text-red-700' : 'text-fg-muted'}`}>{note}</span>}</dd>
            </div>
          ))}
          {view.form.notesToVendor === '' ? null : <div className="sm:col-span-2 xl:col-span-3"><dt className="text-xs font-semibold text-fg-muted">Notes for the vendor</dt><dd className="whitespace-pre-line text-fg">{view.form.notesToVendor}</dd></div>}
          {view.form.internalNotes === '' ? null : <div className="sm:col-span-2 xl:col-span-3"><dt className="text-xs font-semibold text-fg-muted">Internal notes</dt><dd className="whitespace-pre-line text-fg">{view.form.internalNotes}</dd></div>}
        </dl>
        <div className="space-y-3 rounded-xl border border-line bg-surface p-4">
          <dl className="space-y-1 text-sm">
            <div className="flex justify-between gap-3"><dt className="text-fg-muted">Before tax</dt><dd className="font-mono tabular-nums">{money(Math.round(Number(view.totals.subtotal) * 100))}</dd></div>
            <div className="flex justify-between gap-3"><dt className="text-fg-muted">Tax</dt><dd className="font-mono tabular-nums">{money(Math.round(Number(view.totals.tax) * 100))}</dd></div>
            <div className="flex items-baseline justify-between gap-3 border-t border-line pt-2"><dt className="font-bold text-fg-strong">Total {currency}</dt><dd className="font-mono text-xl font-bold tabular-nums text-fg-strong" data-testid="po-total">{money(Math.round(Number(view.totals.total) * 100))}</dd></div>
          </dl>
          <Progress label="Received" percent={gotShare} />
          <Progress label="Invoiced" percent={billedShare} />
          <p className="text-xs text-fg-muted">{view.createdByMe ? 'You wrote this order.' : ''}{view.version > 1 ? ` Version ${String(view.version)}.` : ''}</p>
        </div>
      </div>
    </section>
  );
}

/** The lines of an order that is no longer a draft, with what has come in and what has been invoiced against each. */
function PoReadLines({ rows, view, currency }: { rows: Row[]; view: View; currency: string }) {
  const head = 'xl:bg-surface-sunken xl:px-3 xl:py-2.5 xl:text-xs xl:font-bold xl:tracking-wider xl:text-fg-subtle xl:uppercase';
  const cell = 'min-w-0 xl:table-cell xl:px-3 xl:py-3 xl:align-top';
  const label = 'text-xs font-semibold text-fg-subtle xl:sr-only';
  return (
    <section className={`${cardClass} space-y-3`} aria-label="Lines">
      <h3 className="text-sm font-bold text-fg-strong">What is ordered · {rows.length} {rows.length === 1 ? 'line' : 'lines'}</h3>
      <div className="rounded-xl border border-line bg-surface" data-testid="po-lines">
        <table className="block w-full xl:table xl:table-fixed" aria-label="Lines of the order">
          <thead className="hidden xl:table-header-group">
            <tr>
              <th scope="col" className={`${head} text-left`}>Item</th>
              <th scope="col" className={`${head} w-24 text-right`}>Quantity</th>
              <th scope="col" className={`${head} w-24 text-left`}>Unit</th>
              <th scope="col" className={`${head} w-28 text-right`}>Unit price</th>
              <th scope="col" className={`${head} w-32 text-right`}>Line total</th>
              <th scope="col" className={`${head} w-24 text-right`}>Received</th>
              <th scope="col" className={`${head} w-24 text-right`}>Invoiced</th>
            </tr>
          </thead>
          <tbody className="block xl:table-row-group">
            {rows.map((r, i) => {
              const l = view.lines[i];
              const amounts = lineAmounts(lineOf(r));
              const off = discountCents(lineOf(r));
              const notes = [r.productId === '' ? null : 'Stock item', off > 0 ? `${money(off)} off` : null, r.taxLabel === '' ? null : r.taxLabel, r.specification.trim() === '' ? null : r.specification.trim()].filter((x): x is string => x !== null);
              const got = Number(l?.received ?? 0);
              const billed = Number(l?.invoiced ?? 0);
              return (
                <tr key={r.k} className="grid grid-cols-2 gap-x-3 gap-y-2 border-b border-line p-3 last:border-b-0 xl:table-row xl:p-0" data-testid="po-line">
                  <td className={`${cell} col-span-2`}>
                    <p className="font-semibold break-words text-fg-strong">{r.description}</p>
                    {notes.length === 0 ? null : <p className="text-xs text-fg-muted">{notes.join(' · ')}</p>}
                  </td>
                  <td className={`${cell} xl:text-right`}><span className={`${label} block`}>Quantity</span><span className="font-mono tabular-nums">{Number(r.quantity)}</span></td>
                  <td className={cell}><span className={`${label} block`}>Unit</span>{r.unit}</td>
                  <td className={`${cell} xl:text-right`}><span className={`${label} block`}>Unit price</span><span className="font-mono tabular-nums">{r.unitPrice === '' ? '' : money(Math.round(Number(r.unitPrice) * 100))}</span></td>
                  <td className={`${cell} xl:text-right`}><span className={`${label} block`}>Line total {currency}</span><span className="font-mono font-bold tabular-nums text-fg-strong">{money(amounts.total)}</span></td>
                  <td className={`${cell} xl:text-right`}><span className={`${label} block`}>Received</span><span className={`font-mono tabular-nums ${got >= Number(r.quantity) ? 'font-semibold text-emerald-700' : ''}`}>{got}</span></td>
                  <td className={`${cell} xl:text-right`}><span className={`${label} block`}>Invoiced</span><span className={`font-mono tabular-nums ${billed >= Number(r.quantity) ? 'font-semibold text-emerald-700' : ''}`}>{billed}</span></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
