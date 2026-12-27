'use client';

import Link from 'next/link';
import { Suspense, use, useState } from 'react';
import { approveReturnRequestAction, declineReturnRequestAction, returnRequestsAction } from '@/server/domains/returns/return-request-actions';
import type { ReturnRequestRow } from '@/server/domains/returns/return-request-service';
import { CUSTOMER_RETURN_REASONS, REQUEST_STATUS_WORDS } from '@/lib/returns/return-request';
import { SALES_RETURN_KINDS, type SalesReturnKind } from '@/lib/returns/sales-return-kinds';
import { Chip, LoadFailed, PageHeader, PageSkeleton, buttonClass, fieldClass, primaryClass } from '@/components/ui/screen-kit';
import { SegmentedChoice } from '@/components/ui/SegmentedChoice';
import { useDate } from '@/components/business-time';
import { orderHref } from '@/lib/order-links';
import { DocumentLines } from '@/components/ui/DocumentLines';
import { ReturnCreditRuleCard } from './ReturnCreditRuleCard';

type First = Awaited<ReturnType<typeof returnRequestsAction>>;
type Which = 'requested' | 'decided' | 'all';
const WHICH: readonly { value: Which; label: string }[] = [
  { value: 'requested', label: 'Waiting' },
  { value: 'decided', label: 'Answered' },
  { value: 'all', label: 'All' },
];
const SHOWS: Record<Which, (status: string) => boolean> = { all: () => true, requested: (status) => status === 'requested', decided: (status) => status !== 'requested' };
const TONE: Record<string, 'green' | 'amber' | 'red' | 'sky' | 'gray'> = { requested: 'amber', awaiting_goods: 'sky', awaiting_approval: 'sky', approved: 'green', declined: 'red', cancelled: 'gray' };

export function ReturnRequestsClient({ firstPromise }: { firstPromise: Promise<First> }) {
  return (
    <div className="w-full space-y-5">
      <Suspense fallback={<PageSkeleton label="Loading the requests" />}>
        <Loaded firstPromise={firstPromise} />
      </Suspense>
    </div>
  );
}

function Loaded({ firstPromise }: { firstPromise: Promise<First> }) {
  const first = use(firstPromise);
  if (!first.ok) return <LoadFailed error={first.error} />;
  return <Body first={first.data} />;
}

