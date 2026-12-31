'use client';

import { Tell } from '@/components/feedback/Tell';
import { useId, useMemo, useState } from 'react';
import { changeRgnLinesAction, importRgnRowsAction, rgnLinesAction, saveRgnLinesAction, scanRgnAction } from '@/server/domains/vendors/rgn-actions';
import type { RgnLineRow } from '@/server/domains/vendors/rgn-lines-service';
import { LinesWorkspace, type LineBase, type LinesApi, type Selector } from '@/components/ui/lines/LinesWorkspace';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import { RouteModal } from '@/components/admin/RouteModal';
import { ScanBox } from '@/components/admin/item-card/ScanBox';
import { attempt, buttonClass, Field, fieldClass, primaryClass } from '@/components/ui/screen-kit';
import { acceptedOf, countedInWords, type RgnLineForm } from '@/lib/rgn';
import { suggestExpiry } from '@/lib/lots';

export type RgnLine = RgnLineRow & LineBase;

export interface LinesContext {
  noteId: string;
  /** A draft is counted; a note that was posted is only read. */
  editable: boolean;
  /** The company counts blind: what was ordered is not shown. */
  blind: boolean;
  reasons: { code: string; name: string }[];
  binsOn: boolean;
  placeId: string;
  canHold: boolean;
  bonded: boolean;
  /** Changes when the lines were changed from outside the table (a notice taken in). */
  refreshKey: number;
  onCounted: (counted: string) => void;
  /** Given a function that saves the counts still waiting, for the buttons that save or post the note to call first. */
  onFlush: (flush: () => Promise<boolean>) => void;
}

const num = `${fieldClass} h-11 text-right font-mono tabular-nums`;
const headCell = 'border-b border-line bg-surface-sunken px-2 py-2.5 text-xs font-bold tracking-wider text-fg-subtle uppercase';
const cell = 'border-b border-line px-2 py-2 align-top';
const figure = (v: string): string => (v === '' ? v : Number(v).toLocaleString('en'));
const small = 'text-xs font-semibold text-fg-subtle xl:sr-only';
const FINDING_TONE = { blocked: 'text-red-600 dark:text-red-400', approval: 'text-amber-700 dark:text-amber-400', note: 'text-fg' } as const;

const formOf = (l: RgnLine): RgnLineForm => ({ poLineId: l.id, delivered: l.delivered, rejected: l.rejected, rejectReason: l.rejectReason, held: l.held, lotCode: l.lotCode, madeOn: l.madeOn, expiresOn: l.expiresOn, supplierLot: l.supplierLot, unitId: l.unitId, binId: l.binId, inBond: l.inBond, stamps: l.stamps });

