'use client';

import { Tell } from '@/components/feedback/Tell';
import Link from 'next/link';
import { useEffect, useId, useRef, useState } from 'react';
import { taskListAction } from '@/server/domains/stock/task-actions';
import type { ListView, TaskView } from '@/server/domains/stock/tasks';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import { useServerRead } from '@/components/ui/useServerRead';
import { Chip, Field, buttonClass, cardClass, fieldClass, primaryClass } from '@/components/ui/screen-kit';
import { OVERRIDE_REASON_WORDS, SHORT_REASON_WORDS } from '@/lib/bins-tasks';
import { isBin, nextJob, overlay } from '@/lib/warehouse-outbox';
import type { Choice } from '@/lib/payment-options';
import { openCamera, readCodes, stopCamera, useCanScan } from './scan';
import { kept, useWarehouse } from './useWarehouse';

interface Loaded {
  list: ListView | null;
  offline: boolean;
  problem: string | null;
}

const VERB: Record<string, string> = { put_away: 'Put away', pick: 'Pick', replenish: 'Refill', move: 'Move', count: 'Count' };

/**
 * One list on the phone: one job at a time, in walking order. The bin to go to is in big letters, with why it was chosen under it; the
 * person scans or types the bin they are at, says how many, and taps Done. A confirmation is written down on the phone first, so a
 * job done with no signal is not lost. Opens from the last copy when there is none.
 */
export function WarehouseListScreen({ id }: { id: string }) {
  const { queue, confirm } = useWarehouse();
  const { value, reload } = useServerRead<Loaded>(async () => {
    try {
      const res = await taskListAction(id);
      if (!res.ok) return { list: null, offline: false, problem: res.error };
      kept.set(`list:${id}`, res.data.list);
      return { list: res.data.list, offline: false, problem: null };
    } catch {
      return { list: kept.get(`list:${id}`) as ListView | null, offline: true, problem: null };
    }
  }, id);
  const sentCount = queue.filter((q) => q.listId === id && q.state === 'sent').length;
  // After the server has taken confirmations, the list is read again so the jobs show as done.
  useEffect(() => {
    if (sentCount > 0) reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sentCount]);

  if (value === null) return <p className="text-sm text-fg-muted" aria-busy="true">Loading the list…</p>;
  if (value.problem !== null) return <p role="alert" className="text-sm text-red-700">{value.problem}</p>;
  const list = value.list;
  if (list === null) return <p className="text-sm text-fg-muted">This list is not on the phone yet. Open it once with signal.</p>;

  const jobs = overlay(list.tasks, queue.filter((q) => q.listId === id));
  const next = nextJob(list.tasks, queue.filter((q) => q.listId === id));
  const done = jobs.filter((j) => j.state !== 'open' || j.local === 'waiting' || j.local === 'sent').length;
  const closed = list.state === 'done' || list.state === 'partly_done' || list.state === 'cancelled';

  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <p className="text-sm text-fg-muted"><Link href="/warehouse" className="text-indigo-700 underline-offset-2 hover:underline">All lists</Link> · {list.locationCode}</p>
        <h1 className="text-lg font-bold text-fg-strong">{list.number} <span className="text-sm font-normal text-fg-muted">{VERB[list.kind] ?? list.kindWords}</span></h1>
        <div className="h-2 overflow-hidden rounded-full bg-surface-sunken" role="progressbar" aria-label="Jobs done" aria-valuemin={0} aria-valuemax={list.total} aria-valuenow={done}>
          <div className="h-full bg-indigo-600" style={{ width: `${String(list.total === 0 ? 0 : Math.round((done / list.total) * 100))}%` }} />
        </div>
        <p className="text-xs text-fg-muted">{String(done)} of {String(list.total)} jobs done</p>
      </div>
      {value.offline ? <p className="text-sm text-amber-700" role="status">No signal. You can carry on: what you confirm is kept on this phone and sent when there is signal.</p> : null}
      {list.state === 'cancelled' ? <p role="alert" className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-700">This list was cancelled{list.cancelledReason === null ? '' : `: ${list.cancelledReason}`}. Leave the goods where they are.</p> : null}
      {closed || next === null ? (
        <section className={`${cardClass} space-y-2 text-center`} aria-label="Finished">
          <p className="text-base font-bold text-fg-strong">{list.state === 'cancelled' ? 'Nothing more to do here.' : 'Every job on this list is done.'}</p>
          <Link href="/warehouse" className={primaryClass}>Back to my lists</Link>
        </section>
      ) : (
        <JobCard key={next.id} list={list} job={next} index={jobs.findIndex((j) => j.id === next.id) + 1} onDone={(input) => confirm({ id: next.id, listId: id }, input)} />
      )}
    </div>
  );
}

