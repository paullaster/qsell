'use client';

import Link from 'next/link';
import { use, useState } from 'react';
import { acknowledgeVanOfflineAction, discardVanOfflineAction, retryVanOfflineAction, type vanOfflineReviewAction, type VanOfflineReview } from '@/server/domains/van-sales/actions';
import type { ReviewRow } from '@/server/domains/van-sales/offline';
import { Chip, LoadFailed, Message, PageHeader, attempt, buttonClass, cardClass, fieldClass, primaryClass, type Notice } from '@/components/ui/screen-kit';
import { useWhen } from '@/components/business-time';
import { flagWords } from '@/lib/van-sales/offline';

type Loaded = Awaited<ReturnType<typeof vanOfflineReviewAction>>;

const KIND_WORDS: Record<string, string> = { arrive: 'Arrival', finish: 'End of visit', skip: 'Skipped visit', closed_shop: 'Shop closed', sale: 'Sale', order: 'Order', collect: 'Payment', return: 'Goods taken back' };
const STATUS: Record<string, { words: string; tone: 'amber' | 'red' | 'sky' }> = {
  parked: { words: 'Waiting for the office', tone: 'amber' },
  rejected: { words: 'Refused', tone: 'red' },
  needs_review: { words: 'Taken in with a difference', tone: 'sky' },
};
const kes = (n: number): string => `KES ${n.toLocaleString('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function OfflineReviewClient({ firstPromise }: { firstPromise: ReturnType<typeof vanOfflineReviewAction> }) {
  const res: Loaded = use(firstPromise);
  return res.ok ? <Body first={res.data} /> : <LoadFailed error={res.error} />;
}

function Body({ first }: { first: VanOfflineReview }) {
  const [rows, setRows] = useState(first.rows);
  const [notice, setNotice] = useState<Notice>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [giving, setGiving] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const step = async (id: string, work: () => ReturnType<typeof retryVanOfflineAction>, done: string) => {
    setBusy(id);
    setNotice(null);
    const r = await attempt(work());
    setBusy(null);
    if (r.ok) {
      setRows(r.data.rows);
      setGiving(null);
      setReason('');
      setNotice({ kind: 'ok', text: r.data.rows.some((x) => x.id === id && x.status !== 'needs_review') ? 'It could not be made yet. The reason is on the card.' : done });
    } else setNotice({ kind: 'error', text: r.error });
  };
  return (
    <div className="max-w-4xl space-y-5">
      <PageHeader title="From the phones" intro="What reps wrote with no signal that needs a person. A document that waits for stock can be tried again once the stock is right; one that cannot be made is given up with a reason." />
      <Message notice={notice} />
      {rows.length === 0 ? (
        <p className="rounded-xl border border-line bg-surface-raised p-6 text-center text-sm text-fg-muted" data-testid="review-empty">Nothing from the phones is waiting for you.</p>
      ) : (
        <ul className="space-y-3" aria-label="Documents from the phones">
          {rows.map((r) => <Row key={r.id} r={r} busy={busy === r.id} anyBusy={busy !== null} giving={giving === r.id} reason={reason} setReason={setReason} onGive={() => { setNotice(null); setReason(''); setGiving(r.id); }} onKeep={() => setGiving(null)}
            onRetry={() => void step(r.id, () => retryVanOfflineAction(r.id), 'Done: it was made.')} onDiscard={() => void step(r.id, () => discardVanOfflineAction(r.id, reason), 'Given up.')} onLooked={() => void step(r.id, () => acknowledgeVanOfflineAction(r.id), 'Marked as looked at.')} />)}
        </ul>
      )}
    </div>
  );
}

interface RowProps {
  r: ReviewRow;
  busy: boolean;
  anyBusy: boolean;
  giving: boolean;
  reason: string;
  setReason: (v: string) => void;
  onGive: () => void;
  onKeep: () => void;
  onRetry: () => void;
  onDiscard: () => void;
  onLooked: () => void;
}

function Row({ r, busy, anyBusy, giving, reason, setReason, onGive, onKeep, onRetry, onDiscard, onLooked }: RowProps) {
  const when = useWhen();
  const status = STATUS[r.status] ?? { words: r.status, tone: 'sky' as const };
  return (
    <li className={`${cardClass} space-y-3`} data-testid="review-row">
      <div className="flex flex-wrap items-start gap-2">
        <div className="min-w-0 flex-1 basis-48">
          <p className="text-base font-bold text-fg-strong">{KIND_WORDS[r.kind] ?? r.kind}{r.total === null ? '' : `, ${kes(r.total)}`} <span className="font-normal text-fg-muted">for {r.customerName}</span></p>
          <p className="text-sm text-fg-muted">{r.repName} · <Link href={`/admin/van-sales/days/${r.dayId}`} className="text-indigo-600 underline">{r.dayNumber}</Link> · {r.deviceRef} · written {when(r.deviceTime)}</p>
        </div>
        <Chip tone={status.tone}>{status.words}</Chip>
      </div>
      {r.reason === null ? null : <p className="text-sm text-fg-strong">{r.reason}</p>}
      {r.flags.length === 0 ? null : <ul className="list-disc space-y-0.5 pl-5 text-sm text-fg-muted" aria-label="Differences">{r.flags.map((f) => <li key={f}>{flagWords(f)}</li>)}</ul>}
      {giving ? (
        <form aria-label={`Give up ${r.deviceRef}`} className="space-y-2 rounded-lg border border-line bg-surface-sunken p-3" onSubmit={(e) => { e.preventDefault(); onDiscard(); }}>
          <label className="block text-xs text-fg-muted">Why is it given up?
            <input className={fieldClass} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} aria-label="Why is it given up?" autoComplete="off" />
          </label>
          <div className="flex flex-wrap gap-2">
            <button type="submit" className={`${primaryClass} min-h-11`} disabled={busy || reason.trim().length < 3}>Give it up</button>
            <button type="button" className={`${buttonClass} min-h-11`} onClick={onKeep} disabled={busy}>Keep it</button>
          </div>
        </form>
      ) : (
        <div className="flex flex-wrap gap-2">
          {r.status === 'parked' ? <button type="button" className={`${primaryClass} min-h-11`} disabled={anyBusy} onClick={onRetry} aria-label={`Try ${r.deviceRef} again`}>{busy ? 'Trying…' : 'Try again'}</button> : null}
          {r.status === 'needs_review' ? <button type="button" className={`${primaryClass} min-h-11`} disabled={anyBusy} onClick={onLooked} aria-label={`Mark ${r.deviceRef} as looked at`}>Looked at</button> : null}
          {r.status === 'needs_review' ? null : <button type="button" className={`${buttonClass} min-h-11`} disabled={anyBusy} onClick={onGive} aria-label={`Give up ${r.deviceRef}`}>Give up</button>}
        </div>
      )}
    </li>
  );
}
