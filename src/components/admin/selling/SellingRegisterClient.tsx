'use client';

import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { use, useEffect, useId, useMemo, useState } from 'react';
import { invoiceRegisterAction, invoiceRegisterTotalsAction, orderRegisterAction, orderRegisterTotalsAction } from '@/server/domains/selling/register-actions';
import { sendSalesInvoicesBulkAction, type BulkSendResult } from '@/server/domains/selling/sales-invoice-actions';
import type { OrderRegisterRow, RegisterTotals } from '@/server/domains/selling/selling-register';
import type { SalesInvoiceRow } from '@/server/domains/selling/sales-invoice-service';
import { INVOICE_KIND_WORDS, PAYMENT_WORDS, SIGNING_WORDS } from '@/server/domains/selling/domain/invoice-status';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import { usePagedList } from '@/components/ui/usePagedList';
import { Chip, LoadFailed, PageHeader, buttonClass, fieldClass, primaryClass } from '@/components/ui/screen-kit';
import { DataList, type Column } from '@/components/ui/data-list/DataList';
import { BulkBar, ExportLinks, FigureTiles, FilterPanel, QuickViews } from '@/components/ui/data-list/ListParts';
import { useDate } from '@/components/business-time';
import { orderHref } from '@/lib/order-links';
import { onOrdersChanged } from '@/lib/orders-changed';
import { placedFromSearch, placedWords } from '@/lib/selling-placed';
import { BULK_SEND_MAX, EMPTY_SELLING_FILTER, REGISTER_WORDS, SELLING_SORTS, isSendableKind, isUnfiltered, narrowedBy, sellingFilterQuery, type SellingFilter, type SellingRegisterKind, type SellingSort } from '@/lib/selling-register';
import type { Choice } from '@/lib/payment-options';
import { SalesInvoiceDetail } from '@/components/admin/sales-invoices/SalesInvoiceDetail';

type OrderFirst = Awaited<ReturnType<typeof orderRegisterAction>>;
type InvoiceFirst = Awaited<ReturnType<typeof invoiceRegisterAction>>;

const PREFIX = { sales_order: 'sales-order', credit_sale: 'credit-sale', sales_invoice: 'sales-invoice' } as const;
const ORDER_TONE: Record<string, 'green' | 'amber' | 'red' | 'sky' | 'gray'> = { pending: 'amber', processing: 'sky', shipped: 'sky', delivered: 'green', cancelled: 'red' };

