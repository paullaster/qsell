'use client';

import { use, useEffect, useId, useState } from 'react';
import { addLeadSourceAction, addScoreRuleAction, leadSettingsAction, removeScoreRuleAction, updateLeadSourceAction } from '@/server/domains/crm/lead-actions';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import { Chip, Field, LoadFailed, Message, attempt, buttonClass, cardClass, fieldClass, primaryClass, type Notice } from '@/components/ui/screen-kit';
import { SCORE_KINDS, type ScoreKind } from '@/lib/crm-leads';
import type { Choice } from '@/lib/payment-options';

type Loaded = Extract<Awaited<ReturnType<typeof leadSettingsAction>>, { ok: true }>['data'];

export function LeadSettingsPanel({ firstPromise }: { firstPromise: ReturnType<typeof leadSettingsAction> }) {
  const res = use(firstPromise);
  return res.ok ? <Panel initial={res.data} /> : <LoadFailed error={res.error} />;
}

function Panel({ initial }: { initial: Loaded }) {
  const uid = useId();
  const [data, setData] = useState(initial);
  const [notice, setNotice] = useState<Notice>(null);
  const [name, setName] = useState('');
  const [kind, setKind] = useState<Choice | null>(null);
  const [source, setSource] = useState<Choice | null>(null);
  const [points, setPoints] = useState('');
  const [reload, setReload] = useState(0);

  useEffect(() => {
    if (reload === 0) return;
    let current = true;
    void attempt(leadSettingsAction()).then((r) => {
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
    <div className="grid gap-5 lg:grid-cols-2">
      <div className="lg:col-span-2"><Message notice={notice} /></div>
      <section className={`${cardClass} space-y-3`} aria-label="Lead sources">
        <h2 className="text-base font-bold text-fg-strong">Lead sources</h2>
        <ul className="space-y-1.5">
          {data.sources.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line px-3 py-2 text-sm">
              <span>{s.name} {s.isActive ? null : <Chip tone="gray">Not used</Chip>}</span>
              <button type="button" className={buttonClass} onClick={() => void run(updateLeadSourceAction({ id: s.id, isActive: !s.isActive }), s.isActive ? `${s.name} is no longer offered.` : `${s.name} is offered again.`)}>{s.isActive ? 'Stop using' : 'Use again'}</button>
            </li>
          ))}
        </ul>
        <form className="flex flex-wrap items-end gap-2" aria-label="Add a lead source" onSubmit={(e) => { e.preventDefault(); void run(addLeadSourceAction({ name }), `${name} was added.`, () => setName('')); }}>
          <div className="min-w-48 flex-1"><Field id={`${uid}-src`} label="New source"><input id={`${uid}-src`} className={fieldClass} value={name} onChange={(e) => setName(e.target.value)} maxLength={80} autoComplete="off" /></Field></div>
          <button type="submit" className={primaryClass}>Add</button>
        </form>
      </section>
      <section className={`${cardClass} space-y-3`} aria-label="Lead scoring">
        <h2 className="text-base font-bold text-fg-strong">Lead scoring</h2>
        <p className="text-sm text-fg-muted">Points a lead earns, added up when it is added or changed. With no rules every lead scores 0.</p>
        <ul className="space-y-1.5">
          {data.rules.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line px-3 py-2 text-sm">
              <span>{r.kind === 'source' ? `Came from ${r.sourceName ?? 'a source'}` : SCORE_KINDS[r.kind]}: <strong className="tabular-nums">{r.points > 0 ? '+' : ''}{r.points}</strong></span>
              <button type="button" className={buttonClass} onClick={() => void run(removeScoreRuleAction({ id: r.id }), 'The rule was removed.')}>Remove</button>
            </li>
          ))}
        </ul>
        <form className="grid gap-2 sm:grid-cols-3" aria-label="Add a scoring rule" onSubmit={(e) => { e.preventDefault(); void run(addScoreRuleAction({ kind: kind?.id ?? '', sourceId: source?.id ?? '', points: Number(points) }), 'The rule was added.', () => { setKind(null); setSource(null); setPoints(''); }); }}>
          <ChoicePicker label="Earns points when" source="crm-score-kinds" choice={kind} onChoice={(c) => { setKind(c); if (c?.id !== 'source') setSource(null); }} placeholder="Choose" clearable={false} />
          {(kind?.id as ScoreKind | undefined) === 'source' ? <ChoicePicker label="Source" source="crm-lead-sources-settings" choice={source} onChoice={setSource} placeholder="Choose" clearable={false} /> : <div className="hidden sm:block" />}
          <Field id={`${uid}-pts`} label="Points"><input id={`${uid}-pts`} className={fieldClass} value={points} onChange={(e) => setPoints(e.target.value)} inputMode="numeric" maxLength={4} autoComplete="off" /></Field>
          <div className="sm:col-span-3"><button type="submit" className={primaryClass}>Add the rule</button></div>
        </form>
      </section>
    </div>
  );
}
