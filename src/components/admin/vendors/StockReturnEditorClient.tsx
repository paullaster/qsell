'use client';

import { LiveRegion } from '@/components/feedback/LiveRegion';
import { UnitReadout } from '@/components/ui/UnitReadout';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { use, useId, useState } from 'react';
import { saveStockReturnAction, type stockReturnFormAction } from '@/server/domains/vendors/purchase-return-actions';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import type { Choice } from '@/lib/payment-options';
import { stockReturnLinesProblem } from '@/lib/purchase-return';
import { Field, LoadFailed, Message, PageHeader, attempt, buttonClass, cardClass, fieldClass, primaryClass, type Notice } from '@/components/ui/screen-kit';

type View = Extract<Awaited<ReturnType<typeof stockReturnFormAction>>, { ok: true }>['data'];
interface Line { key: number; product: Choice | null; quantity: string; unitCost: string; lotCode: string }

export function StockReturnEditorClient({ viewPromise }: { viewPromise: ReturnType<typeof stockReturnFormAction> }) {
  const res = use(viewPromise);
  return res.ok ? <Editor view={res.data} /> : <LoadFailed error={res.error} />;
}

function Editor({ view }: { view: View }) {
  const uid = useId();
  const router = useRouter();
  const [vendor, setVendor] = useState<Choice | null>(null);
  const [date, setDate] = useState(view.today);
  const [reason, setReason] = useState<Choice | null>(null);
  const [vendorReference, setVendorReference] = useState('');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<Line[]>([{ key: 1, product: null, quantity: '', unitCost: '', lotCode: '' }]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const set = (key: number, patch: Partial<Line>) => setLines((all) => all.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const asked = lines.map((l) => ({ productId: l.product?.id ?? '', quantity: l.quantity, unitCost: l.unitCost, lotCode: l.lotCode }));
  const problem = stockReturnLinesProblem(asked);
  const save = async () => {
    setBusy(true);
    setNotice(null);
    const res = await attempt(saveStockReturnAction(null, { vendorId: vendor?.id ?? '', returnDate: date, reason: reason?.id ?? '', vendorReference, notes }, asked));
    setBusy(false);
    if (!res.ok) setNotice({ kind: 'error', text: res.error });
    else router.push(`/admin/vendors/returns/store/${res.data.id}`);
  };
  return (
    <div className="w-full space-y-5">
      <PageHeader title="Send stock back" intro="For stock that did not come in on a received goods note here: opening stock, stock found at a count, or goods taken in before the system. Another person posts the return, which takes the stock out." actions={<Link href="/admin/vendors/returns" className={buttonClass}>Back to the returns</Link>} />
      <Message notice={notice} />
      <form className={`${cardClass} space-y-4`} aria-label="Return of stock" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <ChoicePicker label="Vendor" source="vendors" choice={vendor} onChoice={setVendor} placeholder="Search a vendor" />
          <Field id={`${uid}-d`} label="Date they go back"><input id={`${uid}-d`} type="date" value={date} max={view.today} onChange={(e) => setDate(e.target.value)} className={fieldClass} /></Field>
          <ChoicePicker label="Why" source="purchase-return-reasons" choice={reason} onChoice={setReason} placeholder="Choose a reason" />
          <Field id={`${uid}-r`} label="The vendor’s reference (optional)"><input id={`${uid}-r`} value={vendorReference} maxLength={80} onChange={(e) => setVendorReference(e.target.value)} className={fieldClass} autoComplete="off" /></Field>
          <Field id={`${uid}-n`} label="Notes (optional)"><input id={`${uid}-n`} value={notes} maxLength={500} onChange={(e) => setNotes(e.target.value)} className={fieldClass} autoComplete="off" /></Field>
        </div>
        <fieldset className="space-y-2">
          <legend className="text-xs font-semibold text-fg">What goes back</legend>
          <ul className="space-y-2">
            {lines.map((l, i) => (
              <li key={l.key} className="grid grid-cols-1 items-end gap-2 rounded-lg border border-line p-2 sm:grid-cols-[minmax(0,1fr)_7rem_5rem_7rem_9rem_auto]">
                <ChoicePicker label={`Product ${String(i + 1)}`} source="stock-products" choice={l.product} onChoice={(c) => set(l.key, { product: c })} placeholder="Search a product by name or SKU" />
                <Field id={`${uid}-q-${String(l.key)}`} label={`Quantity ${String(i + 1)}`}><input id={`${uid}-q-${String(l.key)}`} inputMode="decimal" value={l.quantity} onChange={(e) => set(l.key, { quantity: e.target.value })} className={fieldClass} autoComplete="off" /></Field>
                <UnitReadout id={`${uid}-u-${String(l.key)}`} label={`Unit ${String(i + 1)}`} choice={l.product} />
                <Field id={`${uid}-c-${String(l.key)}`} label={`Cost each ${String(i + 1)}`}><input id={`${uid}-c-${String(l.key)}`} inputMode="decimal" value={l.unitCost} onChange={(e) => set(l.key, { unitCost: e.target.value })} className={fieldClass} autoComplete="off" /></Field>
                <Field id={`${uid}-b-${String(l.key)}`} label={`Batch ${String(i + 1)} (if followed by batch)`}><input id={`${uid}-b-${String(l.key)}`} value={l.lotCode} maxLength={60} onChange={(e) => set(l.key, { lotCode: e.target.value })} className={fieldClass} autoComplete="off" placeholder="Any" /></Field>
                <button type="button" className={buttonClass} disabled={lines.length === 1} onClick={() => setLines((all) => all.filter((x) => x.key !== l.key))} aria-label={`Remove product ${String(i + 1)}`}>Remove</button>
              </li>
            ))}
          </ul>
          <button type="button" className={buttonClass} onClick={() => setLines((all) => [...all, { key: Math.max(...all.map((x) => x.key)) + 1, product: null, quantity: '', unitCost: '', lotCode: '' }])}>Add a product</button>
        </fieldset>
        <p className="text-xs text-fg-muted">The cost each is what the stock cost you; it is the value shown on the purchases report. The vendor’s credit note settles the money: record it under Credit memos from vendors.</p>
        {problem !== null && lines.some((l) => l.product !== null) ? <LiveRegion as="p" className="text-xs text-amber-700" kind="status">{problem}</LiveRegion> : null}
        <button type="submit" className={primaryClass} disabled={busy || problem !== null || vendor === null || reason === null}>Save the return</button>
      </form>
    </div>
  );
}
