'use client';

import Link from 'next/link';
import { use, useId, useState } from 'react';
import { usePagedList } from '@/components/ui/usePagedList';
import { attempt, buttonClass, cardClass, Field, fieldClass, LoadFailed, Message, PageHeader, primaryClass, type Notice } from '@/components/ui/screen-kit';
import { recordStampsAction, stampRegisterAction, type containersAction } from '@/server/domains/vendors/rgn-actions';

type Stamps = Extract<Awaited<ReturnType<typeof stampRegisterAction>>, { ok: true }>;
type Row = Stamps['data']['rows'][number];

/** Two registers kept from what is received: excise or duty stamps by serial range, and returnable containers held by vendor. */
export function ReceivingRegistersClient({ stamps, containers }: { stamps: ReturnType<typeof stampRegisterAction>; containers: ReturnType<typeof containersAction> }) {
  const first = use(stamps);
  const held = use(containers);
  if (!first.ok) return <LoadFailed error={first.error} />;
  return (
    <div className="max-w-5xl space-y-6">
      <PageHeader title="Stamps and containers" intro="What came with the goods besides the goods: excise stamps to account for, and containers the vendor is owed back." actions={<Link href="/admin/vendors/receipts" className={buttonClass}>Received goods notes</Link>} />
      <StampRegister first={first} />
      <section className={`${cardClass} space-y-3`} aria-label="Returnable containers">
        <h2 className="text-sm font-bold text-fg-strong">Returnable containers</h2>
        {!held.ok ? <p role="alert" className="text-sm text-red-700">{held.error}</p> : null}
        {held.ok && !held.data.configured ? <p className="text-sm text-fg-muted">Choose the category the containers are in under Settings, Inventory, Receiving goods. Crates, kegs and bottles with a deposit are then counted here as they are received and sent back.</p> : null}
        {held.ok && held.data.configured && held.data.rows.length === 0 ? <p className="text-sm text-fg-muted">No vendor holds any of our containers, and none is owed.</p> : null}
        {held.ok && held.data.rows.length > 0 ? (
          <ul className="divide-y divide-line">
            {held.data.rows.map((r) => (
              <li key={`${r.vendorId}|${r.item}`} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm text-fg">
                <span><span className="font-medium">{r.vendor}</span> · {r.item}</span>
                <span className="flex items-baseline gap-2"><span className="tabular-nums">{r.quantity}</span><span className="text-fg-muted">{r.unit}</span><span>· deposit {r.value}</span></span>
              </li>
            ))}
          </ul>
        ) : null}
        {held.ok && held.data.rows.length > 0 ? <p className="text-xs text-fg-muted">Received on posted notes, less what was sent back to the vendor. Send containers back from the note, with Send goods back to the vendor.</p> : null}
      </section>
    </div>
  );
}

function StampRegister({ first }: { first: Stamps }) {
  const uid = useId();
  const [query, setQuery] = useState('');
  const list = usePagedList<Row, { query: string }>({ load: (filters, cursor) => stampRegisterAction({ query: filters.query, cursor }), filters: { query: query.trim() }, initialPage: first });
  return (
    <section className={`${cardClass} space-y-3`} aria-label="Excise stamps">
      <h2 className="text-sm font-bold text-fg-strong">Excise stamps</h2>
      <div>
        <label htmlFor={`${uid}-q`} className="sr-only">Search the stamps</label>
        <input id={`${uid}-q`} type="search" role="searchbox" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Series, serial number, note or item" className={`${fieldClass} max-w-sm`} />
      </div>
      {list.phase === 'error' ? <p role="alert" className="text-sm text-red-700">{list.error}</p> : null}
      <ul className="space-y-2">
        {list.rows.map((r) => <RangeCard key={r.id} row={r} may={first.data.may} />)}
      </ul>
      {list.phase === 'idle' && list.rows.length === 0 ? <p className="text-sm text-fg-muted">{query.trim() === '' ? 'No stamps have been received yet. They are written on the line of the note the goods came on.' : 'No range matches that.'}</p> : null}
      {list.cursor === null ? null : <button type="button" className={buttonClass} onClick={list.loadMore} disabled={list.phase === 'more'}>{list.phase === 'more' ? 'Loading…' : 'Show more'}</button>}
    </section>
  );
}

function RangeCard({ row, may }: { row: Row; may: boolean }) {
  const uid = useId();
  const [open, setOpen] = useState(false);
  const [used, setUsed] = useState('');
  const [destroyed, setDestroyed] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const [counts, setCounts] = useState({ used: row.used, destroyed: row.destroyed });
  const left = row.size - counts.used - counts.destroyed;
  const save = async () => {
    setBusy(true);
    setNotice(null);
    const u = used === '' ? 0 : Number(used);
    const d = destroyed === '' ? 0 : Number(destroyed);
    const res = await attempt(recordStampsAction(row.id, u, d, note));
    setBusy(false);
    if (!res.ok) setNotice({ kind: 'error', text: res.error });
    else {
      setCounts((c) => ({ used: c.used + u, destroyed: c.destroyed + d }));
      setUsed('');
      setDestroyed('');
      setNote('');
      setOpen(false);
    }
  };
  return (
    <li className="rounded-xl border border-line bg-surface-raised p-3" data-range={row.words}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm font-bold break-words text-fg-strong">{row.words}</p>
          <p className="mt-1 text-xs text-fg-muted">
            {row.item === null ? '' : `${row.item} · `}
            {row.rgn === null ? '' : <Link className="font-semibold text-indigo-700 hover:underline dark:text-indigo-300" href={`/admin/vendors/receipts/${row.rgnId}`}>{row.rgn}</Link>}
          </p>
          <p className="mt-1 text-xs text-fg">{counts.used} used · {counts.destroyed} destroyed · <span className="font-semibold">{left} left</span></p>
        </div>
        {may && left > 0 ? <button type="button" className={buttonClass} onClick={() => setOpen((o) => !o)} aria-expanded={open}>Count stamps off</button> : null}
      </div>
      {open ? (
        <form className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3" aria-label={`Count stamps off ${row.words}`} onSubmit={(e) => { e.preventDefault(); void save(); }}>
          <Message notice={notice} />
          <Field id={`${uid}-u`} label="Used"><input id={`${uid}-u`} inputMode="numeric" value={used} onChange={(e) => setUsed(e.target.value)} className={fieldClass} /></Field>
          <Field id={`${uid}-d`} label="Destroyed"><input id={`${uid}-d`} inputMode="numeric" value={destroyed} onChange={(e) => setDestroyed(e.target.value)} className={fieldClass} /></Field>
          <Field id={`${uid}-n`} label="Why destroyed (if any)"><input id={`${uid}-n`} value={note} onChange={(e) => setNote(e.target.value)} className={fieldClass} maxLength={300} autoComplete="off" /></Field>
          <div className="sm:col-span-3"><button type="submit" className={primaryClass} disabled={busy}>Save</button></div>
        </form>
      ) : null}
    </li>
  );
}
