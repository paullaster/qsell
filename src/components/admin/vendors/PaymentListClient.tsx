'use client';

import Link from 'next/link';
import { use, useEffect, useId, useRef, useState } from 'react';
import { paymentListAction, paymentTotalsAction } from '@/server/domains/vendors/payment-actions';
import { EMPTY_VOUCHER_FILTER, VOUCHER_KIND, VOUCHER_STATUS, VOUCHER_VIEWS, voucherFilterQuery, voucherNarrowedBy, type VoucherFilter, type VoucherKind } from '@/lib/vendor-payment';
import { DataList } from '@/components/ui/data-list/DataList';
import { ExportLinks, FigureTiles, FilterPanel, QuickViews } from '@/components/ui/data-list/ListParts';
import { SegmentedChoice } from '@/components/ui/SegmentedChoice';
import { Chip, Field, LoadFailed, Message, PageHeader, attempt, buttonClass, fieldClass, money, primaryClass, type Notice } from '@/components/ui/screen-kit';
import { dayOf } from '@/lib/business-time-format';

type Answer = Awaited<ReturnType<typeof paymentListAction>>;
type Data = Extract<Answer, { ok: true }>['data'];
type Totals = Extract<Awaited<ReturnType<typeof paymentTotalsAction>>, { ok: true }>['data'];

export function PaymentListClient({ initialPromise }: { initialPromise: Promise<Answer> }) {
  const res = use(initialPromise);
  return res.ok ? <ListView first={res.data} /> : <LoadFailed error={res.error} />;
}

const emptyWords = (f: VoucherFilter, all: number): string => {
  if (f.search !== '' || voucherNarrowedBy(f) > 0) return 'No payment voucher matches.';
  if (all === 0) return 'No payment voucher has been written yet.';
  return f.view === 'approve' ? 'Nothing is waiting for approval.' : 'Nothing here.';
};
const KINDS: readonly { value: '' | VoucherKind; label: string }[] = [
  { value: '', label: 'Any' },
  { value: 'invoices', label: 'Invoices' },
  { value: 'advance', label: 'Advance' },
  { value: 'on_account', label: 'On account' },
];