function Body({ first }: { first: ReturnRequestRow[] }) {
  const date = useDate();
  const [which, setWhich] = useState<Which>('all');
  const [rows, setRows] = useState(first);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [declining, setDeclining] = useState<string | null>(null);
  const [why, setWhy] = useState('');
  const reload = async () => {
    const r = await returnRequestsAction('all');
    if (r.ok) setRows(r.data);
  };
  const shown = rows.filter((r) => SHOWS[which](r.status));
  const approve = async (id: string) => {
    setBusy(id);
    setNotice(null);
    const r = await approveReturnRequestAction(id);
    setBusy(null);
    if (!r.ok) setNotice({ kind: 'error', text: r.error });
    else setNotice({ kind: 'ok', text: r.data.status === 'issued' ? `Accepted. Credit note ${r.data.creditNoteNo ?? ''} issued, with the goods expected back.` : (r.data.message ?? 'The credit is waiting for approval.') });
    await reload();
  };
  const decline = async (id: string) => {
    setBusy(id);
    setNotice(null);
    const r = await declineReturnRequestAction(id, why);
    setBusy(null);
    if (!r.ok) setNotice({ kind: 'error', text: r.error });
    else {
      setDeclining(null);
      setWhy('');
      setNotice({ kind: 'ok', text: 'Declined. The customer will see your reason.' });
    }
    await reload();
  };
  return (
    <>
      <PageHeader title="Return requests" intro="Customers ask to send goods back from their own order page. Accepting asks for the goods; declining tells them why." />
      <ReturnCreditRuleCard />
      <nav aria-label="Kinds of sales returns" className="flex flex-wrap gap-2">
        {(Object.keys(SALES_RETURN_KINDS) as SalesReturnKind[]).map((k) => (
          <Link key={k} href={SALES_RETURN_KINDS[k].href} className={buttonClass}>{SALES_RETURN_KINDS[k].title}</Link>
        ))}
        <Link href="/admin/sales-returns/requests" aria-current="page" className={`${buttonClass} border-indigo-500 text-indigo-700`}>Return requests</Link>
      </nav>
      <SegmentedChoice label="Show" value={which} options={WHICH} onChange={setWhich} />
      {notice === null ? null : <p role={notice.kind === 'error' ? 'alert' : 'status'} className={`rounded-lg border p-3 text-sm ${notice.kind === 'error' ? 'border-red-500/30 bg-red-500/10 text-red-700' : 'border-emerald-500/30 bg-emerald-500/10 text-fg'}`}>{notice.text}</p>}
      {shown.length === 0 ? <p className="rounded-xl border border-line bg-surface-raised p-8 text-center text-sm text-fg-muted" data-testid="requests-empty">{which === 'requested' ? 'No requests are waiting.' : 'No requests yet.'}</p> : null}
      <ul className="space-y-2" aria-label="Return requests" data-testid="return-requests">
        {shown.map((r) => (
          <li key={r.id} className="space-y-2 rounded-xl border border-line bg-surface-raised p-4" data-testid="return-request">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="font-semibold break-words text-fg-strong">Order <Link className="text-indigo-600 underline" href={orderHref(r.orderId)}>{r.orderNumber}</Link>{r.customerName === '' ? '' : ` · ${r.customerName}`}</p>
                <p className="text-sm text-fg-muted">{date(r.at)} · {CUSTOMER_RETURN_REASONS.find((x) => x.id === r.reasonCode)?.label ?? r.reasonCode}</p>
                {r.note === null ? null : <p className="text-sm break-words text-fg">“{r.note}”</p>}
              </div>
              <Chip tone={TONE[r.status] ?? 'gray'}>{REQUEST_STATUS_WORDS[r.status] ?? r.status}</Chip>
            </div>
            <DocumentLines label={`Items of the request for order ${r.orderNumber}`} numbered={false} money={(n) => String(n)} lines={r.lines.map((l) => ({ name: l.description, quantity: String(l.quantity), unit: l.unit }))} />
            {r.creditNoteNo === null ? null : <p className="text-sm text-fg-muted">Credit note {r.creditNoteNo}</p>}
            {r.decisionNote === null ? null : <p className="text-sm text-fg-muted">Declined: {r.decisionNote}</p>}
            {r.status === 'requested' ? (
              <Actions
                request={r}
                declining={declining === r.id}
                busy={busy === r.id}
                why={why}
                onWhy={setWhy}
                onApprove={() => void approve(r.id)}
                onDecline={() => void decline(r.id)}
                onStartDecline={() => { setDeclining(r.id); setWhy(''); }}
                onCancelDecline={() => { setDeclining(null); setWhy(''); }}
              />
            ) : null}
          </li>
        ))}
      </ul>
    </>
  );
}

function Actions({ request: r, declining, busy, why, onWhy, onApprove, onDecline, onStartDecline, onCancelDecline }: { request: ReturnRequestRow; declining: boolean; busy: boolean; why: string; onWhy: (text: string) => void; onApprove: () => void; onDecline: () => void; onStartDecline: () => void; onCancelDecline: () => void }) {
  if (declining) {
    return (
      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-0 flex-1">
          <label htmlFor={`why-${r.id}`} className="mb-1 block text-sm font-medium text-fg-muted">Why is it declined? The customer will read this.</label>
          <input id={`why-${r.id}`} className={fieldClass} value={why} maxLength={400} onChange={(e) => onWhy(e.target.value)} autoComplete="off" />
        </div>
        <button type="button" className={primaryClass} disabled={busy || why.trim() === ''} onClick={onDecline}>Decline the request</button>
        <button type="button" className={buttonClass} onClick={onCancelDecline}>Keep it</button>
      </div>
    );
  }
  return (
    <div className="flex flex-wrap gap-2">
      <button type="button" className={primaryClass} disabled={busy} onClick={onApprove} aria-label={`Accept the request for order ${r.orderNumber}`}>{busy ? 'Working…' : 'Accept'}</button>
      <button type="button" className={buttonClass} onClick={onStartDecline} aria-label={`Decline the request for order ${r.orderNumber}`}>Decline</button>
    </div>
  );
}