/** The lines of a received goods note: counted a page at a time, saved as they are typed, found by a search, filled by a pasted list, a scan or one step on many lines. */
export function RgnLinesClient({ ctx }: { ctx: LinesContext }) {
  const [scanNote, setScanNote] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const api = useMemo<LinesApi<RgnLine>>(() => ({
    page: (q) => rgnLinesAction(ctx.noteId, q),
    save: async (lines) => {
      const res = await saveRgnLinesAction(ctx.noteId, lines.map(formOf));
      if (!res.ok) return res;
      return res.data.problems.length === 0 ? { ok: true as const, data: { ok: true as const, total: res.data.total } } : { ok: true as const, data: { ok: false as const, problems: res.data.problems } };
    },
    importRows: (rows) => importRgnRowsAction(ctx.noteId, rows),
    remove: (s) => changeRgnLinesAction(ctx.noteId, s, { mode: 'clear' }).then((r) => (r.ok ? { ok: true as const, data: { removed: r.data.changed, total: r.data.total } } : r)),
  }), [ctx.noteId]);

  const scanned = async (productId: string, perBase: number, name: string) => {
    const res = await attempt(scanRgnAction(ctx.noteId, productId, perBase));
    if (!res.ok) setScanNote(res.error);
    else {
      setScanNote(res.data.refused ?? `Counted ${name}.`);
      setReload((n) => n + 1);
    }
  };

  const headers = (
    <>
      <th scope="col" className={`${headCell} text-left`}>Item</th>
      {ctx.blind ? null : <th scope="col" className={`${headCell} w-28 text-right`}>Ordered</th>}
      <th scope="col" className={`${headCell} w-24 text-left`}>Unit</th>
      {ctx.blind ? null : <th scope="col" className={`${headCell} w-28 text-right`}>Received so far</th>}
      {ctx.blind ? null : <th scope="col" className={`${headCell} w-28 text-right`}>Still to come</th>}
      <th scope="col" className={`${headCell} w-32 text-right`}>Arrived</th>
      <th scope="col" className={`${headCell} w-28 text-right`}>Refused</th>
      <th scope="col" className={`${headCell} w-56 text-left`}>Why refused</th>
      <th scope="col" className={`${headCell} w-28 text-right`}>Accepted</th>
      <th scope="col" className={`${headCell} w-28 text-left`}><span className="sr-only">Details</span></th>
    </>
  );

  return (
    <LinesWorkspace<RgnLine>
      api={api}
      editable={ctx.editable}
      removable={false}
      tableFrom="2xl"
      noun="line"
      money={(t) => `${Number(t).toLocaleString('en')} counted`}
      onTotal={ctx.onCounted}
      onFlush={ctx.onFlush}
      refreshKey={ctx.refreshKey + reload}
      quickSearches={[{ label: 'Counted', query: '@counted' }, { label: 'Not counted yet', query: '@uncounted' }, { label: 'Refused', query: '@refused' }]}
      importWords={{ title: 'Paste or scan what arrived', help: <>One item a row: <strong>code, quantity</strong>. The code is the item&apos;s SKU or stock code and the quantity is what arrived, in the unit of the order line. What is already counted on a line is replaced.</>, done: 'counted', verb: 'Count', busy: 'Counting…' }}
      adders={() => (ctx.editable ? (
        <div className="space-y-1">
          <ScanBox label="Scan what arrived" onHit={(hit) => { void scanned(hit.productId, hit.qtyPerBase, hit.name); return null; }} />
          {scanNote === null ? null : <Tell kind="info" title={scanNote} />}
        </div>
      ) : null)}
      bulk={(reach: Selector, label, run) => (
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label={`Count ${label}`}>
          {ctx.blind ? null : <button type="button" className={buttonClass} onClick={() => run(changeRgnLinesAction(ctx.noteId, reach, { mode: 'as_ordered' }))}>All of what is still to come arrived</button>}
          <button type="button" className={buttonClass} onClick={() => run(changeRgnLinesAction(ctx.noteId, reach, { mode: 'clear' }))}>Clear the count</button>
        </div>
      )}
      head={headers}
      row={(l, edit, problem) => <LineCells l={l} edit={edit} problem={problem} ctx={ctx} />}
    />
  );
}