/** The payment vouchers, newest first, in the views a person works from: what waits for approval, what waits to be paid, what is paid. */
function ListView({ first }: { first: Data }) {
  const uid = useId();
  const [data, setData] = useState<Data>(first);
  const [filter, setFilter] = useState<VoucherFilter>(EMPTY_VOUCHER_FILTER);
  const [totals, setTotals] = useState<Totals | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    let current = true;
    void attempt(paymentTotalsAction({ ...filter })).then((res) => {
      if (current && res.ok) setTotals(res.data);
    });
    return () => {
      current = false;
    };
  }, [filter]);

  const load = async (next: VoucherFilter, append: boolean) => {
    setBusy(true);
    setNotice(null);
    const res = await attempt(paymentListAction({ ...next, before: append ? data.next : null }));
    setBusy(false);
    if (!res.ok) {
      setNotice({ kind: 'error', text: res.error });
      return;
    }
    setData((d) => (append ? { ...res.data, rows: [...d.rows, ...res.data.rows] } : res.data));
  };
  const change = (patch: Partial<VoucherFilter>, wait = false) => {
    const next = { ...filter, ...patch };
    setFilter(next);
    if (timer.current !== null) clearTimeout(timer.current);
    if (wait) timer.current = setTimeout(() => void load(next, false), 300);
    else void load(next, false);
  };
  const narrowed = voucherNarrowedBy(filter);

  return (
    <div className="w-full space-y-4">
      <PageHeader
        title="Payments to vendors"
        actions={
          <>
            {data.can.export ? <ExportLinks base="/api/admin/payment-vouchers/export" query={voucherFilterQuery(filter)} testId="voucher-download" /> : null}
            <Link href="/admin/vendors/payables" className={buttonClass}>What we owe</Link>
            <Link href="/admin/vendors/payments/runs" className={buttonClass}>Payment runs</Link>
            {data.can.create ? <Link href="/admin/vendors/payments/new" className={primaryClass}>New payment</Link> : null}
          </>
        }
      />
      <FigureTiles
        label="Figures for this list"
        tiles={[
          { key: 'count', title: 'Vouchers', body: <span className="text-2xl font-bold tabular-nums">{totals === null ? '' : totals.count.toLocaleString('en-KE')}</span> },
          {
            key: 'amount',
            title: 'Amount',
            body: <span className="block space-y-0.5">{totals?.byCurrency.map((c) => <span key={c.currency} className="block text-sm tabular-nums"><span className="text-lg font-bold">{money(c.amount)}</span> <span className="text-fg-muted">{c.currency}</span></span>)}</span>,
          },
          {
            key: 'cash',
            title: 'Cash out',
            body: <span className="block space-y-0.5">{totals?.byCurrency.map((c) => <span key={c.currency} className="block text-sm tabular-nums"><span className="text-lg font-bold">{money(c.cash)}</span> <span className="text-fg-muted">{c.currency}</span></span>)}</span>,
          },
        ]}
      />
      <QuickViews views={VOUCHER_VIEWS.map((v) => ({ id: v.id, label: `${v.label} (${String(data.counts[v.id])})` }))} active={filter.view} onPick={(v) => change({ view: VOUCHER_VIEWS.find((x) => x.id === v)?.id ?? 'all' })} />
      <FilterPanel
        search={filter.search}
        onSearch={(v) => change({ search: v }, true)}
        searchPlaceholder="Voucher number or vendor"
        inUse={narrowed}
        onClear={() => change({ search: '', kind: '', from: '', to: '' })}
        more={
          <>
            <SegmentedChoice label="For" value={filter.kind} options={KINDS} onChange={(kind) => change({ kind })} />
            <Field id={`${uid}-from`} label="Written from"><input id={`${uid}-from`} type="date" value={filter.from} onChange={(e) => change({ from: e.target.value })} className={fieldClass} /></Field>
            <Field id={`${uid}-to`} label="Written up to"><input id={`${uid}-to`} type="date" value={filter.to} onChange={(e) => change({ to: e.target.value })} className={fieldClass} /></Field>
          </>
        }
      />
      <Message notice={notice} />
      <div aria-busy={busy} className={busy ? 'opacity-60 transition-opacity' : 'transition-opacity'}>
        <DataList
          label="Payment vouchers"
          rows={data.rows}
          rowKey={(r) => r.id}
          href={(r) => `/admin/vendors/payments/${r.id}`}
          empty={emptyWords(filter, data.counts.all)}
          onMore={data.next === null ? undefined : () => void load(filter, true)}
          moreBusy={busy}
          columns={[
            { id: 'number', header: 'Voucher', width: 'w-[14%]', card: 'title', cell: (r) => r.number ?? 'Draft' },
            { id: 'vendor', header: 'Vendor', card: 'subtitle', cell: (r) => r.vendorName },
            { id: 'kind', header: 'For', width: 'w-[16%]', cell: (r) => VOUCHER_KIND[r.kind] },
            { id: 'method', header: 'Paid by', width: 'w-[14%]', cell: (r) => r.methodName },
            { id: 'paid', header: 'Paid on', width: 'w-[12%]', cell: (r) => (r.paidOn === null ? null : dayOf(r.paidOn)) },
            { id: 'amount', header: 'Amount', width: 'w-[16%]', align: 'right', card: 'end', cell: (r) => <span className="font-mono tabular-nums">{r.currency} {money(r.amount)}</span> },
            { id: 'status', header: 'Status', width: 'w-[16%]', card: 'status', cell: (r) => { const s = VOUCHER_STATUS[r.status]; return <Chip tone={s.tone}>{s.label}</Chip>; } },
          ]}
        />
      </div>
    </div>
  );
}
