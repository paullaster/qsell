'use client';

import { LiveRegion } from '@/components/feedback/LiveRegion';
import { use, useId, useState } from 'react';
import { useRouter } from 'next/navigation';
import { registerDetailAction, type registersAction, reverseRegisterAction, verifyChainAction } from '@/server/domains/finance/actions';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import { originIp, originPermission, originSurface } from '@/lib/ledger-forms';
import { needsComment } from '@/lib/receipt-detail';
import { has } from '@/lib/values';
import type { Choice } from '@/lib/payment-options';
import { Chip, Field, LoadFailed, Message, PageHeader, buttonClass, cardClass, fieldClass, money, primaryClass, today, type Notice, attempt } from './ui';
import { useWhen } from '@/components/business-time';

type Detail = Extract<Awaited<ReturnType<typeof registerDetailAction>>, { ok: true }>['data'];
type Chain = Extract<Awaited<ReturnType<typeof verifyChainAction>>, { ok: true }>['data'];
type Overview = Extract<Awaited<ReturnType<typeof registersAction>>, { ok: true }>['data'];

export function RegistersClient({ viewPromise }: { viewPromise: ReturnType<typeof registersAction> }) {
  const res = use(viewPromise);
  return res.ok ? <RegistersView view={res.data} /> : <LoadFailed error={res.error} />;
}

