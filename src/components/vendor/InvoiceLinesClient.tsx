'use client';

import { useId, useMemo } from 'react';
import { LinesWorkspace, type LineBase, type LinesApi, type Selector } from '@/components/ui/lines/LinesWorkspace';
import type { InvoiceOps } from './invoice-ops';
import type { InvoiceLineRow } from '@/server/domains/vendors/invoice-lines-service';
import { attempt, buttonClass, fieldClass } from '@/components/ui/screen-kit';

export type InvoiceLine = InvoiceLineRow & LineBase;

export interface InvoiceLinesContext {
  ops: InvoiceOps;
  /** A staff member recording for a vendor: the price is the vendor's, not "yours". */
  staff: boolean;
  /** A draft or a returned invoice is worked on; any other is only read. */
  editable: boolean;
  currency: string;
  /** Changes when the lines were changed from outside the table (everything not yet on the invoice added). */
  refreshKey: number;
  /** Called with the invoice total after every save, so the figures beside the table are read again. */
  onTotal: (total: string) => void;
  /** Lines of the order with room that are not on the invoice yet. */
  notOnIt: number;
  onAdded: () => void;
  /** Given a function that saves what is waiting, for the Send button to call first. */
  onFlush: (flush: () => Promise<boolean>) => void;
}

const num = `${fieldClass} h-11 text-right font-mono tabular-nums`;
const headCell = 'border-b border-line bg-surface-sunken px-2 py-2.5 text-xs font-bold tracking-wider text-fg-subtle uppercase';
const cell = 'border-b border-line px-2 py-2 align-top';
const small = 'text-xs font-semibold text-fg-subtle xl:sr-only';
const TONE = { blocked: 'text-red-600 dark:text-red-400', note: 'text-fg-muted' } as const;

