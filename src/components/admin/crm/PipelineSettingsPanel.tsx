'use client';

import { use, useEffect, useId, useState } from 'react';
import { addLossReasonAction, addPipelineAction, addStageAction, makeDefaultPipelineAction, moveStageAction, pipelineSettingsAction, removeStageAction, renamePipelineAction, renameStageAction, setLossReasonActiveAction, setPipelineActiveAction, setStageProbabilityAction } from '@/server/domains/crm/opportunity-actions';
import type { PipelineRow, StageRow } from '@/server/domains/crm/pipeline';
import { Chip, Field, LoadFailed, Message, attempt, buttonClass, cardClass, fieldClass, primaryClass, type Notice } from '@/components/ui/screen-kit';

type Loaded = Extract<Awaited<ReturnType<typeof pipelineSettingsAction>>, { ok: true }>['data'];

export function PipelineSettingsPanel({ firstPromise }: { firstPromise: ReturnType<typeof pipelineSettingsAction> }) {
  const res = use(firstPromise);
  return res.ok ? <Panel initial={res.data} /> : <LoadFailed error={res.error} />;
}

function Panel({ initial }: { initial: Loaded }) {
  const uid = useId();
  const [data, setData] = useState(initial);
  const [notice, setNotice] = useState<Notice>(null);
  const [pipelineName, setPipelineName] = useState('');
  const [reason, setReason] = useState('');
  const [reload, setReload] = useState(0);
  useEffect(() => {
    if (reload === 0) return;
    let current = true;
    void attempt(pipelineSettingsAction()).then((r) => {
      if (current && r.ok) setData(r.data);
    });
    return () => {
      current = false;
    };
  }, [reload]);
  const run = async (call: Promise<{ ok: boolean; error?: string }>, done: string, after?: () => void) => {
    setNotice(null);
    const r = await attempt(call);
    if (r.ok) {
      setNotice({ kind: 'ok', text: done });
      after?.();
      setReload((n) => n + 1);
    } else setNotice({ kind: 'error', text: 'error' in r && r.error !== undefined ? r.error : 'That did not work.' });
  };
  return (
    <div className="space-y-5">
      <Message notice={notice} />
      <div className="grid gap-5 lg:grid-cols-2">
        {data.pipelines.map((p) => (
          <PipelineCard key={p.id} pipeline={p} run={run} />
        ))}
      </div>
      <div className="grid gap-5 lg:grid-cols-2">
        <form className={`${cardClass} flex flex-wrap items-end gap-2`} aria-label="Add a pipeline" onSubmit={(e) => { e.preventDefault(); void run(addPipelineAction({ name: pipelineName }), `${pipelineName} was added.`, () => setPipelineName('')); }}>
          <div className="min-w-48 flex-1"><Field id={`${uid}-pl`} label="New pipeline"><input id={`${uid}-pl`} className={fieldClass} value={pipelineName} onChange={(e) => setPipelineName(e.target.value)} maxLength={60} autoComplete="off" /></Field></div>
          <button type="submit" className={primaryClass}>Add</button>
        </form>
        <section className={`${cardClass} space-y-3`} aria-label="Reasons a deal is lost">
          <h2 className="text-base font-bold text-fg-strong">Reasons a deal is lost</h2>
          <ul className="space-y-1.5">
            {data.reasons.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line px-3 py-2 text-sm">
                <span>{r.name} {r.isActive ? null : <Chip tone="gray">Not used</Chip>}</span>
                <button type="button" className={buttonClass} onClick={() => void run(setLossReasonActiveAction({ id: r.id, active: !r.isActive }), r.isActive ? `${r.name} is no longer offered.` : `${r.name} is offered again.`)}>{r.isActive ? 'Stop using' : 'Use again'}</button>
              </li>
            ))}
          </ul>
          <form className="flex flex-wrap items-end gap-2" aria-label="Add a reason" onSubmit={(e) => { e.preventDefault(); void run(addLossReasonAction({ name: reason }), `${reason} was added.`, () => setReason('')); }}>
            <div className="min-w-48 flex-1"><Field id={`${uid}-lr`} label="New reason"><input id={`${uid}-lr`} className={fieldClass} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={80} autoComplete="off" /></Field></div>
            <button type="submit" className={primaryClass}>Add</button>
          </form>
        </section>
      </div>
    </div>
  );
}

const STEP_WORDS = { open: 'Step', won: 'Won step', lost: 'Lost step' } as const;

type Run = (call: Promise<{ ok: boolean; error?: string }>, done: string, after?: () => void) => Promise<void>;

