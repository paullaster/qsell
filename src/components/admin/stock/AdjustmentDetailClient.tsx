'use client';

import { useWhen } from '@/components/business-time';
import Link from 'next/link';
import { use, useState } from 'react';
import { useRouter } from 'next/navigation';
import { InlineConfirm } from '@/components/ui/InlineConfirm';
import { attempt, buttonClass, cardClass, Chip, fieldClass, LoadFailed, Message, money, PageHeader, primaryClass, type Notice } from '@/components/ui/screen-kit';
import { ADJUSTMENT_STATE_WORDS, isAdjustmentState, MODE_WORDS } from '@/lib/stock-adjustments';
import {
  approveStockAdjustmentAction,
  cancelStockAdjustmentAction,
  postStockAdjustmentAction,
  rejectStockAdjustmentAction,
  type AdjustmentDetail,
  type stockAdjustmentAction,
  type stockAdjustmentFormAction,
} from '@/server/domains/stock/adjustment-actions';
import { AdjustmentEditor } from './AdjustmentEditor';

type Loaded = Awaited<ReturnType<typeof stockAdjustmentAction>>;
type LoadedForm = Awaited<ReturnType<typeof stockAdjustmentFormAction>>;

export function AdjustmentDetailClient({ viewPromise, formPromise }: { viewPromise: Promise<Loaded>; formPromise: Promise<LoadedForm> }) {
  const res = use(viewPromise);
  return res.ok ? <Body detail={res.data} formPromise={formPromise} /> : <LoadFailed error={res.error} />;
}

function Body({ detail, formPromise }: { detail: AdjustmentDetail; formPromise: Promise<LoadedForm> }) {
  if (detail.state === 'draft' && detail.may.adjust) return <DraftBody detail={detail} formPromise={formPromise} />;
  return <ReadBody detail={detail} />;
}

function DraftBody({ detail, formPromise }: { detail: AdjustmentDetail; formPromise: Promise<LoadedForm> }) {
  const form = use(formPromise);
  if (!form.ok) return <LoadFailed error={form.error} />;
  return (
    <div className="space-y-5">
      <PageHeader title={`Adjustment ${detail.number}`} intro="A draft: nothing has moved yet." />
      <AdjustmentEditor form={form.data} initial={detail} />
      <CancelAction detail={detail} />
    </div>
  );
}

function BackLink() {
  return (
    <Link href="/admin/inventory/adjustments" className={buttonClass}>
      Back to adjustments
    </Link>
  );
}

function CancelAction({ detail }: { detail: AdjustmentDetail }) {
  const router = useRouter();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const run = async () => {
    setBusy(true);
    const res = await attempt(cancelStockAdjustmentAction(detail.id, reason));
    setBusy(false);
    if (!res.ok) setNotice({ kind: 'error', text: res.error });
    else router.replace('/admin/inventory/adjustments');
  };
  if (!detail.may.adjust) return null;
  return (
    <div className={`${cardClass} space-y-2`}>
      <Message notice={notice} />
      <label className="block max-w-md text-sm font-medium text-fg">
        Why it is being cancelled
        <input type="text" className={`${fieldClass} mt-1`} value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} />
      </label>
      <InlineConfirm label={`Cancel ${detail.number}`} action="Cancel this adjustment" confirm="Yes, cancel it" busy={busy} onConfirm={() => void run()} />
    </div>
  );
}