function JobCard({ list, job, index, onDone }: { list: ListView; job: TaskView; index: number; onDone: (input: { quantity?: number; toBinId?: string; overrideReason?: string; shortReason?: string }) => void }) {
  const uid = useId();
  const putting = list.kind !== 'pick';
  // Where the person has to be when they tap Done: the bin to take from for a pick, the bin to put in for the rest.
  const there = putting ? { code: job.toBinCode, label: job.toBinLabel } : { code: job.fromBinCode, label: job.fromBinLabel };
  const [typed, setTyped] = useState('');
  const [checked, setChecked] = useState(false);
  const [quantity, setQuantity] = useState(String(job.quantity));
  const [less, setLess] = useState(false);
  const [why, setWhy] = useState('');
  const [other, setOther] = useState<Choice | null>(null);
  const [otherWhy, setOtherWhy] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const canScan = useCanScan();

  const noBinGiven = there.code === null;
  const check = (text: string) => {
    if (noBinGiven) {
      setChecked(true);
      return;
    }
    if (isBin(text, { fullCode: there.code, labelCode: there.label })) {
      setChecked(true);
      setProblem(null);
    } else {
      setChecked(false);
      setProblem(`That is not ${there.code ?? 'the bin'}. Check the label on the bin.`);
    }
  };

  useEffect(() => {
    if (!scanning || video.current === null) return;
    let stop: (() => void) | null = null;
    let stream: MediaStream | null = null;
    let live = true;
    void openCamera().then(async (s) => {
      if (!live || video.current === null) {
        stopCamera(s);
        return;
      }
      stream = s;
      video.current.srcObject = s;
      await video.current.play().catch(() => undefined);
      stop = readCodes(video.current, (text) => {
        setTyped(text);
        check(text);
        setScanning(false);
      });
    }).catch(() => {
      setScanning(false);
      setProblem('The camera could not be opened. Type the code instead.');
    });
    return () => {
      live = false;
      stop?.();
      if (stream !== null) stopCamera(stream);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scanning]);

  const qty = Number(quantity);
  const qtyOk = Number.isFinite(qty) && qty > 0 && qty <= job.quantity;
  const isLess = qtyOk && qty < job.quantity;
  const canFinish = (checked || other !== null) && qtyOk && (!isLess || why !== '') && (other === null || otherWhy !== '');
  const finish = () => {
    onDone({
      quantity: qty,
      ...(other === null ? {} : { toBinId: other.id, overrideReason: otherWhy }),
      ...(isLess ? { shortReason: why } : {}),
    });
  };

  return (
    <section className={`${cardClass} space-y-4`} aria-label={`Job ${String(index)}`}>
      <p className="text-xs font-semibold tracking-wide text-fg-muted uppercase">Job {String(index)} of {String(list.total)}</p>
      {putting ? (
        <>
          <p className="text-sm text-fg-muted">Take from</p>
          <p className="font-mono text-3xl font-extrabold tracking-tight text-fg-strong" data-testid="from-bin">{job.fromBinCode === 'UNASSIGNED' ? 'Unassigned' : (job.fromBinCode ?? '')}</p>
          <p className="text-sm text-fg-muted">and put in</p>
          <p className="font-mono text-3xl font-extrabold tracking-tight text-indigo-700" data-testid="to-bin">{job.toBinCode ?? 'a bin you choose'}</p>
        </>
      ) : (
        <>
          <p className="text-sm text-fg-muted">Go to</p>
          <p className="font-mono text-3xl font-extrabold tracking-tight text-indigo-700" data-testid="from-bin">{job.fromBinCode ?? ''}</p>
        </>
      )}
      <p className="text-base text-fg-strong">
        {VERB[list.kind] ?? 'Take'} <span className="text-2xl font-bold tabular-nums">{String(job.quantity)}</span> {job.unit} of <span className="font-semibold">{job.productName}</span>
      </p>
      <p className="flex flex-wrap gap-1.5">
        {job.lotCode === null ? null : <Chip tone="gray">Batch {job.lotCode}</Chip>}
        {job.expiresOn === null ? null : <Chip tone="gray">Expires {job.expiresOn}</Chip>}
        <Chip tone="gray">{job.sku}</Chip>
      </p>
      {job.trace === '' ? null : <p className="text-xs text-fg-muted">Why here: {job.trace}</p>}

      <div className="space-y-2 rounded-xl border border-line bg-surface-sunken p-3">
        <Field id={`${uid}-bin`} label={putting ? 'Scan or type the bin you put it in' : 'Scan or type the bin you are at'}>
          <div className="flex gap-2">
            <input id={`${uid}-bin`} value={typed} onChange={(e) => { setTyped(e.target.value); setChecked(false); setProblem(null); }} className={`${fieldClass} font-mono text-base`} autoComplete="off" autoCapitalize="characters" inputMode="text" />
            <button type="button" className={primaryClass} onClick={() => check(typed)} disabled={typed.trim() === ''}>Check</button>
          </div>
        </Field>
        {canScan ? <button type="button" className={buttonClass} onClick={() => setScanning((s) => !s)}>{scanning ? 'Stop the camera' : 'Scan with the camera'}</button> : null}
        {scanning ? <video ref={video} className="aspect-video w-full rounded-lg bg-black" playsInline muted aria-label="Camera" /> : null}
        {checked ? <p role="status" className="text-sm font-semibold text-emerald-700">Right bin.</p> : null}
        <Tell kind="error" title={problem} />
        {putting && !checked ? (
          <details className="text-sm">
            <summary className="min-h-10 cursor-pointer py-2 text-indigo-700">Put it in a different bin</summary>
            <div className="space-y-2 pt-2">
              <ChoicePicker label="The bin you used" source="stock-bins" filters={{ location: list.locationId }} choice={other} onChoice={setOther} placeholder="Choose a bin" />
              {other === null ? null : (
                <div className="flex flex-wrap gap-2" role="group" aria-label="Why a different bin">
                  {Object.entries(OVERRIDE_REASON_WORDS).map(([id, label]) => (
                    <button key={id} type="button" aria-pressed={otherWhy === id} className={otherWhy === id ? primaryClass : buttonClass} onClick={() => setOtherWhy(id)}>{label}</button>
                  ))}
                </div>
              )}
            </div>
          </details>
        ) : null}
      </div>

      <div className="space-y-2">
        <Field id={`${uid}-qty`} label={`How many ${job.unit === '' ? '' : job.unit}`.trim()}>
          <input id={`${uid}-qty`} value={quantity} onChange={(e) => { setQuantity(e.target.value); setLess(Number(e.target.value) < job.quantity); }} inputMode="decimal" className={`${fieldClass} text-lg font-semibold tabular-nums`} autoComplete="off" />
        </Field>
        {!qtyOk ? <p className="text-xs text-red-700" role="alert">Enter more than 0 and no more than {String(job.quantity)}.</p> : null}
        {isLess || less ? (
          <div className="space-y-1" role="group" aria-label="Why less was found">
            <p className="text-sm text-fg">Why less than {String(job.quantity)}?</p>
            <div className="flex flex-wrap gap-2">
              {Object.entries(SHORT_REASON_WORDS).map(([id, label]) => (
                <button key={id} type="button" aria-pressed={why === id} className={why === id ? primaryClass : buttonClass} onClick={() => setWhy(id)}>{label}</button>
              ))}
            </div>
          </div>
        ) : null}
      </div>

      <button type="button" className={`${primaryClass} w-full min-h-12 text-base`} disabled={!canFinish} onClick={finish}>Done</button>
      {!canFinish ? <p className="text-xs text-fg-muted">Check the bin{isLess ? ', and say why less was found' : ''} to finish this job.</p> : null}
    </section>
  );
}