function PipelineCard({ pipeline, run }: { pipeline: PipelineRow; run: Run }) {
  const uid = useId();
  const [name, setName] = useState(pipeline.name);
  const [newStep, setNewStep] = useState('');
  return (
    <section className={`${cardClass} space-y-3`} aria-label={`Pipeline ${pipeline.name}`}>
      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-40 flex-1"><Field id={`${uid}-n`} label="Pipeline"><input id={`${uid}-n`} className={fieldClass} value={name} onChange={(e) => setName(e.target.value)} maxLength={60} autoComplete="off" /></Field></div>
        {name.trim() !== pipeline.name ? <button type="button" className={buttonClass} onClick={() => void run(renamePipelineAction({ id: pipeline.id, name }), 'The pipeline was renamed.')}>Rename</button> : null}
        {pipeline.isDefault ? <Chip tone="green">Starts new deals</Chip> : null}
        {!pipeline.isDefault && pipeline.isActive ? <button type="button" className={buttonClass} onClick={() => void run(makeDefaultPipelineAction({ id: pipeline.id }), `${pipeline.name} now starts new deals.`)}>Make default</button> : null}
        {pipeline.isDefault ? null : <button type="button" className={buttonClass} onClick={() => void run(setPipelineActiveAction({ id: pipeline.id, active: !pipeline.isActive }), pipeline.isActive ? `${pipeline.name} is no longer used.` : `${pipeline.name} is used again.`)}>{pipeline.isActive ? 'Stop using' : 'Use again'}</button>}
      </div>
      <ul className="space-y-1.5">
        {pipeline.stages.map((s, index) => (
          <StageLine key={`${s.id}-${s.name}-${String(s.probability)}`} stage={s} first={index === 0} last={s.kind !== 'open' || pipeline.stages[index + 1]?.kind !== 'open'} run={run} />
        ))}
      </ul>
      <form className="flex flex-wrap items-end gap-2" aria-label={`Add a step to ${pipeline.name}`} onSubmit={(e) => { e.preventDefault(); void run(addStageAction({ pipelineId: pipeline.id, name: newStep }), `${newStep} was added.`, () => setNewStep('')); }}>
        <div className="min-w-40 flex-1"><Field id={`${uid}-s`} label="New step"><input id={`${uid}-s`} className={fieldClass} value={newStep} onChange={(e) => setNewStep(e.target.value)} maxLength={60} autoComplete="off" /></Field></div>
        <button type="submit" className={primaryClass}>Add a step</button>
      </form>
    </section>
  );
}

function StageLine({ stage, first, last, run }: { stage: StageRow; first: boolean; last: boolean; run: Run }) {
  const [name, setName] = useState(stage.name);
  const [chance, setChance] = useState(stage.probability === null ? '' : String(stage.probability));
  const open = stage.kind === 'open';
  const dirty = name.trim() !== stage.name || chance !== (stage.probability === null ? '' : String(stage.probability));
  const save = async () => {
    if (name.trim() !== stage.name) await run(renameStageAction({ id: stage.id, name }), 'The step was renamed.');
    if (open && chance !== (stage.probability === null ? '' : String(stage.probability))) await run(setStageProbabilityAction({ id: stage.id, probability: chance }), 'The chance was saved.');
  };
  return (
    <li className="grid items-end gap-2 rounded-lg border border-line px-3 py-2 sm:grid-cols-[1fr_7rem_auto]">
      <label className="block text-xs font-semibold text-fg">
        {STEP_WORDS[stage.kind]}
        <input className={`${fieldClass} mt-1 font-normal`} value={name} onChange={(e) => setName(e.target.value)} maxLength={60} autoComplete="off" />
      </label>
      {open ? (
        <label className="block text-xs font-semibold text-fg">
          Chance (%)
          <input className={`${fieldClass} mt-1 text-right font-normal tabular-nums`} value={chance} onChange={(e) => setChance(e.target.value)} inputMode="numeric" maxLength={3} autoComplete="off" />
        </label>
      ) : <span className="text-xs text-fg-muted">{stage.kind === 'won' ? 'Counts as 100' : 'Counts as 0'}</span>}
      <span className="flex flex-wrap gap-1.5">
        {dirty ? <button type="button" className={primaryClass} onClick={() => void save()}>Save</button> : null}
        {open && !first ? <button type="button" className={buttonClass} aria-label={`Move ${stage.name} up`} onClick={() => void run(moveStageAction({ id: stage.id, direction: 'up' }), 'The step moved up.')}>Up</button> : null}
        {open && !last ? <button type="button" className={buttonClass} aria-label={`Move ${stage.name} down`} onClick={() => void run(moveStageAction({ id: stage.id, direction: 'down' }), 'The step moved down.')}>Down</button> : null}
        {open ? <button type="button" className={buttonClass} aria-label={`Remove ${stage.name}`} onClick={() => void run(removeStageAction({ id: stage.id }), `${stage.name} was removed.`)}>Remove</button> : null}
      </span>
    </li>
  );
}
