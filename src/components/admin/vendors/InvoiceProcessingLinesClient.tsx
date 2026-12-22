'use client';

import { useEffect, useId, useMemo, useState } from 'react';
import { autoLinkLinesAction, clearLinksAction, importProcessingRowsAction, lineDeliveriesAction, processingLinesAction, saveLineDeliveriesAction, saveProcessingLinesAction } from '@/server/domains/vendors/invoice-actions';
import type { ProcessingRow } from '@/server/domains/vendors/invoice-processing-service';
import { LinesWorkspace, type LineBase, type LinesApi, type Selector } from '@/components/ui/lines/LinesWorkspace';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import { RouteModal } from '@/components/admin/RouteModal';
import { Chip, attempt, buttonClass, fieldClass, primaryClass } from '@/components/ui/screen-kit';

export type ProcessingLine = ProcessingRow & LineBase;

export interface ProcessingContext {
  invoiceId: string;
  /** Goods can be linked now: the invoice is picked up and not yet sent for approval, and it is not an advance. */
  linkable: boolean;
  currency: string;
  /** Changes when something outside the table changed the links (a step on the delivery notes). */
  refreshKey: number;
  /** Called after every save or step, so the figures beside the table are read again. */
  onChanged: () => void;
  /** Given a function that saves what is waiting, for the buttons that move the invoice on to call first. */
  onFlush: (flush: () => Promise<boolean>) => void;
}

