'use client';

import { LiveRegion } from '@/components/feedback/LiveRegion';
import Link from 'next/link';
import { use, useId, useState } from 'react';
import { useRouter } from 'next/navigation';
import { cancelShipmentAction, confirmOrderAction, declareShipmentAction, type vendorOrderAction } from '@/server/domains/vendors/po-portal-actions';
import { ADVANCE_STATUS, PO_STATUS } from '@/lib/purchase-order';
import { Chip, Field, LoadFailed, Message, PageHeader, attempt, buttonClass, cardClass, fieldClass, primaryClass, type Notice } from '@/components/ui/screen-kit';
import { DocumentLines } from '@/components/ui/DocumentLines';
import { DataList, type Column } from '@/components/ui/data-list/DataList';

type View = Extract<Awaited<ReturnType<typeof vendorOrderAction>>, { ok: true }>['data'];

export function OrderDetailClient({ viewPromise }: { viewPromise: ReturnType<typeof vendorOrderAction> }) {
  const res = use(viewPromise);
  return res.ok ? <Detail view={res.data} /> : <LoadFailed error={res.error} />;
}

function Detail({ view }: { view: View }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const s = PO_STATUS[view.status] ?? { label: view.status, tone: 'gray' as const };
  const latest = view.versions[0];
  const confirm = async () => {
    setBusy(true);
    setNotice(null);
    const res = await attempt(confirmOrderAction(view.id));
    setBusy(false);
    if (!res.ok) {
      setNotice({ kind: 'error', text: res.error });
      return;
    }
    setNotice({ kind: 'ok', text: 'Thank you. The order is confirmed.' });
    router.refresh();
  };
  return (
    <div className="w-full space-y-5">
      <PageHeader title={`Order ${view.number ?? ''}`} intro={<span className="flex flex-wrap items-center gap-2"><Chip tone={s.tone}>{s.label}</Chip>{view.version > 1 ? <span>Version {view.version}</span> : null}</span>} actions={<><Link href="/vendor/orders" className={buttonClass}>All orders</Link><a href={`/api/vendor/order-xml/${view.id}`} className={buttonClass}>Download as UBL XML</a></>} />
      <Message notice={notice} />
      {view.cancelReason === null ? null : <LiveRegion as="p" kind="status" className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-fg">This order was cancelled: {view.cancelReason}</LiveRegion>}
      {view.status === 'sent' ? (
        <section className={`${cardClass} space-y-2`} aria-label="Confirm">
          <p className="text-sm text-fg">{view.version > 1 ? 'This order was changed. Read what changed below, then confirm again.' : 'Read the order, then confirm that you accept it.'}</p>
          {view.canConfirm ? <button type="button" className={primaryClass} disabled={busy} onClick={() => void confirm()}>{view.version > 1 ? 'Confirm the changed order' : 'Confirm this order'}</button> : <p className="text-xs text-fg-muted">Only the owner or the sales person can confirm.</p>}
        </section>
      ) : null}
      {view.status === 'sent' || view.status === 'cancelled' || view.status === 'closed' ? null : <p><Link href="/vendor/invoices/new" className={primaryClass}>Invoice this order</Link></p>}
      {view.version > 1 && latest !== undefined && latest.changes.length > 0 ? <section className={cardClass} aria-label="What changed"><h2 className="text-sm font-bold text-fg-strong">What changed in version {latest.version}</h2>{latest.reason === null ? null : <p className="text-xs text-fg-muted">Reason: {latest.reason}</p>}<ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-fg">{latest.changes.map((c) => <li key={c}>{c}</li>)}</ul></section> : null}
      <section className={`${cardClass} space-y-3`} aria-label="The order">
        <dl className="grid grid-cols-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-2 xl:grid-cols-4">
          {[['Order date', view.orderDate], ['Expected delivery', view.expectedDate], ['Payment terms', view.paymentTerms], ['Delivery terms', view.deliveryTerms]].filter((f): f is [string, string] => f[1] !== null && f[1] !== '').map(([k, v]) => (
            <div key={k}><dt className="text-xs text-fg-muted">{k}</dt><dd className="font-medium text-fg-strong">{v}</dd></div>
          ))}
        </dl>
        {view.notes === null ? null : <p className="whitespace-pre-line text-sm text-fg">{view.notes}</p>}
        <DocumentLines
          label="Lines"
          money={(n) => n.toFixed(2)}
          extraColumns={['Received', 'Invoiced']}
          lines={view.lines.map((l) => ({ name: l.description, quantity: l.quantity, unit: l.unit, unitPrice: Number(l.unitPrice), total: Number(l.lineTotal), taxRate: Number(l.taxRate), note: [l.discountPercent === '0.00' ? '' : `less ${l.discountPercent}%`, l.expectedDate === null ? '' : `by ${l.expectedDate}`].filter((part) => part !== '').join(' · '), extras: [l.received, l.invoiced] }))}
        />
        <p className="text-sm text-fg">Total: <span className="font-semibold">{view.total} {view.currency}</span> <span className="text-xs text-fg-muted">({view.subtotal} plus {view.taxTotal} tax)</span></p>
      </section>
      {view.canShip ? <Shipment view={view} /> : null}
      {view.deliveries.length === 0 ? null : (
        <section className={cardClass} aria-label="Deliveries">
          <h2 className="text-sm font-bold text-fg-strong">What we received</h2>
          <ul className="mt-2 space-y-3 text-sm">
            {view.deliveries.map((d) => (
              <li key={d.number ?? d.deliveryNoteNo}>
                <p className="font-semibold text-fg-strong">{d.number} · your delivery note {d.deliveryNoteNo} · {d.receivedDate}{d.status === 'reversed' ? ' (reversed)' : ''}</p>
                <DocumentLines label={`Goods received on ${d.number ?? d.deliveryNoteNo}`} numbered={false} money={(n) => n.toFixed(2)} extraColumns={['Refused']} lines={d.lines.map((l) => ({ name: l.description, quantity: l.accepted, unit: l.unit, note: Number(l.rejected) > 0 && l.rejectReason !== null ? l.rejectReason.replace(/_/g, ' ') : '', extras: [Number(l.rejected) > 0 ? l.rejected : ''] }))} />
              </li>
            ))}
          </ul>
        </section>
      )}
      {view.requiresAdvancePayment ? (
        <section className={cardClass} aria-label="Advance payment">
          <h2 className="text-sm font-bold text-fg-strong">Advance payment</h2>
          {view.advance === null ? <p className="mt-1 text-sm text-fg-muted">This order needs an advance payment. It has not been approved yet.</p> : <DataList label="Advance payment" rows={[view.advance]} rowKey={(a) => a.number ?? 'advance'} columns={advanceColumns(view.currency)} empty={null} />}
        </section>
      ) : null}
    </div>
  );
}

/** The vendor says what is on its way, so the buyer's receiving clerk can start from it. It is a notice, not a delivery. */
function Shipment({ view }: { view: View }) {
  const uid = useId();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');
  const [expected, setExpected] = useState('');
  const [vehicle, setVehicle] = useState('');
  const [qty, setQty] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const send = async () => {
    setBusy(true);
    setNotice(null);
    const res = await attempt(declareShipmentAction(view.id, { deliveryNoteNo: note, expectedOn: expected, vehicle, lines: view.shippable.map((l) => ({ poLineId: l.id, quantity: qty[l.id] ?? '', lotCode: '', expiresOn: '' })) }));
    setBusy(false);
    if (!res.ok) {
      setNotice({ kind: 'error', text: res.error });
      return;
    }
    setOpen(false);
    setNote('');
    setQty({});
    router.refresh();
  };
  const cancel = async (id: string) => {
    setBusy(true);
    const res = await attempt(cancelShipmentAction(id));
    setBusy(false);
    if (!res.ok) setNotice({ kind: 'error', text: res.error });
    else router.refresh();
  };
  return (
    <section className={`${cardClass} space-y-3`} aria-label="Goods on their way">
      <h2 className="text-sm font-bold text-fg-strong">Goods on their way</h2>
      <Message notice={notice} />
      {view.shipments.length === 0 ? null : <DataList label="Notices sent" rows={view.shipments} rowKey={(x) => x.id} columns={shipmentColumns(busy, (id) => void cancel(id))} empty={null} />}
      {open ? (
        <form className="space-y-3" aria-label="Tell us what is on its way" onSubmit={(e) => { e.preventDefault(); void send(); }}>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Field id={`${uid}-dn`} label="Your delivery note number"><input id={`${uid}-dn`} value={note} onChange={(e) => setNote(e.target.value)} className={fieldClass} required maxLength={60} autoComplete="off" /></Field>
            <Field id={`${uid}-ex`} label="Expected on"><input id={`${uid}-ex`} type="date" value={expected} onChange={(e) => setExpected(e.target.value)} className={fieldClass} /></Field>
            <Field id={`${uid}-vh`} label="Vehicle or driver (optional)"><input id={`${uid}-vh`} value={vehicle} onChange={(e) => setVehicle(e.target.value)} className={fieldClass} maxLength={80} autoComplete="off" /></Field>
          </div>
          <div className="space-y-2">
            {view.shippable.map((l) => (
              <div key={l.id} className="grid grid-cols-1 items-end gap-2 rounded-lg border border-line p-2 sm:grid-cols-[minmax(0,1fr)_8rem_5rem_10rem]">
                <p className="text-sm font-medium break-words text-fg-strong">{l.description}</p>
                <Field id={`${uid}-q-${l.id}`} label="On its way"><input id={`${uid}-q-${l.id}`} inputMode="decimal" value={qty[l.id] ?? ''} onChange={(e) => setQty((q) => ({ ...q, [l.id]: e.target.value }))} className={fieldClass} aria-label={`On its way: ${l.description}`} /></Field>
                <div className="text-sm font-medium text-fg">Unit<p className="mt-1 flex min-h-10 items-center text-fg-muted">{l.unit}</p></div>
                <div className="text-sm font-medium text-fg">Still to come<p className="mt-1 flex min-h-10 items-center tabular-nums text-fg-muted">{l.toCome}</p></div>
              </div>
            ))}
          </div>
          <div className="flex gap-2"><button type="submit" className={primaryClass} disabled={busy}>Send the notice</button><button type="button" className={buttonClass} onClick={() => setOpen(false)}>Back</button></div>
        </form>
      ) : <button type="button" className={buttonClass} onClick={() => setOpen(true)}>Tell us what is on its way</button>}
    </section>
  );
}

type Advance = NonNullable<View['advance']>;
type Notice1 = View['shipments'][number];

const advanceColumns = (currency: string): Column<Advance>[] => [
  { id: 'number', header: 'Advance', card: 'title', cell: (a) => a.number },
  { id: 'amount', header: `Amount (${currency})`, align: 'right', cell: (a) => <span className="font-semibold tabular-nums">{a.amount}</span> },
  { id: 'due', header: 'Due', cell: (a) => a.dueDate },
  { id: 'status', header: 'Status', card: 'status', cell: (a) => <Chip tone={ADVANCE_STATUS[a.status]?.tone ?? 'gray'}>{ADVANCE_STATUS[a.status]?.label ?? a.status}</Chip> },
];

const shipmentColumns = (busy: boolean, cancel: (id: string) => void): Column<Notice1>[] => [
  { id: 'note', header: 'Delivery note', card: 'title', cell: (x) => x.deliveryNoteNo },
  { id: 'expected', header: 'Expected on', cell: (x) => x.expectedOn },
  { id: 'vehicle', header: 'Vehicle or driver', cell: (x) => x.vehicle },
  { id: 'act', header: '', card: 'end', align: 'right', cell: (x) => <button type="button" className={buttonClass} disabled={busy} onClick={() => cancel(x.id)}>Cancel the notice for {x.deliveryNoteNo}</button> },
];