function ReadBody({ detail }: { detail: AdjustmentDetail }) {
  const when = useWhen();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const [why, setWhy] = useState('');
  const words = isAdjustmentState(detail.state) ? ADJUSTMENT_STATE_WORDS[detail.state] : { label: detail.state, tone: 'gray' as const };
  const act = async (call: () => Promise<{ ok: boolean }>) => {
    setBusy(true);
    setNotice(null);
    const res = await attempt(call());
    setBusy(false);
    if (!res.ok) setNotice({ kind: 'error', text: (res as { error?: string }).error ?? 'That could not be done.' });
    else router.refresh();
  };
  const posted = detail.state === 'posted';
  return (
    <div className="max-w-5xl space-y-5">
      <PageHeader
        title={`Adjustment ${detail.number}`}
        intro={
          <span>
            <Chip tone={words.tone}>{words.label}</Chip>{' '}
            {detail.location === null ? '' : `${detail.location.code} · ${detail.location.name} · `}made by {detail.createdByName} on {when(detail.createdAt)}
          </span>
        }
        actions={<BackLink />}
      />
      <Message notice={notice} />
      {detail.note === '' ? null : <p className="text-sm text-fg">{detail.note}</p>}
      {detail.state === 'cancelled' && detail.cancelReason !== null ? <p className="text-sm text-fg-muted">Cancelled: {detail.cancelReason}</p> : null}

      {detail.state === 'requested' ? (
        <div className={`${cardClass} space-y-3`}>
          <div className="text-sm text-fg">
            <p className="font-semibold">A second person has to agree before anything moves:</p>
            <ul className="list-disc pl-5 text-fg-muted">
              {detail.verdict.why.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          </div>
          {detail.may.approve ? (
            <div className="space-y-2">
              <div className="flex flex-wrap items-end gap-3">
                <button type="button" className={primaryClass} disabled={busy} onClick={() => void act(() => approveStockAdjustmentAction(detail.id))} data-testid="adjust-approve">
                  Approve
                </button>
                <label className="block min-w-48 flex-1 text-sm font-medium text-fg">
                  What has to change
                  <input type="text" className={`${fieldClass} mt-1`} value={why} maxLength={300} onChange={(e) => setWhy(e.target.value)} />
                </label>
                <button type="button" className={buttonClass} disabled={busy || why.trim() === ''} onClick={() => void act(() => rejectStockAdjustmentAction(detail.id, why))}>
                  Send back
                </button>
              </div>
            </div>
          ) : (
            <p className="text-sm text-fg-muted">Someone who may approve adjustments will see this.</p>
          )}
        </div>
      ) : null}
      {detail.state === 'approved' && detail.may.adjust ? (
        <button type="button" className={primaryClass} disabled={busy} onClick={() => void act(() => postStockAdjustmentAction(detail.id))} data-testid="adjust-post">
          Post it
        </button>
      ) : null}

      <ul className="space-y-2" aria-label="Lines of the adjustment">
        {detail.lines.map((l) => (
          <li key={l.index} className="rounded-xl border border-line bg-surface-raised p-3 sm:p-4" data-line-result={l.productName}>
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="text-sm font-bold break-words text-fg-strong">{l.productName}</p>
                <p className="text-xs text-fg-muted">
                  {MODE_WORDS[l.mode]} {l.entered}
                  {l.enteredUnit === '' ? '' : ` ${l.enteredUnit}`} · {l.reasonName}
                  {l.binCode === null ? '' : ` · bin ${l.binCode}`}
                  {l.lotCode === null ? '' : ` · batch ${l.lotCode}`}
                </p>
                {l.note === '' ? null : <p className="text-xs text-fg-muted">{l.note}</p>}
              </div>
              <div className="text-right text-sm">
                <p className="text-fg">
                  {l.onHand} <span aria-hidden>→</span>
                  <span className="sr-only"> becomes </span> <span className="font-semibold">{l.after}</span> {l.baseUnit}
                </p>
                {l.delta === 0 ? null : <Chip tone={l.delta > 0 ? 'green' : 'amber'}>{`${l.delta > 0 ? '+' : ''}${String(l.delta)}`}</Chip>}{' '}
                {l.value === 0 ? null : <span className="font-mono text-fg-muted">{money(String(l.value))}</span>}
              </div>
            </div>
            {posted ? null : l.problems.map((p) => (
              <p key={p} role="alert" className="mt-1 text-sm text-red-700">
                {p}
              </p>
            ))}
          </li>
        ))}
      </ul>

      {detail.steps.length === 0 ? null : (
        <section aria-label="History" className={`${cardClass} space-y-2`}>
          <h3 className="text-sm font-semibold text-fg-strong">History</h3>
          <ol className="space-y-1 text-sm text-fg">
            {detail.steps.map((s) => (
              <li key={`${s.at}-${s.what}`}>
                <span className="font-semibold">{s.what}</span> by {s.by} on {when(s.at)}
                {s.reason === null ? '' : `: ${s.reason}`}
              </li>
            ))}
          </ol>
        </section>
      )}
      {detail.may.adjust && (detail.state === 'requested' || detail.state === 'approved') ? <CancelAction detail={detail} /> : null}
    </div>
  );
}
