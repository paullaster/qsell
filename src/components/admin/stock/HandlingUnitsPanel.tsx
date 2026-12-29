'use client';

import { Tell } from '@/components/feedback/Tell';
import { useId, useState } from 'react';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import { InlineConfirm } from '@/components/ui/InlineConfirm';
import { usePagedList } from '@/components/ui/usePagedList';
import { useServerRead } from '@/components/ui/useServerRead';
import { Chip, Field, Message, attempt, buttonClass, cardClass, fieldClass, primaryClass, type Notice } from '@/components/ui/screen-kit';
import { printElement } from '@/lib/print/print-element';
import { qrSvg } from '@/lib/qr';
import { HANDLING_KINDS, HANDLING_KIND_WORDS, checkPackLine, unitPayload, type HandlingKind } from '@/lib/handling-units';
import type { Choice } from '@/lib/payment-options';
import type { BinLocationView } from '@/server/domains/stock/bin-actions';
import type { UnitRow, UnitView } from '@/server/domains/stock/handling-units';
import {
  createHandlingUnitAction,
  dissolveHandlingUnitAction,
  handlingUnitAction,
  handlingUnitsPageAction,
  looseStockAction,
  moveHandlingUnitAction,
  packHandlingUnitAction,
  unpackHandlingUnitAction,
} from '@/server/domains/stock/handling-unit-actions';

const LABEL_ID = 'pallet-label';

/** Pallets, cases and cages of a place: what is on each, where it sits, and moving it whole. */
export function HandlingUnitsPanel({ location, canMove }: { location: BinLocationView; canMove: boolean }) {
  const uid = useId();
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [making, setMaking] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const list = usePagedList<UnitRow, { query: string }>({
    load: (filters, cursor) => handlingUnitsPageAction({ locationId: location.id, query: filters.query, ...(cursor === null ? {} : { after: cursor }) }),
    filters: { query: query.trim() },
  });

  if (location.mode === 'off') {
    return <p className="rounded-xl border border-dashed border-line p-6 text-center text-sm text-fg-muted">{location.code} is not using bins yet. Switch bins on in the Layout tab to use pallets.</p>;
  }

  return (
    <div className="space-y-4">
      <Message notice={notice} />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] xl:items-start">
        <section className="space-y-3" aria-label="Pallets">
          <div className="flex flex-wrap items-end gap-2">
            <div className="min-w-0 flex-1">
              <label htmlFor={`${uid}-search`} className="sr-only">Find a pallet or a bin</label>
              <input id={`${uid}-search`} type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find a pallet or a bin" className={fieldClass} autoComplete="off" />
            </div>
            {canMove ? <button type="button" className={primaryClass} onClick={() => { setMaking(true); setNotice(null); }}>New pallet</button> : null}
          </div>
          {making ? (
            <NewUnit
              location={location}
              onCancel={() => setMaking(false)}
              onMade={(id, code) => {
                setMaking(false);
                setOpen(id);
                setNotice({ kind: 'ok', text: `${code} is made. Put stock on it, then print its label.` });
                list.reload();
              }}
            />
          ) : null}
          {list.phase === 'error' ? <p role="alert" className="text-sm text-red-700">{list.error} <button type="button" className={buttonClass} onClick={list.retry}>Try again</button></p> : null}
          {list.phase === 'loading' ? <p className="text-sm text-fg-muted" aria-busy="true">Loading…</p> : null}
          {list.phase === 'idle' && list.rows.length === 0 ? <p className="rounded-xl border border-dashed border-line p-6 text-center text-sm text-fg-muted">{query.trim() === '' ? 'No pallets yet.' : 'No pallet or bin matches that.'}</p> : null}
          <ul className="space-y-2" aria-label="Pallets in this place">
            {list.rows.map((r) => (
              <li key={r.id}>
                <button type="button" aria-current={open === r.id} onClick={() => setOpen(r.id)} className={`w-full rounded-xl border p-3 text-left ${open === r.id ? 'border-indigo-500 bg-indigo-500/10' : 'border-line bg-surface-raised hover:bg-hover'}`}>
                  <span className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono text-sm font-bold text-fg-strong">{r.code}</span>
                    <span className="flex gap-1.5"><Chip tone="gray">{r.kindWords}</Chip><Chip tone="gray">{r.binCode ?? 'Taken apart'}</Chip></span>
                  </span>
                  <span className="mt-0.5 block text-xs text-fg-muted">{r.lines === 0 ? 'Nothing on it yet' : `${String(r.lines)} ${r.lines === 1 ? 'line' : 'lines'}`}{r.note === '' ? '' : ` · ${r.note}`}</span>
                </button>
              </li>
            ))}
          </ul>
          {list.cursor !== null ? <button type="button" className={buttonClass} onClick={list.loadMore} disabled={list.phase === 'more'}>{list.phase === 'more' ? 'Loading…' : 'Show more'}</button> : null}
        </section>
        <div>
          {open === null ? <p className="rounded-xl border border-dashed border-line p-6 text-center text-sm text-fg-muted">Choose a pallet to see what is on it.</p> : <UnitDetail key={open} id={open} location={location} canMove={canMove} onChanged={(words) => { setNotice({ kind: 'ok', text: words }); list.reload(); }} />}
        </div>
      </div>
    </div>
  );
}