export const figure = (v: string): string => (v === '' ? v : Number(v).toLocaleString('en-KE'));
export const money = (v: string): string => Number(v).toLocaleString('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** The lines of a vendor's invoice: read a page at a time, saved as they are typed, found by a search, filled by a pasted list or one step on many lines. */
export function InvoiceLinesClient({ ctx }: { ctx: InvoiceLinesContext }) {
  const api = useMemo<LinesApi<InvoiceLine>>(() => ({
    page: (q) => ctx.ops.lines(q),
    save: async (lines) => {
      const res = await ctx.ops.saveLines(lines.map((l) => ({ poLineId: l.id, quantity: l.quantity, unitPrice: l.unitPrice })));
      if (!res.ok) return res;
      return res.data.problems.length === 0 ? { ok: true as const, data: { ok: true as const, total: res.data.total } } : { ok: true as const, data: { ok: false as const, problems: res.data.problems } };
    },
    importRows: (rows) => ctx.ops.importRows(rows),
    remove: (s) => ctx.ops.remove(s),
  }), [ctx.ops]);

  const headers = (
    <>
      <th scope="col" className={`${headCell} text-left`}>Item</th>
      <th scope="col" className={`${headCell} w-24 text-left`}>Unit</th>
      <th scope="col" className={`${headCell} w-28 text-right`}>Can be invoiced</th>
      <th scope="col" className={`${headCell} w-32 text-right`}>Quantity</th>
      <th scope="col" className={`${headCell} w-28 text-right`}>Order price</th>
      <th scope="col" className={`${headCell} w-32 text-right`}>{ctx.staff ? 'Vendor’s price' : 'Your price'}</th>
      <th scope="col" className={`${headCell} w-20 text-right`}>Tax %</th>
      <th scope="col" className={`${headCell} w-36 text-right`}>Amount</th>
    </>
  );

  return (
    <LinesWorkspace<InvoiceLine>
      api={api}
      editable={ctx.editable}
      noun="line"
      money={(t) => `${money(t)} ${ctx.currency}`}
      onTotal={ctx.onTotal}
      refreshKey={ctx.refreshKey}
      onFlush={ctx.onFlush}
      quickSearches={[{ label: 'Over what can be invoiced', query: '@over' }, { label: 'Price differs from the order', query: '@changed' }]}
      importWords={{ title: 'Paste or import what you are charging for', help: <>One item a row: <strong>code, quantity, price</strong>. The code is the item&apos;s SKU or stock code. Leave the price out to charge the order price. A line that is already on the invoice is changed to what you give.</>, done: 'charged', verb: 'Charge', busy: 'Adding…' }}
      adders={() => (ctx.editable && ctx.notOnIt > 0 ? <AddOpen ctx={ctx} /> : null)}
      bulk={(reach: Selector, label, run) => (
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label={`Change ${label}`}>
          <button type="button" className={buttonClass} onClick={() => run(ctx.ops.change(reach, 'all_room'))}>Charge everything that can be invoiced</button>
          <button type="button" className={buttonClass} onClick={() => run(ctx.ops.change(reach, 'order_price'))}>Use the order price</button>
        </div>
      )}
      head={headers}
      row={(l, edit, problem) => <LineCells l={l} edit={edit} problem={problem} ctx={ctx} />}
    />
  );
}

function AddOpen({ ctx }: { ctx: InvoiceLinesContext }) {
  const add = async () => {
    const res = await attempt(ctx.ops.addOpen());
    if (res.ok) {
      ctx.onTotal(res.data.total);
      ctx.onAdded();
    }
  };
  return (
    <button type="button" className={buttonClass} onClick={() => void add()}>
      Add the {ctx.notOnIt.toLocaleString('en-KE')} {ctx.notOnIt === 1 ? 'line' : 'lines'} not on this invoice yet
    </button>
  );
}

function LineCells({ l, edit, problem, ctx }: { l: InvoiceLine; edit: (patch: Partial<InvoiceLine>) => void; problem: string | null; ctx: InvoiceLinesContext }) {
  const uid = useId();
  const open = Number(l.goodsRoom) === 0 && Number(l.advanceRoom) > 0;
  const quantityNow = Number(l.quantity) > 0 ? Number(l.quantity) : 0;
  const net = Math.round(Math.round(Number(l.unitPrice === '' ? '0' : l.unitPrice) * 100) * quantityNow) / 100;
  const amount = Number.isFinite(net) ? net + Math.round((net * 100 * Number(l.taxRate)) / 100) / 100 : 0;
  return (
    <>
      <td className={cell}>
        <p className="mt-1.5 break-words text-sm font-medium text-fg-strong">{l.description}</p>
        {l.sku === '' ? null : <p className="text-xs text-fg-subtle">{l.sku}</p>}
        {problem === null ? null : <p className="mt-1 text-xs text-red-700">{problem}</p>}
        {l.findings.map((f) => <p key={f.text} className={`mt-1 text-xs ${TONE[f.level]}`}>{f.text}</p>)}
      </td>
      <td className={cell}><span className={small}>Unit </span><span className="mt-2.5 block text-sm">{l.unit}</span></td>
      <td className={`${cell} text-right`}>
        <span className={small}>Can be invoiced </span>
        <span className="mt-2.5 block font-mono text-sm tabular-nums">{figure(l.goodsRoom)}</span>
        {open ? <span className="block text-xs text-fg-muted">{figure(l.advanceRoom)} open on the order</span> : null}
      </td>
      <td className={cell}>
        <label htmlFor={`${uid}-q`} className={small}>Quantity</label>
        {ctx.editable
          ? <input id={`${uid}-q`} inputMode="decimal" className={num} value={l.quantity} aria-label={`Quantity: ${l.description}`} onChange={(e) => edit({ quantity: e.target.value })} />
          : <span className="mt-2.5 block text-right font-mono text-sm tabular-nums">{figure(l.quantity)}</span>}
      </td>
      <td className={`${cell} text-right`}><span className={small}>Order price </span><span className="mt-2.5 block font-mono text-sm tabular-nums">{money(l.orderPrice)}</span></td>
      <td className={cell}>
        <label htmlFor={`${uid}-p`} className={small}>{ctx.staff ? 'Vendor’s price' : 'Your price'}</label>
        {ctx.editable
          ? <input id={`${uid}-p`} inputMode="decimal" className={num} value={l.unitPrice} aria-label={`${ctx.staff ? 'Vendor’s price' : 'Your price'}: ${l.description}`} onChange={(e) => edit({ unitPrice: e.target.value })} />
          : <span className="mt-2.5 block text-right font-mono text-sm tabular-nums">{money(l.unitPrice)}</span>}
      </td>
      <td className={`${cell} text-right`}><span className={small}>Tax % </span><span className="mt-2.5 block font-mono text-sm tabular-nums">{l.taxRate}</span></td>
      <td className={`${cell} text-right`}><span className={small}>Amount </span><span className="mt-2.5 block font-mono text-sm font-semibold tabular-nums">{money(String(amount))}</span></td>
    </>
  );
}