const num = `${fieldClass} h-11 text-right font-mono tabular-nums`;
const headCell = 'border-b border-line bg-surface-sunken px-2 py-2.5 text-xs font-bold tracking-wider text-fg-subtle uppercase';
const cell = 'border-b border-line px-2 py-2 align-top';
const small = 'text-xs font-semibold text-fg-subtle xl:sr-only';
const TONE = { blocked: 'text-red-600 dark:text-red-400', note: 'text-fg-muted' } as const;
const figure = (v: string): string => (v === '' ? v : Number(v).toLocaleString('en-KE'));
const money = (v: string): string => Number(v).toLocaleString('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** The lines of a supplier invoice as staff work on them: read a page at a time, the linked goods typed or filled in by one step, the check shown on the line. */
export function InvoiceProcessingLinesClient({ ctx }: { ctx: ProcessingContext }) {
  const api = useMemo<LinesApi<ProcessingLine>>(() => ({
    page: (q) => processingLinesAction(ctx.invoiceId, q),
    save: async (lines) => {
      const res = await saveProcessingLinesAction(ctx.invoiceId, lines.map((l) => ({ lineId: l.id, quantity: l.linked, accountId: l.accountId })));
      if (!res.ok) return res;
      return res.data.problems.length === 0 ? { ok: true as const, data: { ok: true as const, total: res.data.total } } : { ok: true as const, data: { ok: false as const, problems: res.data.problems } };
    },
    importRows: (rows) => importProcessingRowsAction(ctx.invoiceId, rows),
    remove: (s) => clearLinksAction(ctx.invoiceId, s).then((r) => (r.ok ? { ok: true as const, data: { removed: r.data.changed, total: '' } } : r)),
  }), [ctx.invoiceId]);

  const headers = (
    <>
      <th scope="col" className={`${headCell} text-left`}>Item</th>
      <th scope="col" className={`${headCell} w-20 text-left`}>Unit</th>
      <th scope="col" className={`${headCell} w-24 text-right`}>Invoiced</th>
      <th scope="col" className={`${headCell} w-32 text-right`}>Price</th>
      <th scope="col" className={`${headCell} w-32 text-right`}>Amount</th>
      <th scope="col" className={`${headCell} w-24 text-right`}>Free to link</th>
      <th scope="col" className={`${headCell} w-28 text-right`}>Linked</th>
      <th scope="col" className={`${headCell} w-36 text-left`}>Check</th>
      <th scope="col" className={`${headCell} w-24 text-left`}><span className="sr-only">Deliveries</span></th>
    </>
  );

  return (
    <LinesWorkspace<ProcessingLine>
      api={api}
      editable={ctx.linkable}
      removable={false}
      noun="line"
      money={() => ''}
      onTotal={ctx.onChanged}
      refreshKey={ctx.refreshKey}
      onFlush={ctx.onFlush}
      quickSearches={[{ label: 'Not linked', query: '@unlinked' }, { label: 'Linked less than invoiced', query: '@short' }, { label: 'Differences', query: '@differences' }, { label: 'Not checked yet', query: '@unchecked' }]}
      importWords={{ title: 'Paste what to link', help: <>One item a row: <strong>code, quantity</strong>. The code is the item&apos;s SKU or stock code and the quantity is how much of the line to link to received goods, oldest delivery first. What is linked on a line is replaced.</>, done: 'linked', verb: 'Link', busy: 'Linking…' }}
      bulk={(reach: Selector, label, run) => (
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label={`Link ${label}`}>
          <button type="button" className={buttonClass} onClick={() => run(autoLinkLinesAction(ctx.invoiceId, reach).then((r) => { ctx.onChanged(); return r.ok ? { ok: true as const, data: { changed: r.data.changed, skipped: r.data.skipped, total: '' } } : r; }))}>Link the goods that arrived</button>
          <button type="button" className={buttonClass} onClick={() => run(clearLinksAction(ctx.invoiceId, reach).then((r) => { ctx.onChanged(); return r.ok ? { ok: true as const, data: { changed: r.data.changed, skipped: 0, total: '' } } : r; }))}>Take the links off</button>
        </div>
      )}
      head={headers}
      row={(l, edit, problem) => <LineCells l={l} edit={edit} problem={problem} ctx={ctx} />}
    />
  );
}

function CheckChip({ l }: { l: ProcessingLine }) {
  if (l.match === null) return <span className="text-xs text-fg-muted">Not checked yet</span>;
  return <Chip tone={l.match.status === 'ok' ? 'green' : 'red'}>{l.match.status === 'ok' ? 'No difference' : 'Difference'}</Chip>;
}

function LineCells({ l, edit, problem, ctx }: { l: ProcessingLine; edit: (patch: Partial<ProcessingLine>) => void; problem: string | null; ctx: ProcessingContext }) {
  const uid = useId();
  const [open, setOpen] = useState(false);
  const differs = Number(l.unitPrice) !== Number(l.orderPrice);
  return (
    <>
      <td className={cell}>
        <p className="mt-1.5 break-words text-sm font-medium text-fg-strong">{l.description}</p>
        {l.sku === '' ? null : <p className="text-xs text-fg-subtle">{l.sku}</p>}
        {problem === null ? null : <p className="mt-1 text-xs text-red-700">{problem}</p>}
        {l.findings.map((f) => <p key={f.text} className={`mt-1 text-xs ${TONE[f.level]}`}>{f.text}</p>)}
        {l.stock ? null : (
          <div className="mt-2 max-w-sm">
            <ChoicePicker label="Book this line to the account" source="invoice-gl-accounts" choice={l.accountId === '' ? null : { id: l.accountId, label: l.accountLabel }} onChoice={(c) => edit({ accountId: c?.id ?? '', accountLabel: c?.label ?? '' })} placeholder="Search by number or name" disabled={!ctx.linkable} />
          </div>
        )}
      </td>
      <td className={cell}><span className={small}>Unit </span><span className="mt-2.5 block text-sm">{l.unit}</span></td>
      <td className={`${cell} text-right`}><span className={small}>Invoiced </span><span className="mt-2.5 block font-mono text-sm tabular-nums">{figure(l.quantity)}</span></td>
      <td className={`${cell} text-right`}>
        <span className={small}>Price </span>
        <span className="mt-2.5 block font-mono text-sm tabular-nums">{money(l.unitPrice)}</span>
        {differs ? <span className="block text-xs text-fg-muted">Order {money(l.orderPrice)}</span> : null}
      </td>
      <td className={`${cell} text-right`}>
        <span className={small}>Amount </span>
        <span className="mt-2.5 block font-mono text-sm font-semibold tabular-nums">{money(l.total)}</span>
        {Number(l.tax) === 0 ? null : <span className="block text-xs text-fg-muted">VAT {money(l.tax)}</span>}
      </td>
      <td className={`${cell} text-right`}><span className={small}>Free to link </span><span className="mt-2.5 block font-mono text-sm tabular-nums">{figure(l.free)}</span></td>
      <td className={cell}>
        <label htmlFor={`${uid}-q`} className={small}>Linked</label>
        {ctx.linkable
          ? <input id={`${uid}-q`} inputMode="decimal" className={num} value={l.linked} aria-label={`Linked: ${l.description}`} onChange={(e) => edit({ linked: e.target.value })} />
          : <span className="mt-2.5 block text-right font-mono text-sm tabular-nums">{figure(l.linked)}</span>}
      </td>
      <td className={cell}><span className={small}>Check </span><span className="mt-2 block"><CheckChip l={l} /></span>{l.match === null || l.match.problems.length === 0 ? null : <ul className="mt-1 list-disc pl-4 text-xs text-red-700" aria-label={`Differences on line ${String(l.no)}`}>{l.match.problems.map((p) => <li key={p}>{p}</li>)}</ul>}</td>
      <td className={cell}>
        <button type="button" className={`${buttonClass} mt-0.5 w-full`} onClick={() => setOpen(true)} aria-label={`Deliveries of line ${String(l.no)}: ${l.description}`}>Deliveries</button>
        {open ? <Deliveries l={l} ctx={ctx} onClose={() => setOpen(false)} onSaved={(linked) => { edit({ linked }); ctx.onChanged(); }} /> : null}
      </td>
    </>
  );
}

interface Delivery { rgnLineId: string; rgnNumber: string; noteNo: string; receivedDate: string; free: string; linked: string }

/** The deliveries that can serve a line, so a line can be split across them by hand instead of oldest first. */
function Deliveries({ l, ctx, onClose, onSaved }: { l: ProcessingLine; ctx: ProcessingContext; onClose: () => void; onSaved: (linked: string) => void }) {
  const uid = useId();
  const [rows, setRows] = useState<Delivery[] | null>(null);
  const [given, setGiven] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void lineDeliveriesAction(ctx.invoiceId, l.id).then((res) => {
      if (!live) return;
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setRows(res.data);
      setGiven(Object.fromEntries(res.data.map((d) => [d.rgnLineId, d.linked === '0' ? '' : d.linked])));
    });
    return () => { live = false; };
  }, [ctx.invoiceId, l.id]);
  const total = Object.values(given).reduce((n, v) => n + (Number(v) > 0 ? Number(v) : 0), 0);
  const save = async () => {
    setBusy(true);
    setError(null);
    const res = await attempt(saveLineDeliveriesAction(ctx.invoiceId, l.id, Object.entries(given).map(([rgnLineId, quantity]) => ({ rgnLineId, quantity }))));
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    onSaved(String(total));
    onClose();
  };
  return (
    <RouteModal title={`Deliveries of ${l.description}`} onClose={onClose} wide>
      <div className="space-y-4">
        <p className="text-sm text-fg">The invoice charges for {figure(l.quantity)} {l.unit}. Give how much of each delivery it is for; the goods are taken from the oldest delivery first when you use the step on the list.</p>
        {error === null ? null : <p role="alert" className="text-sm text-red-700">{error}</p>}
        {rows === null ? <p className="text-sm text-fg-muted">Loading…</p> : null}
        {rows !== null && rows.length === 0 ? <p className="text-sm text-amber-700">Nothing has been received for this line yet. Receive the goods first, or return the invoice.</p> : null}
        {rows !== null && rows.length > 0 ? (
          <ul className="grid grid-cols-1 gap-3 lg:grid-cols-2" aria-label="Deliveries">
            {rows.map((d) => (
              <li key={d.rgnLineId} className="grid grid-cols-[1fr_8rem] items-end gap-3 rounded-lg border border-line p-3">
                <span className="text-sm text-fg"><span className="font-semibold">{d.rgnNumber}</span> · delivery note {d.noteNo}<span className="block text-xs text-fg-muted">{d.receivedDate} · {figure(d.free)} free</span></span>
                <div>
                  <label htmlFor={`${uid}-${d.rgnLineId}`} className="mb-1 block text-xs font-semibold text-fg">Quantity</label>
                  <input id={`${uid}-${d.rgnLineId}`} inputMode="decimal" className={num} value={given[d.rgnLineId] ?? ''} disabled={!ctx.linkable} onChange={(e) => setGiven((g) => ({ ...g, [d.rgnLineId]: e.target.value }))} />
                </div>
              </li>
            ))}
          </ul>
        ) : null}
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={primaryClass} disabled={busy || !ctx.linkable || rows === null} onClick={() => void save()}>{busy ? 'Saving…' : `Link ${figure(String(total))}`}</button>
          <button type="button" className={buttonClass} onClick={onClose}>Close</button>
        </div>
      </div>
    </RouteModal>
  );
}
