'use client';

import { DocumentLines } from '@/components/ui/DocumentLines';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { use, useId, useState } from 'react';
import { cancelStockReturnAction, postStockReturnAction, type stockReturnAction } from '@/server/domains/vendors/purchase-return-actions';
import { RETURN_REASONS, RETURN_STATUS } from '@/lib/purchase-return';
import { SeparationNote } from '@/components/ui/SeparationNote';
import { separationState } from '@/lib/separation';
import { Chip, Field, LoadFailed, Message, PageHeader, attempt, buttonClass, cardClass, fieldClass, primaryClass, type Notice } from '@/components/ui/screen-kit';

type Data = Extract<Awaited<ReturnType<typeof stockReturnAction>>, { ok: true }>['data'];
type Result = { ok: true; data?: unknown } | { ok: false; error: string };

export function StockReturnClient({ viewPromise }: { viewPromise: ReturnType<typeof stockReturnAction> }) {
  const res = use(viewPromise);
  return res.ok ? <View data={res.data} /> : <LoadFailed error={res.error} />;
}

function View({ data }: { data: Data }) {
  const uid = useId();
  const router = useRouter();
  const r = data.ret;
  const s = RETURN_STATUS[r.status];
  const [notice, setNotice] = useState<Notice>(null);
  const [busy, setBusy] = useState(false);
  const [reason, setReason] = useState('');
  const act = async (call: Promise<Result>, done: string) => {
    setBusy(true);
    setNotice(null);
    const res = await attempt(call);
    setBusy(false);
    if (!res.ok) setNotice({ kind: 'error', text: res.error });
    else {
      setNotice({ kind: 'ok', text: done });
      router.refresh();
    }
  };
  return (
    <div className="w-full space-y-5">
      <PageHeader title={`Stock return ${r.number ?? '(not posted yet)'}`} intro={<span className="flex flex-wrap items-center gap-2"><Chip tone={s.tone}>{s.label}</Chip><span>{data.vendor}</span></span>} actions={<Link href="/admin/vendors/returns" className={buttonClass}>Back to the returns</Link>} />
      <Message notice={notice} />
      <section className={`${cardClass} space-y-2`} aria-label="The return">
        <dl className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm sm:grid-cols-3">
          <div><dt className="text-xs text-fg-muted">Date</dt><dd className="font-medium text-fg-strong">{r.returnDate}</dd></div>
          <div><dt className="text-xs text-fg-muted">Why</dt><dd className="font-medium text-fg-strong">{RETURN_REASONS.find((x) => x.id === r.reason)?.label ?? r.reason}</dd></div>
          <div><dt className="text-xs text-fg-muted">Written by</dt><dd className="font-medium text-fg-strong">{data.createdName ?? 'Someone'}</dd></div>
        </dl>
        {r.vendorReference === null ? null : <p className="text-sm text-fg">The vendor’s reference: {r.vendorReference}</p>}
        {r.notes === null ? null : <p className="text-sm text-fg">{r.notes}</p>}
        {r.cancelReason === null ? null : <p className="text-sm text-fg">Cancelled: {r.cancelReason}</p>}
        {data.postedName === null ? null : <p className="text-sm text-fg">Posted by {data.postedName}.</p>}
        <DocumentLines
          label="Stock going back"
          numbered={false}
          money={(n) => n.toFixed(2)}
          lines={data.lines.map((l) => ({ name: l.name, sku: l.sku, quantity: l.quantity, unit: l.unit, unitPrice: Number(l.unitCost) }))}
        />
        {r.status === 'posted' ? <p className="text-xs text-fg-muted">The vendor’s credit note settles the money: record it under Credit memos from vendors.</p> : null}
      </section>
      {r.status === 'draft' && data.can.post ? (
        <section className={`${cardClass} space-y-2`} aria-label="Post the return">
          <SeparationNote sep={data.separation} did="wrote this return" verb="post" />
          {separationState(data.separation) !== 'button' ? null : <button type="button" className={primaryClass} disabled={busy} onClick={() => void act(postStockReturnAction(r.id), 'Posted. The stock has gone out.')}>Post the return</button>}
        </section>
      ) : null}
      {r.status === 'draft' && data.can.create ? (
        <section className={`${cardClass} flex flex-wrap items-end gap-2`} aria-label="Cancel the return">
          <Field id={`${uid}-cx`} label="Why cancel it?"><input id={`${uid}-cx`} value={reason} maxLength={400} onChange={(e) => setReason(e.target.value)} className={fieldClass} autoComplete="off" /></Field>
          <button type="button" className={buttonClass} disabled={busy || reason.trim() === ''} onClick={() => void act(cancelStockReturnAction(r.id, reason), 'Cancelled.')}>Cancel the return</button>
        </section>
      ) : null}
    </div>
  );
}