const money = (n: number): string => n.toLocaleString('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const whole = (n: number): string => n.toLocaleString('en-KE', { maximumFractionDigits: 0 });
const words = (s: string): string => s.replaceAll('_', ' ').replace(/^./, (c) => c.toUpperCase());

/** The one-tap views of each register. */
const VIEWS: Record<SellingRegisterKind, { id: string; label: string; set: Partial<SellingFilter> }[]> = {
  sales_order: [
    { id: 'all', label: 'All', set: {} },
    { id: 'approval', label: 'Waiting for approval', set: { approval: 'pending' } },
    { id: 'uninvoiced', label: 'Not invoiced yet', set: { invoiced: 'without' } },
    { id: 'unpaid', label: 'Unpaid', set: { payment: 'unpaid' } },
    { id: 'open', label: 'Pending', set: { status: 'pending' } },
  ],
  credit_sale: [
    { id: 'all', label: 'All', set: {} },
    { id: 'approval', label: 'Waiting for approval', set: { approval: 'pending' } },
    { id: 'unpaid', label: 'Unpaid', set: { payment: 'unpaid' } },
    { id: 'part', label: 'Part paid', set: { payment: 'partly_paid' } },
    { id: 'paid', label: 'Paid', set: { payment: 'paid' } },
  ],
  sales_invoice: [
    { id: 'all', label: 'All', set: {} },
    { id: 'unpaid', label: 'Unpaid', set: { payment: 'unpaid' } },
    { id: 'failed', label: 'Signing failed', set: { signing: 'failed' } },
    { id: 'waiting', label: 'Waiting to be signed', set: { signing: 'waiting' } },
    { id: 'credited', label: 'Credited', set: { payment: 'credited' } },
  ],
};

type Key = 'status' | 'payment' | 'approval' | 'invoiced' | 'kind' | 'signing' | 'customerId' | 'branchId' | 'currency' | 'sort';

export function SellingRegisterClient({ kind, first }: { kind: SellingRegisterKind; first: Promise<OrderFirst | InvoiceFirst> }) {
  const loaded = use(first);
  if (!loaded.ok) return <LoadFailed error={loaded.error} />;
  return <Register kind={kind} initial={loaded.data} />;
}

interface Initial {
  rows: (OrderRegisterRow | SalesInvoiceRow)[];
  nextCursor: string | null;
  can: { create: boolean; export: boolean; send: boolean };
}
type AnyRow = OrderRegisterRow | SalesInvoiceRow;

const isInvoice = (row: AnyRow): row is SalesInvoiceRow => 'invoiceNumber' in row && 'kind' in row;

function Register({ kind, initial }: { kind: SellingRegisterKind; initial: Initial }) {
  const uid = useId();
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();
  // What was just placed on the screen of its own is named in the address (its numbers only); it is a note, said once.
  const placed = placedFromSearch(Object.fromEntries(search.entries()));
  const date = useDate();
  const word = REGISTER_WORDS[kind];
  const prefix = PREFIX[kind];
  const [filter, setFilter] = useState<SellingFilter>(EMPTY_SELLING_FILTER);
  // What each picker shows for the id the filter holds; the filter itself holds only ids and words.
  const [picked, setPicked] = useState<Partial<Record<Key, Choice | null>>>({});
  const [totals, setTotals] = useState<RegisterTotals | null>(null);
  const [totalsFailed, setTotalsFailed] = useState(false);
  const [stamp, setStamp] = useState(0);
  // Invoices ticked for a step on several at once, and what the last such step did.
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [bulk, setBulk] = useState<{ busy: boolean; error: string | null; done: BulkSendResult[] | null }>({ busy: false, error: null, done: null });

  const patch = (p: Partial<SellingFilter>) => setFilter((f) => ({ ...f, ...p }));
  const pick = (key: Key, c: Choice | null) => {
    setPicked((x) => ({ ...x, [key]: c }));
    patch({ [key]: c?.id ?? (key === 'sort' ? 'newest' : '') });
  };

  const list = usePagedList<AnyRow, SellingFilter>({
    load: async (f, cursor) => {
      const res = kind === 'sales_invoice' ? await invoiceRegisterAction({ ...f, cursor }) : await orderRegisterAction(kind, { ...f, cursor });
      return res.ok ? { ok: true as const, data: { rows: res.data.rows, nextCursor: res.data.nextCursor } } : res;
    },
    filters: { ...filter, query: filter.query.trim() },
    initialPage: { ok: true, data: { rows: initial.rows, nextCursor: initial.nextCursor } },
  });
  // An order changed in the window opened over this list: the rows are read again, and so are the figures.
  useEffect(() => onOrdersChanged(() => { list.reload(); setStamp((n) => n + 1); }), [list]);

  const signature = JSON.stringify({ ...filter, sort: 'newest', query: filter.query.trim() });
  useEffect(() => {
    let live = true;
    const wait = setTimeout(() => {
      const request = JSON.parse(signature) as unknown;
      void (kind === 'sales_invoice' ? invoiceRegisterTotalsAction(request) : orderRegisterTotalsAction(kind, request)).then((r) => {
        if (!live) return;
        setTotalsFailed(!r.ok);
        if (r.ok) setTotals(r.data);
      });
    }, 250);
    return () => {
      live = false;
      clearTimeout(wait);
    };
  }, [signature, stamp, kind]);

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

  const views = VIEWS[kind];
  const narrowed = narrowedBy(filter);
  const activeView = useMemo(
    () => views.find((v) => v.id !== 'all' && Object.entries(v.set).every(([k, val]) => filter[k as keyof SellingFilter] === val) && narrowed === Object.keys(v.set).length)?.id ?? (narrowed === 0 ? 'all' : ''),
    [views, filter, narrowed],
  );
  const clear = () => {
    setFilter({ ...EMPTY_SELLING_FILTER, sort: filter.sort });
    setPicked((x) => ({ sort: x.sort ?? null }));
  };
  const applyView = (id: string) => {
    const view = views.find((v) => v.id === id);
    if (view === undefined) return;
    setFilter({ ...EMPTY_SELLING_FILTER, sort: filter.sort, ...view.set });
    setPicked((x) => ({ sort: x.sort ?? null }));
  };
  const exportQuery = [`kind=${kind}`, sellingFilterQuery({ ...filter, query: filter.query.trim() })].filter((x) => x !== '').join('&');
  const onSort = (key: string) => pick('sort', { id: key, label: SELLING_SORTS[key as SellingSort] });

  // The invoice opened over the list is in the address, so it can be shared and the back button closes it.
  const openInvoice = search.get('invoice');
  const closeInvoice = () => router.replace(pathname);

  const orderColumns: Column<AnyRow>[] = [
    { id: 'number', header: 'Order', width: 'w-[15%]', card: 'title', cell: (r) => (isInvoice(r) ? '' : r.orderNumber) },
    {
      id: 'customer',
      header: 'Customer',
      card: 'subtitle',
      sort: { asc: 'customer' },
      cell: (r) => (isInvoice(r) ? '' : (<><span className="block font-semibold text-fg-strong">{r.customerName}</span>{r.branch === null ? null : <span className="block text-xs font-normal text-fg-muted">{r.branch}</span>}</>)),
    },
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
      cell: (r) => (isInvoice(r) ? (<><span className="block font-semibold text-fg-strong">{r.customerName}</span><span className="block text-xs font-normal text-fg-muted">{INVOICE_KIND_WORDS[r.kind] ?? r.kind}{r.salesModule === 'sales_invoice' ? ', direct sale' : ''} · order {r.orderNumber}</span></>) : ''),
    },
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
  const rowKey = (r: AnyRow): string => (isInvoice(r) ? r.invoiceNumber : r.id);
  const href = (r: AnyRow): string => (isInvoice(r) ? `${pathname}?invoice=${encodeURIComponent(r.invoiceNumber)}` : orderHref(r.id));
  const inv = kind === 'sales_invoice';
  const tiles = [
    { key: 'count', title: word.many.charAt(0).toUpperCase() + word.many.slice(1), body: <span className="text-2xl font-bold tabular-nums">{totals === null ? '' : whole(totals.count)}</span> },
    {
      key: 'value',
      title: 'Value',
      body: (
        <span className="block space-y-0.5">
          {totals?.byCurrency.map((c) => (
            <span key={c.currency} className="block text-sm tabular-nums">
              <span className="text-lg font-bold">{money(c.total)}</span> <span className="text-fg-muted">{c.currency}</span>
              {c.unpaid > 0 ? <span className="block text-xs text-fg-muted">{money(c.unpaid)} not paid yet</span> : null}
            </span>
          ))}
        </span>
      ),
    },
    {
      key: 'attention',
      title: inv ? 'Signing failed' : 'Waiting for approval',
      pressLabel: inv ? 'Show the invoices whose signing failed' : 'Show the orders waiting for approval',
      onPress: () => applyView(inv ? 'failed' : 'approval'),
      ...(totals !== null && totals.attention > 0 ? { tone: inv ? ('attention' as const) : ('warn' as const) } : {}),
      body: <span className="text-2xl font-bold tabular-nums">{totals === null ? '' : whole(totals.attention)}</span>,
    },
    {
      key: 'open',
      title: inv ? 'Not signed yet' : 'Not invoiced yet',
      pressLabel: inv ? 'Show the invoices waiting to be signed' : 'Show the orders that have no invoice',
      onPress: () => applyView(inv ? 'waiting' : 'uninvoiced'),
      body: <span className="text-2xl font-bold tabular-nums">{totals === null ? '' : whole(totals.open)}</span>,
    },
  ];
  // The credit sale register has no "not invoiced" tile: a credit sale is invoiced when it is placed.
  const shownTiles = kind === 'credit_sale' ? tiles.slice(0, 3) : tiles;

  return (
    <div className="w-full space-y-5">
      <PageHeader
        title={word.title}
        actions={
          <>
            {initial.can.export ? <ExportLinks base="/api/admin/selling/export" query={exportQuery} testId="selling-download" /> : null}
            {initial.can.create ? <Link href={word.newPath} className={primaryClass}>{word.newLabel}</Link> : null}
          </>
        }
      />
      {placed === null ? null : <p role="status" className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-sm text-fg" data-testid="order-placed">{placedWords(kind, placed)}</p>}

      <FigureTiles label="Figures for this list" tiles={shownTiles} />
      {totalsFailed ? <p role="alert" className="text-sm text-red-700">The figures above could not be worked out. The list below is not affected.</p> : null}

      <QuickViews views={views} active={activeView} onPick={applyView} />

      <FilterPanel
        search={filter.query}
        onSearch={(query) => patch({ query })}
        searchPlaceholder={word.search}
        inUse={narrowed}
        onClear={clear}
        main={
          <>
            {inv ? (
              <ChoicePicker label="Kind" source={`${prefix}-register-kinds`} choice={picked.kind ?? (filter.kind === '' ? null : { id: filter.kind, label: INVOICE_KIND_WORDS[filter.kind] ?? filter.kind })} onChoice={(c) => pick('kind', c)} placeholder="Any kind" clearable />
            ) : (
              <ChoicePicker label="Status" source={`${prefix}-register-statuses`} choice={picked.status ?? (filter.status === '' ? null : { id: filter.status, label: words(filter.status) })} onChoice={(c) => pick('status', c)} placeholder="Any status" clearable />
            )}
            <ChoicePicker label="Payment" source={`${prefix}-register-payments`} choice={picked.payment ?? (filter.payment === '' ? null : { id: filter.payment, label: words(filter.payment) })} onChoice={(c) => pick('payment', c)} placeholder="Any payment state" clearable />
            <ChoicePicker label="Customer" source={`${prefix}-register-customers`} choice={picked.customerId ?? null} onChoice={(c) => pick('customerId', c)} placeholder="Any customer" clearable />
            <ChoicePicker label="Sort" source={`${prefix}-register-sorts`} choice={picked.sort ?? { id: filter.sort, label: SELLING_SORTS[filter.sort] }} onChoice={(c) => pick('sort', c)} clearable={false} />
          </>
        }
        more={
          <>
            <ChoicePicker label="Branch" source={`${prefix}-register-branches`} choice={picked.branchId ?? null} onChoice={(c) => pick('branchId', c)} placeholder="Any branch" clearable />
            <ChoicePicker label="Currency" source={`${prefix}-register-currencies`} choice={picked.currency ?? null} onChoice={(c) => pick('currency', c)} placeholder="Any currency" clearable />
            {inv ? (
              <ChoicePicker label="KRA signing" source={`${prefix}-register-signings`} choice={picked.signing ?? (filter.signing === '' ? null : { id: filter.signing, label: words(filter.signing) })} onChoice={(c) => pick('signing', c)} placeholder="Any signing state" clearable />
            ) : (
              <>
                <ChoicePicker label="Approval" source={`${prefix}-register-approvals`} choice={picked.approval ?? (filter.approval === '' ? null : { id: filter.approval, label: filter.approval === 'pending' ? 'Waiting for approval' : 'Not waiting' })} onChoice={(c) => pick('approval', c)} placeholder="Either" clearable />
                {kind === 'sales_order' ? (
                  <ChoicePicker label="Invoice" source={`${prefix}-register-invoiced`} choice={picked.invoiced ?? (filter.invoiced === '' ? null : { id: filter.invoiced, label: filter.invoiced === 'with' ? 'Invoiced' : 'Not invoiced yet' })} onChoice={(c) => pick('invoiced', c)} placeholder="Either" clearable />
                ) : null}
              </>
            )}
            {(
              [
                ['from', 'Made from'],
                ['to', 'Made to'],
              ] as const
            ).map(([k, label]) => (
              <div key={k}>
                <label htmlFor={`${uid}-${k}`} className="mb-1 block text-xs font-semibold text-fg">{label}</label>
                <input id={`${uid}-${k}`} type="date" className={fieldClass} value={filter[k]} onChange={(e) => patch({ [k]: e.target.value })} />
              </div>
            ))}
            {(
              [
                ['minTotal', 'Total at least'],
                ['maxTotal', 'Total at most'],
              ] as const
            ).map(([k, label]) => (
              <div key={k}>
                <label htmlFor={`${uid}-${k}`} className="mb-1 block text-xs font-semibold text-fg">{label}</label>
                <input id={`${uid}-${k}`} type="text" inputMode="decimal" className={`${fieldClass} text-right font-mono tabular-nums`} value={filter[k]} onChange={(e) => patch({ [k]: e.target.value.replace(/[^\d.]/g, '') })} autoComplete="off" />
              </div>
            ))}
          </>
        }
      />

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
        onSort={onSort}
        loading={list.phase === 'loading'}
        empty={isUnfiltered(filter) ? word.empty : `No ${word.one} matches that.`}
        onMore={list.cursor === null ? undefined : list.loadMore}
        moreBusy={list.phase === 'more'}
        rowTone={(r) => (isInvoice(r) && r.signing === 'failed' ? 'attention' : undefined)}
      />
      {openInvoice === null ? null : <SalesInvoiceDetail invoiceNumber={openInvoice} canSend={initial.can.send} onSent={list.reload} onClose={closeInvoice} />}
    </div>
  );
}