function LineCells({ l, edit, problem, ctx }: { l: RgnLine; edit: (patch: Partial<RgnLine>) => void; problem: string | null; ctx: LinesContext }) {
  const uid = useId();
  const [open, setOpen] = useState(false);
  const unit = l.units.find((u) => u.id === l.unitId);
  const unitName = unit?.name ?? l.unit;
  const reason = ctx.reasons.find((r) => r.code === l.rejectReason);
  const counted = l.delivered.trim() !== '';
  const accepted = counted ? acceptedOf(l) : null;
  const detailsSet = l.stamps.length > 0 || l.lotCode !== '' || l.binId !== '' || l.inBond || l.held !== '' || l.unitId !== '';
  const needsDetails = ctx.editable && l.productId !== null;
  return (
    <>
      <td className={cell}>
        <p className="mt-1.5 break-words text-sm font-medium text-fg-strong">{l.description}</p>
        {l.sku === '' ? null : <p className="text-xs text-fg-subtle">{l.sku}</p>}
        {l.productId === null ? <p className="text-xs text-fg-muted">Not a stock item</p> : null}
        {problem === null ? null : <p className="mt-1 text-xs text-red-700">{problem}</p>}
        {l.findings.map((f) => <p key={f.text} className={`mt-1 text-xs ${FINDING_TONE[f.level]}`}>{f.text}</p>)}
      </td>
      {ctx.blind ? null : <td className={`${cell} text-right`}><span className={small}>Ordered </span><span className="mt-2.5 block font-mono text-sm tabular-nums">{figure(l.ordered)}</span></td>}
      <td className={cell}><span className={small}>Unit </span><span className="mt-2.5 block text-sm">{unitName}</span></td>
      {ctx.blind ? null : <td className={`${cell} text-right`}><span className={small}>Received so far </span><span className="mt-2.5 block font-mono text-sm tabular-nums">{figure(l.received)}</span></td>}
      {ctx.blind ? null : <td className={`${cell} text-right`}><span className={small}>Still to come </span><span className="mt-2.5 block font-mono text-sm tabular-nums">{figure(l.toCome)}</span></td>}
      <td className={cell}>
        <label htmlFor={`${uid}-d`} className={small}>Arrived</label>
        <input id={`${uid}-d`} inputMode="decimal" className={num} value={l.delivered} disabled={!ctx.editable} aria-label={`Arrived: ${l.description}`} onChange={(e) => edit({ delivered: e.target.value })} />
      </td>
      <td className={cell}>
        <label htmlFor={`${uid}-x`} className={small}>Refused</label>
        <input id={`${uid}-x`} inputMode="decimal" className={num} value={l.rejected} disabled={!ctx.editable || !counted} aria-label={`Refused: ${l.description}`} onChange={(e) => edit({ rejected: e.target.value, ...(e.target.value.trim() === '' ? { rejectReason: '' } : {}) })} />
      </td>
      <td className={`${cell} col-span-2 xl:col-span-1`}>
        <span className={small}>Why refused</span>
        <ChoicePicker label="Why refused" source="rgn-reject-reasons" choice={reason === undefined ? null : { id: reason.code, label: reason.name }} onChoice={(c) => edit({ rejectReason: c?.id ?? '' })} placeholder="Only if you refused some" hideLabel disabled={!ctx.editable || l.rejected.trim() === ''} />
      </td>
      <td className={`${cell} text-right`}><span className={small}>Accepted </span><span className="mt-2.5 block font-mono text-sm font-semibold tabular-nums">{accepted === null ? '' : `${figure(String(accepted))}${l.unitId === '' ? '' : ` ${unitName}`}`}</span></td>
      <td className={cell}>
        {needsDetails ? <button type="button" className={`${buttonClass} mt-0.5 w-full`} onClick={() => setOpen(true)} aria-label={`Details of line ${String(l.no)}: ${l.description}`}>{detailsSet ? 'Details set' : 'Details'}</button> : null}
        {open ? <LineDetails l={l} edit={edit} ctx={ctx} onClose={() => setOpen(false)} /> : null}
      </td>
    </>
  );
}