function RegistersView({ view }: { view: Overview }) {
  const when = useWhen();
  const uid = useId();
  const router = useRouter();
  const [open, setOpen] = useState<string | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [reversing, setReversing] = useState<string | null>(null);
  const [date, setDate] = useState(today());
  const [reason, setReason] = useState<Choice | null>(null);
  const [comment, setComment] = useState('');
  const [chain, setChain] = useState<Chain | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);

  const toggle = async (id: string) => {
    if (open === id) {
      setOpen(null);
      return;
    }
    setOpen(id);
    setDetail(null);
    const res = await attempt(registerDetailAction(id));
    if (!res.ok) {
      setNotice({ kind: 'error', text: res.error });
      return;
    }
    setDetail(res.data);
  };

  const reverse = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    if (reversing === null || reason === null) return;
    setBusy(true);
    const res = await attempt(reverseRegisterAction(reversing, date, { code: reason.id, text: comment }));
    setBusy(false);
    if (!res.ok) {
      setNotice({ kind: 'error', text: res.error });
      return;
    }
    setNotice({ kind: 'ok', text: 'Reversed. The original stays in the books; the reversal is a new posting linked to it.' });
    setReversing(null);
    setReason(null);
    router.refresh();
  };

  const verify = async () => {
    setBusy(true);
    const res = await attempt(verifyChainAction());
    setBusy(false);
    if (!res.ok) {
      setNotice({ kind: 'error', text: res.error });
      return;
    }
    setChain(res.data);
  };

  return (
    <div className="w-full space-y-5">
      <PageHeader
        title="Postings (ledger registers)"
        intro="One row per posting. Each is chained to the one before it, so any later change to the books can be detected."
        actions={<button type="button" className={buttonClass} onClick={() => void verify()} disabled={busy}>Verify the chain</button>}
      />
      <Message notice={notice} />
      {chain === null ? null : (
        <LiveRegion as="div" className={`${cardClass} space-y-1`} kind="status">
          {chain.length === 0 ? <p className="text-sm text-fg-muted">Nothing to verify yet.</p> : null}
          {chain.map((c) => (
            <p key={c.chainKey} className={`text-sm ${c.ok ? 'text-emerald-700' : 'text-red-700'}`}>
              {c.ok ? '✓' : '✗'} Chain “{c.chainKey}”: {c.ok ? `${String(c.checked)} postings intact.` : c.problem}
            </p>
          ))}
        </LiveRegion>
      )}

      {reversing === null ? null : (
        <form onSubmit={(e) => void reverse(e)} className={`${cardClass} space-y-3`} aria-label="Reverse posting">
          <p className="text-sm font-semibold text-fg-strong">Reverse this posting</p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Field id={`${uid}-rd`} label="Reversal date"><input id={`${uid}-rd`} type="date" value={date} onChange={(e) => setDate(e.target.value)} className={fieldClass} required /></Field>
            <ChoicePicker label="Reason" source="register-reasons" choice={reason} onChoice={setReason} clearable={false} required placeholder="Choose a reason…" />
            <Field id={`${uid}-rt`} label={needsComment(reason?.meta) ? 'Explain (required)' : 'Comment'}><input id={`${uid}-rt`} value={comment} onChange={(e) => setComment(e.target.value)} className={fieldClass} required={needsComment(reason?.meta)} /></Field>
          </div>
          <div className="flex gap-2">
            <button type="submit" disabled={busy || reason === null} className={primaryClass}>Reverse</button>
            <button type="button" className={buttonClass} onClick={() => setReversing(null)}>Cancel</button>
          </div>
        </form>
      )}

      <ul className="space-y-2">
        {view.registers.map((r) => (
          <li key={r.id} className="rounded-xl border border-line bg-surface-raised">
            <button type="button" onClick={() => void toggle(r.id)} aria-expanded={open === r.id} className="flex min-h-12 w-full cursor-pointer flex-wrap items-center justify-between gap-2 p-3 text-left hover:bg-hover">
              <span className="text-sm text-fg-strong">
                <span className="font-mono text-xs text-fg-muted">{r.chainKey}-{r.seq}</span> · <span className="font-mono">{r.documentNo}</span>
                <span className="ml-2 text-xs text-fg-muted">{r.postingDate}</span>
              </span>
              <span className="flex flex-wrap items-center gap-2">
                <span className="text-sm tabular-nums">{money(r.total)} <span className="text-xs text-fg-muted">{r.currency}</span></span>
                {r.isReversal ? <Chip tone="amber">Reversal</Chip> : null}
                {r.reversed ? <Chip tone="gray">Reversed</Chip> : null}
              </span>
            </button>
            {open === r.id ? (
              <div className="space-y-3 border-t border-line p-3 text-sm">
                {detail === null ? <p className="text-fg-muted">Loading…</p> : null}
                {detail === null ? null : (
                  <>
                    <ul className="space-y-1 text-xs">
                      {detail.lines.map((l) => (
                        <li key={l.lineNo} className="flex justify-between gap-3"><span><span className="font-mono">{l.accountNo}</span> {l.accountName}</span><span className="tabular-nums">{Number(l.debit) === 0 ? `Cr ${money(l.credit)}` : `Dr ${money(l.debit)}`}</span></li>
                      ))}
                    </ul>
                    <dl className="grid grid-cols-1 gap-x-4 gap-y-1 text-xs sm:grid-cols-2">
                      <div><dt className="inline text-fg-muted">Posted by </dt><dd className="inline text-fg">{r.postedBy ?? 'system'} at {when(r.postedAt)}</dd></div>
                      <div><dt className="inline text-fg-muted">From </dt><dd className="inline text-fg">{originSurface(detail.origin)}</dd></div>
                      <div><dt className="inline text-fg-muted">Permission </dt><dd className="inline text-fg">{originPermission(detail.origin)}</dd></div>
                      <div><dt className="inline text-fg-muted">IP </dt><dd className="inline text-fg">{originIp(detail.origin)}</dd></div>
                      <div className="break-all sm:col-span-2"><dt className="inline text-fg-muted">Hash </dt><dd className="inline font-mono text-[10px] text-fg">{detail.hash}</dd></div>
                    </dl>
                    {detail.trail.length > 0 ? (
                      <ol className="space-y-1 border-l border-line pl-3 text-xs">
                        {detail.trail.map((t) => <li key={`${t.at}-${t.action}`}><span className="text-fg-muted">{when(t.at)}</span> {t.action} {has(t.reason) ? `— ${t.reason}` : ''}</li>)}
                      </ol>
                    ) : null}
                    {view.canReverse && !r.isReversal && !r.reversed ? <button type="button" className={buttonClass} onClick={() => { setNotice(null); setReversing(r.id); }}>Reverse…</button> : null}
                  </>
                )}
              </div>
            ) : null}
          </li>
        ))}
      </ul>
      {view.registers.length === 0 ? <div className="rounded-xl border border-dashed border-line p-8 text-center text-sm text-fg-muted">Nothing has been posted yet.</div> : null}
    </div>
  );
}