function NewUnit({ location, onCancel, onMade }: { location: BinLocationView; onCancel: () => void; onMade: (id: string, code: string) => void }) {
  const uid = useId();
  const [kind, setKind] = useState<HandlingKind>('pallet');
  const [bin, setBin] = useState<Choice | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    setBusy(true);
    setError(null);
    const res = await attempt(createHandlingUnitAction({ locationId: location.id, kind, binId: bin?.id ?? '', note }));
    setBusy(false);
    if (res.ok) onMade(res.data.id, res.data.code);
    else setError(res.error);
  };
  return (
    <form className={`${cardClass} space-y-3`} aria-label="New pallet" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <fieldset className="space-y-1">
        <legend className="text-xs font-semibold text-fg">What is it</legend>
        <div className="flex flex-wrap gap-2">
          {HANDLING_KINDS.map((k) => <button key={k} type="button" aria-pressed={kind === k} className={kind === k ? primaryClass : buttonClass} onClick={() => setKind(k)}>{HANDLING_KIND_WORDS[k]}</button>)}
        </div>
      </fieldset>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <ChoicePicker label="Which bin is it in" source="stock-bins" filters={{ location: location.id }} choice={bin} onChoice={setBin} placeholder="Choose a bin" required />
        <Field id={`${uid}-note`} label="Note (optional)"><input id={`${uid}-note`} value={note} onChange={(e) => setNote(e.target.value)} className={fieldClass} maxLength={200} autoComplete="off" /></Field>
      </div>
      <Tell kind="error" title={error} />
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={primaryClass} disabled={busy || bin === null}>{busy ? 'Making…' : `Make the ${HANDLING_KIND_WORDS[kind].toLowerCase()}`}</button>
        <button type="button" className={buttonClass} onClick={onCancel} disabled={busy}>Cancel</button>
      </div>
    </form>
  );
}