/** What is rarely needed on a line: the unit it was counted in, what is held for inspection, the bin, the batch, excise stamps and goods in bond. A plain delivery never opens it. */
function LineDetails({ l, edit, ctx, onClose }: { l: RgnLine; edit: (patch: Partial<RgnLine>) => void; ctx: LinesContext; onClose: () => void }) {
  const uid = useId();
  const unit = l.units.find((u) => u.id === l.unitId) ?? l.units.find((u) => Number(u.size) === Number(l.perLine)) ?? l.units[0];
  const batched = l.tracking !== 'none';
  const words = countedInWords(l.delivered, Number(unit?.size ?? '1'), unit?.name ?? l.unit, l.units[0]?.name ?? l.unit);
  return (
    <RouteModal title={l.description} onClose={onClose} wide>
      <div className="space-y-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {l.units.length > 1 ? (
            <div>
              <ChoicePicker label="Counted in" source="receiving-units" filters={{ product: l.productId ?? '' }} choice={{ id: unit?.id ?? '', label: unit?.name ?? l.unit }} onChoice={(c) => edit({ unitId: c?.id ?? '' })} />
              {words === null ? null : <p className="mt-1 text-xs text-fg-muted" aria-live="polite">{words}</p>}
            </div>
          ) : null}
          {ctx.canHold ? <Field id={`${uid}-h`} label="Hold for inspection" hint="Goes to the quarantine place, not for sale until released."><input id={`${uid}-h`} inputMode="decimal" value={l.held} onChange={(e) => edit({ held: e.target.value })} className={fieldClass} /></Field> : null}
          {ctx.binsOn && !l.inBond ? <ChoicePicker label="Put into bin" source="receiving-bins" filters={{ location: ctx.placeId, for: 'putaway' }} choice={l.binId === '' ? null : { id: l.binId, label: l.binLabel }} onChoice={(c) => edit({ binId: c?.id ?? '', binLabel: c?.label ?? '' })} placeholder="Left empty, the put-away rules choose" clearable /> : null}
        </div>
        {ctx.bonded ? (
          <label className="flex min-h-10 items-center gap-3 text-sm text-fg">
            <input type="checkbox" checked={l.inBond} onChange={(e) => edit({ inBond: e.target.checked, ...(e.target.checked ? { binId: '', binLabel: '' } : {}) })} />
            <span>Under duty suspension: put into the bonded place, not for sale until it is moved out</span>
          </label>
        ) : null}
        {batched ? (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4" role="group" aria-label="Batch">
            <Field id={`${uid}-b`} label="Batch number" hint="As printed on the goods."><input id={`${uid}-b`} value={l.lotCode} onChange={(e) => edit({ lotCode: e.target.value })} className={fieldClass} maxLength={40} autoComplete="off" /></Field>
            <Field id={`${uid}-m`} label="Made on (optional)"><input id={`${uid}-m`} type="date" value={l.madeOn} onChange={(e) => edit({ madeOn: e.target.value, ...(l.expiresOn === '' ? { expiresOn: suggestExpiry(e.target.value, l.shelfLifeDays) ?? '' } : {}) })} className={fieldClass} /></Field>
            <Field id={`${uid}-e`} label={l.tracking === 'lot_expiry' ? 'Expires on' : 'Expires on (optional)'} hint={l.shelfLifeDays === null ? undefined : `Keeps ${String(l.shelfLifeDays)} days from the day it was made.`}><input id={`${uid}-e`} type="date" value={l.expiresOn} onChange={(e) => edit({ expiresOn: e.target.value })} className={fieldClass} /></Field>
            <Field id={`${uid}-s`} label="Vendor’s batch (optional)"><input id={`${uid}-s`} value={l.supplierLot} onChange={(e) => edit({ supplierLot: e.target.value })} className={fieldClass} maxLength={60} autoComplete="off" /></Field>
          </div>
        ) : null}
        <fieldset className="space-y-2">
          <legend className="text-sm font-semibold text-fg-strong">Excise stamps that came with these goods</legend>
          {l.stamps.map((s, n) => (
            // A range has no id of its own and is edited in place, so its place in the list is its key.
            // eslint-disable-next-line react/no-array-index-key
            <div key={n} className="grid grid-cols-1 gap-3 sm:grid-cols-4" role="group" aria-label={`Stamp range ${String(n + 1)}`}>
              <Field id={`${uid}-sp${String(n)}`} label="Series"><input id={`${uid}-sp${String(n)}`} value={s.prefix} maxLength={10} autoComplete="off" onChange={(e) => edit({ stamps: l.stamps.map((x, k) => (k === n ? { ...x, prefix: e.target.value } : x)) })} className={fieldClass} /></Field>
              <Field id={`${uid}-sf${String(n)}`} label="First serial"><input id={`${uid}-sf${String(n)}`} inputMode="numeric" value={s.from} onChange={(e) => edit({ stamps: l.stamps.map((x, k) => (k === n ? { ...x, from: e.target.value } : x)) })} className={fieldClass} /></Field>
              <Field id={`${uid}-st${String(n)}`} label="Last serial"><input id={`${uid}-st${String(n)}`} inputMode="numeric" value={s.to} onChange={(e) => edit({ stamps: l.stamps.map((x, k) => (k === n ? { ...x, to: e.target.value } : x)) })} className={fieldClass} /></Field>
              <div className="flex items-end"><button type="button" className={buttonClass} onClick={() => edit({ stamps: l.stamps.filter((_, k) => k !== n) })}>Remove range {n + 1}</button></div>
            </div>
          ))}
          <button type="button" className={buttonClass} onClick={() => edit({ stamps: [...l.stamps, { prefix: '', from: '', to: '' }] })}>Add a range of stamps</button>
        </fieldset>
        <div className="flex justify-end"><button type="button" className={primaryClass} onClick={onClose}>Done</button></div>
      </div>
    </RouteModal>
  );
}
