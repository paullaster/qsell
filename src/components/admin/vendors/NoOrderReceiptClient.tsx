'use client';

import { UnitReadout } from '@/components/ui/UnitReadout';
import Link from 'next/link';
import { useId, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import type { Choice } from '@/lib/payment-options';
import { attempt, buttonClass, cardClass, Field, Message, PageHeader, fieldClass, primaryClass, type Notice } from '@/components/ui/screen-kit';
import { receiveWithoutOrderAction } from '@/server/domains/vendors/rgn-actions';

interface Row {
  key: number;
  item: Choice | null;
  quantity: string;
  unitPrice: string;
}

/** Goods that arrived with no order, where the company allows it. An order is made from what is listed and a note is written against it. */
export function NoOrderReceiptClient({ today }: { today: string }) {
  const uid = useId();
  const router = useRouter();
  const [vendor, setVendor] = useState<Choice | null>(null);
  const [category, setCategory] = useState<Choice | null>(null);
  const [note, setNote] = useState('');
  const [date, setDate] = useState(today);
  const [rows, setRows] = useState<Row[]>([{ key: 0, item: null, quantity: '', unitPrice: '' }]);
  const [next, setNext] = useState(1);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const patch = (key: number, p: Partial<Row>) => setRows((all) => all.map((r) => (r.key === key ? { ...r, ...p } : r)));
  const filled = rows.filter((r) => r.item !== null);
  const worth = filled.reduce((sum, r) => sum + (Number.isFinite(Number(r.quantity)) ? Number(r.quantity) : 0) * (Number.isFinite(Number(r.unitPrice)) ? Number(r.unitPrice) : 0), 0);
  const submit = async () => {
    setBusy(true);
    setNotice(null);
    const res = await attempt(receiveWithoutOrderAction({ vendorId: vendor?.id ?? '', categoryId: category?.id ?? '', header: { receivedDate: date, deliveryNoteNo: note, vehicle: '', notes: '' }, items: filled.map((r) => ({ productId: r.item?.id ?? '', quantity: r.quantity, unitPrice: r.unitPrice })) }));
    setBusy(false);
    if (!res.ok) setNotice({ kind: 'error', text: res.error });
    else router.push(`/admin/vendors/receipts/${res.data.id}`);
  };
  return (
    <div className="max-w-4xl space-y-5">
      <PageHeader title="Goods with no order" intro="List what arrived and what each costs. An order is made for it and marked as made at the dock; the note is then written for you to check and post." actions={<Link href="/admin/vendors/receipts/new" className={buttonClass}>Back to the orders</Link>} />
      <form className={`${cardClass} space-y-4`} aria-label="Goods that arrived with no order" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <Message notice={notice} />
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <ChoicePicker label="Vendor" source="vendors" choice={vendor} onChoice={setVendor} placeholder="Who delivered" required />
          <ChoicePicker label="Category of the order" source="procurement-categories" choice={category} onChoice={setCategory} placeholder="Choose the category…" required clearable={false} />
          <Field id={`${uid}-dn`} label="Vendor’s delivery note number" hint="The number printed on the paper the driver brought."><input id={`${uid}-dn`} value={note} onChange={(e) => setNote(e.target.value)} className={fieldClass} required maxLength={60} autoComplete="off" /></Field>
          <Field id={`${uid}-dt`} label="Date received"><input id={`${uid}-dt`} type="date" value={date} onChange={(e) => setDate(e.target.value)} className={fieldClass} required /></Field>
        </div>
        <div className="space-y-3">
          <h2 className="text-sm font-bold text-fg-strong">What arrived</h2>
          {rows.map((r, i) => (
            <fieldset key={r.key} className="grid grid-cols-2 gap-3 rounded-lg border border-line p-3 sm:grid-cols-5">
              <legend className="px-1 text-sm font-semibold text-fg-strong">{i + 1}</legend>
              <div className="col-span-2"><ChoicePicker label="Item" source="receiving-products" choice={r.item} onChoice={(c) => patch(r.key, { item: c })} placeholder="Name, SKU or stock code" /></div>
              <Field id={`${uid}-q${String(r.key)}`} label="Quantity"><input id={`${uid}-q${String(r.key)}`} inputMode="decimal" value={r.quantity} onChange={(e) => patch(r.key, { quantity: e.target.value })} className={fieldClass} /></Field>
              <UnitReadout id={`${uid}-u${String(r.key)}`} choice={r.item} />
              <Field id={`${uid}-p${String(r.key)}`} label="Cost each"><input id={`${uid}-p${String(r.key)}`} inputMode="decimal" value={r.unitPrice} onChange={(e) => patch(r.key, { unitPrice: e.target.value })} className={fieldClass} /></Field>
              {rows.length > 1 ? <div className="col-span-2 sm:col-span-5"><button type="button" className={buttonClass} onClick={() => setRows((all) => all.filter((x) => x.key !== r.key))}>Remove line {i + 1}</button></div> : null}
            </fieldset>
          ))}
          <button type="button" className={buttonClass} onClick={() => { setRows((all) => [...all, { key: next, item: null, quantity: '', unitPrice: '' }]); setNext((n) => n + 1); }}>Add another item</button>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <button type="submit" className={primaryClass} disabled={busy || vendor === null || category === null || filled.length === 0}>Write the note</button>
          {worth > 0 ? <span className="text-sm text-fg-muted" aria-live="polite">Worth {worth.toFixed(2)}</span> : null}
        </div>
      </form>
    </div>
  );
}