function UnitDetail({ id, location, canMove, onChanged }: { id: string; location: BinLocationView; canMove: boolean; onChanged: (words: string) => void }) {
  const read = useServerRead(async () => await handlingUnitAction(id), id);
  const loose = useServerRead(async () => await looseStockAction(id), `${id}:loose`);
  const [notice, setNotice] = useState<Notice>(null);
  const [busy, setBusy] = useState(false);
  const [to, setTo] = useState<Choice | null>(null);
  const [pick, setPick] = useState<string | null>(null);
  const [quantity, setQuantity] = useState('');
  const uid = useId();
  const res = read.value;
  if (res === null) return <p className="text-sm text-fg-muted" aria-busy="true">Loading…</p>;
  if (!res.ok) return <p role="alert" className="text-sm text-red-700">{res.error}</p>;
  const u: UnitView = res.data;
  const looseRows = loose.value?.ok === true ? loose.value.data.rows : [];
  const refresh = () => {
    read.reload();
    loose.reload();
  };
  const run = async (work: () => Promise<{ ok: true } | { ok: false; error: string }>, words: string) => {
    setBusy(true);
    setNotice(null);
    const r = await work();
    setBusy(false);
    if (r.ok) {
      setNotice({ kind: 'ok', text: words });
      onChanged(words);
      refresh();
    } else setNotice({ kind: 'error', text: r.error });
    return r.ok;
  };
  const chosen = looseRows.find((r) => `${r.productId}:${r.lotId ?? ''}` === pick) ?? null;
  const active = u.state === 'active';
  const print = async () => {
    await printElement(LABEL_ID, { title: `Label ${u.code}`, paper: 'a4' });
  };
  const { path, size: modules } = qrSvg(unitPayload(u.code), 1);

  return (
    <section className={`${cardClass} space-y-4`} aria-label={`Pallet ${u.code}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="font-mono text-lg font-bold text-fg-strong">{u.code}</h3>
          <p className="text-sm text-fg-muted">{u.kindWords} · {u.locationCode}{u.binCode === null ? ' · taken apart' : ` · in ${u.binCode}`}{u.note === '' ? '' : ` · ${u.note}`}</p>
        </div>
        {active ? <button type="button" className={buttonClass} onClick={() => void print()}>Print the label</button> : null}
      </div>
      <Message notice={notice} />
      {canMove && active ? (
        <form className="flex flex-wrap items-end gap-3 rounded-xl border border-line p-3" aria-label="Move the pallet" onSubmit={(e) => { e.preventDefault(); void run(async () => await attempt(moveHandlingUnitAction(u.id, to?.id ?? '', u.version)), `${u.code} is now in ${to?.label ?? 'the new bin'}.`).then((ok) => { if (ok) setTo(null); }); }}>
          <div className="min-w-0 flex-1 basis-56">
            <ChoicePicker label="Move the whole pallet to" source="stock-bins" filters={{ location: location.id }} choice={to} onChoice={setTo} placeholder="Choose a bin" required />
          </div>
          <button type="submit" className={`${primaryClass} min-h-11`} disabled={busy || to === null}>{busy ? 'Moving…' : 'Move it'}</button>
          <p className="basis-full text-xs text-fg-muted">Every line goes, or none does.</p>
        </form>
      ) : null}

      <div role="table" aria-label={`What is on ${u.code}`} className="overflow-hidden rounded-xl border border-line">
        <div role="row" className="hidden grid-cols-[minmax(0,3fr)_minmax(0,2fr)_minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_auto] gap-x-3 border-b border-line bg-surface-sunken/60 px-3 py-2 text-xs font-semibold text-fg-muted md:grid">
          <span role="columnheader">Product</span><span role="columnheader">Batch</span><span role="columnheader">Expires</span><span role="columnheader" className="pr-4 text-right">Quantity</span><span role="columnheader">Unit</span><span role="columnheader" className="w-24"><span className="sr-only">Actions</span></span>
        </div>
        {u.lines.length === 0 ? <p role="row" className="px-3 py-4 text-sm text-fg-muted">Nothing is on it yet.</p> : null}
        {u.lines.map((l) => (
          <div key={l.id} role="row" className="grid grid-cols-2 gap-x-3 gap-y-0.5 border-b border-line px-3 py-2 text-sm last:border-b-0 md:grid-cols-[minmax(0,3fr)_minmax(0,2fr)_minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_auto] md:items-center">
            <span role="cell" className="col-span-2 min-w-0 break-words font-semibold text-fg-strong md:col-span-1">{l.productName}</span>
            <span role="cell" className="text-fg-muted md:text-fg">{l.lotCode ?? ''}</span>
            <span role="cell" className="text-fg-muted md:text-fg">{l.expiresOn ?? ''}</span>
            <span role="cell" className="tabular-nums md:pr-4 md:text-right">{String(l.quantity)}</span>
            <span role="cell" className="text-fg-muted md:text-fg">{l.unit}</span>
            <span role="cell" className="col-span-2 md:col-span-1 md:w-24 md:text-right">
              {canMove && active ? <button type="button" className={buttonClass} disabled={busy} aria-label={`Take ${l.productName} off ${u.code}`} onClick={() => void run(() => attempt(unpackHandlingUnitAction(u.id, l.id, null)), `${l.productName} is off the pallet. It stays in ${u.binCode ?? 'the bin'}, loose.`)}>Take off</button> : null}
            </span>
          </div>
        ))}
      </div>

      {canMove && active ? (
        <div>
          <form className="space-y-2 rounded-xl border border-line p-3" aria-label="Put stock on the pallet" onSubmit={(e) => {
            e.preventDefault();
            const c = checkPackLine({ productId: chosen?.productId ?? '', lotId: chosen?.lotId ?? '', quantity });
            if (!c.ok) { setNotice({ kind: 'error', text: c.error }); return; }
            void run(async () => await attempt(packHandlingUnitAction(u.id, { productId: chosen?.productId, lotId: chosen?.lotId ?? '', quantity: c.quantity })), `${String(c.quantity)} of ${chosen?.productName ?? 'the product'} is on ${u.code}.`).then((ok) => { if (ok) { setPick(null); setQuantity(''); } });
          }}>
            <h4 className="text-sm font-bold text-fg-strong">Put stock on the pallet</h4>
            {looseRows.length === 0 ? <p className="text-sm text-fg-muted">Everything in {u.binCode ?? 'the bin'} is already on a pallet.</p> : (
              <ul className="space-y-1" aria-label={`Stock in ${u.binCode ?? 'the bin'} that is not on a pallet`}>
                {looseRows.map((r) => {
                  const key = `${r.productId}:${r.lotId ?? ''}`;
                  return (
                    <li key={key}>
                      <button type="button" aria-pressed={pick === key} onClick={() => { setPick(key); setQuantity(String(r.loose)); }} className={`w-full rounded-lg border px-3 py-2 text-left text-sm ${pick === key ? 'border-indigo-500 bg-indigo-500/10' : 'border-line hover:bg-hover'}`}>
                        <span className="font-semibold text-fg-strong">{r.productName}</span>
                        <span className="text-fg-muted">{r.lotCode === null ? '' : ` · batch ${r.lotCode}`}{r.expiresOn === null ? '' : ` · expires ${r.expiresOn}`} · {String(r.loose)} {r.unit}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
            {chosen === null ? null : (
              <div className="flex flex-wrap items-end gap-2">
                <Field id={`${uid}-qty`} label={`How many${chosen.unit === '' ? '' : ` (${chosen.unit})`}`}><input id={`${uid}-qty`} inputMode="decimal" value={quantity} onChange={(e) => setQuantity(e.target.value)} className={fieldClass} autoComplete="off" /></Field>
                <button type="submit" className={primaryClass} disabled={busy}>Put it on</button>
              </div>
            )}
          </form>
        </div>
      ) : null}

      {canMove && active ? (
        <div>
          <InlineConfirm label={`Take ${u.code} apart`} action="Take the pallet apart" confirm="Yes, take it apart" busy={busy} onConfirm={() => void run(() => attempt(dissolveHandlingUnitAction(u.id)), `${u.code} is taken apart. Its stock stays in ${u.binCode ?? 'the bin'}, loose.`)} />
        </div>
      ) : null}

      {active ? (
        <div id={LABEL_ID} className="hidden" aria-hidden="true">
          <div style={{ width: '90mm', height: '44mm', boxSizing: 'border-box', border: '0.3mm solid #444', borderRadius: '2mm', padding: '2mm', display: 'flex', alignItems: 'center', gap: '2mm', color: '#000', background: '#fff' }}>
            <svg role="img" aria-label={`Code for ${u.code}`} width="34mm" height="34mm" viewBox={`0 0 ${String(modules)} ${String(modules)}`} style={{ flex: 'none' }} shapeRendering="crispEdges">
              <rect width={modules} height={modules} fill="#fff" />
              <path d={path} fill="#000" />
            </svg>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: '22pt', fontWeight: 800, lineHeight: 1.05, wordBreak: 'break-all' }}>{u.code}</div>
              <div style={{ fontSize: '9pt', marginTop: '1.5mm', color: '#333' }}>{u.kindWords} · {u.locationCode}</div>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}
