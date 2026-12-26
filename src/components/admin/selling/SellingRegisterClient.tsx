'use client';

import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { use, useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { invoiceRegisterAction, invoiceRegisterTotalsAction, orderRegisterAction, orderRegisterTotalsAction, type RegisterCan } from '@/server/domains/selling/register-actions';
import { sendSalesInvoicesBulkAction, type BulkSendResult } from '@/server/domains/selling/sales-invoice-actions';
import type { OrderRegisterRow, RegisterTotals } from '@/server/domains/selling/selling-register';
import type { SalesInvoiceRow } from '@/server/domains/selling/sales-invoice-service';
import { INVOICE_KIND_WORDS, PAYMENT_WORDS, SIGNING_WORDS } from '@/server/domains/selling/domain/invoice-status';
import { usePagedList } from '@/components/ui/usePagedList';
import { Chip, LoadFailed, PageHeader, buttonClass, fieldClass, primaryClass } from '@/components/ui/screen-kit';
import { SegmentedChoice } from '@/components/ui/SegmentedChoice';
import { DataList, type Column } from '@/components/ui/data-list/DataList';
import { BulkBar, QuickViews } from '@/components/ui/data-list/ListParts';
import { useDate } from '@/components/business-time';
import { orderHref } from '@/lib/order-links';
import { onOrdersChanged } from '@/lib/orders-changed';
import { placedFromSearch, placedWords } from '@/lib/selling-placed';
import { BULK_SEND_MAX, EMPTY_SELLING_FILTER, REGISTER_WORDS, dayAfter, isSendableKind, type SellingFilter, type SellingRegisterKind } from '@/lib/selling-register';
import { SalesInvoiceDetail } from '@/components/admin/sales-invoices/SalesInvoiceDetail';

type OrderFirst = Awaited<ReturnType<typeof orderRegisterAction>>;
type InvoiceFirst = Awaited<ReturnType<typeof invoiceRegisterAction>>;
type AnyRow = OrderRegisterRow | SalesInvoiceRow;

const ORDER_TONE: Record<string, 'green' | 'amber' | 'red' | 'sky' | 'gray'> = { pending: 'amber', processing: 'sky', shipped: 'sky', delivered: 'green', cancelled: 'red' };

const money = (n: number): string => n.toLocaleString('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const words = (s: string): string => s.replaceAll('_', ' ').replace(/^./, (c) => c.toUpperCase());
const dayWords = (day: string): string => new Date(`${day}T00:00:00Z`).toLocaleDateString('en-KE', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
/** Which documents the list is showing, in words after the count: today, a day, or everything a search found. */
function whenWords(searching: boolean, day: string, today: string): string {
  if (searching) return ' found, on any day';
  return day === today ? ' today' : ` on ${dayWords(day)}`;
}
const isInvoice = (row: AnyRow): row is SalesInvoiceRow => 'invoiceNumber' in row && 'kind' in row;

/** The few narrowings a salesperson reaches for, on top of the day and whose, each one tap. */
const VIEWS: Record<SellingRegisterKind, { id: string; label: string; set: Partial<SellingFilter> }[]> = {
  sales_order: [
    { id: 'all', label: 'All', set: {} },
    { id: 'approval', label: 'Waiting for approval', set: { approval: 'pending' } },
    { id: 'uninvoiced', label: 'Not invoiced yet', set: { invoiced: 'without' } },
    { id: 'unpaid', label: 'Unpaid', set: { payment: 'unpaid' } },
  ],
  credit_sale: [
    { id: 'all', label: 'All', set: {} },
    { id: 'approval', label: 'Waiting for approval', set: { approval: 'pending' } },
    { id: 'unpaid', label: 'Unpaid', set: { payment: 'unpaid' } },
  ],
  sales_invoice: [
    { id: 'all', label: 'All', set: {} },
    { id: 'unpaid', label: 'Unpaid', set: { payment: 'unpaid' } },
    { id: 'failed', label: 'Signing failed', set: { signing: 'failed' } },
  ],
};

export function SellingRegisterClient({ kind, today, first }: { kind: SellingRegisterKind; today: string; first: Promise<OrderFirst | InvoiceFirst> }) {
  const loaded = use(first);
  if (!loaded.ok) return <LoadFailed error={loaded.error} />;
  return <Worklist kind={kind} today={today} initial={loaded.data} />;
}

interface Initial {
  rows: AnyRow[];
  nextCursor: string | null;
  can: RegisterCan;
}

/**
 * The list a salesperson works from: today's documents, the person's own, newest first, found by typing a number, a name or a phone. It is for
 * selling, not for reporting: a day is chosen with its arrows, a person who may see everyone's widens it, and nothing else is asked of the screen.
 */
function Worklist({ kind, today, initial }: { kind: SellingRegisterKind; today: string; initial: Initial }) {
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();
  const date = useDate();
  const word = REGISTER_WORDS[kind];
  const inv = kind === 'sales_invoice';
  // What was just placed on the screen of its own is named in the address (its numbers only); it is a note, said once.
  const placed = placedFromSearch(Object.fromEntries(search.entries()));
  const [filter, setFilter] = useState<SellingFilter>({ ...EMPTY_SELLING_FILTER, from: today, to: today });
  const [totals, setTotals] = useState<RegisterTotals | null>(null);
  const [stamp, setStamp] = useState(0);
  // Invoices ticked for a step on several at once, and what the last such step did.
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [bulk, setBulk] = useState<{ busy: boolean; error: string | null; done: BulkSendResult[] | null }>({ busy: false, error: null, done: null });

  const patch = (p: Partial<SellingFilter>) => setFilter((f) => ({ ...f, ...p }));
  const typed = filter.query.trim();
  // A search looks through every day (the person's own, or everyone's where they may), so an order from last week is found by its number.
  const request = useMemo<SellingFilter>(() => ({ ...filter, query: typed, ...(typed === '' ? {} : { from: '', to: '' }) }), [filter, typed]);
  const day = filter.from;

  const list = usePagedList<AnyRow, SellingFilter>({
    load: async (f, cursor) => {
      const res = inv ? await invoiceRegisterAction({ ...f, cursor }) : await orderRegisterAction(kind, { ...f, cursor });
      return res.ok ? { ok: true as const, data: { rows: res.data.rows, nextCursor: res.data.nextCursor } } : res;
    },
    filters: request,
    initialPage: { ok: true, data: { rows: initial.rows, nextCursor: initial.nextCursor } },
  });
  // An order changed in the window opened over this list: the rows are read again, and so is the total.
  useEffect(() => onOrdersChanged(() => { list.reload(); setStamp((n) => n + 1); }), [list]);

  const signature = JSON.stringify({ ...request, sort: 'newest' });
  useEffect(() => {
    let live = true;
    const wait = setTimeout(() => {
      const body = JSON.parse(signature) as unknown;
      void (inv ? invoiceRegisterTotalsAction(body) : orderRegisterTotalsAction(kind, body)).then((r) => {
        if (live && r.ok) setTotals(r.data);
      });
    }, 250);
    return () => {
      live = false;
      clearTimeout(wait);
    };
  }, [signature, stamp, kind, inv]);

  const views = VIEWS[kind];
  const activeView = useMemo(
    () => views.find((v) => v.id !== 'all' && Object.entries(v.set).every(([k, val]) => filter[k as keyof SellingFilter] === val))?.id ?? (views.every((v) => v.id === 'all' || Object.keys(v.set).every((k) => filter[k as keyof SellingFilter] === '')) ? 'all' : ''),
    [views, filter],
  );
  // A view narrows on top of the day and whose; "All" takes the narrowing off again.
  const applyView = (id: string) => {
    const view = views.find((v) => v.id === id);
    if (view === undefined) return;
    setFilter((f) => ({ ...f, payment: '', approval: '', invoiced: '', signing: '', ...view.set }));
  };
  const flip = () => patch({ sort: filter.sort === 'newest' ? 'oldest' : 'newest' });

  // The invoice opened over the list is in the address, so it can be shared and Back closes it.
  const openInvoice = search.get('invoice');
  const closeInvoice = () => router.replace(pathname);

  // A tick on an invoice that is no longer listed (the filter changed) is dropped, so a step never reaches an invoice that is not on screen.
  const shownKeys = new Set(list.rows.map((r) => (isInvoice(r) ? r.invoiceNumber : r.id)));
  const live = new Set([...ticked].filter((k) => shownKeys.has(k)));
  const chosen = list.rows.filter((r): r is SalesInvoiceRow => isInvoice(r) && live.has(r.invoiceNumber));
  const sendable = chosen.filter((r) => isSendableKind(r.kind));
  const toggle = (key: string) =>
    setTicked((t) => {
      const n = new Set(t);
      if (n.has(key)) n.delete(key);
      else n.add(key);
      return n;
    });
  const sendAgain = async () => {
    if (sendable.length === 0) return;
    setBulk({ busy: true, error: null, done: null });
    const res = await sendSalesInvoicesBulkAction({ items: sendable.map((r) => ({ orderId: r.orderId, kind: r.kind })) });
    if (!res.ok) {
      setBulk({ busy: false, error: res.error, done: null });
      return;
    }
    // What failed stays ticked, so it can be tried again.
    const failed = new Set(res.data.results.filter((x) => !x.ok).flatMap((x) => sendable.filter((r) => r.orderId === x.orderId && r.kind === x.kind).map((r) => r.invoiceNumber)));
    setTicked(failed);
    setBulk({ busy: false, error: null, done: res.data.results });
    list.reload();
  };
  const numberOf = (x: BulkSendResult): string => list.rows.find((r) => isInvoice(r) && r.orderId === x.orderId && r.kind === x.kind)?.invoiceNumber ?? x.orderId;

  const rowKey = (r: AnyRow): string => (isInvoice(r) ? r.invoiceNumber : r.id);
  const href = (r: AnyRow): string => (isInvoice(r) ? `${pathname}?invoice=${encodeURIComponent(r.invoiceNumber)}` : orderHref(r.id));

  const orderColumns: Column<AnyRow>[] = [
    { id: 'number', header: 'Order', width: 'w-[15%]', card: 'title', cell: (r) => (isInvoice(r) ? '' : r.orderNumber) },
    {
      id: 'customer',
      header: 'Customer',
      card: 'subtitle',
      sort: { asc: 'customer' },
      cell: (r) => (isInvoice(r) ? '' : (<><span className="block font-semibold text-fg-strong">{r.customerName}</span>{r.customerNumber === null ? null : <span className="block font-mono text-xs font-normal text-fg-muted">{r.customerNumber}</span>}</>)),
    },
    { id: 'branch', header: 'Branch', width: 'w-[11%]', card: 'detail', cell: (r) => (isInvoice(r) ? '' : (r.branch ?? '')) },
    { id: 'date', header: 'Date', width: 'w-[11%]', card: 'detail', sort: { asc: 'oldest', desc: 'newest' }, cell: (r) => date(r.createdAt) },
    {
      id: 'status',
      header: 'Status',
      width: 'w-[22%]',
      card: 'status',
      cell: (r) => {
        if (isInvoice(r)) return '';
        return (
          <span className="flex flex-wrap items-center gap-1.5">
            <Chip tone={ORDER_TONE[r.status] ?? 'gray'}>{words(r.status)}</Chip>
            <Chip tone={r.paymentStatus === 'paid' || r.paymentStatus === 'reconciled' ? 'green' : 'gray'}>{words(r.paymentStatus)}</Chip>
            {r.approvalStatus === 'pending' ? <Chip tone="amber">Waiting for approval</Chip> : null}
          </span>
        );
      },
    },
    { id: 'invoice', header: 'Invoice', width: 'w-[12%]', card: 'detail', cell: (r) => (isInvoice(r) ? '' : (r.invoiceNumber ?? '')) },
    {
      id: 'total',
      header: 'Total',
      width: 'w-[14%]',
      align: 'right',
      card: 'end',
      sort: { asc: 'smallest', desc: 'largest' },
      cell: (r) => (isInvoice(r) ? '' : (<span className="font-mono tabular-nums"><span className="block font-bold text-fg-strong">{money(r.total)}</span><span className="block text-xs font-normal text-fg-muted">{r.currency}</span></span>)),
    },
  ];
  const invoiceColumns: Column<AnyRow>[] = [
    { id: 'number', header: 'Invoice', width: 'w-[16%]', card: 'title', cell: (r) => (isInvoice(r) ? r.invoiceNumber : '') },
    {
      id: 'customer',
      header: 'Customer',
      card: 'subtitle',
      sort: { asc: 'customer' },
      cell: (r) => (isInvoice(r) ? (<><span className="block font-semibold text-fg-strong">{r.customerName}</span>{r.customerNumber === null ? null : <span className="block font-mono text-xs font-normal text-fg-muted">{r.customerNumber}</span>}<span className="block text-xs font-normal text-fg-muted">{INVOICE_KIND_WORDS[r.kind] ?? r.kind}{r.salesModule === 'sales_invoice' ? ', direct sale' : ''} · order {r.orderNumber}</span></>) : ''),
    },
    { id: 'branch', header: 'Branch', width: 'w-[11%]', card: 'detail', cell: (r) => (isInvoice(r) ? (r.branch ?? '') : '') },
    { id: 'date', header: 'Date', width: 'w-[11%]', card: 'detail', sort: { asc: 'oldest', desc: 'newest' }, cell: (r) => date(r.createdAt) },
    {
      id: 'state',
      header: 'Signing and payment',
      width: 'w-[26%]',
      card: 'status',
      cell: (r) => {
        if (!isInvoice(r)) return '';
        return (
          <span className="flex flex-wrap items-center gap-1.5">
            <Chip tone={SIGNING_WORDS[r.signing].tone}>{SIGNING_WORDS[r.signing].label}</Chip>
            <Chip tone={PAYMENT_WORDS[r.payment].tone}>{PAYMENT_WORDS[r.payment].label}</Chip>
            {r.credited > 0 && r.payment !== 'credited' ? <Chip tone="sky">{`Credited ${r.currency} ${money(r.credited)}`}</Chip> : null}
          </span>
        );
      },
    },
    {
      id: 'total',
      header: 'Total',
      width: 'w-[14%]',
      align: 'right',
      card: 'end',
      sort: { asc: 'smallest', desc: 'largest' },
      cell: (r) => (isInvoice(r) ? (<span className="font-mono tabular-nums"><span className="block font-bold text-fg-strong">{money(r.total)}</span><span className="block text-xs font-normal text-fg-muted">{r.currency}</span></span>) : ''),
    },
  ];

  const total = totals === null ? '' : totals.byCurrency.map((c) => `${c.currency} ${money(c.total)}`).join(' · ');
  const when = whenWords(typed !== '', day, today);
  const summary = totals === null ? '' : `${String(totals.count)} ${totals.count === 1 ? word.one : word.many}${when}${total === '' ? '' : ` · ${total}`}`;

  return (
    <div className="w-full space-y-4">
      <PageHeader title={word.title} actions={initial.can.create ? <Link href={word.newPath} className={primaryClass}>{word.newLabel}</Link> : null} />
      {placed === null ? null : <p role="status" className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-sm text-fg" data-testid="order-placed">{placedWords(kind, placed)}</p>}

      <section aria-label="Find and narrow" className="space-y-3 rounded-xl border border-line bg-surface-raised p-4">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-[minmax(0,1fr)_auto] md:items-end">
          <div>
            <label htmlFor="selling-search" className="mb-1 block text-xs font-semibold text-fg">Search</label>
            <input id="selling-search" type="search" className={fieldClass} placeholder={word.search} autoComplete="off" value={filter.query} onChange={(e) => patch({ query: e.target.value })} />
          </div>
          <div className="flex flex-wrap items-end gap-2" role="group" aria-label="Day">
            <button type="button" className={`${buttonClass} px-2`} aria-label="Previous day" onClick={() => patch({ from: dayAfter(day, -1), to: dayAfter(day, -1) })}><ChevronLeft className="size-4" aria-hidden /></button>
            <div>
              <label htmlFor="selling-day" className="sr-only">Day</label>
              <input id="selling-day" type="date" className={fieldClass} value={day} max={today} onChange={(e) => { if (e.target.value !== '') patch({ from: e.target.value, to: e.target.value }); }} />
            </div>
            <button type="button" className={`${buttonClass} px-2`} aria-label="Next day" disabled={day >= today} onClick={() => patch({ from: dayAfter(day, 1), to: dayAfter(day, 1) })}><ChevronRight className="size-4" aria-hidden /></button>
            {day === today ? null : <button type="button" className={buttonClass} onClick={() => patch({ from: today, to: today })}>Today</button>}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          {initial.can.everyone ? <SegmentedChoice label="Whose" hideLabel value={filter.who} options={[{ value: 'mine', label: 'Mine' }, { value: 'all', label: 'Everyone' }]} onChange={(who) => patch({ who })} /> : null}
          <button type="button" className={buttonClass} onClick={flip}>{filter.sort === 'newest' ? 'Newest first' : 'Oldest first'}</button>
          {typed === '' ? null : <p className="text-xs text-fg-muted" data-quiet>Searching every day.</p>}
        </div>
      </section>

      <QuickViews views={views} active={activeView} onPick={applyView} />
      {summary === '' ? null : <p className="text-sm text-fg-muted" data-testid="list-summary" data-quiet>{summary}</p>}

      {list.phase === 'error' ? (
        <p role="alert" className="text-sm text-red-700">{list.error} <button type="button" className={buttonClass} onClick={list.retry}>Try again</button></p>
      ) : null}

      {inv && initial.can.send ? (
        <BulkBar
          count={live.size}
          noun="invoice"
          error={bulk.error}
          result={
            bulk.done === null ? undefined : (
              <div role="status" className="text-sm">
                <p className="font-semibold text-fg-strong">
                  {bulk.done.filter((x) => x.ok).length} of {bulk.done.length} {bulk.done.length === 1 ? 'invoice was' : 'invoices were'} sent again.
                </p>
                {bulk.done.some((x) => !x.ok) ? (
                  <ul className="mt-1 space-y-0.5 text-xs text-red-700">
                    {bulk.done.filter((x) => !x.ok).map((x) => (
                      <li key={`${x.orderId}:${x.kind}`}>{numberOf(x)}: {x.error}</li>
                    ))}
                  </ul>
                ) : null}
              </div>
            )
          }
          onClear={() => {
            setTicked(new Set());
            setBulk({ busy: false, error: null, done: null });
          }}
        >
          <button type="button" className={primaryClass} disabled={bulk.busy || sendable.length === 0 || sendable.length > BULK_SEND_MAX} onClick={() => void sendAgain()}>
            {bulk.busy ? 'Sending…' : `Send again by email${sendable.length === 0 ? '' : ` (${String(sendable.length)})`}`}
          </button>
          {sendable.length < chosen.length ? <p className="text-xs text-fg-muted">A part invoice is sent from its order, so it is left out.</p> : null}
          {sendable.length > BULK_SEND_MAX ? <p role="alert" className="text-xs text-red-700">Choose at most {BULK_SEND_MAX} at a time.</p> : null}
        </BulkBar>
      ) : null}

      <DataList
        label={word.title}
        rows={list.rows}
        rowKey={rowKey}
        rowTestId={inv ? 'sales-invoice' : 'sales-order'}
        columns={inv ? invoiceColumns : orderColumns}
        href={href}
        {...(inv && initial.can.send
          ? {
              selection: {
                ids: live,
                onToggle: toggle,
                onToggleAll: () => setTicked(live.size === list.rows.length ? new Set() : new Set(shownKeys)),
              },
              selectLabel: (r: AnyRow) => `Select invoice ${isInvoice(r) ? r.invoiceNumber : ''}`,
            }
          : {})}
        sort={filter.sort}
        onSort={(key) => patch({ sort: key === 'oldest' ? 'oldest' : 'newest' })}
        loading={list.phase === 'loading'}
        empty={typed === '' && filter.payment === '' && filter.approval === '' && filter.invoiced === '' && filter.signing === '' ? `No ${word.many} ${day === today ? 'today' : `on ${dayWords(day)}`}${filter.who === 'mine' ? ' of yours' : ''} yet.` : `No ${word.one} matches that.`}
        onMore={list.cursor === null ? undefined : list.loadMore}
        moreBusy={list.phase === 'more'}
        rowTone={(r) => (isInvoice(r) && r.signing === 'failed' ? 'attention' : undefined)}
      />
      {openInvoice === null ? null : <SalesInvoiceDetail invoiceNumber={openInvoice} canSend={initial.can.send} onSent={list.reload} onClose={closeInvoice} />}
    </div>
  );
}
