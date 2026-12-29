'use client';

import { useCompanyCurrency } from '@/components/company-currency';
import { useId, useState } from 'react';
import { approveCommissionAction, payCommissionAction, setAsideCommissionAction, workCommissionAction } from '@/server/domains/van-sales/actions';
import type { CommissionLine, CommissionList } from '@/server/domains/van-sales/commission';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import { Chip, Field, Message, attempt, buttonClass, cardClass, fieldClass, primaryClass, type Notice } from '@/components/ui/screen-kit';
import type { Choice } from '@/lib/payment-options';
import { COMMISSION_STATUSES, STATUS_WORDS, statementTotals, workWords, type CommissionStatus } from '@/lib/van-sales/commission';

const kes = (n: number): string => n.toLocaleString('en', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const TONE: Record<CommissionStatus, 'amber' | 'sky' | 'green' | 'gray'> = { earned: 'amber', approved: 'sky', paid: 'green', set_aside: 'gray' };

/** Works commission out for the closed days of a period that have none yet. */
export function CommissionWork({ period, enabled, onList }: { period: { from: string; to: string }; enabled: boolean; onList: (l: CommissionList) => void }) {
  const companyCurrency = useCompanyCurrency() ?? '';
  const uid = useId();
  const [from, setFrom] = useState(period.from);
  const [to, setTo] = useState(period.to);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const run = async () => {
    setBusy(true);
    setNotice(null);
    const r = await attempt(workCommissionAction(from, to));
    setBusy(false);
    if (r.ok) {
      onList(r.data.list);
      setNotice({ kind: 'ok', text: workWords(r.data.result, companyCurrency) });
    } else setNotice({ kind: 'error', text: r.error });
  };
  return (
    <form aria-label="Work out commission" className={`${cardClass} space-y-3`} onSubmit={(e) => { e.preventDefault(); void run(); }}>
      <h2 className="text-base font-bold text-fg-strong">Work out commission</h2>
      <div className="flex flex-wrap items-end gap-3">
        <Field id={`${uid}-from`} label="From"><input id={`${uid}-from`} type="date" className={fieldClass} value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
        <Field id={`${uid}-to`} label="To"><input id={`${uid}-to`} type="date" className={fieldClass} value={to} onChange={(e) => setTo(e.target.value)} /></Field>
        <button type="submit" className={`${primaryClass} min-h-11`} disabled={busy || !enabled}>{busy ? 'Working…' : 'Work it out'}</button>
      </div>
      {enabled ? null : <p className="text-sm text-fg-muted">Switch commission on first.</p>}
      <Message notice={notice} />
    </form>
  );
}

/** What each rep has earned, with the steps that take a day from earned to approved to paid. */
export function CommissionStatement({ list, onList }: { list: CommissionList; onList: (l: CommissionList) => void }) {
  const [stage, setStage] = useState<CommissionStatus | 'all'>('all');
  const [rep, setRep] = useState<Choice | null>(null);
  const [refs, setRefs] = useState<Record<string, string>>({});
  const [aside, setAside] = useState<string | null>(null);
  const [why, setWhy] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const shown = list.lines.filter((l) => (stage === 'all' || l.status === stage) && (rep === null || l.repId === rep.id));
  const totals = statementTotals(shown);
  const act = async (key: string, work: () => ReturnType<typeof approveCommissionAction>, done: string) => {
    setBusy(key);
    setNotice(null);
    const r = await attempt(work());
    setBusy(null);
    if (r.ok) {
      onList(r.data);
      setAside(null);
      setWhy('');
      setNotice({ kind: 'ok', text: done });
    } else setNotice({ kind: 'error', text: r.error });
  };
  return (
    <section aria-label="What reps have earned" className="space-y-4">
      <div className={`${cardClass} space-y-3`}>
        <h2 className="text-base font-bold text-fg-strong">What reps have earned</h2>
        <div role="group" aria-label="Stage" className="flex flex-wrap gap-2">
          <button type="button" aria-pressed={stage === 'all'} className={`${stage === 'all' ? primaryClass : buttonClass} min-h-11`} onClick={() => setStage('all')}>All</button>
          {COMMISSION_STATUSES.map((s) => <button key={s} type="button" aria-pressed={stage === s} className={`${stage === s ? primaryClass : buttonClass} min-h-11`} onClick={() => setStage(s)}>{STATUS_WORDS[s]}</button>)}
        </div>
        <ChoicePicker label="Rep" source="van-commission-reps" choice={rep} onChoice={setRep} placeholder="Every rep" clearable />
        {list.truncated ? <p className="text-sm text-fg-muted">Only the newest {String(list.lines.length)} days are shown. Choose a rep or a stage to narrow the list.</p> : null}
      </div>
      <Message notice={notice} />
      {totals.length === 0 ? (
        <p className="rounded-xl border border-line bg-surface-raised p-6 text-center text-sm text-fg-muted" data-testid="commission-empty">Nothing here yet. Work out a period to see what closed days earned.</p>
      ) : (
        totals.map((t) => {
          const lines = shown.filter((l) => l.repId === t.repId);
          const earned = lines.filter((l) => l.status === 'earned');
          const approved = lines.filter((l) => l.status === 'approved');
          const ref = refs[t.repId] ?? '';
          return (
            <article key={t.repId} className={`${cardClass} space-y-3`} aria-label={t.repName} data-testid="commission-rep">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <h3 className="text-base font-bold text-fg-strong">{t.repName}</h3>
                <dl className="grid grid-cols-3 gap-x-5 text-right text-sm">
                  <div><dt className="text-xs text-fg-muted">To approve</dt><dd className="font-semibold text-fg-strong">{kes(t.earned)}</dd></div>
                  <div><dt className="text-xs text-fg-muted">To pay</dt><dd className="font-semibold text-fg-strong">{kes(t.approved)}</dd></div>
                  <div><dt className="text-xs text-fg-muted">Paid</dt><dd className="font-semibold text-fg-strong">{kes(t.paid)}</dd></div>
                </dl>
              </div>
              {earned.length > 0 ? (
                <button type="button" className={buttonClass} disabled={busy !== null} onClick={() => void act(`a-${t.repId}`, () => approveCommissionAction(earned.map((l) => l.id), {}), `${String(earned.length)} ${earned.length === 1 ? 'day' : 'days'} approved for ${t.repName}.`)}>
                  {busy === `a-${t.repId}` ? 'Approving…' : `Approve ${String(earned.length)} ${earned.length === 1 ? 'day' : 'days'}`}
                </button>
              ) : null}
              {approved.length > 0 ? (
                <form className="flex flex-wrap items-end gap-2" aria-label={`Record payment to ${t.repName}`} onSubmit={(e) => { e.preventDefault(); void act(`p-${t.repId}`, () => payCommissionAction(approved.map((l) => l.id), ref, {}), `Payment of ${kes(t.approved)} to ${t.repName} recorded.`); }}>
                  <Field id={`ref-${t.repId}`} label="Reference of the payment" hint="The M-Pesa code or payroll number"><input id={`ref-${t.repId}`} className={fieldClass} maxLength={80} value={ref} onChange={(e) => setRefs({ ...refs, [t.repId]: e.target.value })} /></Field>
                  <button type="submit" className={`${primaryClass} min-h-11`} disabled={busy !== null || ref.trim() === ''}>{busy === `p-${t.repId}` ? 'Recording…' : `Record payment of ${kes(t.approved)}`}</button>
                </form>
              ) : null}
              <ul className="divide-y divide-line rounded-lg border border-line" aria-label={`Days of ${t.repName}`}>
                {lines.map((l) => <Row key={l.id} line={l} asking={aside === l.id} why={why} busy={busy !== null} onAsk={() => { setAside(l.id); setWhy(''); }} onWhy={setWhy} onCancel={() => setAside(null)} onConfirm={() => void act(`s-${l.id}`, () => setAsideCommissionAction(l.id, why, {}), 'The day is set aside.')} />)}
              </ul>
            </article>
          );
        })
      )}
    </section>
  );
}

function Row({ line, asking, why, busy, onAsk, onWhy, onCancel, onConfirm }: { line: CommissionLine; asking: boolean; why: string; busy: boolean; onAsk: () => void; onWhy: (v: string) => void; onCancel: () => void; onConfirm: () => void }) {
  const companyCurrency = useCompanyCurrency() ?? '';
  const open = line.status === 'earned' || line.status === 'approved';
  return (
    <li className="space-y-2 px-3 py-2" data-testid="commission-line">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-fg-strong">{line.dayDate} <span className="font-normal text-fg-muted">sold {companyCurrency} {kes(line.sales)}</span></p>
          <p className="text-sm text-fg-muted">{line.rule}{line.bonus > 0 ? ` (bonus ${companyCurrency} ${kes(line.bonus)})` : ''}</p>
          {line.paidReference === null ? null : <p className="text-xs text-fg-muted">Paid, reference {line.paidReference}</p>}
          {line.setAsideReason === null ? null : <p className="text-xs text-fg-muted">Set aside: {line.setAsideReason}</p>}
        </div>
        <div className="flex items-center gap-2">
          <Chip tone={TONE[line.status]}>{STATUS_WORDS[line.status]}</Chip>
          <span className="min-w-24 text-right text-sm font-bold text-fg-strong">{companyCurrency} {kes(line.amount)}</span>
          {open && !asking ? <button type="button" className={buttonClass} disabled={busy} onClick={onAsk}>Set aside</button> : null}
        </div>
      </div>
      {asking ? (
        <form className="flex flex-wrap items-end gap-2" aria-label={`Set aside ${line.dayDate}`} onSubmit={(e) => { e.preventDefault(); onConfirm(); }}>
          <Field id={`why-${line.id}`} label="Why is it set aside?"><input id={`why-${line.id}`} className={fieldClass} value={why} onChange={(e) => onWhy(e.target.value)} /></Field>
          <button type="submit" className={`${primaryClass} min-h-11`} disabled={busy || why.trim() === ''}>Set it aside</button>
          <button type="button" className={`${buttonClass} min-h-11`} onClick={onCancel}>Keep it</button>
        </form>
      ) : null}
    </li>
  );
}
